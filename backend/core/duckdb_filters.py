from __future__ import annotations

from contracts.common import ColumnCondition
from contracts.errors import ErrorCode, InvalidRequestError


def quote(name: str) -> str:

    if not name or "\x00" in name:
        raise InvalidRequestError(f"名字不合法：{name[:40]!r}", code=ErrorCode.INVALID_CONFIG)
    return '"' + name.replace('"', '""') + '"'


def literal(value: str) -> str:

    return "'" + value.replace("'", "''") + "'"


def condition(item: ColumnCondition, position: str) -> str:
    column = quote(item.column)
    values = item.values
    operator = item.operator

    if operator == "is_null":
        return f"{column} IS NULL"
    if operator == "not_null":
        return f"{column} IS NOT NULL"
    if not values:
        raise InvalidRequestError(
            f"{position}：「{item.column}」的条件没填值", code=ErrorCode.INVALID_CONFIG
        )
    if operator in ("in", "not_in"):
        listed = ", ".join(literal(v) for v in values)
        return f"{column} {'NOT ' if operator == 'not_in' else ''}IN ({listed})"
    if operator == "between":
        if len(values) < 2:
            raise InvalidRequestError(
                f"{position}：「{item.column}」的区间要两个值",
                code=ErrorCode.INVALID_CONFIG,
            )
        return f"{column} BETWEEN {literal(values[0])} AND {literal(values[1])}"
    if operator == "like":
        return f"{column} LIKE {literal('%' + values[0] + '%')}"
    symbol = {"eq": "=", "ne": "<>", "gt": ">", "gte": ">=", "lt": "<", "lte": "<="}[operator]
    return f"{column} {symbol} {literal(values[0])}"


__all__ = ["condition", "literal", "quote"]
