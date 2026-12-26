from collections.abc import Callable, Collection, Iterator, Mapping
from functools import partial
from pathlib import Path
from typing import Any

import duckdb
import pyarrow as pa
from sqlalchemy.orm import Session
from sqlglot import exp
from sqlglot.errors import SqlglotError
from sqlglot.optimizer.scope import Scope, traverse_scope

from contracts.dataset import DatasetColumn
from contracts.dataset_collection import (
    NO_UPLOAD,
    DatasetCollectionDraft,
    DatasetTableEntry,
    PythonSource,
    SqlInput,
    SqlSource,
    TableAssetSource,
    UploadSource,
)
from contracts.errors import AppError, InvalidRequestError
from contracts.sql import ExternalSource
from core.logging import get_logger
from core.sql_gate import assert_single_select, parse_single_select, qualify_select
from db.models import CollectionUpload
from modules.data_platform import connection as db_engine
from modules.data_platform import external_sql, repository
from modules.data_platform.entry_sources import (
    SourceError,
    _check_upload_reachable,
    load_source,
    table_asset_path,
)
from modules.data_platform.external_sql import DIRECT_ALIAS, ExternalTable
from modules.data_platform.mapping import duckdb_type
from modules.data_platform.prep import apply_steps, normalize_sql_columns, result_columns


def direct_source(
    source: SqlSource, kind: str = "duckdb", default_schema: str = ""
) -> ExternalSource | None:

    context = source.query_context
    if context is not None:
        if source.inputs or source.connection_ids != {context.connection_id}:
            raise InvalidRequestError("显式来源查询只能绑定所选连接的外部表")
        sql = qualify_select(source.sql, kind, context.schema_name or default_schema)

        for scope in traverse_scope(parse_single_select(sql, kind)):
            for _, target in scope.selected_sources.values():
                if not isinstance(target, exp.Table) and not (
                    isinstance(target, Scope) and isinstance(target.expression, exp.Query)
                ):
                    raise InvalidRequestError("这段 SQL 用了 LATERAL 或表函数，不能在数据集里执行")
        return ExternalSource.model_construct(
            alias=DIRECT_ALIAS, connection_id=context.connection_id, sql=sql
        )
    if source.inputs or not source.externals:
        return None
    connections = {item.connection_id for item in source.externals}
    if len(connections) != 1:
        return None

    try:
        bound: set[tuple[str, ...]] = set()
        for item in source.externals:
            fetch = parse_single_select(item.sql, kind)
            if not isinstance(fetch, exp.Select) or len(fetch.expressions) != 1:
                return None
            if not isinstance(fetch.expressions[0], exp.Star):
                return None
            if any(fetch.expressions[0].args.values()):
                return None
            if any(
                value for key, value in fetch.args.items() if key not in {"expressions", "from_"}
            ):
                return None
            from_ = fetch.args.get("from_")
            table = from_.this if isinstance(from_, exp.From) else None
            if not isinstance(table, exp.Table) or table.alias:
                return None
            if any(
                value for key, value in table.args.items() if key not in {"this", "db", "catalog"}
            ):
                return None
            entity = _entity(table)
            if not entity or entity[-1].casefold() != item.alias.casefold():
                return None
            bound.add(entity)
    except (AppError, SqlglotError):
        return None

    tree = parse_single_select(source.sql, kind)
    try:
        referenced: set[tuple[str, ...]] = set()
        for scope in traverse_scope(tree):
            for _, target in scope.selected_sources.values():
                if isinstance(target, exp.Table):
                    entity = _entity(target)
                    if not entity:
                        return None
                    referenced.add(entity)
                elif not isinstance(target, Scope) or not isinstance(target.expression, exp.Query):
                    return None
        if referenced != bound:
            return None
    except SqlglotError:
        return None

    return ExternalSource.model_construct(
        alias=DIRECT_ALIAS,
        connection_id=connections.pop(),
        sql=source.sql,
        max_rows=max(item.max_rows for item in source.externals),
    )


logger = get_logger(__name__)

_COMMENT_TABLES = 8


def with_source_comments(
    session: Session, entry: DatasetTableEntry, columns: list[DatasetColumn]
) -> list[DatasetColumn]:

    return apply_comments(columns, source_comments(session, entry))


