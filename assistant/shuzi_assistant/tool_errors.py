from __future__ import annotations

import json
import re
from typing import Any

_RULES: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("truncated", ("输出长度上限",)),
    ("repeat", ("重复同一步",)),
    ("unknown_field", ("不在这次查询里", "不是这次查询的度量", "须是这次查询的维度")),
    ("not_found", ("不存在", "没有叫", "找不到", "not found", "Unknown MCP tool")),
    ("unsupported", ("不能做", "不能直接做", "不支持", "not supported")),
    ("permission", ("权限", "无权", "lacks the", "turned off by the platform admin")),
    ("upstream", ("暂时不可用", "超时", "连不上", "HTTP 5", "timed out", "unavailable")),
    (
        "bad_argument",
        (
            "参数无效",
            "不合格",
            "不对",
            "Extra inputs",
            "Invalid MCP arguments",
            "查询不成立",
            "连不到一起",
            "请放进",
        ),
    ),
)

_CODES = {
    "INVALID_PARAMS": "bad_argument",
    "REJECTED": "bad_argument",
    "NOT_FOUND": "not_found",
    "FORBIDDEN": "permission",
    "TOOL_DISABLED": "permission",
    "UPSTREAM_UNAVAILABLE": "upstream",
}
CLASSES = (*(name for name, _ in _RULES), "other")


def structured(text: str) -> dict[str, Any]:

    start = text.find('{"error"')
    while start != -1:
        try:
            found, _ = json.JSONDecoder().raw_decode(text, start)
        except ValueError:
            found = None
        error = found.get("error") if isinstance(found, dict) else None
        if isinstance(error, dict):
            return error
        start = text.find('{"error"', start + 1)
    return {}


def is_timeout(text: str) -> bool:

    details = structured(text).get("details")
    if isinstance(details, dict) and details.get("reason") == "engine_timeout":
        return True
    return text.startswith(("查询超时", "查询还没算完", "Query timed out"))


_ENGINE_DOWN = re.compile(
    r"无法连接查询引擎|查询引擎返回 HTTP 5\d\d|查询引擎返回了无效 JSON|查询引擎响应(?:必须|缺少)"
    r"|查询引擎未遵守分页上限|查询编译响应(?:缺少|的 sql 字段格式错误)"
    r"|查询结果结构包含(?:无效列|重复列别名)|查询结果包含无效行|查询结果行与结构列数不一致"
)


def is_engine_down(text: str) -> bool:

    return _ENGINE_DOWN.match(text) is not None


def classify(tool: str, text: str) -> str:

    code = structured(text).get("code")
    if isinstance(code, str) and code in _CODES:
        return _CODES[code]
    return next((name for name, markers in _RULES if any(m in text for m in markers)), "other")
