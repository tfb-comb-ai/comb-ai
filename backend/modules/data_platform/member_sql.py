from __future__ import annotations

import re
import unicodedata
from functools import lru_cache
from typing import Any, NamedTuple

from sqlglot import exp

from contracts.errors import AppError
from core.sql_gate import parse_single_select

_NAME = r"[A-Za-z_][A-Za-z0-9_]*"
_REFERENCE = re.compile(rf"{_NAME}(?:\.{_NAME})*")
_TOKEN = re.compile(
    r"\\(?P<escaped>.?)"
    rf"|\{{\s*(?P<name>{_NAME}(?:\.{_NAME})*)\s*\}}(?!['\"])"
    rf"|\{{\s*(?:FILTER_PARAMS|SECURITY_CONTEXT)(?:\.{_NAME})+\.(?:filter|requiredFilter)"
    rf"\(\s*(?P<quote>['\"])(?P<column>{_NAME}(?:\.{_NAME})*)(?P=quote)\s*\)\s*\}}"
    r"|[{}]",
    re.S,
)

_ESCAPES = {
    **{"\\": "\\", "'": "'", "\n": ""},
    **{"n": "\n", "r": "\r", "t": "\t", "b": "\b", "f": "\f", "v": "\v"},
}


_CODE = {
    *("primarykey", "scheduledrefresh", "unionwithsourcedata", "rewritequeries", "shown"),
    *("public", "subquery", "propagatefilterstosubquery", "incremental", "external"),
    *("useoriginalsqlpreaggregations", "readonly", "prefix", "mask", "extends"),
}

_MEMBERS = {
    *("drillmemberreferences", "drillmembers", "timedimension", "reduceby", "groupby"),
    *("addgroupby", "exclude", "keeponly", "include", "switch", "context", "key", "columns"),
    *("timedimensionreference", "segments", "dimensions", "measures", "rollups"),
    *("segmentreferences", "dimensionreferences", "measurereferences", "rollupreferences"),
    *("dimension", "member", "contextmembers", "views", "viewgroup", "viewgroups"),
    *("includes", "excludes", "levels", "joinpath", "if", "unless"),
}
_SQL = {"sql", "sqltable"}
_LITERAL = re.compile(r"-?\d+(?:\.\d+)?|'[^'\"`\\{}]*'|\"[^'\"`\\{}]*\"")

_INTERNAL = {"constructor", "prototype", "__proto__"}

_QUERIES = re.compile(r"(?:refresh_?key|(?:build|refresh)_?range_?(?:start|end))", re.I)

_ALIAS = re.compile(r"[\w .\-]+")
_PLACEHOLDER = "shuzi_ref_"

_TEXT = {"title", "description"}
_BRACES = {"{": "\\u007b", "}": "\\u007d"}


def key_name(key: object) -> str:

    return re.sub(r"[^a-z0-9]", "", unicodedata.normalize("NFKC", str(key)).lower())


_SNAKE_KEY = re.compile(r"[a-z][a-z0-9]*(?:_[a-z0-9]+)*")
_CAMEL_KEY = re.compile(r"[a-z][A-Za-z0-9]*")


def is_standard_key(key: str, *, snake: bool = False) -> bool:

    return bool(_SNAKE_KEY.fullmatch(key) or (not snake and _CAMEL_KEY.fullmatch(key)))


def standard_key(keys: list[str]) -> str | None:

    for key in sorted(keys, key=lambda k: _SNAKE_KEY.fullmatch(k) is None):
        words = re.sub(r"(?<=[a-z0-9])(?=[A-Z])", "_", key)
        wanted = re.sub(r"_+", "_", words).strip("_").lower()
        if _SNAKE_KEY.fullmatch(wanted):
            return wanted
    return None


class _BrokenError(Exception): ...


