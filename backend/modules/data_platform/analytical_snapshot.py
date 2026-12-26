from __future__ import annotations

import hashlib
import json
import time
from collections.abc import Iterable
from pathlib import Path
from typing import Any

import pyarrow as pa
import pyarrow.parquet as pq
from sqlalchemy import Connection, Engine, text
from sqlalchemy.exc import DBAPIError

from contracts.errors import AppError, InvalidQueryError
from core.logging import get_logger
from modules.data_platform.cube_snapshot import _identifier, postgres_type

LOCK_TIMEOUT = "5s"

DETACH_LOCK_TIMEOUT = "10min"

RELAX_TIMEOUT = "10s"

RELAX_LOCK_TIMEOUT = "1s"
RELAX_RETRY_SECONDS = 60.0

logger = get_logger(__name__)


_retry_after: dict[tuple[str, str], tuple[float, str]] = {}

_waiting_versions: dict[tuple[str, str], str] = {}


class SnapshotDeferredError(AppError): ...


def namespace(source: str) -> str:
    return "analytics_" + hashlib.sha256(source.encode()).hexdigest()[:48]


def _manifest(connection: Connection, schema: str, version: str) -> dict[str, Any] | None:
    if not connection.execute(
        text("SELECT to_regclass(:name)"), {"name": f"{schema}.__shuzi_snapshots"}
    ).scalar():
        return None
    result = connection.execute(
        text(f"SELECT tables FROM {_identifier(schema)}.__shuzi_snapshots WHERE version_id=:v"),
        {"v": version},
    ).scalar_one_or_none()
    return dict(result) if result is not None else None


def published_tables(engine: Engine, source: str, version: str) -> dict[str, Any] | None:
    with engine.connect() as connection:
        return _manifest(connection, namespace(source), version)


def _lock(connection: Connection, source: str, *, session: bool = False) -> None:

    function = "pg_advisory_lock" if session else "pg_advisory_xact_lock"
    connection.execute(
        text(f"SELECT {function}(hashtextextended(:key, 0))"), {"key": namespace(source)}
    )


def _partition_state(connection: Connection, schema: str, partition: str) -> str:

    row = connection.execute(
        text(
            "SELECT i.inhrelid IS NOT NULL AND NOT COALESCE("
            "(to_jsonb(i) ->> 'inhdetachpending')::boolean, false) FROM pg_class c "
            "JOIN pg_namespace n ON n.oid = c.relnamespace "
            "LEFT JOIN pg_inherits i ON i.inhrelid = c.oid "
            "WHERE n.nspname = :s AND c.relname = :p"
        ),
        {"s": schema, "p": partition},
    ).first()
    if row is None:
        return "absent"
    return "attached" if row[0] else "detached"


def _waiting(connection: Connection, sql: str) -> None:

    connection.execute(text(f"SET lock_timeout = '{DETACH_LOCK_TIMEOUT}'"))
    try:
        connection.execute(text(sql))
    finally:
        connection.execute(text(f"SET lock_timeout = '{LOCK_TIMEOUT}'"))


def _columns(connection: Connection, schema: str, table: str) -> list[tuple[str, str, bool]]:

    rows = connection.execute(
        text(
            "SELECT a.attname, format_type(a.atttypid, a.atttypmod), a.attnotnull "
            "FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid "
            "JOIN pg_namespace n ON n.oid = c.relnamespace "
            "WHERE n.nspname = :s AND c.relname = :t AND a.attnum > 0 AND NOT a.attisdropped "
            "ORDER BY a.attnum"
        ),
        {"s": schema, "t": table},
    )
    return [(row[0], row[1], row[2]) for row in rows]


