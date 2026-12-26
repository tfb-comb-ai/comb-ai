from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import duckdb

from contracts.dataset import DatasetSpec
from contracts.errors import ErrorCode, InvalidRequestError
from modules.data_platform.mapping import RowMapper
from modules.data_platform.merge import NO_KEY_INCREMENTAL, dedup_view_sql, previous_column_sql


@dataclass
class ChangedRow:
    before: dict[str, Any]
    after: dict[str, Any]
    changed_keys: list[str] = field(default_factory=list)


@dataclass
class DiffResult:
    added: int = 0
    changed: int = 0
    removed: int = 0
    added_rows: list[dict[str, Any]] = field(default_factory=list)
    changed_rows: list[ChangedRow] = field(default_factory=list)
    removed_rows: list[dict[str, Any]] = field(default_factory=list)

    duplicate_keys: int = 0

    conflicting_keys: int = 0

    truncated: bool = False


def diff_against_version(
    *,
    spec: DatasetSpec,
    rows: list[dict[str, Any]],
    previous_parquet: Path | None,
    mode: str,
    sample_limit: int = 200,
) -> DiffResult:

    delta = RowMapper(spec.columns).to_arrow(rows)
    columns = delta.column_names
    column_list = ", ".join(f'"{name}"' for name in columns)
    primary_key = spec.primary_key
    if not primary_key:
        return _diff_without_key(
            delta, column_list, previous_parquet, mode=mode, sample_limit=sample_limit
        )
    value_columns = [c for c in columns if c not in primary_key]

    conn = duckdb.connect()
    try:
        conn.register("delta_raw", delta)
        view = dedup_view_sql(source="delta_raw", column_list=column_list, primary_key=primary_key)
        conn.execute(f"CREATE TEMP VIEW delta AS {view}")

        total = _scalar(conn, "SELECT count(*) FROM delta_raw")
        deduped = _scalar(conn, "SELECT count(*) FROM delta")
        pk_list = ", ".join(f'"{name}"' for name in primary_key)

        conflicting = _scalar(
            conn,
            f"SELECT count(*) FROM (SELECT {pk_list} FROM "
            f"(SELECT DISTINCT {column_list} FROM delta_raw) "
            f"GROUP BY {pk_list} HAVING count(*) > 1)",
        )
        result = DiffResult(duplicate_keys=total - deduped, conflicting_keys=conflicting)

        if previous_parquet is None or not previous_parquet.is_file():
            result.added = deduped
            result.added_rows = _rows(conn, f"SELECT {column_list} FROM delta LIMIT {sample_limit}")
            result.truncated = result.added > len(result.added_rows)
            return result

        escaped = str(previous_parquet).replace("'", "''")
        types = {r[0]: r[1] for r in conn.execute("DESCRIBE delta").fetchall()}
        projection = ", ".join(previous_column_sql(name, types[name]) for name in columns)
        conn.execute(f"CREATE TEMP VIEW prev AS SELECT {projection} FROM read_parquet('{escaped}')")
        join_on = " AND ".join(
            f'prev."{name}" IS NOT DISTINCT FROM delta."{name}"' for name in primary_key
        )

        result.added = _scalar(
            conn,
            f"SELECT count(*) FROM delta WHERE NOT EXISTS (SELECT 1 FROM prev WHERE {join_on})",
        )
        result.added_rows = _rows(
            conn,
            f"SELECT {column_list} FROM delta WHERE NOT EXISTS "
            f"(SELECT 1 FROM prev WHERE {join_on}) LIMIT {sample_limit}",
        )

        if mode == "full":
            result.removed = _scalar(
                conn,
                f"SELECT count(*) FROM prev WHERE NOT EXISTS (SELECT 1 FROM delta WHERE {join_on})",
            )
            result.removed_rows = _rows(
                conn,
                f"SELECT {column_list} FROM prev WHERE NOT EXISTS "
                f"(SELECT 1 FROM delta WHERE {join_on}) LIMIT {sample_limit}",
            )

        if value_columns:
            differs = " OR ".join(f'prev."{c}" IS DISTINCT FROM delta."{c}"' for c in value_columns)
            result.changed = _scalar(
                conn, f"SELECT count(*) FROM prev JOIN delta ON {join_on} WHERE {differs}"
            )
            before_cols = ", ".join(f'prev."{c}" AS "before_{c}"' for c in columns)
            after_cols = ", ".join(f'delta."{c}" AS "after_{c}"' for c in columns)
            changed_flags = ", ".join(
                f'(prev."{c}" IS DISTINCT FROM delta."{c}") AS "flag_{c}"' for c in value_columns
            )
            paired = _rows(
                conn,
                f"SELECT {before_cols}, {after_cols}, {changed_flags} "
                f"FROM prev JOIN delta ON {join_on} WHERE {differs} LIMIT {sample_limit}",
            )
            result.changed_rows = [
                ChangedRow(
                    before={c: row[f"before_{c}"] for c in columns},
                    after={c: row[f"after_{c}"] for c in columns},
                    changed_keys=[c for c in value_columns if row[f"flag_{c}"]],
                )
                for row in paired
            ]

        result.truncated = (
            result.added > len(result.added_rows)
            or result.changed > len(result.changed_rows)
            or result.removed > len(result.removed_rows)
        )
        return result
    finally:
        conn.close()


def _diff_without_key(
    delta: Any, column_list: str, previous_parquet: Path | None, *, mode: str, sample_limit: int
) -> DiffResult:

    if mode == "incremental":
        raise InvalidRequestError(NO_KEY_INCREMENTAL, code=ErrorCode.INVALID_CONFIG)
    conn = duckdb.connect()
    try:
        conn.register("delta_raw", delta)
        result = DiffResult(added=_scalar(conn, "SELECT count(*) FROM delta_raw"))
        result.added_rows = _rows(conn, f"SELECT {column_list} FROM delta_raw LIMIT {sample_limit}")
        if previous_parquet is not None and previous_parquet.is_file():
            escaped = str(previous_parquet).replace("'", "''")
            result.removed = _scalar(conn, f"SELECT count(*) FROM read_parquet('{escaped}')")
        result.truncated = result.added > len(result.added_rows)
        return result
    finally:
        conn.close()


def _scalar(conn: duckdb.DuckDBPyConnection, sql: str) -> int:
    row = conn.execute(sql).fetchone()
    return int(row[0]) if row else 0


def _rows(conn: duckdb.DuckDBPyConnection, sql: str) -> list[dict[str, Any]]:
    cursor = conn.execute(sql)
    names = [c[0] for c in cursor.description or []]
    return [dict(zip(names, row, strict=True)) for row in cursor.fetchall()]