def source_comments(
    session: Session, entry: DatasetTableEntry
) -> Callable[[DatasetColumn], str] | None:

    source = entry.source
    if not isinstance(source, SqlSource) or source.query_context is None:
        return None
    context = source.query_context
    try:
        record = repository.get_connection(session, context.connection_id)
        kind = record.kind
        sql = qualify_select(
            source.sql, kind, context.schema_name or getattr(record, "default_schema", "")
        )
        tree = parse_single_select(sql, kind)
        tables: list[tuple[str, ...]] = []
        for scope in traverse_scope(tree):
            for _, target in scope.selected_sources.values():
                entity = _entity(target) if isinstance(target, exp.Table) else ()
                if entity and entity not in tables:
                    tables.append(entity)

        [(_, spec, dsn)] = external_sql._prepare(
            session,
            [
                ExternalSource.model_construct(
                    alias=DIRECT_ALIAS, connection_id=context.connection_id, sql=sql
                )
            ],
        )
        spec = spec.model_copy(update={"query_timeout": min(spec.query_timeout, 10)})
        found: dict[str, set[str]] = {}
        for entity in tables[:_COMMENT_TABLES]:
            detail = db_engine.describe(
                spec,
                dsn,
                table=entity[-1],
                schema=entity[-2] if len(entity) > 1 else "",
                sample=False,
            )
            for ref in detail.columns:
                if ref.comment.strip():
                    found.setdefault(ref.name.casefold(), set()).add(ref.comment.strip())
    except Exception as exc:  # noqa: BLE001
        logger.info("source_comments_skipped", table=entry.id, reason=str(exc)[:200])
        return None
    renamed = _renamed(tree)

    def comment(column: DatasetColumn) -> str:
        for name in (column.column, column.label):
            original = renamed.get(name.casefold(), name.casefold())
            candidates = found.get(original, set())
            if len(candidates) == 1:
                return next(iter(candidates))[:500]
        return ""

    return comment


def apply_comments(
    columns: list[DatasetColumn], comment: Callable[[DatasetColumn], str] | None
) -> list[DatasetColumn]:

    if comment is None:
        return columns
    return [
        column if column.description else column.model_copy(update={"description": comment(column)})
        for column in columns
    ]


def _renamed(tree: exp.Query) -> dict[str, str]:

    if not isinstance(tree, exp.Select):
        return {}
    return {
        projection.alias.casefold(): projection.this.name.casefold()
        for projection in tree.expressions
        if isinstance(projection, exp.Alias) and isinstance(projection.this, exp.Column)
    }


def _entity(table: exp.Table) -> tuple[str, ...]:
    if not all(isinstance(part, exp.Identifier) for part in table.parts):
        return ()
    return tuple(part.name for part in table.parts)


def input_entries(
    entry: DatasetTableEntry,
    draft: DatasetCollectionDraft | None,
    *,
    built: Collection[str] = (),
) -> list[DatasetTableEntry]:
    by_id = {table.id: table for table in draft.tables} if draft else {entry.id: entry}
    result: list[DatasetTableEntry] = []
    done: set[str] = set()

    def visit(table: DatasetTableEntry, path: set[str]) -> None:
        if table.id in path:
            raise SourceError("SQL 表依赖存在循环")
        if table.id in done:
            return

        if isinstance(table.source, (SqlSource, PythonSource)) and table.id not in built:
            for item in table.source.inputs:
                if not item.table_id:
                    continue
                dependency = by_id.get(item.table_id)
                if dependency is None:
                    raise SourceError(f"SQL 输入表不存在: {item.table_id}")
                visit(dependency, path | {table.id})
        done.add(table.id)
        result.append(table)

    visit(entry, set())
    return result


def authorized_paths(
    session: Session,
    entries: list[DatasetTableEntry],
    reachable: set[str] | None,
    collection_id: str | None,
    *,
    built: Mapping[str, Path | list[Path]] | None = None,
) -> list[Path]:

    paths = []
    for table in entries:
        if built and table.id in built:
            stored = built[table.id]
            paths.extend(stored if isinstance(stored, list) else [stored])
            continue
        if isinstance(table.source, TableAssetSource):
            paths.append(table_asset_path(session, table.source, reachable, collection_id))
        elif isinstance(table.source, UploadSource):
            if table.source.upload_id == NO_UPLOAD:
                raise SourceError(f"表 {table.name or table.id} 还没有上传文件，请先上传文件")
            upload = session.get(CollectionUpload, table.source.upload_id)
            if upload is None:
                raise SourceError("上传文件不存在或不可访问")
            _check_upload_reachable(session, upload, reachable)
        elif isinstance(table.source, (SqlSource, PythonSource)):
            for item in table.source.inputs:
                if item.table_asset_id:
                    paths.append(
                        table_asset_path(
                            session,
                            TableAssetSource(table_asset_id=item.table_asset_id),
                            reachable,
                            collection_id,
                        )
                    )
            if isinstance(table.source, SqlSource):
                for connection_id in table.source.connection_ids:
                    _check_connection_usable(session, connection_id)
    return paths


