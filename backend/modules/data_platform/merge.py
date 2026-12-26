from __future__ import annotations

from pathlib import Path

import duckdb
import pyarrow as pa
import pyarrow.parquet as pq

from contracts.errors import ErrorCode, InvalidRequestError

NO_KEY_INCREMENTAL = "这张表没有主键，只能整表覆盖；要增量更新先给它设主键"


def dedup_view_sql(
    *,
    source: str,
    column_list: str,
    primary_key: list[str],
    updated_at_column: str | None = None,
) -> str:

    order_expr = f'"{updated_at_column}" DESC' if updated_at_column else "_seq DESC"
    partition_expr = ", ".join(f'"{name}"' for name in primary_key)
    return f"""
        SELECT {column_list} FROM (
            SELECT *, ROW_NUMBER() OVER (
                PARTITION BY {partition_expr} ORDER BY {order_expr}
            ) AS _rn
            FROM (SELECT *, ROW_NUMBER() OVER () AS _seq FROM {source})
        ) WHERE _rn = 1
    """


def previous_column_sql(name: str, target_type: str) -> str:

    quoted = f'"{name}"'

    return f"CAST({quoted} AS VARCHAR) AS {quoted}" if target_type == "VARCHAR" else quoted


def merge_into_new_version(
    *,
    delta: pa.Table | Path,
    previous_parquet: Path | None,
    output_parquet: Path,
    primary_key: list[str],
    updated_at_column: str | None = None,
    allowed_missing_columns: set[str] | None = None,
) -> int:

    if not primary_key and previous_parquet is not None:
        raise InvalidRequestError(NO_KEY_INCREMENTAL, code=ErrorCode.INVALID_CONFIG)

    columns = pq.read_schema(delta).names if isinstance(delta, Path) else delta.column_names
    missing = [column for column in primary_key if column not in columns]
    if missing:
        raise InvalidRequestError(f"增量数据缺少主键列: {missing}", code=ErrorCode.INVALID_CONFIG)

    output_parquet.parent.mkdir(parents=True, exist_ok=True)
    column_list = ", ".join(f'"{name}"' for name in columns)

    conn = duckdb.connect()
    try:
        if isinstance(delta, Path):
            conn.execute(
                f"CREATE TEMP VIEW delta_raw AS SELECT * FROM read_parquet('{_escape(delta)}')"
            )
        else:
            conn.register("delta_raw", delta)

        if primary_key:
            deduped = dedup_view_sql(
                source="delta_raw",
                column_list=column_list,
                primary_key=primary_key,
                updated_at_column=updated_at_column,
            )
        else:
            deduped = f"SELECT {column_list} FROM delta_raw"
        conn.execute(f"CREATE TEMP VIEW delta AS {deduped}")

        if previous_parquet is not None and previous_parquet.is_file():
            missing_columns = _assert_schema_compatible(
                conn, previous_parquet, columns, allowed_missing_columns
            )
            types = {r[0]: r[1] for r in conn.execute("DESCRIBE delta").fetchall()}
            previous_projection = ", ".join(
                f'CAST(NULL AS {types[name]}) AS "{name}"'
                if name in missing_columns
                else previous_column_sql(name, types[name])
                for name in columns
            )
            previous_source = (
                f"(SELECT {previous_projection} FROM read_parquet('{_escape(previous_parquet)}'))"
            )
            join_condition = " AND ".join(
                f'prev."{name}" IS NOT DISTINCT FROM delta."{name}"' for name in primary_key
            )

            query = f"""
                SELECT {column_list} FROM delta
                UNION ALL
                SELECT {column_list} FROM {previous_source} AS prev
                WHERE NOT EXISTS (SELECT 1 FROM delta WHERE {join_condition})
            """
        else:
            query = f"SELECT {column_list} FROM delta"

        conn.execute(
            f"COPY ({query}) TO '{_escape(output_parquet)}' (FORMAT PARQUET, COMPRESSION ZSTD)"
        )
        result = conn.execute(
            f"SELECT count(*) FROM read_parquet('{_escape(output_parquet)}')"
        ).fetchone()
        return int(result[0]) if result else 0
    finally:
        conn.close()


def _assert_schema_compatible(
    conn: duckdb.DuckDBPyConnection,
    previous_parquet: Path,
    columns: list[str],
    allowed_missing: set[str] | None = None,
) -> set[str]:

    source = _escape(previous_parquet)
    rows = conn.execute(
        f"SELECT column_name FROM (DESCRIBE SELECT * FROM read_parquet('{source}'))"
    ).fetchall()
    previous_columns = {row[0] for row in rows}
    missing = [name for name in columns if name not in previous_columns]
    if set(missing) - (allowed_missing or set()):
        raise InvalidRequestError(
            f"上一版本缺少列 {missing}，字段映射变更后需要做一次全量重建",
            code=ErrorCode.SCHEMA_MISMATCH,
        )

    return set(missing)


def key_problems(parquet: Path, primary_key: list[str]) -> tuple[int, int]:

    present = set(pq.read_schema(parquet).names)
    if any(name not in present for name in primary_key):
        return pq.read_metadata(parquet).num_rows, 0
    quoted = ['"' + name.replace('"', '""') + '"' for name in primary_key]
    columns = ", ".join(quoted)
    filled = " AND ".join(f"{name} IS NOT NULL" for name in quoted)
    source = f"read_parquet('{_escape(parquet)}')"
    with duckdb.connect() as conn:
        row = conn.execute(
            f"""
            SELECT count(*) FILTER (WHERE NOT ({filled})),
                   count(*) FILTER (WHERE {filled})
                   - (SELECT count(*) FROM (SELECT DISTINCT {columns} FROM {source} WHERE {filled}))
            FROM {source}
            """
        ).fetchone()
    assert row is not None
    return int(row[0]), int(row[1])


def _escape(path: Path) -> str:

    return str(path).replace("'", "''")