def _to_relax(actual: list[tuple[str, str, bool]], fields: pa.Schema) -> list[str] | None:

    wanted: list[tuple[str, Any, bool]] = [
        ("__shuzi_snapshot_id", None, False),
        *((f.name, f.type, f.nullable) for f in fields),
    ]
    if [name for name, _, _ in actual] != [name for name, _, _ in wanted]:
        return None
    names = {"TIMESTAMPTZ": "timestamp with time zone", "TIMESTAMP": "timestamp without time zone"}
    relax = []
    for (name, kind, not_null), (_, arrow, nullable) in zip(actual[1:], wanted[1:], strict=True):
        if not_null == nullable:
            return None
        declared = postgres_type(arrow)
        if kind == names.get(declared, declared.lower()):
            continue
        if not kind.startswith("numeric") or not (
            pa.types.is_decimal(arrow) or pa.types.is_integer(arrow)
        ):
            return None
        if kind != "numeric":
            relax.append(name)
    return relax


def _index_name(table: str, column: str) -> str:
    return "ix_" + hashlib.sha256(f"{table}\0{column}".encode()).hexdigest()[:40]


def _blockers(connection: Connection, schema: str, table: str, columns: list[str]) -> list[str]:

    found = connection.execute(
        text(
            "WITH tables AS (SELECT to_regclass(:t)::oid AS id UNION ALL "
            "SELECT inhrelid FROM pg_inherits WHERE inhparent = to_regclass(:t)) "
            "SELECT DISTINCT d.classid::regclass::text FROM pg_depend d "
            "JOIN tables ON tables.id = d.refobjid "
            "JOIN pg_attribute a ON a.attrelid = d.refobjid AND a.attnum = d.refobjsubid "
            "WHERE d.refclassid = 'pg_class'::regclass AND a.attname = ANY(:c) "
            "AND d.classid::regclass::text NOT IN ('pg_class', 'pg_constraint', 'pg_statistic_ext')"
        ),
        {"t": f"{schema}.{table}", "c": columns},
    ).scalars()
    return [
        *found,
        *(
            name
            for name, column in _indexes(connection, schema, table, columns)
            if name != _index_name(table, column)
        ),
    ]


def _indexes(
    connection: Connection, schema: str, table: str, columns: list[str]
) -> list[tuple[str, str]]:

    rows = connection.execute(
        text(
            "SELECT DISTINCT c.relname, a.attname FROM pg_depend d "
            "JOIN pg_index i ON i.indexrelid = d.objid JOIN pg_class c ON c.oid = i.indexrelid "
            "JOIN pg_attribute a ON a.attrelid = d.refobjid AND a.attnum = d.refobjsubid "
            "WHERE d.classid = 'pg_class'::regclass AND d.refclassid = 'pg_class'::regclass "
            "AND d.refobjid = to_regclass(:t) AND a.attname = ANY(:c)"
        ),
        {"t": f"{schema}.{table}", "c": columns},
    )
    return [(row[0], row[1]) for row in rows]


def _find_parent(
    connection: Connection, schema: str, stem: str, fields: pa.Schema
) -> tuple[str, list[str]] | None:

    if not connection.execute(
        text("SELECT to_regclass(:n)"), {"n": f"{schema}.__shuzi_snapshots"}
    ).scalar():
        return None
    locations = connection.execute(
        text(
            "SELECT l ->> 'table', l ->> 'partition' FROM ("
            "SELECT version_id, tables -> CAST(:stem AS TEXT) AS l "
            f"FROM {_identifier(schema)}.__shuzi_snapshots"
            ") v WHERE l IS NOT NULL ORDER BY version_id DESC"
        ),
        {"stem": stem},
    ).all()
    seen: set[str] = set()
    for table, partition in locations:
        if table in seen or _partition_state(connection, schema, partition) != "attached":
            continue
        seen.add(table)
        relax = _to_relax(_columns(connection, schema, table), fields)
        if relax is not None:
            return table, relax
    return None


def _temporary(error: DBAPIError) -> bool:

    state = getattr(error.orig, "sqlstate", None)
    return (
        state is None
        or error.connection_invalidated
        or state in {"55P03", "40P01"}
        or state.startswith(("53", "57P"))
    )


