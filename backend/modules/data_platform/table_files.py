from __future__ import annotations

import re
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any

import duckdb

from contracts.errors import InvalidQueryError
from contracts.query import QueryJoinWhere
from core.duckdb_sandbox import QueryTimeoutError, interrupt_after, sandboxed

MAX_ROWS = 200_000
_MEMORY = "512MB"
_THREADS = 2


_TYPES: dict[str, str] = {
    "BOOLEAN": "boolean",
    "TINYINT": "integer",
    "SMALLINT": "integer",
    "INTEGER": "integer",
    "BIGINT": "integer",
    "HUGEINT": "integer",
    "UTINYINT": "integer",
    "USMALLINT": "integer",
    "UINTEGER": "integer",
    "UBIGINT": "integer",
    "FLOAT": "float",
    "DOUBLE": "float",
    "DATE": "date",
    "TIMESTAMP": "timestamp",
    "TIMESTAMP WITH TIME ZONE": "timestamp",
    "TIMESTAMP_NS": "timestamp",
    "TIMESTAMP_MS": "timestamp",
    "TIMESTAMP_S": "timestamp",
}
NUMERIC = frozenset({"integer", "decimal", "float"})
TEMPORAL = frozenset({"date", "timestamp"})


@dataclass(frozen=True)
class TableColumn:
    name: str
    label: str = ""
    type: str = ""


@dataclass(frozen=True)
class TableFile:
    table_id: str
    name: str
    version_id: str
    data_root: Path
    path: Path
    columns: tuple[TableColumn, ...] = ()


@dataclass(frozen=True)
class PhysicalColumn:
    name: str
    label: str
    kind: str


def logical_type(duck_type: str) -> str:
    name = duck_type.upper()
    if name.startswith("DECIMAL"):
        return "decimal"
    return _TYPES.get(name, "string")


