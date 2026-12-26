from __future__ import annotations

import difflib
import json
import keyword
import re
from collections.abc import Collection, Iterable, Mapping
from typing import Any, Literal

from contracts.dataset import DatasetSpec
from contracts.semantic_model import SemanticModelIssue
from modules.cube_gateway.metadata import without_synonyms
from modules.data_platform import member_sql

RowMembers = str | Collection[str] | None

_NAME = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,127}$")
_LEGACY_TOKENS = ("{{", "{%", "${", "`")
_SOURCE_KEYS = ("sql", "sql_table", "sqlTable", "extends", "data_source", "dataSource")
_MEMBER_KINDS = ("dimensions", "measures", "segments")
_KIND_LABEL = {"dimensions": "维度", "measures": "度量", "segments": "分段"}

_CUBE_TEXT_KEYS = ("title", "description", "sql_alias", "sqlAlias")
_MEMBER_TEXT_KEYS = (
    "title",
    "description",
    "format",
    "order",
    "sql_alias",
    "sqlAlias",
    "alias_member",
    "aliasMember",
    "short_title",
    "shortTitle",
)
_JOIN_TEXT_KEYS = ("title", "description")
_VIEW_TEXT_KEYS = ("title", "description")
_VIEW_INCLUSION_TEXT_KEYS = ("alias", "title", "description")
_VIEW_INCLUDE_ITEM_TEXT_KEYS = ("alias", "title", "description")

_COLLECTIONS = {"cubes", "views", *_MEMBER_KINDS, "joins"}

_KEYED_BY_NAME = {
    *("cubes", "views", "dimensions", "measures", "segments", "joins"),
    *("preaggregations", "hierarchies", "granularities", "indexes"),
}
_RELATIONSHIPS = {"many_to_one", "one_to_many", "one_to_one"}
_INVERSE = {"many_to_one": "one_to_many", "one_to_many": "many_to_one", "one_to_one": "one_to_one"}

_DIMENSION_TYPES = {"string", "number", "boolean", "time", "geo", "switch"}
_MEASURE_TYPES = {
    *("count", "number", "string", "boolean", "time", "sum", "avg", "min", "max"),
    *("count_distinct", "countDistinct", "count_distinct_approx", "countDistinctApprox"),
}
_MULTI_STAGE_TYPES = {"number_agg", "numberAgg", "rank"}

_MULTIPLIABLE = {"sum", "avg", "count", "number"}
_FAMILY = {
    "string": "文本",
    "integer": "数值",
    "decimal": "数值",
    "boolean": "布尔",
    "date": "时间",
    "timestamp": "时间",
}

_REF = r'\{([A-Za-z_][A-Za-z0-9_]*)\}\.(?:"((?:[^"]|"")+)"|([A-Za-z_][A-Za-z0-9_]*))'
_COLUMN_REF = re.compile(_REF)
_CONJUNCT = re.compile(rf"\s*{_REF}\s*=\s*{_REF}\s*")
_AND = re.compile(r"and\b", re.IGNORECASE)

_BRACE = re.compile(r"\{([A-Za-z_][A-Za-z0-9_]*)(?:\.[^}]*)?\}")
_BRACE_WITH_COLUMN = re.compile(r'\{[^}]*\}(?:\.(?:"(?:[^"]|"")+"|[A-Za-z_][A-Za-z0-9_]*))?')
_SQL_STRING = re.compile(r"'(?:[^']|'')*'")

_CONTEXT_VARS = {
    *("FILTER_PARAMS", "FILTER_GROUP", "SECURITY_CONTEXT", "COMPILE_CONTEXT", "SQL_UTILS"),
}

_MEMBER_REF = re.compile(r"\{([A-Za-z_][A-Za-z0-9_]*)(?:\.([A-Za-z_][A-Za-z0-9_]*))?\}")

_SELF = {"CUBE", "TABLE"}

_SQL_LITERALS = {"true", "false", "null"}

_SQL_NILADIC = {
    "current_date",
    "current_time",
    "current_timestamp",
    "localtime",
    "localtimestamp",
    "current_user",
    "session_user",
    "user",
}
_SINGLE_COLUMN = re.compile(r'\s*(?:"((?:[^"]|"")+)"|([A-Za-z_][A-Za-z0-9_]*))\s*')

Severity = Literal["error", "warning", "info"]


class _Found:
    def __init__(self) -> None:
        self.items: list[tuple[SemanticModelIssue, str | None]] = []

    def add(
        self,
        code: str,
        path: Iterable[str],
        message: str,
        *,
        legacy: str | None = None,
        severity: Severity = "error",
    ) -> None:
        issue = SemanticModelIssue(severity=severity, code=code, path=list(path), message=message)
        self.items.append((issue, legacy))


def check_native(
    native: dict[str, Any],
    bound: set[str],
    datasets: Mapping[str, DatasetSpec | None],
    *,
    strict: bool = True,
    row_member: RowMembers = None,
) -> list[SemanticModelIssue]:

    found = _collect(native, bound, datasets, strict=strict, row_member=row_member)
    return [issue for issue, _ in found]


def member_reference_issues(native: dict[str, Any]) -> list[SemanticModelIssue]:

    scratch, found = _Found(), _Found()
    cubes = _named(native.get("cubes") or [], "cubes", ["cubes"], scratch)
    members = {
        name: {
            kind: _named(cube.get(kind) or [], kind, ["cubes", name, kind], scratch)
            for kind in _MEMBER_KINDS
        }
        for name, cube in cubes.items()
    }
    for name in members:
        _member_refs(name, members, found)
    return [issue for issue, _ in found.items]


def legacy_error(
    native: dict[str, Any], bound: set[str], datasets: Mapping[str, DatasetSpec | None]
) -> str | None:

    return next(
        (legacy for _, legacy in _collect(native, bound, datasets, strict=False) if legacy), None
    )


def join_pairs(sql: str, source: str, target: str) -> list[tuple[str, str]] | None:

    pairs = []
    position = 0
    while True:
        match = _CONJUNCT.match(sql, position)
        if match is None:
            return None
        left, left_col = match.group(1), _column(match.group(2), match.group(3))
        right, right_col = match.group(4), _column(match.group(5), match.group(6))
        if left in {"CUBE", source} and right == target:
            pairs.append((left_col, right_col))
        elif right in {"CUBE", source} and left == target:
            pairs.append((right_col, left_col))
        else:
            return None
        position = match.end()
        if position == len(sql):
            return pairs
        conjunction = _AND.match(sql, position)
        if conjunction is None:
            return None
        position = conjunction.end()


