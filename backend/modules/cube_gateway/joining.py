from __future__ import annotations

from collections.abc import Callable
from decimal import Decimal, InvalidOperation, localcontext
from typing import Any

from sqlalchemy.orm import Session

from contracts.errors import ForbiddenError, InvalidQueryError
from contracts.query import QueryJoin, QueryJoinStats, SortDirection
from modules.cube_gateway import overlay
from modules.data_platform import table_files
from modules.data_platform.table_files import TableFile

TABLE_RESOLVER = "resolve_join_table"

ADDITIVE = {"sum": "sum", "count": "sum", "min": "min", "max": "max"}
EXAMPLES = 5
_CUBE_TYPES = {
    "integer": "number",
    "decimal": "number",
    "float": "number",
    "boolean": "boolean",
    "date": "time",
    "timestamp": "time",
}
_WHY = {
    "count_distinct": "是去重计数，分组相加会重复计数",
    "count_distinct_approx": "是近似去重计数，分组相加会重复计数",
    "avg": "是平均值，平均值相加 / 再平均都不对",
    "number": "是计算指标（比率之类），不能相加",
    "number_agg": "是自定义聚合，不能确定能相加",
    "running_total": "是累计值，不能相加",
}
_FIX = (
    "改法：把上传表里的分组换成语义模型里的维度再查；或者去掉 group_by，只关联明细；"
    "或者改用它的组成度量（朴素的求和 / 计数）"
)

_RELATIONSHIPS = {
    "many_to_one": "many_to_one",
    "manyToOne": "many_to_one",
    "belongs_to": "many_to_one",
    "belongsTo": "many_to_one",
    "one_to_many": "one_to_many",
    "oneToMany": "one_to_many",
    "has_many": "one_to_many",
    "hasMany": "one_to_many",
    "one_to_one": "one_to_one",
    "oneToOne": "one_to_one",
    "has_one": "one_to_one",
    "hasOne": "one_to_one",
}
_REVERSED = {"many_to_one": "one_to_many", "one_to_many": "many_to_one", "one_to_one": "one_to_one"}

_NO_FANOUT = {"many_to_one", "one_to_one"}


def resolver(session: Session) -> Callable[[Session, str], TableFile]:
    found = getattr(session, "info", {}).get(TABLE_RESOLVER)
    if not callable(found):
        raise ForbiddenError("关联数据表缺少服务端授权上下文")
    return found  # type: ignore[no-any-return]