def sent_text(text: str, names: set[str] | None = None) -> tuple[str, int]:

    count = 0

    def one(match: re.Match[str]) -> str:
        nonlocal count
        if match["name"]:
            parts = match["name"].split(".")
            known = parts[0] != "SECURITY_CONTEXT" if names is None else parts[0] in names
            if _INTERNAL & set(parts) or not known:
                raise _BrokenError(f"{{{match['name']}}} 引用的表或成员不在模型里")
            count += 1
            return f"{_PLACEHOLDER}{count - 1}_"
        if match["column"]:
            if any(f".{part}" in match[0] for part in _INTERNAL):
                raise _BrokenError("筛选下推只能写表和成员")
            return f"({match['column']} = 1)"
        char = match["escaped"]
        if char is None:
            raise _BrokenError("花括号里只能写 {CUBE}、{表} 或 {表.成员}，前后不能紧挨着引号")
        if char not in _ESCAPES:
            raise _BrokenError("有不支持的反斜杠写法")
        if char == "\\" and match.string[match.end() : match.end() + 1] in ("{", "}"):
            raise _BrokenError("反斜杠后面不能紧跟花括号")
        return _ESCAPES[char]

    if text.endswith("\\"):
        raise _BrokenError("末尾不能是反斜杠")
    return _TOKEN.sub(one, re.sub(r"\r\n?", "\n", text)), count


def _plain(text: str, *, braces: bool = False) -> None:

    if not braces and ("{" in text or "}" in text):
        raise _BrokenError("SQL 以外的文字不能有花括号")
    for match in re.finditer(r"\\(.?)", text, re.S):
        if match[1] in ("", '"', "`") or match.end() == len(text) and match[1] == "\\":
            raise _BrokenError("文字里的反斜杠不能在末尾，也不能紧跟引号")
        if braces and match[1] in ("{", "}"):
            raise _BrokenError("文字里的反斜杠不能紧跟花括号")


def _member(text: str, *, literal: bool) -> None:

    text = text.strip()
    if text in ("", "*") or (literal and _LITERAL.fullmatch(text)):
        return
    inner = text[1:-1].strip() if text[0] == "{" and text[-1] == "}" else text
    if not _REFERENCE.fullmatch(inner) or _INTERNAL & set(inner.split(".")):
        raise _BrokenError("这里只能写成员名、true / false 或数字")


def _parse(text: str, kind: str) -> exp.Query:
    try:
        return parse_single_select(text, kind)
    except AppError as error:
        raise _BrokenError(error.message) from None
    except Exception:
        raise _BrokenError("SQL 解析失败") from None


def _expression(text: str, kind: str) -> exp.Expression:

    root = _parse(f"SELECT COUNT({text}) AS shuzi_value", kind)
    items = root.expressions
    call = items[0].this if len(items) == 1 and isinstance(items[0], exp.Alias) else None
    rest = [key for key, value in root.args.items() if value and key not in {"expressions", "kind"}]
    if not isinstance(root, exp.Select) or rest or not isinstance(call, exp.Count):
        raise _BrokenError("括号或引号对不上")
    return root


def _check(text: str, kind: str, *, query: bool = False, negated: bool = False) -> None:
    reason = _check_cached if len(text) <= CACHED_TEXT else _check_reason
    _raise(reason(text, kind, query, negated))


def _literal(text: str, kind: str) -> None:
    reason = _literal_cached if len(text) <= CACHED_TEXT else _literal_reason
    _raise(reason(text, kind))


def _raise(reason: str | None) -> None:
    if reason is not None:
        raise _BrokenError(reason)


def _check_reason(text: str, kind: str, query: bool, negated: bool) -> str | None:
    try:
        _check_once(text, kind, query=query, negated=negated)
    except _BrokenError as error:
        return str(error)
    return None


def _literal_reason(text: str, kind: str) -> str | None:
    try:
        _literal_once(text, kind)
    except _BrokenError as error:
        return str(error)
    return None