def _text(value: Any) -> str:

    return value if isinstance(value, str) else ""


def _column(quoted: str | None, bare: str | None) -> str:
    return quoted.replace('""', '"') if quoted is not None else str(bare)


def _named(
    items: Any,
    label: str,
    path: list[str],
    found: _Found,
    *,
    duplicate_code: str = "duplicate_name",
    append: bool = True,
) -> dict[str, dict[str, Any]]:

    if not isinstance(items, list):
        found.add("invalid_shape", path, f"{label} 必须是数组", legacy=f"{label} 必须是数组")
        return {}
    result: dict[str, dict[str, Any]] = {}
    for item in items:
        name = item.get("name") if isinstance(item, dict) else None
        if not isinstance(name, str) or not _NAME.fullmatch(name):
            found.add(
                "invalid_name",
                [*path, name] if append and isinstance(name, str) else path,
                f"{label} 里的名称 {name!r} 不合法：只能用字母、数字、下划线，不能以数字开头；"
                "中文请写在显示名",
                legacy=f"{label} 的 name 必须是有效标识符",
            )
            if not isinstance(name, str):
                continue
        if name in result:
            found.add(
                duplicate_code,
                [*path, name] if append else path,
                f"{label} 里有重复名称 {name}",
                legacy=f"{label} 存在重复名称: {name}",
            )
            continue
        result[name] = item
    return result


def _templates(value: Any, path: list[str], found: _Found, strict: bool) -> None:
    if isinstance(value, str):
        if any(token in value for token in _LEGACY_TOKENS):
            found.add(
                "template_token",
                path,
                "不接受模板语法（{{、{%、${ 或反引号）：查询引擎会把它当模板执行",
                legacy="模型使用静态定义，不接受可执行模板",
            )
        elif strict and "{#" in value:
            found.add(
                "template_token",
                path,
                "{# … #} 会被模板解析器当注释静默删掉，请改写这段文字",
            )
    elif isinstance(value, dict):
        for key, item in value.items():
            if key in {"refresh_key", "refreshKey"} and (
                not isinstance(item, dict)
                or set(item) - {"every"}
                or not isinstance(item.get("every"), str)
            ):
                found.add(
                    "template_token",
                    path,
                    "refresh_key 只接受静态 every 周期，不接受 SQL 或模板",
                    legacy="refresh_key 只接受静态 every 周期，不接受 SQL 或模板",
                )
            if key in _COLLECTIONS and isinstance(item, list):
                for element in item:
                    name = (
                        element.get("name", element.get("join_path"))
                        if isinstance(element, dict)
                        else None
                    )
                    at = [*path, key, name] if isinstance(name, str) else path
                    _templates(element, at, found, strict)
            else:
                _templates(item, path, found, strict)
    elif isinstance(value, list):
        for item in value:
            _templates(item, path, found, strict)


def _config_keys(
    value: Any, path: list[str], found: _Found, *, under: str = "", snake: bool = False
) -> None:

    if isinstance(value, list):
        for item in value:
            name = item.get("name", item.get("join_path")) if isinstance(item, dict) else None
            at = [*path, under, name] if under in _COLLECTIONS and isinstance(name, str) else path
            _config_keys(item, at, found, snake=snake)
        return
    if not isinstance(value, dict):
        return
    if member_sql.key_name(under) in _KEYED_BY_NAME:
        for name, item in value.items():
            at = [*path, under, str(name)] if under in _COLLECTIONS else path
            _config_keys(item, at, found, snake=snake)
        return
    spellings: dict[str, list[str]] = {}
    for key in value:
        spellings.setdefault(member_sql.key_name(key) or str(key), []).append(str(key))
    for norm, keys in spellings.items():
        only_snake = snake or norm == "accesspolicy"
        if len(keys) == 1 and member_sql.is_standard_key(keys[0], snake=only_snake):
            continue
        wanted = member_sql.standard_key(keys)
        advice = f"请写成 {wanted}" if wanted else "键名只能用小写字母、数字和下划线"
        found.add(
            "config_key",
            path,
            f"{_place(path)}的配置项 {'、'.join(keys)} 是同一项，只能留一个，{advice}"
            if len(keys) > 1
            else f"{_place(path)}的配置项 {keys[0]} 写法不对，{advice}",
        )
    for key, item in value.items():
        if key != "meta":
            policy = member_sql.key_name(key) == "accesspolicy"
            _config_keys(item, path, found, under=str(key), snake=snake or policy)


def _place(path: list[str]) -> str:

    if len(path) < 2:
        return "模型"
    place = f"{'表' if path[0] == 'cubes' else '视图'} {path[1]} "
    if len(path) < 4:
        return place
    label = {**_KIND_LABEL, "joins": "关联", "cubes": "表"}.get(path[2], path[2])
    return f"{place}的{label} {path[3]} "


def _executed_text(native: dict[str, Any], found: _Found) -> None:

    reported = {tuple(issue.path) for issue, _ in found.items if issue.severity == "error"}
    for item in member_sql.findings(without_synonyms(native), None):
        path = item.where.split(".")
        path = path[: 4 if len(path) > 4 else 2]
        if tuple(path) not in reported:
            found.add("template_token", path, f"{item.reason}（{item.where}）")