def apply(
    session: Session,
    rows: list[dict[str, Any]],
    annotation: dict[str, Any],
    join: QueryJoin,
    *,
    model: dict[str, Any],
    view: str,
    post_columns: set[str],
    order: list[tuple[str, SortDirection]],
    partial: bool,
    timeout: float,
) -> tuple[list[dict[str, Any]], dict[str, Any], QueryJoinStats]:

    dimensions = {
        **(annotation.get("dimensions") or {}),
        **(annotation.get("timeDimensions") or {}),
    }
    result_measures = annotation.get("measures") or {}
    for pair in join.on:
        if pair.member in result_measures:
            raise InvalidQueryError(f"关联键要用维度：{pair.member} 是度量")
        if pair.member not in dimensions:
            listed = "、".join(list(dimensions)[:20]) or "（没有维度）"
            raise InvalidQueryError(
                f"关联键 {pair.member} 不在查询结果里：先把它写进 dimensions / timeDimensions。"
                f"结果里的维度有：{listed}"
            )
    prefix = f"{join.table}."
    how: dict[str, str] = {}
    if join.group_by:
        how = _check_regroup(join, dimensions, result_measures, model, view, post_columns, partial)
    file = resolver(session)(session, join.table)
    for column in join.columns:
        output = prefix + column
        if output in dimensions or output in result_measures:
            raise InvalidQueryError(
                f"结果里已经有 {output}：数据表编号和视图同名，换一张表或换个视图"
            )
    with table_files.open_table(file, timeout=timeout) as reader:
        names = list(dict.fromkeys([*(k.column for k in join.on), *join.columns]))
        physical = {name: reader.column(name) for name in names}
        fetched = reader.rows(names, join.where)
    position = {name: i for i, name in enumerate(names)}
    date_parts = [str(dimensions[k.member].get("type")) == "time" for k in join.on]
    numeric = [physical[k.column].kind in table_files.NUMERIC for k in join.on]

    index: dict[tuple[str, ...], tuple[Any, ...]] = {}
    duplicated: dict[tuple[str, ...], int] = {}
    for record in fetched:
        key = _key([record[position[k.column]] for k in join.on], date_parts, numeric)
        if key is None:
            continue
        if key in index:
            duplicated[key] = duplicated.get(key, 1) + 1
        else:
            index[key] = record
    if duplicated:
        shown = "；".join(
            f"{'、'.join(key)}（{count} 行）" for key, count in list(duplicated.items())[:EXAMPLES]
        )
        columns = "、".join(k.column for k in join.on)
        raise InvalidQueryError(
            f"数据表 {join.table} 里关联键（{columns}）有重复，"
            f"共 {len(duplicated)} 组，例如：{shown}。"
            "一行结果会被复制成几行、加起来就翻倍：先把表里的重复去掉，或用 where 只留一行，"
            "或换成唯一的列做关联键（table_describe 的 key_candidates）"
        )

    added = [prefix + c for c in join.columns]
    joined: list[dict[str, Any]] = []
    used: set[tuple[str, ...]] = set()
    unmatched: list[dict[str, Any]] = []
    unmatched_count = 0
    for row in rows:
        key = _key([row.get(k.member) for k in join.on], date_parts, numeric)
        found = index.get(key) if key is not None else None
        if found is None:
            unmatched_count += 1
            if len(unmatched) < EXAMPLES:
                unmatched.append({k.member: row.get(k.member) for k in join.on})
            if join.how == "inner":
                continue
            joined.append({**row, **dict.fromkeys(added)})
            continue
        assert key is not None
        used.add(key)
        joined.append(
            {
                **row,
                **{prefix + c: table_files.render(found[position[c]]) for c in join.columns},
            }
        )
    annotation = {**annotation}
    annotation["dimensions"] = {
        **(annotation.get("dimensions") or {}),
        **{prefix + c: _annotation(file, physical[c]) for c in join.columns},
    }
    stats = QueryJoinStats(
        table=file.table_id,
        version=file.version_id,
        rows=len(rows),
        matched=len(rows) - unmatched_count,
        unmatched=unmatched_count,
        unmatched_examples=unmatched,
        table_rows=len(fetched),
        unused_keys=len(index) - len(used),
    )
    if join.group_by:
        joined, annotation = _regroup(joined, annotation, join, how, order)
        stats.grouped = True
    return joined, annotation, stats


def _key(values: list[Any], date_parts: list[bool], numeric: list[bool]) -> tuple[str, ...] | None:
    parts = [
        table_files.key_text(v, date_part=d, numeric=n)
        for v, d, n in zip(values, date_parts, numeric, strict=True)
    ]
    if any(p is None for p in parts):
        return None
    return tuple(p for p in parts if p is not None)


def _annotation(file: TableFile, column: table_files.PhysicalColumn) -> dict[str, Any]:
    return {
        "title": f"{file.name} · {column.label}",
        "shortTitle": column.label,
        "type": _CUBE_TYPES.get(column.kind, "string"),
        "meta": {"join": {"table": file.table_id, "column": column.name}},
    }