CACHED_TEXT = 10_000
_check_cached = lru_cache(maxsize=8192)(_check_reason)
_literal_cached = lru_cache(maxsize=8192)(_literal_reason)


def _check_once(text: str, kind: str, *, query: bool = False, negated: bool = False) -> None:
    sent, count = sent_text(text)
    root = _parse(sent, kind) if query else _expression(sent, kind)
    used = {
        node.name.lower()
        for node in root.find_all(exp.Identifier)
        if isinstance(node.parent, (exp.Column, exp.Dot)) and not node.args.get("quoted")
    }
    if any(f"{_PLACEHOLDER}{index}_" not in used for index in range(count)):
        raise _BrokenError("{表.成员} 只能写在列名的位置，不能放进引号或注释里")
    if negated and sent.lstrip().startswith("-"):
        _expression(f"0 -{sent}\n", kind)


def _literal_once(text: str, kind: str) -> None:

    sent, _ = sent_text(text)
    value = _expression(f"'{sent}'", kind).expressions[0].this.this
    if not (isinstance(value, exp.Literal) and value.is_string):
        raise _BrokenError("文字里的单引号要写成两个")


class Finding(NamedTuple):
    where: str
    reason: str
    text: str


def problems(model: dict[str, Any], kind: str | None) -> list[str]:

    return [f"{item.where}（{item.reason}）" for item in findings(model, kind)]


def findings(model: dict[str, Any], kind: str | None) -> list[Finding]:

    found = _executed(model)[1]

    return found or (_incomplete(model, kind) if kind else [])


def _names(model: dict[str, Any]) -> set[str]:

    names = {"CUBE", "TABLE", "SECURITY_CONTEXT"}
    for item in [*(model.get("cubes") or []), *(model.get("views") or [])]:
        if isinstance(item, dict):
            names.add(str(item.get("name")))
            for kind in ("dimensions", "measures", "segments"):
                members = item.get(kind)
                for member in members if isinstance(members, list) else []:
                    if isinstance(member, dict):
                        names.add(str(member.get("name")))
    return names


def _executed(model: dict[str, Any]) -> tuple[Any, list[Finding]]:
    found: list[Finding] = []
    names = _names(model)

    def check(value: str, key: str, parents: tuple[str, ...], meta: bool, listed: bool) -> str:
        if key in _CODE or (key == "values" and not listed and not meta):
            _member(value, literal=True)
        elif not (meta or listed) and (
            key == "sql" or (key == "sqltable" and parents == ("", "cubes"))
        ):
            sent_text(value, names)
        elif (
            key in _SQL
            and (listed or key == "sqltable")
            or not meta
            and (key in _MEMBERS or (key in {"url", "value"} and "links" in parents))
        ):
            _member(value, literal=False)
        elif _is_text(key, parents, meta):
            _plain(value, braces=True)
            return value.replace("{", _BRACES["{"]).replace("}", _BRACES["}"])
        else:
            _plain(value)
        return value

    def walk(
        node: Any, where: str, key: str, parents: tuple[str, ...], meta: bool, listed: bool = False
    ) -> Any:

        if isinstance(node, dict):
            out: dict[Any, Any] = {}
            for raw, value in node.items():
                name = str(raw)
                at = f"{where}.{name}" if where else name
                norm = key_name(name)
                try:
                    if name == "__proto__" or not (meta or re.fullmatch(r"[A-Za-z0-9_]+", name)):
                        raise _BrokenError("字段名只能用字母、数字和下划线")
                    _plain(name)
                except _BrokenError as error:
                    found.append(Finding(at, f"键：{error}", name))

                inside = meta or (norm == "meta" and "accesspolicy" not in parents)
                out[raw] = walk(value, at, norm, (*parents, key), inside)
            return out
        if isinstance(node, list):
            items = []
            for index, item in enumerate(node):
                label = item.get("name") if isinstance(item, dict) else None
                at = f"{where}.{label}" if isinstance(label, str) else f"{where}[{index}]"
                items.append(walk(item, at, key, parents, meta, True))
            return items
        if isinstance(node, str):
            try:
                return check(node, key, parents, meta, listed)
            except _BrokenError as error:
                found.append(Finding(where, str(error), node))
        return node

    return walk(model, "", "", (), False), found