def _collect(
    native: dict[str, Any],
    bound: set[str],
    datasets: Mapping[str, DatasetSpec | None],
    *,
    strict: bool,
    row_member: RowMembers = None,
) -> list[tuple[SemanticModelIssue, str | None]]:

    found = _Found()
    _templates(native, [], found, strict)
    if strict:
        for key in ("cubes", "views"):
            _config_keys(native.get(key), [], found, under=key)
    unknown = set(native) - {"cubes", "views"}
    if unknown:
        found.add(
            "top_level_key",
            [],
            f"顶层只能有 cubes 和 views，多了 {sorted(unknown)}",
            legacy="原生模型顶层仅接受 cubes 和 views",
        )
    top: dict[str, dict[str, dict[str, Any]]] = {}
    for key, code, message in (
        ("cubes", "empty_cubes", "模型里还没有表"),
        ("views", "view_none", "还没有视图：下游只看得到视图，至少建一个"),
    ):
        items = native.get(key)
        if items is not None and not isinstance(items, list):
            found.add("top_level_key", [key], f"{key} 必须是数组", legacy=f"{key} 必须是非空数组")
            top[key] = {}
            continue
        if not items:
            found.add(code, [], message, legacy=f"{key} 必须是非空数组")
        top[key] = _named(items or [], key, [key], found)
    if any(issue.code == "top_level_key" for issue, _ in found.items):
        return found.items
    cubes, views = top["cubes"], top["views"]
    for name in sorted(cubes.keys() & views.keys()):
        found.add(
            "duplicate_name",
            ["views", name],
            f"视图 {name} 与表同名，模型表和视图不能重名",
            legacy="cube 与 view 不能同名",
        )
    for name in cubes:
        if name not in bound:
            found.add(
                "binding_missing",
                ["cubes", name, "binding"],
                f"{name} 没有绑定数据表",
                legacy="每个 cube 必须且只能有一个数据集绑定",
            )
    for name in sorted(bound - cubes.keys()):
        found.add(
            "binding_unavailable",
            ["cubes", name, "binding"],
            f"绑定 {name} 对应的表不在模型里",
            legacy="每个 cube 必须且只能有一个数据集绑定",
        )

    members: dict[str, dict[str, dict[str, dict[str, Any]]]] = {}
    joins: dict[str, dict[str, dict[str, Any]]] = {}
    for name, cube in cubes.items():
        if any(key in cube for key in _SOURCE_KEYS):
            found.add(
                "cube_source_override",
                ["cubes", name],
                f"{name} 的数据源由快照绑定生成，不能写 sql、sql_table、extends 或 data_source",
                legacy=f"{name} 的数据源由快照绑定生成，不能覆盖 SQL 或继承数据源",
            )
        dataset = datasets.get(name)
        members[name] = {
            kind: _named(cube.get(kind, []), f"{name}.{kind}", ["cubes", name, kind], found)
            for kind in _MEMBER_KINDS
        }
        _member_conflicts(name, members[name], found)
        if dataset is not None:
            _primary_key(name, members[name]["dimensions"], dataset, found)
        joins[name] = _named(
            cube.get("joins", []),
            f"{name}.joins",
            ["cubes", name, "joins"],
            found,
            duplicate_code="duplicate_join",
        )
        for target, join in joins[name].items():
            _join_shape(name, target, join, cubes, found)
        pre_aggregations = _named(
            cube.get("pre_aggregations", []),
            f"{name}.pre_aggregations",
            ["cubes", name],
            found,
            append=False,
        )
        for rollup in pre_aggregations.values():
            _pre_aggregation(name, rollup, members[name]["measures"], found)

        if any(
            value and str(key).replace("_", "").lower() == "preaggregations"
            for key, value in cube.items()
        ):
            found.add(
                "preagg_disabled",
                ["cubes", name],
                f"{name}：这个模型定义了预聚合，目前不生效",
                severity="warning",
            )
    for view_name, view in views.items():
        _view_paths(view_name, view, cubes, joins, found)

    if strict:
        valid = {
            name: {
                target: join
                for target, join in cube_joins.items()
                if target in cubes
                and target != name
                and _text(join.get("relationship")) in _RELATIONSHIPS
                and isinstance(join.get("sql"), str)
                and join["sql"].strip()
            }
            for name, cube_joins in joins.items()
        }
        for name in cubes:
            _strict_cube(name, cubes[name], joins[name], found)
            _strict_members(name, members[name], datasets.get(name), valid, found)
            _member_refs(name, members, found)
            _naming(name, members[name]["measures"], found)
            for target, join in valid[name].items():
                _strict_join(name, target, join, members, datasets, found)
        _strict_graph(cubes, views, valid, found)
        for view_name, view in views.items():
            _strict_view(view_name, view, cubes, members, found)
        _names(cubes, views, members, found)
        _unused_columns(native, members, row_member, found)
        _executed_text(native, found)
    _current_user(native, found)
    return found.items


def _unused_columns(
    native: dict[str, Any],
    members: dict[str, dict[str, dict[str, dict[str, Any]]]],
    row_member: RowMembers,
    found: _Found,
) -> None:

    hits = [
        position
        for position, (issue, _) in enumerate(found.items)
        if issue.code == "unknown_column"
        and len(issue.path) == 4
        and issue.path[2] in _MEMBER_KINDS
    ]
    if not hits:
        return
    reached = _reachable(native, members, row_member)
    for position in hits:
        issue, legacy = found.items[position]
        if (issue.path[1], issue.path[3]) in reached:
            continue
        found.items[position] = (
            issue.model_copy(
                update={
                    "severity": "warning",
                    "message": f"{issue.message}；没有视图或别的字段在用它，不挡上线，"
                    "建议从模型里删掉",
                }
            ),
            legacy,
        )


_WORD = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")
_DOTTED = re.compile(r"([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_]*)")


def _tokens(value: Any) -> tuple[set[str], set[tuple[str, str]]]:
    text = json.dumps(value, ensure_ascii=False)
    return set(_WORD.findall(text)), set(_DOTTED.findall(text))


def _reachable(
    native: dict[str, Any],
    members: dict[str, dict[str, dict[str, dict[str, Any]]]],
    row_member: RowMembers,
) -> set[tuple[str, str]]:

    reached: set[tuple[str, str]] = set()
    pending: list[tuple[str, str]] = []
    rows = {row_member} if isinstance(row_member, str) else set(row_member or ())

    def reach(key: tuple[str, str]) -> None:
        if key not in reached:
            reached.add(key)
            pending.append(key)

    def mark(cube: str, words: set[str], dotted: set[tuple[str, str]]) -> None:
        for other, kinds in members.items():
            for items in kinds.values():
                for name in items:
                    if (other == cube and name in words) or (other, name) in dotted:
                        reach((other, name))

    for cube, kinds in members.items():
        for items in kinds.values():
            for name, member in items.items():
                if (
                    member.get("primary_key") is True
                    or f"{cube}.{name}" in rows
                    or views_using(native, cube, name)
                ):
                    reach((cube, name))
    cubes = native.get("cubes")
    for item in cubes if isinstance(cubes, list) else []:
        if isinstance(item, dict) and item.get("name") in members:
            for key in ("joins", "pre_aggregations", "hierarchies"):
                mark(item["name"], *_tokens(item.get(key) or []))
    while pending:
        cube, name = pending.pop()
        for items in members[cube].values():
            if name in items:
                mark(cube, *_tokens(items[name]))
    return reached