def _check_regroup(
    join: QueryJoin,
    dimensions: dict[str, Any],
    result_measures: dict[str, Any],
    model: dict[str, Any],
    view: str,
    post_columns: set[str],
    partial: bool,
) -> dict[str, str]:

    if partial:
        raise InvalidQueryError(
            "结果不完整（有下一页或是翻到的后面一页），不能重新汇总：在部分行上汇总是错数。"
            "加筛选让结果一页放得下，或去掉 group_by 只关联明细"
        )
    if post_columns:
        raise InvalidQueryError(
            f"后处理列（{'、'.join(sorted(post_columns))}）不能重新汇总：去掉 post，或去掉 group_by"
        )
    prefix = f"{join.table}."
    for item in join.group_by:
        if not item.startswith(prefix) and item not in dimensions:
            raise InvalidQueryError(
                f"group_by 里的 {item} 既不是表的列（写成「{prefix}列」）也不是结果里的维度"
            )
    try:
        exposed = overlay.exposed_members(model, view)
    except InvalidQueryError:
        exposed = {}
    cubes = {c.get("name"): c for c in model.get("cubes", []) if isinstance(c, dict)}
    how: dict[str, str] = {}
    homes: dict[str, list[str]] = {}
    for name in result_measures:
        found = _origin(exposed, view, name)
        definition = _definition(cubes, found, "measures") if found else None
        if found is None or definition is None:
            raise InvalidQueryError(
                f"度量 {name} 在这次查询用的发布模型里找不到定义，不能确认它能不能相加，"
                f"不能按上传表的列重新汇总。{_FIX}"
            )
        kind = str(definition.get("type") or "")
        if kind not in ADDITIVE:
            reason = _WHY.get(kind, f"的聚合方式是 {kind or '未知'}，不能相加")
        elif not overlay.plain_aggregate(definition, set(ADDITIVE)):
            extra = "、".join(overlay.unplain_keys(definition))
            reason = (
                f"虽然是 {kind}，但带了 {extra}（滚动窗口 / 多阶段 / 分组口径之类的修饰），"
                "每行的值已经是跨行的合计，再相加会重复计算"
            )
        else:
            how[name] = ADDITIVE[kind]
            homes[name] = found[0].split(".")
            continue
        raise InvalidQueryError(f"度量 {name} {reason}，不能按上传表的列重新汇总。{_FIX}")
    for dimension in dimensions:
        found = _origin(exposed, view, dimension)
        if found is None:
            raise InvalidQueryError(
                f"维度 {dimension} 在这次查询用的发布模型里找不到来源，"
                "不能确认重新汇总不会重复计算。去掉这个维度，或者去掉 group_by 只关联明细"
            )
        for measure, path in homes.items():
            problem = _fanout(cubes, path, found[0].split("."))
            if problem:
                raise InvalidQueryError(
                    f"维度 {dimension} 相对度量 {measure} {problem}：同一条记录会出现在好几行里，"
                    "按上传表的列再相加会重复计算。改法：去掉这个维度再关联；"
                    "或者去掉 group_by，只关联明细"
                )
    return how


def _origin(
    exposed: dict[str, tuple[str, str, str]], view: str, name: str
) -> tuple[str, str, str] | None:

    head = f"{view}."
    if not name.startswith(head):
        return None
    public = name[len(head) :]
    found = exposed.get(public)
    if found is None and "." in public:
        found = exposed.get(public.rsplit(".", 1)[0])
    return found


def _definition(
    cubes: dict[Any, dict[str, Any]], found: tuple[str, str, str], kind: str
) -> dict[str, Any] | None:
    _path, cube, member = found
    for item in (cubes.get(cube) or {}).get(kind, []):
        if isinstance(item, dict) and item.get("name") == member:
            return item
    return None


def _relationship(cubes: dict[Any, dict[str, Any]], source: str, target: str) -> str | None:

    for item in (cubes.get(source) or {}).get("joins", []) or []:
        if isinstance(item, dict) and item.get("name") == target:
            return _RELATIONSHIPS.get(str(item.get("relationship")))
    for item in (cubes.get(target) or {}).get("joins", []) or []:
        if isinstance(item, dict) and item.get("name") == source:
            found = _RELATIONSHIPS.get(str(item.get("relationship")))
            return _REVERSED[found] if found else None
    return None