def _reusable_parent(engine: Engine, source: str, stem: str, fields: pa.Schema) -> str | None:

    schema = namespace(source)
    quoted = _identifier(schema)
    parent: str | None = None
    relax: list[str] = []
    locked = False
    try:
        with engine.begin() as connection:
            connection.execute(text(f"SET LOCAL lock_timeout = '{LOCK_TIMEOUT}'"))
            _lock(connection, source)
            found = _find_parent(connection, schema, stem, fields)
            if found is None or not found[1]:
                return found[0] if found else None
            until, reason = _retry_after.get((schema, found[0]), (0.0, ""))
            if time.monotonic() < until:
                raise SnapshotDeferredError(reason)
            parent = found[0]
            target = f"{quoted}.{_identifier(parent)}"

            connection.execute(text(f"SET LOCAL lock_timeout = '{RELAX_LOCK_TIMEOUT}'"))
            connection.execute(text(f"SET LOCAL statement_timeout = '{RELAX_LOCK_TIMEOUT}'"))
            connection.execute(text(f"LOCK TABLE {target} IN ACCESS EXCLUSIVE MODE"))
            locked = True
            connection.execute(text(f"SET LOCAL statement_timeout = '{RELAX_TIMEOUT}'"))

            again = _to_relax(_columns(connection, schema, parent), fields)
            if not again:
                return None if again is None else parent
            relax = again
            blockers = _blockers(connection, schema, parent, relax)
            if blockers:
                logger.warning(
                    "snapshot_column_not_relaxed",
                    table=parent,
                    columns=relax,
                    reason=", ".join(blockers),
                )
                return None
            indexed = {column for _, column in _indexes(connection, schema, parent, relax)}

            for column in sorted(indexed):
                name = _identifier(_index_name(parent, column))
                connection.execute(text(f"DROP INDEX IF EXISTS {quoted}.{name}"))
            changes = ", ".join(f"ALTER COLUMN {_identifier(c)} TYPE NUMERIC" for c in relax)
            connection.execute(text(f"ALTER TABLE {target} {changes}"))
    except DBAPIError as error:
        if parent is None:
            raise

        waited = not locked and getattr(error.orig, "sqlstate", None) in {"55P03", "57014"}
        if waited or _temporary(error):
            reason = (
                "DECIMAL 的精度变了，要改列类型，但有查询正在读这张表，稍后自动重试"
                if waited
                else "DECIMAL 的精度变了，改列类型时查询库临时出错，稍后自动重试"
            )
            _retry_after[(schema, parent)] = (time.monotonic() + RELAX_RETRY_SECONDS, reason)
            raise SnapshotDeferredError(reason) from error
        logger.warning(
            "snapshot_column_not_relaxed", table=parent, columns=relax, reason=str(error.orig)
        )
        return None
    _retry_after.pop((schema, parent), None)

    with engine.begin() as connection:
        connection.execute(text(f"SET LOCAL lock_timeout = '{LOCK_TIMEOUT}'"))
        connection.execute(text(f"ANALYZE {target}"))
    ensure_indexes(engine, [(schema, parent, column) for column in indexed])
    return parent


def waiting(source: str, version: str) -> str:

    return _waiting_versions.get((source, version), "")


