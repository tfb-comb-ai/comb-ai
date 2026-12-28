from __future__ import annotations

import re
from typing import Any

import sqlglot
from sqlglot import exp
from sqlglot.errors import SqlglotError

from contracts.errors import ForbiddenError
from contracts.semantic_model import SemanticModelDraft
from modules.governance.tokens import Principal

_REF = re.compile(r"\{([A-Za-z_][A-Za-z0-9_]*)(?:\.([A-Za-z_][A-Za-z0-9_]*))?\}")
_IDENTIFIER = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")


_ADMIN_KEYS = {
    "sql_table",
    "sqlTable",
    "data_source",
    "dataSource",
    "pre_aggregations",
    "preAggregations",
    "access_policy",
    "accessPolicy",
    "rewrite_queries",
    "rewriteQueries",
}
_NODES = {
    "Column",
    "Identifier",
    "Literal",
    "Boolean",
    "Null",
    "Paren",
    "Star",
    "Add",
    "Sub",
    "Mul",
    "Div",
    "Mod",
    "Neg",
    "And",
    "Or",
    "Not",
    "EQ",
    "NEQ",
    "GT",
    "GTE",
    "LT",
    "LTE",
    "Is",
    "NullSafeEQ",
    "NullSafeNEQ",
    "In",
    "Between",
    "Like",
    "ILike",
    "Cast",
    "DataType",
    "DataTypeParam",
    "Distinct",
    "Var",
    "DPipe",
    "Interval",
}
_FUNCTIONS = {
    "CASE",
    "IF",
    "CAST",
    "COALESCE",
    "NULLIF",
    "SUM",
    "COUNT",
    "AVG",
    "MIN",
    "MAX",
    "ABS",
    "ROUND",
    "CEIL",
    "FLOOR",
    "LOWER",
    "UPPER",
    "LENGTH",
    "CHAR_LENGTH",
    "CONCAT",
    "GREATEST",
    "LEAST",
    "TIMESTAMP_TRUNC",
    "EXTRACT",
    "TIME_TO_STR",
    "STR_TO_DATE",
    "DATE",
    "CURRENT_DATE",
    "CURRENT_TIMESTAMP",
    "SUBSTRING",
    "TRIM",
    "REPLACE",
    "LEFT",
    "RIGHT",
    "SPLIT_PART",
    "STR_POSITION",
    "PAD",
    "POWER",
    "SQRT",
    "LN",
    "EXP",
    "SIGN",
    "TRUNC",
    "GROUP_CONCAT",
}
_TYPES = {
    "TEXT",
    "VARCHAR",
    "CHAR",
    "BOOLEAN",
    "INT",
    "BIGINT",
    "SMALLINT",
    "DECIMAL",
    "FLOAT",
    "DOUBLE",
    "DATE",
    "TIMESTAMP",
    "TIMESTAMPTZ",
}


def _scalar(sql: str, cubes: set[str]) -> bool:
    return _unsafe(sql, cubes) is None