def _fanout(cubes: dict[Any, dict[str, Any]], measure: list[str], dimension: list[str]) -> str:

    common = 0
    while common < min(len(measure), len(dimension)) and measure[common] == dimension[common]:
        common += 1
    if common == 0:
        return "不在同一条关联路径上（取不到它们之间的关联关系）"
    steps = [(measure[i], measure[i - 1]) for i in range(len(measure) - 1, common - 1, -1)] + [
        (dimension[i - 1], dimension[i]) for i in range(common, len(dimension))
    ]
    for source, target in steps:
        relation = _relationship(cubes, source, target)
        if relation is None:
            return f"所在的表之间取不到关联关系（{source} → {target}）"
        if relation not in _NO_FANOUT:
            return f"在一对多的“多”的一侧（{source} → {target} 是一对多）"
    return ""


def _number(name: str, value: Any) -> Decimal | None:
    if value is None:
        return None
    try:
        number = Decimal(str(value))
    except InvalidOperation:
        raise InvalidQueryError(f"度量 {name} 里有非数值，不能重新汇总") from None
    if not number.is_finite():
        raise InvalidQueryError(f"度量 {name} 里有非有限值，不能重新汇总")
    return number


def _regroup(
    rows: list[dict[str, Any]],
    annotation: dict[str, Any],
    join: QueryJoin,
    how: dict[str, str],
    order: list[tuple[str, SortDirection]],
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    result_measures = list((annotation.get("measures") or {}).keys())
    groups: dict[tuple[Any, ...], dict[str, Any]] = {}

    with localcontext() as context:
        context.prec = 80
        for row in rows:
            key = tuple(_hashable(row.get(g)) for g in join.group_by)
            group = groups.get(key)
            if group is None:
                group = groups[key] = {
                    "values": {g: row.get(g) for g in join.group_by},
                    "acc": dict.fromkeys(result_measures),
                    "raw": dict.fromkeys(result_measures),
                    "ints": dict.fromkeys(result_measures, True),
                }
            for name in result_measures:
                raw = row.get(name)
                number = _number(name, raw)
                if number is None:
                    continue
                if not isinstance(raw, int) or isinstance(raw, bool):
                    group["ints"][name] = False
                current = group["acc"][name]
                if how[name] == "sum":
                    group["acc"][name] = number if current is None else current + number
                elif current is None or (
                    number < current if how[name] == "min" else number > current
                ):
                    group["acc"][name] = number
                    group["raw"][name] = raw
    out: list[dict[str, Any]] = []
    for group in groups.values():
        row = dict(group["values"])
        for name in result_measures:
            value = group["acc"][name]
            if value is None:
                row[name] = None
            elif how[name] != "sum":
                row[name] = group["raw"][name]
            elif group["ints"][name]:
                row[name] = int(value)
            else:
                row[name] = format(value, "f")
        out.append(row)
    kept = set(join.group_by)
    annotation = {
        **annotation,
        "dimensions": {k: v for k, v in (annotation.get("dimensions") or {}).items() if k in kept},
        "timeDimensions": {
            k: v for k, v in (annotation.get("timeDimensions") or {}).items() if k in kept
        },
    }
    return _sorted(out, order, set(result_measures)), annotation


def _hashable(value: Any) -> Any:
    return value if isinstance(value, (str, int, bool, type(None))) else repr(value)


def _sorted(
    rows: list[dict[str, Any]], order: list[tuple[str, SortDirection]], numeric: set[str]
) -> list[dict[str, Any]]:

    present = set(rows[0]) if rows else set()
    for member, direction in reversed([o for o in order if o[0] in present]):

        def sort_key(row: dict[str, Any], member: str = member) -> Any:
            value = row.get(member)
            if value is None:
                return (1, 0)
            if member in numeric:
                parsed = _number(member, value)
                return (0, parsed)
            return (0, str(value))

        filled = [r for r in rows if r.get(member) is not None]
        empty = [r for r in rows if r.get(member) is None]
        filled.sort(key=sort_key, reverse=direction == "desc")
        rows = filled + empty
    return rows


__all__ = ["ADDITIVE", "TABLE_RESOLVER", "apply", "resolver"]
