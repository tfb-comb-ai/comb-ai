from __future__ import annotations

from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from contracts.mcp import McpRequest
from modules.cube_gateway.mcp import (
    INVALID_PARAMS,
    TOOLS_TTL_MS,
    McpProtocolError,
)
from modules.governance import mcp_oauth

TITLES: dict[str, str] = {
    "cube_list_models": "列出语义模型",
    "cube_get_metadata": "查看模型的度量和维度",
    "cube_query": "按语义模型取数",
    "cube_sql": "查看查询的 SQL",
    "cube_sql_query": "用 SQL 查语义层",
    "cube_values": "查看维度取值",
    "cube_profile": "查看数据范围",
    "cube_validate_query": "检查查询写法",
    "cube_compare": "两期对比",
    "cube_my_access": "查看我的数据权限",
    "cube_pre_aggregations": "查看预聚合状态",
    "space_list": "列出空间",
    "source_query": "查询数据源",
    "report_get": "查看报表内容",
    "report_search": "查找报表",
    "metric_search": "查找业务指标",
    "table_describe": "查看数据表的列",
    "code_list": "列出定义",
    "code_get": "读取定义",
    "code_example": "查看定义模板",
    "code_validate": "试检查定义",
    "change_get": "查看修改内容",
    "factory_status": "查看构建和运行情况",
    "code_save": "保存到我的草稿",
    "code_apply_check": "应用前检查",
    "code_apply": "应用上线",
    "code_apply_status": "查看应用进度",
    "shuzi_overview": "我能用的数据一览",
    "shuzi_find": "按问题找字段并取数",
    "shuzi_freshness": "数据更新到哪天",
}


def _object(required: tuple[str, ...], **properties: str) -> dict[str, Any]:
    return {
        "type": "object",
        "properties": {
            name: {"type": "array", "items": {"type": "object"}}
            if kind == "objects"
            else {"type": kind}
            for name, kind in properties.items()
        },
        "required": list(required or properties),
    }


OUTPUT_SCHEMAS: dict[str, dict[str, Any]] = {
    "cube_list_models": _object((), items="objects"),
    "cube_values": _object((), status="object", dimension="string", values="objects",
                           truncated="boolean"),
    "cube_sql_query": _object((), status="object", columns="array", rows="objects",
                              row_count="integer", truncated="boolean"),
    "cube_validate_query": _object(("ok",), ok="boolean", errors="objects"),
    "cube_my_access": _object((), model_id="string", rows="object", views="object",
                              summary="string"),
    "space_list": _object((), spaces="objects", note="string"),
    "shuzi_overview": _object((), answer="string", models="objects"),
    "shuzi_freshness": _object((), answer="string", views="objects"),
}  # fmt: skip

UI_EXTENSION = "io.modelcontextprotocol/ui"
UI_MIME = "text/html;profile=mcp-app"
CLIENT_CAPABILITIES = "io.modelcontextprotocol/clientCapabilities"


RESULT_CARD = "ui://shuzi/result.html"
UI_TOOLS = {"cube_query": RESULT_CARD, "cube_compare": RESULT_CARD}

RESOURCES: dict[str, tuple[dict[str, Any], dict[str, Any]]] = {
    RESULT_CARD: (
        {
            "uri": RESULT_CARD,
            "name": "shuzi_result_card",
            "title": "取数结果图卡",
            "description": "Read-only card that draws one cube_query / cube_compare result",
            "mimeType": UI_MIME,
        },
        {
            "uri": RESULT_CARD,
            "mimeType": UI_MIME,
            "text": Path(__file__).with_name("mcp_result_card.html").read_text(encoding="utf-8"),
            "_meta": {
                "ui": {"csp": {"connectDomains": [], "resourceDomains": []}, "prefersBorder": True}
            },
        },
    )
}


def wants_ui(request: McpRequest, *, modern: bool) -> bool:

    meta = request.params.get("_meta")
    declared = meta.get(CLIENT_CAPABILITIES) if isinstance(meta, dict) else None
    if not modern or not isinstance(declared, dict):
        return True
    extensions = declared.get("extensions")
    ui = extensions.get(UI_EXTENSION) if isinstance(extensions, dict) else None
    return isinstance(ui, dict) and UI_MIME in (ui.get("mimeTypes") or [])


def client_view(spec: dict[str, Any], *, ui: bool) -> dict[str, Any]:
    name = spec["name"]
    out = dict(spec)
    if name in TITLES:
        out["title"] = TITLES[name]
    if name in OUTPUT_SCHEMAS:
        out["outputSchema"] = OUTPUT_SCHEMAS[name]
    if ui and name in UI_TOOLS:
        out["_meta"] = {"ui": {"resourceUri": UI_TOOLS[name]}}
    return out


def capabilities(tools: dict[str, Any]) -> dict[str, Any]:
    return {"tools": tools, "resources": {}, "extensions": {UI_EXTENSION: {}}}


DOUBAO_UI = "com.doubao/ui"


def doubao_ui(request: McpRequest) -> dict[str, Any]:

    meta = request.params.get("_meta")
    for declared in (
        request.params.get("capabilities"),
        meta.get(CLIENT_CAPABILITIES) if isinstance(meta, dict) else None,
    ):
        experimental = declared.get("experimental") if isinstance(declared, dict) else None
        asked = experimental.get(DOUBAO_UI) if isinstance(experimental, dict) else None
        if isinstance(asked, dict) and asked.get("version") == 1:
            return {"experimental": {DOUBAO_UI: {"version": 1}}}
    return {}


def without_empty_card(name: str | None, result: dict[str, Any]) -> dict[str, Any]:

    body = result.get("structuredContent")
    status = body.get("status") if isinstance(body, dict) else None
    empty = isinstance(status, dict) and status.get("outcome") == "empty"
    if name not in UI_TOOLS or not (result.get("isError") or empty):
        return result
    return {**result, "_meta": {**(result.get("_meta") or {}), DOUBAO_UI: None}}


RESOURCE_METHODS = frozenset({"resources/list", "resources/templates/list", "resources/read"})

RESOURCE_NOT_FOUND = -32002


def resources(request: McpRequest, *, modern: bool) -> dict[str, Any]:
    cached = {"ttlMs": TOOLS_TTL_MS, "cacheScope": "private"}
    if request.method == "resources/list":
        return {"resources": [listed for listed, _ in RESOURCES.values()], **cached}
    if request.method == "resources/templates/list":
        return {"resourceTemplates": [], **cached}
    uri = request.params.get("uri")
    if not isinstance(uri, str):
        raise McpProtocolError(INVALID_PARAMS, "resources/read needs a uri")
    if uri not in RESOURCES:
        code = INVALID_PARAMS if modern else RESOURCE_NOT_FOUND
        raise McpProtocolError(code, f"Resource not found: {uri[:200]}", {"uri": uri[:2000]})
    return {"contents": [RESOURCES[uri][1]], **cached}


def bad_origin(origin: str | None, host: str | None) -> bool:

    base = mcp_oauth.issuer()
    if not origin or not host or base is None:
        return False
    try:
        name = urlsplit(origin).hostname
        if name is None or name != urlsplit(f"//{host}").hostname:
            return False
    except ValueError:
        return True

    is_address = ":" in name or name.replace(".", "").isdigit()
    return not (is_address or name == "localhost" or name == urlsplit(base).hostname)


CALLS_PER_MINUTE = 120
_calls: dict[str, list[float]] = {}


def over_limit(actor: str) -> bool:

    return not mcp_oauth._take(_calls, actor, CALLS_PER_MINUTE, 60)