def _is_text(key: str, parents: tuple[str, ...], meta: bool) -> bool:

    return not meta and key in _TEXT and not {"viewgroup", "viewgroups"} & set(parents)


def for_cube(model: dict[str, Any]) -> dict[str, Any]:

    sent: dict[str, Any] = _executed(model)[0]
    return sent


def _incomplete(model: dict[str, Any], kind: str) -> list[Finding]:

    found: list[Finding] = []
    negated = "-{" in "".join(_strings(model))
    starred = "/{" in "".join(_strings(model))

    def guard(path: str, check: Any, *args: Any, **options: Any) -> None:
        try:
            check(*args, **options)
        except _BrokenError as error:
            found.append(Finding(path, str(error), str(args[0])))

    def reference(text: str) -> None:
        if not _REFERENCE.fullmatch(text.strip().removeprefix("{").removesuffix("}").strip()):
            raise _BrokenError("这里只能引用一个成员")

    def alias(text: str) -> None:
        if not _ALIAS.fullmatch(text):
            raise _BrokenError("别名只能用文字、数字、空格、下划线、点和横线")

    def sql(value: Any, query: bool) -> None:
        if isinstance(value, (dict, list)):
            raise _BrokenError("SQL 要写成一段文字")
        if isinstance(value, str) and value.strip():
            if starred and value.lstrip().startswith("*"):
                raise _BrokenError("别处写了 /{成员}，这里不能以 * 开头")
            _check(value, kind, query=query, negated=negated)

    def walk(node: Any, path: str, parents: tuple[str, ...]) -> None:
        if isinstance(node, list):
            for index, item in enumerate(node):
                name = item.get("name") if isinstance(item, dict) else None
                walk(item, f"{path}.{name}" if name else f"{path}[{index}]", parents)
            return
        if not isinstance(node, dict):
            return
        parent = parents[-1] if parents else ""
        for key, value in node.items():
            where = f"{path}.{key}" if path else key
            if key in {"sql", "sql_table", "sqlTable"}:
                table = key == "sql" and parents == ("cubes",)
                guard(where, sql, value, table or bool(_QUERIES.fullmatch(parent)))
                continue
            if key == "meta":
                continue
            if isinstance(value, str):
                if key in {"sql_alias", "sqlAlias"}:
                    guard(where, alias, value)
                elif key == "switch" or ("links" in parents and key in {"url", "value"}):
                    guard(where, reference, value)
                elif key in {"label", "value"} and "case" in parents:
                    guard(where, _literal, value, kind)
            elif key == "values" and node.get("type") == "switch" and isinstance(value, list):
                for item in value:
                    guard(where, _literal, str(item), kind)
            walk(value, where, (*parents, key))

    walk({key: model.get(key) for key in ("cubes", "views")}, "", ())
    return found


def _strings(node: Any) -> list[str]:
    if isinstance(node, dict):
        return [text for value in node.values() for text in _strings(value)]
    if isinstance(node, list):
        return [text for value in node for text in _strings(value)]
    return [node] if isinstance(node, str) else []


def message(found: list[str]) -> str:
    shown = "；".join(found[:5]) + (f"；另有 {len(found) - 5} 处" if len(found) > 5 else "")
    return (
        "模型里有不能交给查询引擎的写法：SQL 要是一个完整的表达式，其余文字不能有花括号。"
        f"位置：{shown}"
    )


__all__ = [
    "Finding",
    "findings",
    "for_cube",
    "is_standard_key",
    "key_name",
    "message",
    "problems",
    "sent_text",
    "standard_key",
]