def _unsafe(sql: str, cubes: set[str], members: frozenset[str] = frozenset()) -> str | None:

    if "__delegated_reference_" in sql:
        return "保留的占位写法"
    bad_reference = False
    markers: dict[str, bool] = {}

    def reference(match: re.Match[str]) -> str:
        nonlocal bad_reference
        cube, member = match.groups()
        own = member is None and cube in members and cube not in cubes | {"CUBE"}
        if not own and cube not in cubes | {"CUBE"}:
            bad_reference = True
        marker = f"__delegated_reference_{len(markers)}__"

        markers[marker] = member is not None or own
        return marker

    resolved = _REF.sub(reference, sql)
    if bad_reference or "{" in resolved or "}" in resolved:
        return "引用了不在这个模型里的 cube"
    try:
        statements = sqlglot.parse(resolved, read="postgres")
    except SqlglotError:
        return "解析不了的 SQL"
    if len(statements) != 1 or statements[0] is None:
        return "多条语句"
    seen: dict[str, int] = dict.fromkeys(markers, 0)
    aliases = cubes | {"CUBE"} | {marker for marker, member in markers.items() if not member}
    for node in statements[0].walk():
        if type(node).__name__ in _NODES:
            pass
        elif isinstance(node, exp.Func):
            if node.sql_name() not in _FUNCTIONS:
                name = node.name if isinstance(node, exp.Anonymous) else node.sql_name()
                return f"函数 {name.upper()}"
        elif type(node).__name__ not in _NODES:
            kind = type(node).__name__
            return "子查询" if kind in {"Subquery", "Select", "From", "Table"} else f"写法 {kind}"
        if isinstance(node, exp.Column) and (
            node.db or node.catalog or (node.table and node.table not in aliases)
        ):
            return f"引用了模型外的表 {node.table}"
        if isinstance(node, exp.Identifier) and node.name in markers:
            parent = node.parent
            member = markers[node.name]

            if (
                node.args.get("quoted")
                or not isinstance(parent, exp.Column)
                or (member and (parent.table or parent.this is not node))
                or (not member and parent.args.get("table") is not node)
            ):
                return "成员引用放在了不该放的位置"
            seen[node.name] += 1
        if isinstance(node, exp.DataType) and node.this.name not in _TYPES:
            return f"类型 {node.this.name}"
    return None if all(count == 1 for count in seen.values()) else "成员引用放在了不该放的位置"


def require_safe_publication(principal: Principal, draft: SemanticModelDraft) -> None:
    if principal.is_admin:
        return
    cube_entries = draft.native.get("cubes", [])
    if not isinstance(cube_entries, list):
        raise ForbiddenError("模型结构超出安全定义范围；验证和发布需要平台管理员")
    names = {cube.get("name") for cube in cube_entries if isinstance(cube, dict)}
    if names and all(
        isinstance(name, str)
        and (binding := draft.bindings.get(name)) is not None
        and binding.registration_id
        for name in names
    ):
        return
    cubes = {
        cube["name"]
        for cube in cube_entries
        if isinstance(cube, dict) and isinstance(cube.get("name"), str)
    }

    def reject(path: tuple[str, ...], why: str = "") -> None:
        location = ".".join(path) or "native"
        detail = f"（用到了{why}）" if why else ""
        raise ForbiddenError(
            f"模型 {location} 包含超出安全表达式范围的 SQL 或配置{detail}；"
            "验证和发布需要平台管理员。安全表达式只允许本模型里的列、常用计算和函数，"
            "不能有子查询、别的表或不认识的函数"
        )

    def own_members(path: tuple[str, ...]) -> frozenset[str]:

        if len(path) < 2 or path[0] != "cubes" or not path[1].isdigit():
            return frozenset()
        cube = cube_entries[int(path[1])]
        if not isinstance(cube, dict):
            return frozenset()
        items = [m for key in ("dimensions", "measures") for m in (cube.get(key) or [])]
        return frozenset(
            m["name"] for m in items if isinstance(m, dict) and isinstance(m.get("name"), str)
        )

    def visit(value: Any, path: tuple[str, ...] = ()) -> None:
        if isinstance(value, list):
            for index, item in enumerate(value):
                visit(item, (*path, str(index)))
        elif isinstance(value, dict):
            for key, item in value.items():
                at = (*path, key)

                if key in _ADMIN_KEYS or (
                    key.lower().startswith("sql") and key not in {"sql", "sql_alias", "sqlAlias"}
                ):
                    reject(at)
                if key == "sql":
                    why = (
                        _unsafe(item, cubes, own_members(path))
                        if isinstance(item, str)
                        else "不是文本"
                    )
                    if why:
                        reject(at, why)
                if key in {"alias", "sql_alias", "sqlAlias"} and (
                    not isinstance(item, str) or not _IDENTIFIER.fullmatch(item)
                ):
                    reject(at)

                if key != "meta":
                    visit(item, at)

    visit(draft.native)