def _current_user(native: dict[str, Any], found: _Found) -> None:

    for kind in ("cubes", "views"):
        items = native.get(kind)
        for item in items if isinstance(items, list) else []:
            if not isinstance(item, dict):
                continue
            text = json.dumps(item, ensure_ascii=False)
            if "SECURITY_CONTEXT" in text or "COMPILE_CONTEXT" in text:
                found.add(
                    "model.current_user",
                    [kind, str(item.get("name", ""))],
                    "这里引用了当前用户。如果是在做行权限，请用行权限规则——这种写法不受平台检查，"
                    "也不会出现在权限解释里",
                    severity="warning",
                )


def _member_conflicts(
    cube: str, members: dict[str, dict[str, dict[str, Any]]], found: _Found
) -> None:
    seen: dict[str, str] = {}
    for kind in _MEMBER_KINDS:
        for member in members[kind]:
            if member in seen:
                found.add(
                    "member_name_conflict",
                    ["cubes", cube, kind, member],
                    f"{cube} 的{_KIND_LABEL[kind]} {member} 与{_KIND_LABEL[seen[member]]}重名",
                    legacy=f"{cube} 的维度、度量和分段需要不同成员名",
                )
            else:
                seen[member] = kind


def _keys(
    name: str,
    datasets: Mapping[str, DatasetSpec | None],
    members: Mapping[str, dict[str, dict[str, dict[str, Any]]]],
) -> list[str]:

    spec = datasets.get(name)
    if spec is not None and spec.primary_key:
        return list(spec.primary_key)
    return [
        str(member.get("sql", "")).removeprefix("{CUBE}.").strip('"')
        for member in members.get(name, {}).get("dimensions", {}).values()
        if member.get("primary_key")
    ]


def _primary_key(
    cube: str, dimensions: dict[str, dict[str, Any]], dataset: DatasetSpec, found: _Found
) -> None:
    if not dataset.primary_key:
        return
    columns = []
    for member_name, member in dimensions.items():
        if member.get("primary_key"):
            sql = member.get("sql", "")
            if not isinstance(sql, str):
                found.add(
                    "primary_key_mismatch",
                    ["cubes", cube, "dimensions", member_name],
                    f"{cube} 的主键维度 {member_name} 必须引用物理主键列",
                    legacy=f"{cube} 的主键必须引用物理主键列",
                )
                return
            columns.append(sql.removeprefix("{CUBE}.").strip('"'))
    if sorted(columns) != sorted(dataset.primary_key):
        found.add(
            "primary_key_mismatch",
            ["cubes", cube],
            f"{cube} 的主键由数据粒度决定，必须是 {dataset.primary_key}，不能修改",
            legacy=f"{cube} 必须将真实主键 {dataset.primary_key} 的各列声明为 primary_key 维度",
        )


def _join_shape(
    cube: str, target: str, join: dict[str, Any], cubes: dict[str, Any], found: _Found
) -> None:
    path = ["cubes", cube, "joins", target]
    legacy = f"{cube} 关联目标不存在或直接自关联；同表请添加不同 cube 别名: {target}"
    if target not in cubes:
        found.add("join_target_missing", path, f"{cube} 关联的表 {target} 不存在", legacy=legacy)
    elif target == cube:
        found.add(
            "self_join",
            path,
            f"{cube} 不能自己关联自己；需要两种角色请添加角色副本（再建一个 cube 绑定同一数据表）",
            legacy=legacy,
        )
    relationship = join.get("relationship")
    if not isinstance(relationship, str) or relationship not in _RELATIONSHIPS:
        found.add(
            "join_relationship",
            path,
            f"{cube} → {target} 请选择基数：多对一、一对多或一对一",
            legacy=f"{cube} → {target} 必须明确关联基数",
        )
    if not isinstance(join.get("sql"), str) or not join["sql"].strip():
        found.add(
            "join_sql_missing",
            path,
            f"{cube} → {target} 缺少关联条件",
            legacy=f"{cube} → {target} 缺少关联条件",
        )


def _pre_aggregation(
    cube: str, rollup: dict[str, Any], measures: dict[str, dict[str, Any]], found: _Found
) -> None:
    if rollup.get("type", "rollup") != "rollup" or rollup.get("external") is not True:
        found.add(
            "preagg_invalid",
            ["cubes", cube],
            f"{cube} 的预聚合只允许外部汇总（external rollup）",
            legacy=f"{cube} 的预聚合只允许外部汇总（external rollup）",
        )
    rollup_measures = rollup.get("measures", [])
    if not isinstance(rollup_measures, list) or any(
        not isinstance(member, str) or member not in measures for member in rollup_measures
    ):
        message = f"{cube} 的预聚合引用了不存在的度量"
        found.add("preagg_invalid", ["cubes", cube], message, legacy=message)


def _view_paths(
    view_name: str,
    view: dict[str, Any],
    cubes: dict[str, Any],
    joins: dict[str, dict[str, dict[str, Any]]],
    found: _Found,
) -> None:
    inclusions = view.get("cubes")
    if not isinstance(inclusions, list) or not inclusions:
        found.add(
            "view_empty",
            ["views", view_name],
            f"视图 {view_name} 还没有任何路径",
            legacy=f"视图 {view_name} 至少需要一条成员路径",
        )
        return
    for inclusion in inclusions:
        if not isinstance(inclusion, dict) or not isinstance(inclusion.get("join_path"), str):
            found.add(
                "view_path_invalid",
                ["views", view_name],
                f"视图 {view_name} 有一条路径缺少 join_path",
                legacy=f"视图 {view_name} 缺少 join_path",
            )
            continue
        join_path = inclusion["join_path"]
        path = join_path.split(".")
        at = ["views", view_name, "cubes", join_path]
        if any(name not in cubes for name in path):
            found.add(
                "view_path_invalid",
                at,
                f"视图 {view_name} 的路径 {join_path} 包含不存在的表",
                legacy=f"视图 {view_name} 的路径包含未知 cube",
            )
            continue
        for source, target in zip(path, path[1:], strict=False):
            if target not in joins.get(source, {}):
                found.add(
                    "view_path_invalid",
                    at,
                    f"视图 {view_name} 的路径 {join_path} 里 {source} → {target} 没有声明关联"
                    "（或方向相反）；编译能过，查询时会报「找不到关联路径」",
                    legacy=f"视图 {view_name} 的路径未声明关联: {source} → {target}",
                )
                break