def publish(
    engine: Engine,
    source: str,
    version: str,
    directory: Path,
    *,
    reader_role: str | None = "cube_reader",
) -> dict[str, Any]:
    schema = namespace(source)
    quoted = _identifier(schema)
    paths = sorted(directory.glob("*.parquet"))
    existing = published_tables(engine, source, version)
    if existing is not None:
        _waiting_versions.pop((source, version), None)
        return existing

    try:
        reused = {
            path.stem: _reusable_parent(engine, source, path.stem, pq.read_schema(path))
            for path in paths
            if path.resolve().is_relative_to(directory.resolve())
        }
    except SnapshotDeferredError as error:
        _waiting_versions[(source, version)] = error.message
        raise
    except Exception:
        _waiting_versions.pop((source, version), None)
        raise
    _waiting_versions.pop((source, version), None)
    with engine.begin() as connection:
        connection.execute(text(f"SET LOCAL lock_timeout = '{LOCK_TIMEOUT}'"))
        _lock(connection, source)
        existing = _manifest(connection, schema, version)
        if existing is not None:
            return existing
        if not paths:
            raise InvalidQueryError("待发布的快照没有 Parquet 文件")
        connection.execute(text(f"CREATE SCHEMA IF NOT EXISTS {quoted}"))
        connection.execute(
            text(
                f"CREATE TABLE IF NOT EXISTS {quoted}.__shuzi_snapshots "
                "(snapshot_id TEXT PRIMARY KEY, version_id TEXT UNIQUE NOT NULL, "
                "tables JSONB NOT NULL)"
            )
        )
        raw = connection.connection.driver_connection
        if raw is None:
            raise InvalidQueryError("查询副本数据库连接已关闭")
        tables = {}
        for path in paths:
            if not path.resolve().is_relative_to(directory.resolve()):
                raise InvalidQueryError("快照包含目录之外的文件")
            _identifier(path.stem)
            with path.open("rb") as stream:
                checksum = hashlib.sha256()
                while block := stream.read(1024 * 1024):
                    checksum.update(block)
                snapshot = checksum.hexdigest()
                stream.seek(0)
                parquet = pq.ParquetFile(stream)
                fields = parquet.schema_arrow
                if "__shuzi_snapshot_id" in fields.names or len(set(fields.names)) != len(fields):
                    raise InvalidQueryError("快照包含保留列或重复列")

                columns = ", ".join(
                    f"{_identifier(field.name)} {postgres_type(field.type).partition('(')[0]}"
                    + (" NOT NULL" if not field.nullable else "")
                    for field in fields
                )
                if not columns:
                    raise InvalidQueryError("快照必须包含业务列")
                shape = json.dumps([path.stem, [(f.name, str(f.type), f.nullable) for f in fields]])
                parent = (
                    reused.get(path.stem) or "t_" + hashlib.sha256(shape.encode()).hexdigest()[:48]
                )
                partition = "p_" + hashlib.sha256(f"{parent}\0{snapshot}".encode()).hexdigest()[:48]
                target = f"{quoted}.{_identifier(parent)}"
                connection.execute(
                    text(
                        f"CREATE TABLE IF NOT EXISTS {target} "
                        f"(__shuzi_snapshot_id TEXT NOT NULL, {columns}) "
                        "PARTITION BY LIST (__shuzi_snapshot_id)"
                    )
                )
                state = _partition_state(connection, schema, partition)
                if state == "detached":
                    raise InvalidQueryError(f"查询副本分区 {partition} 正在下线，稍后重试发布")
                if state == "absent":
                    child = f"{quoted}.{_identifier(partition)}"
                    connection.execute(
                        text(
                            f"CREATE TABLE {child} (LIKE {target}, "
                            f"CHECK (__shuzi_snapshot_id = '{snapshot}'))"
                        )
                    )
                    with raw.cursor() as cursor, cursor.copy(f"COPY {child} FROM STDIN") as copy:
                        for batch in parquet.iter_batches(batch_size=10000):
                            arrays = [column.to_pylist() for column in batch.columns]
                            for row in zip(*arrays, strict=True):
                                copy.write_row((snapshot, *row))

                    connection.execute(
                        text(
                            f"ALTER TABLE {target} ATTACH PARTITION {child} "
                            f"FOR VALUES IN ('{snapshot}')"
                        )
                    )

                    connection.execute(text(f"ANALYZE {target}"))
                if reader_role:
                    connection.execute(
                        text(f"GRANT SELECT ON {target} TO {_identifier(reader_role)}")
                    )
                tables[path.stem] = {
                    "schema": schema,
                    "table": parent,
                    "partition": partition,
                    "snapshot_id": snapshot,
                    "columns": fields.names,
                    "numeric": [
                        name
                        for name, kind, _ in _columns(connection, schema, parent)
                        if kind.startswith("numeric")
                    ],
                }
        connection.execute(
            text(
                f"INSERT INTO {quoted}.__shuzi_snapshots VALUES (:id, :v, CAST(:tables AS JSONB))"
            ),
            {
                "id": hashlib.sha256(f"{source}\0{version}".encode()).hexdigest(),
                "v": version,
                "tables": json.dumps(tables),
            },
        )
        if reader_role:
            connection.execute(
                text(f"GRANT USAGE ON SCHEMA {quoted} TO {_identifier(reader_role)}")
            )
    return tables


