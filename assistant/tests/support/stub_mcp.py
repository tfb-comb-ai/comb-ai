from __future__ import annotations

import json
from typing import Any

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, Response

PROTOCOL = "2026-07-28"
VERSION_META = "io.modelcontextprotocol/protocolVersion"
CAPABILITIES_META = "io.modelcontextprotocol/clientCapabilities"
HTTP_STATUS = {-32602: 400, -32020: 400, -32022: 400, -32601: 404}


def _error(body: dict[str, Any], code: int, message: str, data: Any = None) -> JSONResponse:
    error: dict[str, Any] = {"code": code, "message": message}
    if data is not None:
        error["data"] = data
    return JSONResponse(
        {"jsonrpc": "2.0", "id": body.get("id"), "error": error},
        status_code=HTTP_STATUS.get(code, 200),
    )


def _envelope(body: dict[str, Any], request: Request) -> JSONResponse | None:

    params = body.get("params") or {}
    meta = params.get("_meta") if isinstance(params, dict) else None
    if not isinstance(meta, dict) or VERSION_META not in meta or CAPABILITIES_META not in meta:
        return _error(body, -32602, "params._meta 缺少协议版本或客户端能力")
    version = meta[VERSION_META]
    headers = request.headers
    if headers.get("mcp-protocol-version") not in (None, version):
        return _error(body, -32020, "MCP-Protocol-Version 请求头和 _meta 不一致")
    if headers.get("mcp-method") not in (None, body.get("method")):
        return _error(body, -32020, "Mcp-Method 请求头和 method 不一致")
    if body.get("method") == "tools/call" and headers.get("mcp-name") not in (
        None,
        params.get("name"),
    ):
        return _error(body, -32020, "Mcp-Name 请求头和工具名不一致")
    if version != PROTOCOL:
        return _error(
            body,
            -32022,
            "Unsupported protocol version",
            {"supported": [PROTOCOL], "requested": str(version)},
        )
    return None


TOOLS: list[dict[str, Any]] = [
    {
        "name": "cube_list_models",
        "description": "List semantic models visible to the caller.",
        "inputSchema": {"type": "object", "properties": {}, "additionalProperties": False},
    },
    {
        "name": "cube_query",
        "description": "Execute an authorized structured semantic query.",
        "inputSchema": {
            "type": "object",
            "properties": {"model_id": {"type": "string"}, "query": {"type": "object"}},
            "required": ["model_id"],
        },
    },
    {
        "name": "cube_compare",
        "description": "Compare one measure between two periods.",
        "inputSchema": {
            "type": "object",
            "properties": {"model_id": {"type": "string"}, "view": {"type": "string"}},
            "required": ["model_id"],
        },
    },
    {
        "name": "code_list",
        "description": "List the resources defined in the space's code repository.",
        "inputSchema": {"type": "object", "properties": {"kind": {"type": "string"}}},
    },
    {
        "name": "code_get",
        "description": "Read the definition of one resource.",
        "inputSchema": {
            "type": "object",
            "properties": {"kind": {"type": "string"}, "code": {"type": "string"}},
            "required": ["kind", "code"],
        },
    },
    {
        "name": "change_get",
        "description": "Read a change.",
        "inputSchema": {
            "type": "object",
            "properties": {"change": {"type": "string"}},
            "required": ["change"],
        },
    },
    {
        "name": "factory_status",
        "description": "Build / run status of a dataset or workflow.",
        "inputSchema": {
            "type": "object",
            "properties": {"kind": {"type": "string"}, "code": {"type": "string"}},
            "required": ["kind", "code"],
        },
    },
]


def make_app(
    seen: list[dict[str, Any]],
    *,
    call_result: dict[str, Any] | None = None,
    call_error: str | None = None,
    call_status: int | None = None,
    call_results: dict[str, dict[str, Any]] | None = None,
) -> FastAPI:

    app = FastAPI()
    structured = {"items": [{"id": "valuation"}]}

    @app.post("/api/v1/mcp")
    async def mcp(request: Request) -> Any:
        body = await request.json()
        method = body.get("method")
        seen.append(
            {
                "method": method,
                "authorization": request.headers.get("authorization", ""),
                "environment": request.headers.get("x-shuzi-environment"),
                "space": request.headers.get("x-shuzi-space"),
                "via": request.headers.get("x-shuzi-via"),
                "assistant_tools": request.headers.get("x-shuzi-assistant-tools"),
                "params": body.get("params") if method == "tools/call" else None,
                "version": ((body.get("params") or {}).get("_meta") or {}).get(VERSION_META),
            }
        )
        if body.get("id") is None and str(method).startswith("notifications/"):
            return Response(status_code=202)
        if method == "initialize":
            return _error(
                body,
                -32022,
                "Unsupported protocol version",
                {"supported": [PROTOCOL], "requested": str(body["params"].get("protocolVersion"))},
            )
        if (rejected := _envelope(body, request)) is not None:
            return rejected
        if method == "server/discover":
            result: Any = {
                "supportedVersions": [PROTOCOL],
                "capabilities": {"tools": {}},
                "ttlMs": 60_000,
                "cacheScope": "private",
            }
        elif method == "tools/list":
            result = {"tools": TOOLS, "ttlMs": 60_000, "cacheScope": "private"}
        elif method == "tools/call" and call_status is not None:
            return JSONResponse(
                {"error": {"code": "UNAUTHENTICATED", "message": "登录状态已失效"}},
                status_code=call_status,
            )
        elif method == "tools/call" and call_error is not None:
            return {
                "jsonrpc": "2.0",
                "id": body.get("id"),
                "error": {"code": -32602, "message": call_error},
            }
        elif method == "tools/call":
            named = (call_results or {}).get((body.get("params") or {}).get("name", ""))
            result = (
                named
                or call_result
                or {
                    "content": [{"type": "text", "text": json.dumps(structured)}],
                    "structuredContent": structured,
                }
            )
        else:
            return _error(body, -32601, f"不支持的 MCP 方法: {method}")
        meta = {"io.modelcontextprotocol/serverInfo": {"name": "shuzi", "version": "1.0"}}
        return {
            "jsonrpc": "2.0",
            "id": body.get("id"),
            "result": {**result, "resultType": "complete", "_meta": meta},
        }

    return app


def rpc_body(method: str, params: dict[str, Any] | None = None, id: int = 1) -> dict[str, Any]:

    meta = {VERSION_META: PROTOCOL, CAPABILITIES_META: {}}
    return {
        "jsonrpc": "2.0",
        "id": id,
        "method": method,
        "params": {**(params or {}), "_meta": meta},
    }


def rpc_headers(method: str, name: str | None = None) -> dict[str, str]:
    headers = {"MCP-Protocol-Version": PROTOCOL, "Mcp-Method": method}
    return {**headers, "Mcp-Name": name} if name else headers