def _names(
    cubes: dict[str, Any],
    views: dict[str, Any],
    members: dict[str, dict[str, dict[str, dict[str, Any]]]],
    found: _Found,
) -> None:
    paths = [["cubes", name] for name in cubes] + [["views", name] for name in views]
    paths += [
        ["cubes", cube, kind, member]
        for cube, kinds in members.items()
        for kind, items in kinds.items()
        for member in items
    ]
    for path in paths:
        if keyword.iskeyword(path[-1]):
            found.add(
                "python_keyword_name",
                path,
                f"{path[-1]} 是 Python 关键字，被 {{{path[-1]}}} 引用时"
                "查询引擎会编译失败，建议改名",
                severity="warning",
            )


def _null_attrs(
    item: Mapping[str, Any],
    keys: Iterable[str],
    path: list[str],
    subject: str,
    found: _Found,
) -> None:

    for key in keys:
        if key in item and item[key] is None:
            found.add(
                "null_attribute",
                path,
                f"{subject} 的 {key} 是空值（null）：删掉这一行或写上文字",
            )


def _strict_cube(
    cube: str,
    raw: dict[str, Any],
    cube_joins: dict[str, dict[str, Any]],
    found: _Found,
) -> None:
    _null_attrs(raw, _CUBE_TEXT_KEYS, ["cubes", cube], f"表 {cube}", found)
    if "synonyms" in raw:
        found.add(
            "misplaced_synonyms",
            ["cubes", cube],
            f"表 {cube} 不能写顶层 synonyms（查询引擎编译会报错），"
            "同义词请写进成员或视图的 meta.synonyms",
        )
    for target, join in cube_joins.items():
        _null_attrs(
            join,
            _JOIN_TEXT_KEYS,
            ["cubes", cube, "joins", target],
            f"关联 {cube} → {target}",
            found,
        )


def _strict_members(
    cube: str,
    members: dict[str, dict[str, dict[str, Any]]],
    dataset: DatasetSpec | None,
    joins: dict[str, dict[str, dict[str, Any]]],
    found: _Found,
) -> None:
    joined = bool(joins[cube]) or any(cube in targets for targets in joins.values())
    columns = {column.column for column in dataset.columns} if dataset else None
    for kind in _MEMBER_KINDS:
        for name, member in members[kind].items():
            path = ["cubes", cube, kind, name]
            subject = f"{_KIND_LABEL[kind]} {name}"
            if name == "__shuzi_snapshot_id":
                found.add("reserved_member", path, "__shuzi_snapshot_id 是平台保留成员名")
            _null_attrs(member, _MEMBER_TEXT_KEYS, path, subject, found)
            if "synonyms" in member:
                found.add(
                    "misplaced_synonyms",
                    path,
                    f"{subject} 的 synonyms 不能写在成员顶层（查询引擎编译会报错），"
                    "请改写进 meta.synonyms",
                )
            member_type = _text(member.get("type"))

            multi_stage = member.get("multi_stage", member.get("multiStage")) is True
            if kind == "dimensions" and member_type not in _DIMENSION_TYPES:
                found.add("member_type", path, f"维度 {name} 的类型 {member.get('type')!r} 不合法")
            elif kind == "measures" and not (
                member_type in _MEASURE_TYPES or (member_type in _MULTI_STAGE_TYPES and multi_stage)
            ):
                found.add("member_type", path, f"度量 {name} 的类型 {member.get('type')!r} 不合法")
            sql = member.get("sql")
            if not isinstance(sql, str) or not sql.strip():
                exempt = (kind == "measures" and (member_type == "count" or multi_stage)) or (
                    kind == "dimensions" and ("case" in member or member_type in {"geo", "switch"})
                )
                if not exempt:
                    found.add("member_sql_missing", path, f"{subject} 缺少 sql")
                elif "sql" in member and sql is None:
                    found.add(
                        "null_attribute",
                        path,
                        f"{subject} 的 sql 是空值（null）：删掉这一行或写上表达式",
                    )
                continue
            if columns is not None:
                missing = _missing_columns(cube, sql, columns)
                if missing:
                    found.add(
                        "unknown_column",
                        path,
                        f"{_KIND_LABEL[kind]} {name} 引用的列在绑定的数据表里已经没有了："
                        + listing(missing)
                        + closest_hint(missing, columns),
                    )
            if joined and _bare_column(sql):
                found.add(
                    "unqualified_column",
                    path,
                    f"{cube} 参与关联，{name} 却用了裸列名；关联后列名可能有歧义，"
                    '建议写成 {CUBE}."列名"',
                    severity="warning",
                )


def listing(items: list[str], limit: int = 5, unit: str = "个") -> str:

    shown = "、".join(items[:limit])
    return shown + (f" 等 {len(items)} {unit}" if len(items) > limit else "")


def closest_hint(missing: list[str], columns: set[str]) -> str:

    lowered = {c.lower(): c for c in columns}
    hints = []
    for column in missing:
        near = difflib.get_close_matches(column.lower(), list(lowered), n=1, cutoff=0.75)
        if near:
            hints.append(f"{column} → {lowered[near[0]]}")
    return f"（是不是：{'，'.join(hints)}）" if hints else ""


def _missing_columns(cube: str, sql: str, columns: set[str]) -> list[str]:

    refs = [(column, quoted) for ref, column, quoted in _refs(sql) if ref in {"CUBE", cube}]

    single = _single_column(sql)
    if single is not None:
        refs.append(single)
    return sorted(
        {
            column
            for column, quoted in refs
            if column not in columns and (quoted or column.lower() not in columns)
        }
    )


def referenced_columns(cube: str, sql: str) -> set[str]:

    return set(_missing_columns(cube, sql, set()))


def _member_targets(
    cube: str, member: dict[str, Any], members: dict[str, dict[str, dict[str, dict[str, Any]]]]
) -> set[tuple[str, str]]:

    texts = [member.get("sql")] + [
        f.get("sql") for f in member.get("filters") or [] if isinstance(f, dict)
    ]
    out: set[tuple[str, str]] = set()
    for text in texts:
        if not isinstance(text, str):
            continue
        for match in _MEMBER_REF.finditer(_SQL_STRING.sub("''", text)):
            head, tail = match.group(1), match.group(2)
            if head in _CONTEXT_VARS:
                continue
            if tail is None:
                out.add((cube, head))
            else:
                out.add((cube if head in _SELF else head, tail))
    return out