def quote(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


class Reader:
    def __init__(self, connection: duckdb.DuckDBPyConnection, file: TableFile) -> None:
        self._connection = connection
        self._file = file
        self._source = str(file.path.resolve())
        self._columns: list[PhysicalColumn] | None = None
        self._raw: dict[str, str] = {}

    def columns(self) -> list[PhysicalColumn]:

        if self._columns is None:
            described = self._connection.execute(
                "DESCRIBE SELECT * FROM read_parquet(?)", [self._source]
            ).fetchall()
            self._raw = {str(row[0]): str(row[1]) for row in described}
            physical = {name: logical_type(raw) for name, raw in self._raw.items()}
            configured = [c for c in self._file.columns if c.name in physical]
            if configured:
                self._columns = [
                    PhysicalColumn(c.name, c.label or c.name, physical[c.name]) for c in configured
                ]
            else:
                self._columns = [PhysicalColumn(n, n, k) for n, k in physical.items()]
        return self._columns

    def column(self, name: str) -> PhysicalColumn:
        found = next((c for c in self.columns() if c.name == name), None)
        if found is None:
            raise InvalidQueryError(
                f"数据表 {self._file.table_id} 没有列 {name}；"
                f"有这些列：{describe_names(self.columns())}"
            )
        return found

    def rows(self, names: list[str], where: list[QueryJoinWhere]) -> list[tuple[Any, ...]]:

        selected = [self.column(n) for n in names]
        conditions: list[str] = []
        params: list[Any] = [self._source]
        for item in where:
            sql, values = _condition(self.column(item.column), item)
            conditions.append(sql)
            params.extend(values)
        statement = (
            f"SELECT {', '.join(quote(c.name) for c in selected)} FROM read_parquet(?)"
            + (f" WHERE {' AND '.join(conditions)}" if conditions else "")
            + f" LIMIT {MAX_ROWS + 1}"
        )
        fetched = self._connection.execute(statement, params).fetchall()
        if len(fetched) > MAX_ROWS:
            raise InvalidQueryError(
                f"数据表 {self._file.table_id} 筛选后超过 {MAX_ROWS} 行，"
                "不能关联：加 where 缩小范围"
            )
        return fetched

    def profile(self, sample: int = 5) -> tuple[int, list[dict[str, Any]]]:

        columns = self.columns()
        parts = ["count(*)"]
        for c in columns:
            parts.append(f"count({quote(c.name)})")
            parts.append(f"count(DISTINCT trim(CAST({quote(c.name)} AS VARCHAR)))")
            ranged = c.kind in NUMERIC or c.kind in TEMPORAL
            parts.append(f"min({quote(c.name)})" if ranged else "NULL")
            parts.append(f"max({quote(c.name)})" if ranged else "NULL")
        counted = self._connection.execute(
            f"SELECT {', '.join(parts)} FROM read_parquet(?)", [self._source]
        ).fetchone()
        assert counted is not None
        total = int(counted[0])
        out = []
        for i, c in enumerate(columns):
            examples = self._connection.execute(
                f"SELECT DISTINCT {quote(c.name)} FROM read_parquet(?) "
                f"WHERE {quote(c.name)} IS NOT NULL LIMIT {int(sample)}",
                [self._source],
            ).fetchall()
            at = 1 + 4 * i
            out.append(
                {
                    "column": c,
                    "non_null": int(counted[at]),
                    "distinct": int(counted[at + 1]),
                    "min": render(counted[at + 2]),
                    "max": render(counted[at + 3]),
                    "examples": [render(row[0]) for row in examples],
                }
            )
        return total, out

    def physical_types(self) -> dict[str, str]:

        self.columns()
        return dict(self._raw)


@contextmanager
def open_table(file: TableFile, *, timeout: float) -> Iterator[Reader]:

    if not file.path.is_file():
        raise InvalidQueryError(f"数据表 {file.table_id} 的当前版本没有落地文件")
    with sandboxed(
        file.data_root, allowed_paths=[file.path], memory_limit=_MEMORY, threads=_THREADS
    ) as connection:
        try:
            with interrupt_after(connection, timeout):
                yield Reader(connection, file)
        except QueryTimeoutError as exc:
            raise InvalidQueryError(f"读数据表 {file.table_id} 超时") from exc
        except duckdb.Error as exc:
            first = str(exc).strip().splitlines()[0] if str(exc).strip() else type(exc).__name__

            cleaned = re.sub(r"(/[^\s'\"]+)+", "…", first)[:200]
            raise InvalidQueryError(f"读数据表 {file.table_id} 出错：{cleaned}") from exc


def describe_names(columns: list[PhysicalColumn]) -> str:
    shown = [c.name if c.label == c.name else f"{c.name}（{c.label}）" for c in columns[:40]]
    return "、".join(shown) + ("……" if len(columns) > 40 else "")


def _decimal_literal(column: PhysicalColumn, raw: str) -> tuple[str, str]:
    try:
        number = Decimal(raw.strip())
    except InvalidOperation:
        raise InvalidQueryError(f"列 {column.name} 是数字，筛选值 {raw!r} 不是数字") from None
    if not number.is_finite():
        raise InvalidQueryError(f"列 {column.name} 的筛选值 {raw!r} 不是有限的数字")
    text = format(number, "f")
    scale = len(text.split(".", 1)[1]) if "." in text else 0
    digits = len(text.replace("-", "").replace(".", "").lstrip("0")) or 1
    if max(digits, scale + 1) > 38:
        raise InvalidQueryError(f"列 {column.name} 的筛选值 {raw!r} 超出 38 位精度")
    return f"CAST(? AS DECIMAL(38, {min(scale, 37)}))", text


def _temporal_literal(column: PhysicalColumn, raw: str) -> tuple[str, str]:
    text = raw.strip()
    try:
        if column.kind == "date":
            date.fromisoformat(text[:10])
            return "CAST(? AS DATE)", text[:10]
        datetime.fromisoformat(text)
    except ValueError:
        raise InvalidQueryError(
            f"列 {column.name} 是日期，筛选值 {raw!r} 要写成 2026-09-01 这种格式"
        ) from None
    return "CAST(? AS TIMESTAMP)", text


_COMPARE = {"gt": ">", "gte": ">=", "lt": "<", "lte": "<="}


def _condition(column: PhysicalColumn, item: QueryJoinWhere) -> tuple[str, list[Any]]:
    ident = quote(column.name)
    op = item.operator
    if op == "set":
        return f"{ident} IS NOT NULL", []
    if op == "notSet":
        return f"{ident} IS NULL", []
    if op == "contains":
        text = f"lower(CAST({ident} AS VARCHAR))"
        return (
            "(" + " OR ".join(f"contains({text}, lower(?))" for _ in item.values) + ")",
            list(item.values),
        )
    if column.kind in NUMERIC or column.kind in TEMPORAL:
        literal = _decimal_literal if column.kind in NUMERIC else _temporal_literal
        pairs = [literal(column, v) for v in item.values]
        placeholders = [p for p, _ in pairs]
        values: list[Any] = [v for _, v in pairs]
        target = ident
    else:
        placeholders = ["trim(?)"] * len(item.values)
        values = list(item.values)
        target = f"trim(CAST({ident} AS VARCHAR))"
    if op in _COMPARE:
        return f"{target} {_COMPARE[op]} {placeholders[0]}", values
    listed = ", ".join(placeholders)
    if op == "equals":
        return f"{target} IN ({listed})", values

    return f"({ident} IS NULL OR {target} NOT IN ({listed}))", values


def render(value: Any) -> Any:

    if value is None or isinstance(value, (bool, str)):
        return value
    if isinstance(value, Decimal):
        return format(value, "f")
    if isinstance(value, int):
        return str(value)
    if isinstance(value, float):
        return str(int(value)) if value.is_integer() else repr(value)
    if isinstance(value, datetime):
        return value.replace(tzinfo=None).isoformat(timespec="milliseconds")
    if isinstance(value, date):
        return f"{value.isoformat()}T00:00:00.000"
    return str(value)


_DECIMAL_TEXT = re.compile(r"^[+-]?(0|[1-9][0-9]*)(\.[0-9]+)?$")


def _decimal_text(value: Decimal) -> str:
    return format(value.normalize(), "f") if value != 0 else "0"


def key_text(value: Any, *, date_part: bool = False, numeric: bool = False) -> str | None:

    if value is None:
        return None
    if isinstance(value, bool):
        text = "true" if value else "false"
    elif isinstance(value, Decimal):
        text = _decimal_text(value)
    elif isinstance(value, float):
        text = str(int(value)) if value.is_integer() else repr(value)
    elif isinstance(value, datetime):
        text = value.replace(tzinfo=None).isoformat()
    elif isinstance(value, date):
        text = value.isoformat()
    else:
        text = str(value).strip()
        if numeric and isinstance(value, str) and _DECIMAL_TEXT.match(text):
            text = _decimal_text(Decimal(text))
    return text[:10] if date_part else text


__all__ = [
    "MAX_ROWS",
    "NUMERIC",
    "TEMPORAL",
    "PhysicalColumn",
    "Reader",
    "TableColumn",
    "TableFile",
    "key_text",
    "logical_type",
    "open_table",
    "render",
]
