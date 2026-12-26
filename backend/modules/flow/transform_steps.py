from __future__ import annotations

from contracts.errors import ErrorCode, InvalidRequestError
from contracts.flow import Aggregation, TransformStep
from core.duckdb_filters import condition as _condition
from core.duckdb_filters import literal, quote

_SQL_TYPES: dict[str, str] = {
    "string": "VARCHAR",
    "integer": "BIGINT",
    "decimal": "DECIMAL(38,10)",
    "boolean": "BOOLEAN",
    "date": "DATE",
    "timestamp": "TIMESTAMP",
}

_AGG_SQL: dict[str, str] = {
    "count": "count({col})",
    "count_distinct": "count(DISTINCT {col})",
    "sum": "sum({col})",
    "avg": "avg({col})",
    "min": "min({col})",
    "max": "max({col})",
}

_SET_SQL: dict[str, str] = {"union": "UNION", "intersect": "INTERSECT", "except": "EXCEPT"}


def compile_steps(steps: list[TransformStep], *, default_input: str = "input") -> str:

    live = [s for s in steps if s.enabled]
    if not live:
        return f"SELECT * FROM {quote(default_input)}"

    ctes: list[str] = []
    current = quote(default_input)

    numbered = 0

    for index, step in enumerate(live):
        if step.kind == "source":
            if index != 0:
                raise InvalidRequestError(
                    "「数据源」只能是第一步——放在后面会把前面几步的结果整个丢掉",
                    code=ErrorCode.INVALID_CONFIG,
                )
            position = "「数据源」"
        else:
            numbered += 1
            position = f"第 {numbered} 步"
        name = f"s{index}"
        body = _compile_step(step, current, position)
        ctes.append(f"{name} AS (\n  {body}\n)")
        current = name

    return "WITH " + ",\n     ".join(ctes) + f"\nSELECT * FROM {current}"


def _compile_step(step: TransformStep, source: str, position: str) -> str:
    handler = _HANDLERS.get(step.kind)
    if handler is None:  # pragma: no cover
        raise InvalidRequestError(
            f"{position}是未知的类型 {step.kind}", code=ErrorCode.INVALID_CONFIG
        )
    return handler(step, source, position)


def _require(value: object, position: str, what: str) -> None:
    if not value:
        raise InvalidRequestError(f"{position}{what}", code=ErrorCode.INVALID_CONFIG)


def _source(step: TransformStep, source: str, position: str) -> str:
    return f"SELECT * FROM {quote(step.input) if step.input else source}"


def _filter(step: TransformStep, source: str, position: str) -> str:
    _require(step.filters, position, "「行过滤」一个条件都没有")
    where = " AND ".join(_condition(c, position) for c in step.filters)
    return f"SELECT * FROM {source} WHERE {where}"


def _distinct(step: TransformStep, source: str, position: str) -> str:
    if not step.columns:
        return f"SELECT DISTINCT * FROM {source}"

    keys = ", ".join(quote(c) for c in step.columns)
    return f"SELECT DISTINCT ON ({keys}) * FROM {source}"


def _sort(step: TransformStep, source: str, position: str) -> str:
    _require(step.order_by, position, "「行排序」没指定列")

    parts = [
        f"{quote(o.column)} {'DESC' if o.direction == 'desc' else 'ASC'} NULLS LAST"
        for o in step.order_by
    ]
    return f"SELECT * FROM {source} ORDER BY {', '.join(parts)}"


def _slice(step: TransformStep, source: str, position: str) -> str:
    if step.offset and step.limit is None:
        return f"SELECT * FROM {source} OFFSET {step.offset}"
    if step.limit is None:
        raise InvalidRequestError(
            f"{position}「行选择」没填要取多少行", code=ErrorCode.INVALID_CONFIG
        )
    tail = f" OFFSET {step.offset}" if step.offset else ""
    return f"SELECT * FROM {source} LIMIT {step.limit}{tail}"


def _select(step: TransformStep, source: str, position: str) -> str:
    if step.column_mode == "all":
        return f"SELECT * FROM {source}"
    _require(step.columns, position, "「列选择」一列都没选")
    if step.column_mode == "include":
        cols = ", ".join(quote(c) for c in step.columns)
        return f"SELECT {cols} FROM {source}"

    cols = ", ".join(quote(c) for c in step.columns)
    return f"SELECT * EXCLUDE ({cols}) FROM {source}"


def _rename(step: TransformStep, source: str, position: str) -> str:
    _require(step.rules, position, "「重命名」一条规则都没有")

    pairs = ", ".join(f"{quote(r.source)} AS {quote(r.target)}" for r in step.rules)
    return f"SELECT * RENAME ({pairs}) FROM {source}"


def _cast(step: TransformStep, source: str, position: str) -> str:
    _require(step.casts, position, "「列类型转换」一列都没选")
    pairs = []
    for item in step.casts:
        target = _SQL_TYPES.get(item.type)
        if target is None:
            raise InvalidRequestError(f"不支持转成 {item.type}", code=ErrorCode.INVALID_CONFIG)

        pairs.append(f"TRY_CAST({quote(item.column)} AS {target}) AS {quote(item.column)}")
    return f"SELECT * REPLACE ({', '.join(pairs)}) FROM {source}"


def _compute(step: TransformStep, source: str, position: str) -> str:
    _require(step.column, position, "「列计算」没填新列名")
    _require(step.expression, position, "「列计算」没填表达式")

    return f"SELECT *, ({step.expression}) AS {quote(step.column)} FROM {source}"


def _aggregate(step: TransformStep, source: str, position: str) -> str:
    _require(step.measures, position, "「聚合」一个指标都没有")
    picked = [quote(c) for c in step.columns]
    produced = [_measure(m) for m in step.measures]
    select = ", ".join(picked + produced)
    if not step.columns:
        return f"SELECT {select} FROM {source}"
    return f"SELECT {select} FROM {source} GROUP BY {', '.join(picked)}"


def _measure(item: Aggregation) -> str:
    column = quote(item.column) if item.column else "*"
    if item.func != "count" and not item.column:
        raise InvalidRequestError(f"{item.func} 要指定聚合哪一列", code=ErrorCode.INVALID_CONFIG)
    expression = _AGG_SQL[item.func].format(col=column)
    alias = item.alias or (f"{item.func}_{item.column}" if item.column else item.func)
    return f"{expression} AS {quote(alias)}"


def _join(step: TransformStep, source: str, position: str) -> str:
    _require(step.input, position, "「连接」没选要接哪个上游")
    _require(step.on, position, "「连接」没指定关联列")
    right = quote(step.input)
    on = " AND ".join(f"l.{quote(k.left)} = r.{quote(k.right)}" for k in step.on)
    return f"SELECT l.*, r.* FROM {source} l {step.how.upper()} JOIN {right} r ON {on}"


def _union(step: TransformStep, source: str, position: str) -> str:
    _require(step.input, position, "「集合」没选要和哪个上游合并")

    operator = _SET_SQL[step.set_op]
    return f"SELECT * FROM {source} {operator} BY NAME SELECT * FROM {quote(step.input)}"


_HANDLERS = {
    "source": _source,
    "filter": _filter,
    "distinct": _distinct,
    "sort": _sort,
    "slice": _slice,
    "select": _select,
    "rename": _rename,
    "cast": _cast,
    "compute": _compute,
    "aggregate": _aggregate,
    "join": _join,
    "union": _union,
}


__all__ = ["compile_steps", "literal", "quote"]