def stale_members(
    native: dict[str, Any],
    columns: Mapping[str, set[str]],
    *,
    row_member: RowMembers = None,
) -> list[tuple[str, str, str]]:

    scratch = _Found()
    cubes = _named(native.get("cubes") or [], "cubes", ["cubes"], scratch)
    members = {
        name: {
            kind: _named(cube.get(kind) or [], kind, ["cubes", name, kind], scratch)
            for kind in _MEMBER_KINDS
        }
        for name, cube in cubes.items()
    }
    reached = _reachable(native, members, row_member)
    stale: set[tuple[str, str]] = {
        (cube, name)
        for cube, known in columns.items()
        for items in members.get(cube, {}).values()
        for name, member in items.items()
        if (cube, name) not in reached
        and isinstance(member.get("sql"), str)
        and _missing_columns(cube, member["sql"], known)
    }
    grew = bool(stale)
    while grew:
        grew = False
        for cube, kinds in members.items():
            for items in kinds.values():
                for name, member in items.items():
                    key = (cube, name)
                    if key in stale or key in reached:
                        continue
                    if _member_targets(cube, member, members) & stale:
                        stale.add(key)
                        grew = True
    return sorted(
        (cube, kind, name)
        for cube, kinds in members.items()
        for kind, items in kinds.items()
        for name in items
        if (cube, name) in stale
    )


def without_members(native: dict[str, Any], drop: Iterable[tuple[str, str, str]]) -> dict[str, Any]:

    gone = set(drop)
    cubes = []
    for cube in native.get("cubes") or []:
        if not isinstance(cube, dict):
            cubes.append(cube)
            continue
        out = dict(cube)
        for kind in _MEMBER_KINDS:
            items = cube.get(kind)
            if isinstance(items, list):
                out[kind] = [
                    m
                    for m in items
                    if not (isinstance(m, dict) and (cube.get("name"), kind, m.get("name")) in gone)
                ]
        cubes.append(out)
    return {**native, "cubes": cubes}


def _member_refs(
    cube: str, members: dict[str, dict[str, dict[str, dict[str, Any]]]], found: _Found
) -> None:

    def names(of: str) -> set[str]:
        return {name for kind in _MEMBER_KINDS for name in members[of][kind]}

    own = names(cube)
    for kind in _MEMBER_KINDS:
        for name, member in members[cube][kind].items():
            texts = [member.get("sql")] + [
                f.get("sql") for f in member.get("filters") or [] if isinstance(f, dict)
            ]
            missing: set[str] = set()
            for text in texts:
                if not isinstance(text, str):
                    continue
                for match in _MEMBER_REF.finditer(_SQL_STRING.sub("''", text)):
                    head, tail = match.group(1), match.group(2)
                    if head in _CONTEXT_VARS:
                        continue
                    if tail is None:
                        if head not in _SELF and head not in members and head not in own:
                            missing.add(head)
                        continue
                    target = cube if head in _SELF else head
                    if target in members and tail not in names(target):
                        missing.add(f"{head}.{tail}")
            if missing:
                found.add(
                    "unknown_member",
                    ["cubes", cube, kind, name],
                    f"{name} 引用的成员不存在（拼写错了？），部署时查询引擎编译会失败："
                    + listing(sorted(missing)),
                )


_INTERMEDIATE = ("rows_", "base_")


def _naming(cube: str, measures: dict[str, dict[str, Any]], found: _Found) -> None:

    for name, measure in measures.items():
        if (
            name.startswith(_INTERMEDIATE)
            and measure.get("public", measure.get("shown")) is not False
        ):
            found.add(
                "naming_intermediate_public",
                ["cubes", cube, "measures", name],
                f"{name} 按命名规范是中间量（rows_ / base_ 开头），却对下游公开了；"
                "只给别的度量引用的话设为不公开",
                severity="warning",
            )


def _refs(sql: str) -> list[tuple[str, str, bool]]:
    return [
        (match.group(1), _column(match.group(2), match.group(3)), match.group(2) is not None)
        for match in _COLUMN_REF.finditer(sql)
    ]


def _single_column(sql: str) -> tuple[str, bool] | None:

    match = _SINGLE_COLUMN.fullmatch(sql)
    if match is None:
        return None
    if match.group(1) is not None:
        return match.group(1).replace('""', '"'), True
    word = match.group(2)
    if word.lower() in _SQL_LITERALS | _SQL_NILADIC:
        return None
    return word, False


def _bare_column(sql: str) -> bool:

    rest = _SQL_STRING.sub(" ", _BRACE_WITH_COLUMN.sub(" ", sql))
    bare = re.fullmatch(r"\s*([A-Za-z_][A-Za-z0-9_]*)\s*", rest)
    return '"' in rest or (bare is not None and bare.group(1).lower() not in _SQL_LITERALS)