def external_paths(externals: Mapping[str, list[ExternalTable]]) -> list[Path]:

    return [p for tables in externals.values() for t in tables for p in t.paths]


def _check_connection_usable(session: Session, connection_id: str) -> None:

    try:
        record = repository.get_connection(session, connection_id)
    except AppError as exc:
        raise SourceError(f"数据源不存在或不可访问: {connection_id}") from exc
    if not record.enabled:
        raise SourceError(f"数据源不存在或不可访问: {connection_id}")


def fetch_externals(
    session: Session,
    entries: list[DatasetTableEntry],
    *,
    data_root: Path,
    spill_dir: Path | None = None,
    should_stop: Callable[[], bool] | None = None,
    built: Collection[str] = (),
    deadline: float | None = None,
    first_batch_rows: int | None = None,
    batch_rows: int = external_sql.db_engine.STREAM_BATCH_ROWS,
    on_external_batch: Callable[[DatasetTableEntry, ExternalSource, pa.Table, dict[str, str]], None]
    | None = None,
    final_result_only: bool = False,
    schema_only: bool = False,
) -> dict[str, list[ExternalTable]]:

    fetched: dict[str, list[ExternalTable]] = {}

    if any(isinstance(t.source, PythonSource) for t in entries):
        schema_only = False
    for table in entries:
        if table.id in built:
            continue
        if isinstance(table.source, SqlSource) and table.source.connection_ids:
            connections = table.source.connection_ids
            direct = None
            if not table.source.inputs and len(connections) == 1:
                record = repository.get_connection(session, next(iter(connections)))
                direct = direct_source(
                    table.source,
                    kind=record.kind,
                    default_schema=getattr(record, "default_schema", ""),
                )
            fetched[table.id] = external_sql.resolve(
                session,
                [direct] if direct else table.source.externals,
                data_root=data_root,
                spill_dir=spill_dir / table.id if spill_dir is not None else None,
                should_stop=should_stop,
                deadline=deadline,
                first_batch_rows=first_batch_rows,
                batch_rows=batch_rows,
                on_batch=partial(on_external_batch, table)
                if on_external_batch is not None
                else None,
                stream_only=(
                    final_result_only
                    and table is entries[-1]
                    and direct is not None
                    and not table.prep_steps
                    and on_external_batch is not None
                ),
                wide=table.source.wide_decimals if direct is not None else None,
                schema_only=schema_only,
            )
    return fetched


def register_inputs(
    conn: duckdb.DuckDBPyConnection,
    session: Session,
    entries: list[DatasetTableEntry],
    reachable: set[str] | None,
    collection_id: str | None,
    externals: dict[str, list[ExternalTable]] | None = None,
    *,
    built: Mapping[str, Path | list[Path]] | None = None,
    column_labels: dict[str, str] | None = None,
) -> str:
    prepared: dict[str, str] = {}
    assets: dict[str, str] = {}

    def bind_input(item: SqlInput) -> str:

        if item.table_id:
            return prepared[item.table_id]
        target = assets.get(item.table_asset_id, "")
        if not target:
            target = f"__shuzi_asset_{len(assets)}"
            load_source(
                conn,
                session,
                source=TableAssetSource(table_asset_id=item.table_asset_id),
                view=target,
                limit=None,
                reachable_space_ids=reachable,
                collection_id=collection_id,
            )
            assets[item.table_asset_id] = target
        return target

    for index, entry in enumerate(entries):
        view = f"__shuzi_{index}_src"
        if built and entry.id in built:
            stored = built[entry.id]
            files = ", ".join(
                "'" + str(p).replace("'", "''") + "'"
                for p in (stored if isinstance(stored, list) else [stored])
            )
            conn.execute(
                f"CREATE TEMP VIEW {view} AS "
                f"SELECT * FROM read_parquet([{files}], union_by_name = true)"
            )
            prepared[entry.id] = (
                _as_built(conn, view, f"__shuzi_{index}_as_built")
                if isinstance(stored, list) and entry.storage_mode == "materialized"
                else view
            )
            continue
        live_sources = (externals or {}).get(entry.id, [])
        labels: dict[str, str] = {}
        if (
            isinstance(entry.source, SqlSource)
            and len(live_sources) == 1
            and live_sources[0].alias == DIRECT_ALIAS
        ):
            [live] = live_sources

            alias = f"__shuzi_{index}_direct"
            _register_live(conn, alias, live)
            conn.execute(f'CREATE TEMP VIEW {view} AS SELECT * FROM "{alias}"')
            labels = live.column_labels
        elif isinstance(entry.source, PythonSource):
            inputs = {item.alias: _rows(conn, bind_input(item)) for item in entry.source.inputs}
            _python_table(conn, session, entry, inputs, view)
        elif isinstance(entry.source, SqlSource):
            assert_single_select(entry.source.sql)
            for item in entry.source.inputs:
                target = bind_input(item)
                conn.execute(
                    f'CREATE OR REPLACE TEMP VIEW "{item.alias}" AS SELECT * FROM {target}'
                )
                if item.table_asset_id:
                    register_legacy_alias(conn, item.alias, target)
            for live in (externals or {}).get(entry.id, []):
                _register_live(conn, live.alias, live)

            conn.execute(f"CREATE TEMP TABLE {view} AS " + entry.source.sql)
        else:
            load_source(
                conn,
                session,
                source=entry.source,
                view=view,
                limit=None,
                reachable_space_ids=reachable,
                collection_id=collection_id,
            )
        if isinstance(entry.source, SqlSource):
            view, labels = normalize_sql_columns(conn, view, column_labels=labels)
        if index == len(entries) - 1:
            if column_labels is not None:
                column_labels.update(labels)
            return view
        prepared[entry.id] = apply_steps(
            conn,
            source_view=view,
            steps=entry.prep_steps,
            prefix=f"__shuzi_{index}_prep_",
            column_labels=labels,
        )
        if entry.storage_mode == "materialized":
            prepared[entry.id] = _as_built(conn, prepared[entry.id], f"__shuzi_{index}_as_built")
    raise SourceError("没有可执行的表")