def drop(engine: Engine, source: str, version: str) -> None:

    schema = namespace(source)
    quoted = _identifier(schema)
    with engine.connect() as base:
        connection = base.execution_options(isolation_level="AUTOCOMMIT")
        concurrent = int(connection.execute(text("SHOW server_version_num")).scalar_one()) >= 140000
        connection.execute(text(f"SET lock_timeout = '{LOCK_TIMEOUT}'"))
        _lock(connection, source, session=True)
        try:
            tables = _manifest(connection, schema, version)
            if tables is None:
                return
            for location in tables.values():
                partition = location["partition"]
                referenced = connection.execute(
                    text(
                        f"SELECT EXISTS (SELECT 1 FROM {quoted}.__shuzi_snapshots s, "
                        "LATERAL jsonb_each(s.tables) t "
                        "WHERE t.value->>'partition' = :p AND s.version_id <> :v)"
                    ),
                    {"p": partition, "v": version},
                ).scalar()
                state = _partition_state(connection, schema, partition)
                if referenced or state == "absent":
                    continue
                child = f"{quoted}.{_identifier(partition)}"
                if state == "attached" and concurrent:
                    target = f"{quoted}.{_identifier(location['table'])}"
                    _waiting(
                        connection, f"ALTER TABLE {target} DETACH PARTITION {child} CONCURRENTLY"
                    )
                elif state == "detached":
                    pending = connection.execute(
                        text(
                            "SELECT p.relname FROM pg_inherits i "
                            "JOIN pg_class p ON p.oid = i.inhparent "
                            "WHERE i.inhrelid = to_regclass(:c)"
                        ),
                        {"c": f"{schema}.{partition}"},
                    ).scalar()
                    if pending:
                        _waiting(
                            connection,
                            f"ALTER TABLE {quoted}.{_identifier(pending)} "
                            f"DETACH PARTITION {child} FINALIZE",
                        )

                connection.execute(text(f"DROP TABLE {child}"))
            connection.execute(
                text(f"DELETE FROM {quoted}.__shuzi_snapshots WHERE version_id=:v"), {"v": version}
            )
        finally:
            connection.execute(
                text("SELECT pg_advisory_unlock(hashtextextended(:key, 0))"), {"key": schema}
            )
            connection.execute(text("RESET lock_timeout"))


def ensure_indexes(engine: Engine, columns: Iterable[tuple[str, str, str]]) -> list[str]:

    created = []
    for schema, table, column in sorted(set(columns)):
        name = _index_name(table, column)
        with engine.begin() as connection:
            exists = connection.execute(
                text(
                    "SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE "
                    "table_schema = :s AND table_name = :t AND column_name = :c)"
                ),
                {"s": schema, "t": table, "c": column},
            ).scalar()
            if (
                not exists
                or connection.execute(
                    text("SELECT to_regclass(:name)"), {"name": f"{schema}.{name}"}
                ).scalar()
            ):
                continue
            connection.execute(
                text(
                    f"CREATE INDEX IF NOT EXISTS {_identifier(name)} ON "
                    f"{_identifier(schema)}.{_identifier(table)} ({_identifier(column)})"
                )
            )
            created.append(f"{schema}.{table}.{column}")
    return created