def _strict_join(
    cube: str,
    target: str,
    join: dict[str, Any],
    members: dict[str, dict[str, dict[str, dict[str, Any]]]],
    datasets: Mapping[str, DatasetSpec | None],
    found: _Found,
) -> None:
    path = ["cubes", cube, "joins", target]
    sql = join["sql"]
    own = {member for items in members[cube].values() for member in items}
    foreign = sorted(
        {
            match.group(1)
            for match in _BRACE.finditer(sql)
            if match.group(1) not in {"CUBE", cube, target} | own | _CONTEXT_VARS
        }
    )
    if foreign:
        found.add(
            "join_foreign_cube",
            path,
            f"{cube} → {target} 的关联条件引用了两端以外的成员：{listing(foreign)}",
        )

    one_side = {"many_to_one": [target], "one_to_many": [cube], "one_to_one": [cube, target]}
    for side in one_side.get(str(join.get("relationship")), []):
        if datasets.get(side) is not None and not _keys(side, datasets, members):
            found.add(
                "join_side_without_key",
                path,
                f"{side} 没有主键：关联时要靠它判断一侧唯一、给放大的合计去重。"
                f"在模型里给 {side} 标主键维度（平台不校验它唯一）",
            )
    pairs = join_pairs(sql, cube, target)
    if pairs is None:
        found.add(
            "join_custom_unverified",
            path,
            f"{cube} → {target} 是自定义关联条件，未核对主键覆盖",
            severity="info",
        )
        return
    source_spec, target_spec = datasets.get(cube), datasets.get(target)
    source_types = {c.column: c.type for c in source_spec.columns} if source_spec else None
    target_types = {c.column: c.type for c in target_spec.columns} if target_spec else None
    for side, types, columns in (
        (cube, source_types, [s for s, _ in pairs]),
        (target, target_types, [t for _, t in pairs]),
    ):
        missing = sorted({c for c in columns if types is not None and c not in types})
        if missing:
            found.add(
                "unknown_column",
                path,
                f"{cube} → {target} 的关联列不在绑定表里："
                + listing([f"{side}.{column}" for column in missing]),
            )
    if source_types is not None and target_types is not None:
        for source_column, target_column in pairs:
            left = _FAMILY.get(source_types.get(source_column, ""))
            right = _FAMILY.get(target_types.get(target_column, ""))
            if left and right and left != right:
                found.add(
                    "join_key_type_mismatch",
                    path,
                    f"{cube}.{source_column}（{left}）= {target}.{target_column}（{right}），"
                    "查询时数据库会报错",
                )
    relationship = join["relationship"]
    one_sides = {
        "many_to_one": [(target, target_spec, [t for _, t in pairs])],
        "one_to_many": [(cube, source_spec, [s for s, _ in pairs])],
        "one_to_one": [
            (cube, source_spec, [s for s, _ in pairs]),
            (target, target_spec, [t for _, t in pairs]),
        ],
    }[relationship]
    for side, spec, columns in one_sides:
        keys = _keys(side, datasets, members)
        if spec is None or not keys:
            continue
        covered = [column for column in keys if column in columns]
        if len(covered) == len(keys):
            continue
        if covered:
            lacking = [column for column in keys if column not in columns]
            found.add(
                "join_key_partial_pk",
                path,
                f"{side} 的主键是 ({', '.join(keys)})，关联缺 {', '.join(lacking)}；"
                "不补齐的话一侧不唯一，SUM 会被静默放大",
            )
        else:
            found.add(
                "join_key_not_pk",
                path,
                f"{side} 一侧的关联列 ({', '.join(columns)}) 不是主键，基数无法静态核对；"
                "实际不唯一时合计会被放大",
                severity="warning",
            )

    multiplied = {"one_to_many": cube, "many_to_one": target}.get(relationship)
    if multiplied is None:
        return
    key_count = len(_keys(multiplied, datasets, members))
    if key_count > 1 and any(
        _text(m.get("type")) in _MULTIPLIABLE for m in members[multiplied]["measures"].values()
    ):
        found.add(
            "composite_key_dedup",
            path,
            f"【存疑】{multiplied} 是复合主键且在这条关联里会被放大；查询引擎当前版本的去重键把"
            "主键列直接拼接、中间没有分隔符，理论上可能碰撞（未用数据复现）。"
            "建议在数据集层提供单列代理键",
            severity="warning",
        )


def _strict_graph(
    cubes: dict[str, Any],
    views: dict[str, Any],
    joins: dict[str, dict[str, dict[str, Any]]],
    found: _Found,
) -> None:
    for source in sorted(joins):
        for target in sorted(joins[source]):
            back = joins.get(target, {}).get(source)
            if back is None or source > target:
                continue
            inverse = _INVERSE[joins[source][target]["relationship"]] == back["relationship"]
            found.add(
                "bidirectional_join",
                ["cubes", source, "joins", target],
                f"{source} 与 {target} 互相关联，视图会按根表方向钉住其中一条"
                + ("" if inverse else "；两条的基数不互逆，请核对"),
                severity="info" if inverse else "warning",
            )
    connected = {name for name, targets in joins.items() if targets}
    connected |= {target for targets in joins.values() for target in targets}
    on_paths = {
        segment
        for view in views.values()
        for inclusion in _inclusions(view)
        for segment in inclusion["join_path"].split(".")
    }
    for name in cubes:
        if name not in connected:
            found.add(
                "isolated_cube",
                ["cubes", name],
                f"{name} 没有任何关联，只能以它为根单独建视图",
                severity="info",
            )
        if views and name not in on_paths:
            found.add(
                "cube_unused",
                ["cubes", name],
                f"{name} 不在任何视图的路径上：下游看不到它，但发布时照样钉住它的快照，"
                "快照没准备好会挡住整个模型发布",
                severity="warning",
            )


_MANY = {"one_to_many", "has_many", "hasMany"}
_ONE = {"many_to_one", "belongs_to", "belongsTo"}


def _hop(cubes: dict[str, Any], source: str, target: str) -> str | None:

    for join in (cubes.get(source) or {}).get("joins") or []:
        if isinstance(join, dict) and join.get("name") == target:
            return "many" if join.get("relationship") in _MANY else "one"
    for join in (cubes.get(target) or {}).get("joins") or []:
        if isinstance(join, dict) and join.get("name") == source:
            return "one" if join.get("relationship") in _MANY else "many"
    return None


def _fact_through_fact(
    view_name: str,
    inclusions: list[dict[str, Any]],
    cubes: dict[str, Any],
    exposed: dict[str, dict[tuple[str, str], str]],
    found: _Found,
) -> None:

    facts = {
        join_path.split(".")[-1]
        for sources in exposed.values()
        for (join_path, _name), kind in sources.items()
        if kind == "measures"
    }
    told: set[tuple[str, str]] = set()
    for inclusion in inclusions:
        path = inclusion["join_path"].split(".")
        last = path[-1]
        if last not in facts:
            continue
        for index, earlier in enumerate(path[:-1]):
            if earlier not in facts or earlier == last or (earlier, last) in told:
                continue
            hub = next(
                (
                    path[step]
                    for step in range(index, len(path) - 1)
                    if _hop(cubes, path[step], path[step + 1]) == "many"
                ),
                None,
            )
            if hub is None:
                continue
            told.add((earlier, last))
            found.add(
                "view_fact_through_fact",
                ["views", view_name, "cubes", inclusion["join_path"]],
                f"视图 {view_name}：{last} 的度量要经过 {earlier} 才查得到"
                f"（{inclusion['join_path']}）。"
                f"只查 {last} 也会把 {earlier} 关联进来、按 {hub} 相乘再去重，数据一多就很慢；"
                f"{earlier} 里没有数据的 {hub}，{last} 的数也会被丢掉。改成多事实视图："
                f"{earlier}、{last} 各自多对一关联到 {hub}（还有月份这类共用维度），"
                f"视图里它们和 {hub} 都放在根一级",
                severity="warning",
            )


