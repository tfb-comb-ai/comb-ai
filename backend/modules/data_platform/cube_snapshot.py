from __future__ import annotations

import re
from pathlib import Path
from typing import Any

import pyarrow as pa
from sqlalchemy import Engine

from contracts.errors import InvalidQueryError


def snapshot_sql(source: str, version: str, table: str, tables: dict[str, Any]) -> str:

    location = tables.get(table)
    if not isinstance(location, dict):
        raise InvalidQueryError(f"查询副本清单缺少表: {table}")
    snapshot = location.get("snapshot_id", "")
    columns = location.get("columns")
    if (
        not isinstance(snapshot, str)
        or not re.fullmatch(r"[a-f0-9]{64}", snapshot)
        or not isinstance(columns, list)
        or not columns
    ):
        raise InvalidQueryError("查询副本清单不合法")
    projection = ", ".join(_identifier(column) for column in columns)
    return (
        f"SELECT {projection} FROM {_identifier(location.get('schema'))}."
        f"{_identifier(location.get('table'))} "
        f"WHERE __shuzi_snapshot_id = '{snapshot}'"
    )


def runtime_snapshot_sql(location: dict[str, Any], cube_name: str, *, legacy: bool = False) -> str:

    columns = location.get("columns")
    snapshot = location.get("snapshot_id")
    if (
        not isinstance(columns, list)
        or not columns
        or not isinstance(snapshot, str)
        or not re.fullmatch(r"[a-f0-9]{64}", snapshot)
        or not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", cube_name)
    ):
        raise InvalidQueryError("运行期快照绑定不合法")
    projection = ", ".join([_identifier("__shuzi_snapshot_id"), *map(_identifier, columns)])
    predicate = (
        f"{{FILTER_PARAMS.{cube_name}.__shuzi_snapshot_id.filter('__shuzi_snapshot_id')}}"
        if legacy
        else f"{{SECURITY_CONTEXT.snapshots.{cube_name}.requiredFilter('__shuzi_snapshot_id')}}"
    )
    return (
        f"SELECT {projection} FROM {_identifier(location.get('schema'))}."
        f"{_identifier(location.get('table'))} WHERE {predicate}"
    )


def uses_filter_binding(cube: dict[str, Any]) -> bool:

    marker = f"{{FILTER_PARAMS.{cube.get('name')}.__shuzi_snapshot_id.filter("
    return marker in str(cube.get("sql") or "")


def publish_query_snapshot(
    engine: Engine,
    source: str,
    version: str,
    directory: Path,
    *,
    reader_role: str | None = "cube_reader",
) -> dict[str, Any]:

    from modules.data_platform import analytical_snapshot

    existing = analytical_snapshot.published_tables(engine, source, version)
    if existing is not None:
        return existing
    return analytical_snapshot.publish(engine, source, version, directory, reader_role=reader_role)


def _identifier(value: Any) -> str:
    if (
        not isinstance(value, str)
        or not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", value)
        or len(value) > 63
    ):
        raise InvalidQueryError(f"PostgreSQL 快照标识符不合法或超过 63 字节: {value}")
    return '"' + value + '"'


def postgres_type(kind: Any) -> str:
    if pa.types.is_decimal(kind):
        return f"NUMERIC({kind.precision},{kind.scale})"
    if pa.types.is_integer(kind):
        return "NUMERIC(20,0)" if pa.types.is_uint64(kind) else "BIGINT"
    if pa.types.is_string(kind) or pa.types.is_large_string(kind):
        return "TEXT"
    if pa.types.is_boolean(kind):
        return "BOOLEAN"
    if pa.types.is_date(kind):
        return "DATE"
    if pa.types.is_timestamp(kind):
        return "TIMESTAMPTZ" if kind.tz else "TIMESTAMP"
    if pa.types.is_floating(kind):
        return "DOUBLE PRECISION"
    raise InvalidQueryError(f"查询副本不支持此物理类型: {kind}")


def drop_snapshot(engine: Engine, source: str, version: str) -> None:

    from modules.data_platform import analytical_snapshot

    analytical_snapshot.drop(engine, source, version)