def _rows(conn: duckdb.DuckDBPyConnection, view: str) -> Iterator[dict[str, Any]]:

    cursor = conn.execute(f"SELECT * FROM {view}")
    names = [d[0] for d in cursor.description or []]
    while batch := cursor.fetchmany(10_000):
        for row in batch:
            yield dict(zip(names, row, strict=True))


def _python_table(
    conn: duckdb.DuckDBPyConnection,
    session: Session | None,
    entry: DatasetTableEntry,
    inputs: dict[str, Iterator[dict[str, Any]]],
    view: str,
) -> None:

    assert isinstance(entry.source, PythonSource)
    run = session.info.get("run_python") if session is not None else None
    if not callable(run):
        raise SourceError("Python 表只能在构建或预览作业里运行")
    rows = run(entry.source.code, inputs, entry.source.timeout_seconds, entry.source.memory_mb)
    if rows:
        table = pa.Table.from_pylist(rows)
        conn.register("__shuzi_python_rows", table)
        try:
            conn.execute(f"CREATE TEMP TABLE {view} AS SELECT * FROM __shuzi_python_rows")
        finally:
            conn.unregister("__shuzi_python_rows")
        return
    if not entry.columns:
        raise SourceError(f"Python 表「{entry.name}」没有产出行，也没有声明列，推断不出结构")

    columns = ", ".join(f'CAST(NULL AS {duckdb_type(c)}) AS "{c.column}"' for c in entry.columns)
    conn.execute(f"CREATE TEMP TABLE {view} AS SELECT {columns} WHERE false")


LEGACY_SCHEMA = "valuation"


def register_legacy_alias(conn: duckdb.DuckDBPyConnection, name: str, target: str) -> None:

    conn.execute(f'CREATE SCHEMA IF NOT EXISTS "{LEGACY_SCHEMA}"')
    quoted = '"' + name.replace('"', '""') + '"'
    conn.execute(f'CREATE OR REPLACE VIEW "{LEGACY_SCHEMA}".{quoted} AS SELECT * FROM {target}')


def _register_live(conn: duckdb.DuckDBPyConnection, alias: str, live: ExternalTable) -> None:

    if live.paths:
        files = ", ".join("'" + str(p).replace("'", "''") + "'" for p in live.paths)
        conn.execute(
            f'CREATE OR REPLACE TEMP VIEW "{alias}" AS '
            f"SELECT * FROM read_parquet([{files}], union_by_name = true)"
        )
    else:
        conn.register(alias, live.table)


def _as_built(conn: duckdb.DuckDBPyConnection, view: str, name: str) -> str:

    select = ", ".join(
        f'CAST("{c.column}" AS {duckdb_type(c)}) AS "{c.column}"'
        for c in result_columns(conn, view)
    )
    conn.execute(f"CREATE TEMP VIEW {name} AS SELECT {select} FROM {view}")
    return name