def _inclusions(view: dict[str, Any]) -> list[dict[str, Any]]:
    items = view.get("cubes")
    return [
        item
        for item in (items if isinstance(items, list) else [])
        if isinstance(item, dict) and isinstance(item.get("join_path"), str)
    ]


def views_using(native: dict[str, Any], cube: str, member: str) -> list[str]:

    found: list[str] = []
    for view in native.get("views") or []:
        if not isinstance(view, dict) or not isinstance(view.get("name"), str):
            continue
        for inclusion in _inclusions(view):
            if inclusion["join_path"].split(".")[-1] != cube:
                continue
            excludes = inclusion.get("excludes")
            if isinstance(excludes, list) and member in excludes:
                continue
            includes = inclusion.get("includes")
            names = {
                item.get("name") if isinstance(item, dict) else item
                for item in (includes if isinstance(includes, list) else [])
            }
            if includes == "*" or member in names:
                found.append(view["name"])
                break
    return found


def _strict_view(
    view_name: str,
    view: dict[str, Any],
    cubes: dict[str, Any],
    members: dict[str, dict[str, dict[str, dict[str, Any]]]],
    found: _Found,
) -> None:
    at = ["views", view_name]
    _null_attrs(view, _VIEW_TEXT_KEYS, at, f"视图 {view_name}", found)
    if "synonyms" in view:
        found.add(
            "misplaced_synonyms",
            at,
            f"视图 {view_name} 的 synonyms 不能写在视图顶层（查询引擎编译会报错），"
            "请改写进 meta.synonyms",
        )
    inclusions = _inclusions(view)
    if not inclusions:
        return
    if len({item["join_path"].split(".")[0] for item in inclusions}) > 1:
        found.add(
            "view_multi_root",
            at,
            f"视图 {view_name} 有多个根（多事实视图）：几张根表的度量一起查时，只能按它们都多对一"
            "关联得到的共用维度分组、筛选，只属于其中一张表的字段会报找不到关联路径",
            severity="info",
        )
    reached: dict[str, str] = {}
    exposed: dict[str, dict[tuple[str, str], str]] = {}
    for inclusion in inclusions:
        join_path = inclusion["join_path"]
        path = join_path.split(".")
        here = [*at, "cubes", join_path]
        _null_attrs(
            inclusion,
            _VIEW_INCLUSION_TEXT_KEYS,
            here,
            f"视图 {view_name} 的路径 {join_path}",
            found,
        )
        twice = set()
        for index, cube in enumerate(path):
            prefix = ".".join(path[: index + 1])
            if reached.setdefault(cube, prefix) != prefix and cube not in twice:
                twice.add(cube)
                found.add(
                    "view_cube_twice",
                    here,
                    f"{cube} 在视图 {view_name} 里经两条路径进入（{reached[cube]} 与 {prefix}），"
                    "查询引擎会静默都走第一条；需要两种含义请为该表添加角色副本",
                )
        last = path[-1]
        kinds = members.get(last) if last in cubes else None
        if "includes" not in inclusion:
            found.add("view_includes_missing", here, f"路径 {join_path} 缺少 includes")
            continue
        includes = inclusion["includes"]

        excludes = inclusion.get("excludes")
        skip = {e for e in excludes if isinstance(e, str)} if isinstance(excludes, list) else set()
        if includes == "*":
            found.add(
                "view_wildcard",
                here,
                f"路径 {join_path} 的 includes 是 *：会暴露主键和技术列，之后新增的成员也会"
                "自动暴露；建议展开为显式列表",
                severity="warning",
            )
            chosen: list[tuple[str, str | None]] = [
                (name, None) for items in (kinds or {}).values() for name in items
            ]
        elif isinstance(includes, list):
            chosen = []
            for include in includes:
                if isinstance(include, dict):
                    item_name = include.get("name")
                    item_subject = (
                        f"视图 {view_name} 的路径 {join_path} 的成员 {item_name}"
                        if isinstance(item_name, str)
                        else f"视图 {view_name} 的路径 {join_path} 的 includes 项"
                    )
                    _null_attrs(include, _VIEW_INCLUDE_ITEM_TEXT_KEYS, here, item_subject, found)
                name = include.get("name") if isinstance(include, dict) else include
                alias = include.get("alias") if isinstance(include, dict) else None
                if not isinstance(name, str):
                    found.add(
                        "view_member_unknown", here, f"路径 {join_path} 的 includes 有无法识别的项"
                    )
                    continue
                chosen.append((name, alias if isinstance(alias, str) else None))
        else:
            found.add(
                "view_includes_missing", here, f"路径 {join_path} 的 includes 必须是 * 或成员列表"
            )
            continue
        if kinds is None:
            continue
        cube_alias = inclusion.get("alias")
        label = cube_alias if isinstance(cube_alias, str) and cube_alias else last
        for name, alias in chosen:
            kind = next((k for k, items in kinds.items() if name in items), None)
            if kind is None:
                found.add("view_member_unknown", here, f"{last} 没有成员 {name}")
                continue
            if name in skip:
                continue
            public = alias or name
            if inclusion.get("prefix") is True:
                public = f"{label}_{public}"
            exposed.setdefault(public, {})[(join_path, name)] = kind
    for public, sources in exposed.items():
        if len(sources) > 1:
            detail = "、".join(
                f"{join_path}.{name}（{_KIND_LABEL[kind]}）"
                for (join_path, name), kind in sources.items()
            )
            found.add(
                "view_name_collision",
                [*at, "members", public],
                f"视图 {view_name} 的对外名称 {public} 重复：{detail}；"
                "跨类型重名不会报错，查询会取错列",
            )
    _fact_through_fact(view_name, inclusions, cubes, exposed, found)
    if not any(kind == "measures" for sources in exposed.values() for kind in sources.values()):
        found.add(
            "view_no_measure",
            at,
            f"视图 {view_name} 里没有度量：建不了指标，也不能试查询",
            severity="warning",
        )
