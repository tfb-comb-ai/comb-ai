from __future__ import annotations

from collections.abc import Callable
from typing import Any

from sqlalchemy import ColumnClause, Table, and_, asc, column, desc, literal_column, select
from sqlalchemy.engine import Engine
from sqlalchemy.sql import ColumnElement, Select

from contracts.common import ColumnCondition
from contracts.errors import ErrorCode, InvalidRequestError
from contracts.flow import ColumnMode, SortColumn


def build_select(
    engine: Engine,
    *,
    schema: str,
    table: str,
    column_mode: ColumnMode = "all",
    columns: list[str] | None = None,
    known_columns: list[str] | None = None,
    filters: list[ColumnCondition] | None = None,
    order_by: list[SortColumn] | None = None,
    offset: int = 0,
    limit: int | None = None,
) -> str:

    from modules.data_platform.connection import _table

    picked = _pick_columns(column_mode, columns or [], known_columns or [])

    referenced = [item.column for item in filters or []] + [item.column for item in order_by or []]
    target = _table(engine, schema, table, _unique(picked + referenced))

    if picked:
        statement: Select[Any] = select(*[_column(target, name) for name in picked]).select_from(
            target
        )
    else:
        statement = select(literal_column("*")).select_from(target)

    conditions = [_condition(target, item) for item in filters or []]
    if conditions:
        statement = statement.where(and_(*conditions))

    for item in order_by or []:
        column = _column(target, item.column)
        statement = statement.order_by(desc(column) if item.direction == "desc" else asc(column))

    if offset and not order_by:
        raise InvalidRequestError(
            "跳过前几行的时候必须指定排序：不排序的话「第几行」没有定义，"
            "同一条查询两次跑出来的顺序可以不一样。",
            code=ErrorCode.INVALID_CONFIG,
        )
    if offset:
        statement = statement.offset(offset)
    if limit is not None:
        statement = statement.limit(limit)

    compiled = statement.compile(bind=engine, compile_kwargs={"literal_binds": True})
    return str(compiled)


def _pick_columns(mode: ColumnMode, chosen: list[str], known: list[str]) -> list[str]:
    if mode == "include":
        return list(chosen)
    if mode == "exclude":
        if not known:
            return []
        remaining = [name for name in known if name not in set(chosen)]
        if not remaining:
            raise InvalidRequestError("排除之后一列都不剩了", code=ErrorCode.INVALID_CONFIG)
        return remaining
    return []


def _unique(names: list[str]) -> list[str]:

    seen: set[str] = set()
    out: list[str] = []
    for name in names:
        if name not in seen:
            seen.add(name)
            out.append(name)
    return out


def _column(table: Table, name: str) -> ColumnClause[Any]:

    if name not in table.c:
        raise InvalidRequestError(
            f"条件或排序引用了列 {name}，但它不在这张表的列清单里",
            code=ErrorCode.INVALID_CONFIG,
        )
    return column(name)


def _condition(
    table: Table, item: ColumnCondition, cast: Callable[[str], Any] = str
) -> ColumnElement[bool]:

    column = _column(table, item.column)
    operator = item.operator
    values = item.values if operator == "like" else [cast(v) for v in item.values]

    if operator == "is_null":
        return column.is_(None)
    if operator == "not_null":
        return column.isnot(None)
    if operator in ("in", "not_in"):
        if not values:
            raise InvalidRequestError(
                f"「{item.column}」用了 {operator} 却没给值", code=ErrorCode.INVALID_CONFIG
            )
        return column.in_(values) if operator == "in" else column.notin_(values)
    if operator == "between":
        if len(values) < 2:
            raise InvalidRequestError(
                f"「{item.column}」的区间要两个值", code=ErrorCode.INVALID_CONFIG
            )
        return column.between(values[0], values[1])
    if not values:
        raise InvalidRequestError(f"「{item.column}」的条件没填值", code=ErrorCode.INVALID_CONFIG)

    first = values[0]
    if operator == "like":
        return column.like(f"%{first}%")
    return {
        "eq": lambda: column == first,
        "ne": lambda: column != first,
        "gt": lambda: column > first,
        "gte": lambda: column >= first,
        "lt": lambda: column < first,
        "lte": lambda: column <= first,
    }[operator]()


def condition(
    table: Table, item: ColumnCondition, cast: Callable[[str], Any] = str
) -> ColumnElement[bool]:
    return _condition(table, item, cast)


__all__ = ["build_select", "condition"]
