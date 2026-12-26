from __future__ import annotations

from decimal import Decimal
from pathlib import Path
from typing import Any

from contracts.errors import InvalidRequestError
from contracts.query import Column, QueryResult

_TYPES: dict[str, str] = {
    "BOOLEAN": "boolean",
    "TINYINT": "integer",
    "SMALLINT": "integer",
    "INTEGER": "integer",
    "BIGINT": "integer",
    "HUGEINT": "integer",
    "FLOAT": "float",
    "DOUBLE": "float",
    "DATE": "date",
    "TIMESTAMP": "timestamp",
    "TIMESTAMP WITH TIME ZONE": "timestamp",
    "TIME": "time",
}


def _encode(value: Any) -> Any:

    if isinstance(value, Decimal):
        return str(value)
    return value


def _logical_type(duck_type: str) -> str:
    name = duck_type.upper()
    if name.startswith("DECIMAL"):
        return "decimal"
    return _TYPES.get(name, "string")


def read_parquet_page(parquet: Path, *, limit: int, offset: int, version: str) -> QueryResult:

    import time

    import duckdb

    if not parquet.is_file():
        raise InvalidRequestError(f"这张表的当前版本没有落地文件：{parquet.name}")

    started = time.monotonic()
    connection = duckdb.connect()
    try:
        cursor = connection.execute(
            "SELECT * FROM read_parquet(?) OFFSET ? LIMIT ?",
            [str(parquet), offset, limit + 1],
        )
        description = cursor.description or []
        fetched = cursor.fetchall()
    finally:
        connection.close()

    if len(fetched) > limit:
        raise InvalidRequestError(
            f"这张表超过 {limit} 行，超出探索范围。请先在数据工厂里筛选或聚合"
            "后再来分析；这里不做截断——截一半的图表是错数，而且看不出来。"
        )

    columns = [
        Column(name=str(item[0]), label=str(item[0]), type=_logical_type(str(item[1])))
        for item in description
    ]
    return QueryResult(
        columns=columns,
        rows=[[_encode(value) for value in row] for row in fetched],
        next_cursor=None,
        version=version,
        execution_time_ms=int((time.monotonic() - started) * 1000),
    )
