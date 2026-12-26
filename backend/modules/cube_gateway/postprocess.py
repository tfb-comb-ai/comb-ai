from __future__ import annotations

import re
import tempfile
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any

import duckdb
import pyarrow as pa

from contracts.errors import InvalidQueryError
from contracts.query import PostProcess
from core.duckdb_sandbox import QueryTimeoutError, interrupt_after, sandboxed

_MACROS = (
    "CREATE MACRO shuzi_trim(s) AS "
    "CASE WHEN strpos(s, '.') > 0 THEN rtrim(rtrim(s, '0'), '.') ELSE s END",
    "CREATE MACRO shuzi_str(x) AS list_transform([CAST(x AS VARCHAR)], lambda r: shuzi_trim("
    "CASE WHEN contains(lower(r), 'e') THEN CAST(CAST(r AS DECIMAL(38,12)) AS VARCHAR) "
    "ELSE r END))[1]",
    "CREATE MACRO shuzi_int(s) AS CAST(replace(s, '.', '') AS HUGEINT)",
    "CREATE MACRO shuzi_scale(s) AS "
    "CASE WHEN strpos(s, '.') > 0 THEN length(s) - strpos(s, '.') ELSE 0 END",
    "CREATE MACRO shuzi_pow10(e) AS CAST('1' || repeat('0', CAST(e AS BIGINT)) AS HUGEINT)",
    "CREATE MACRO shuzi_unscale(q) AS list_transform([q], lambda v: list_transform("
    "[repeat('0', greatest(0, 13 - length(CAST(abs(v) AS VARCHAR)))) || CAST(abs(v) AS VARCHAR)], "
    "lambda d: CAST((CASE WHEN v < 0 THEN '-' ELSE '' END) || left(d, length(d) - 12) || '.' || "
    "right(d, 12) AS DECIMAL(38,12)))[1])[1]",
    "CREATE MACRO shuzi_longdiv(a, b, e) AS list_transform([greatest(1, "
    "37 - length(CAST(b AS VARCHAR)))], lambda k: CASE WHEN e < 0 THEN "
    "(a // shuzi_pow10(-e)) // b ELSE list_reduce(list_transform(range(0, e, k), "
    "lambda i: {q: CAST(0 AS HUGEINT), r: CAST(least(k, e - i) AS HUGEINT)}), "
    "lambda acc, n: {q: acc.q * shuzi_pow10(n.r) + acc.r * shuzi_pow10(n.r) // b, "
    "r: acc.r * shuzi_pow10(n.r) % b}, {q: a // b, r: a % b}).q END)[1]",
    "CREATE MACRO shuzi_div(a, b) AS list_transform([[shuzi_str(a), shuzi_str(b)]], lambda p: "
    "CASE WHEN p[1] IS NULL OR p[2] IS NULL OR shuzi_int(p[2]) = 0 THEN NULL "
    "ELSE shuzi_unscale(sign(shuzi_int(p[1])) * sign(shuzi_int(p[2])) * shuzi_longdiv("
    "abs(shuzi_int(p[1])), abs(shuzi_int(p[2])), "
    "12 + shuzi_scale(p[2]) - shuzi_scale(p[1]))) END)[1]",
)

_THREADS = 2
_MEMORY = "512MB"
_ROW = "__shuzi_row"

_TRUNCATED = (
    "结果超过行数上限，整列计算不可靠：limit 在表计算（post）之前生效，按表计算筛选、排序或整列计算"
    "只看得到被截断后的这几行。请去掉 limit 或调到装得下全部行（用 filters 缩小范围），"
    "要“前 N 名”就取全部行排好序后只用前 N 行"
)


def apply(
    rows: list[dict[str, Any]],
    annotation: dict[str, Any],
    post: PostProcess,
    *,
    truncated: bool,
    timeout: float,
) -> list[dict[str, Any]]:
    if truncated and (any(c.whole_column for c in post.calculations) or post.where or post.order):
        raise InvalidQueryError(_TRUNCATED)
    if not (post.calculations or post.where or post.order):
        return rows
    columns = list(rows[0]) if rows else _annotated(annotation)
    known = {*columns, *(c.name for c in post.calculations)}
    for column, _ in post.order:
        if column not in known:
            raise InvalidQueryError(f"排序列不在结果里：{column}")
    sql = _statement(post, len(rows) + 1)
    _single_statement(sql)
    table = _arrow(rows, columns, _types(annotation))
    with sandboxed(
        Path(tempfile.gettempdir()), memory_limit=_MEMORY, threads=_THREADS
    ) as connection:
        for macro in _MACROS:
            connection.execute(macro)
        connection.register("result", table)
        try:
            with interrupt_after(connection, timeout):
                cursor = connection.execute(sql)
                names = [d[0] for d in cursor.description or []]

                fetched = cursor.fetchall()
        except QueryTimeoutError as exc:
            raise InvalidQueryError("表计算超时") from exc
        except duckdb.Error as exc:
            raise InvalidQueryError(f"表计算出错：{_clean(exc)}") from exc
    if _ROW not in names:
        raise InvalidQueryError("表计算改变了结果的结构")
    index = names.index(_ROW)
    seen = [record[index] for record in fetched]
    if (
        len(seen) > len(rows)
        or len(set(seen)) != len(seen)
        or any(not isinstance(i, int) or not 0 <= i < len(rows) for i in seen)
    ):
        raise InvalidQueryError("表计算的结果行与查询结果对不上：只能逐行计算、筛选和排序")
    added = [
        (i, name) for i, name in enumerate(names) if name in {c.name for c in post.calculations}
    ]
    return [
        {**rows[record[index]], **{name: _json(record[i]) for i, name in added}}
        for record in fetched
    ]


def _statement(post: PostProcess, limit: int) -> str:

    layers = ["t0 AS (SELECT * FROM result)"]
    for i, calc in enumerate(post.calculations):
        layers.append(f"t{i + 1} AS (SELECT *, ({calc.sql}\n) AS {_quote(calc.name)} FROM t{i})")
    lines = [f"WITH {(',' + chr(10)).join(layers)}", f"SELECT * FROM t{len(post.calculations)}"]
    if post.where:
        lines.append(f"WHERE ({post.where}\n)")
    order = [f"{_quote(column)} {direction.upper()}" for column, direction in post.order]
    lines.append(f"ORDER BY {', '.join([*order, _quote(_ROW)])}")
    lines.append(f"LIMIT {limit}")
    return "\n".join(lines)


def _single_statement(sql: str) -> None:

    try:
        statements = duckdb.extract_statements(sql)
    except duckdb.Error as exc:
        raise InvalidQueryError(f"表计算出错：{_clean(exc)}") from exc
    if len(statements) != 1:
        raise InvalidQueryError("表计算只能是一个表达式")


def _quote(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def _annotated(annotation: dict[str, Any]) -> list[str]:
    return [key for section in annotation.values() if isinstance(section, dict) for key in section]


def _types(annotation: dict[str, Any]) -> dict[str, str]:
    return {
        key: str(meta.get("type"))
        for section in annotation.values()
        if isinstance(section, dict)
        for key, meta in section.items()
        if isinstance(meta, dict)
    }


def _arrow(rows: list[dict[str, Any]], columns: list[str], types: dict[str, str]) -> pa.Table:
    arrays: dict[str, pa.Array] = {}
    for column in columns:
        values = [row.get(column) for row in rows]
        kind = types.get(column)
        if kind == "number":
            arrays[column] = _decimals(column, values)
        elif kind == "time":
            arrays[column] = pa.array(
                [None if v is None else datetime.fromisoformat(str(v)) for v in values],
                pa.timestamp("ms"),
            )
        else:
            arrays[column] = pa.array([None if v is None else str(v) for v in values], pa.string())
    arrays[_ROW] = pa.array(range(len(rows)), pa.int64())
    return pa.table(arrays)


def _decimals(column: str, values: list[Any]) -> pa.Array:
    try:
        numbers = [None if v is None else Decimal(str(v)) for v in values]
    except InvalidOperation as exc:
        raise InvalidQueryError(f"数值列里有非数值：{column}") from exc
    finite = [n for n in numbers if n is not None]
    if any(not n.is_finite() for n in finite):
        raise InvalidQueryError(f"数值列里有非有限值：{column}")
    scale = max((max(0, -int(n.as_tuple().exponent)) for n in finite), default=0)
    whole = max((len(str(abs(int(n)))) for n in finite), default=1)
    if whole + scale > 38:
        raise InvalidQueryError(f"数值超出 38 位精度：{column}")
    return pa.array(numbers, pa.decimal128(max(1, whole + scale), scale))


def _json(value: Any) -> Any:
    if isinstance(value, Decimal):
        return format(value, "f")
    if isinstance(value, bool) or value is None or isinstance(value, str):
        return value
    if isinstance(value, int):
        return str(value)
    if isinstance(value, float):
        return repr(value)
    if isinstance(value, datetime):
        return value.replace(tzinfo=None).isoformat(timespec="milliseconds")
    if isinstance(value, date):
        return value.isoformat()
    return str(value)


def _clean(exc: Exception) -> str:

    first = str(exc).strip().splitlines()[0] if str(exc).strip() else type(exc).__name__
    return re.sub(r"(/[^\s'\"]+)+", "…", first)[:300]
