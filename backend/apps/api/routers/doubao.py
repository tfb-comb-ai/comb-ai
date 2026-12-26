from __future__ import annotations

import ipaddress
import json
import time
from collections.abc import Callable, Mapping
from datetime import datetime
from typing import Any
from urllib.parse import urlencode
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Request, Response
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse
from pydantic import ValidationError
from sqlalchemy.orm import Session

from apps.api import mcp_fast, mcp_standard, tenant_gate
from apps.api.deps import (
    SessionDep,
    _refresh_user_state,
    client_ip,
    remember_actor,
    require_legal,
)
from apps.api.routers.mcp import prepare_session
from apps.api.routers.oauth import _NO_STORE
from apps.api.runtime import get_query_service
from contracts.errors import AppError, ForbiddenError, UnauthenticatedError
from contracts.mcp import McpRequest
from contracts.mcp_oauth import SCOPE_QUERY
from contracts.query import NativeQueryRequest
from core.settings import get_settings
from modules.cube_gateway import mcp_log
from modules.cube_gateway.mcp import (
    CALL_BUDGET_SECONDS,
    INVALID_PARAMS,
    METHOD_NOT_FOUND,
    SHAPE_KEYS,
    call_budget,
    dispatch,
    failed,
    for_clients,
    negotiate,
    slim,
    tool_error,
    tool_result,
)
from modules.cube_gateway.mcp import TOOLS as CUBE_TOOLS
from modules.governance import ai_agent, doubao_app, mcp_oauth, system_timezone
from modules.governance.cube_context import bind
from modules.governance.mcp_oauth import API_PREFIX
from modules.governance.tokens import Principal

router = APIRouter(tags=["doubao"])

FIND, QUERY, RESULT = "shuzi_find", "shuzi_query", "shuzi_result"
ENTITY_TYPE = "shuzi_result"

ENTITY_ROWS = 200

_QUERY_SPEC = next(t for t in CUBE_TOOLS if t["name"] == "cube_query")

TOOLS: list[dict[str, Any]] = [
    {
        "name": FIND,
        "title": "按问题找指标",
        "description": (
            "Step 1 of a data question: pass the user's metric and filter words. Returns the "
            "model, view and member names to use, and runs the query when every name is clear. "
            "Where its answer says cube_query, call shuzi_query instead; to show the user a "
            "card, call shuzi_query with the query it ran."
        ),
        "inputSchema": mcp_fast.FIND_TOOL["inputSchema"],
    },
    {
        "name": QUERY,
        "title": "取数并出卡",
        "description": (
            "Run one query against a semantic model as the signed-in user and show it as a card. "
            "Use the names shuzi_find gave; write absolute dateRange. Amounts are decimal "
            "strings: copy them as-is. The result has a result_id for shuzi_result."
        ),
        "inputSchema": for_clients(slim(_QUERY_SPEC), {"cube_query"})["inputSchema"],
    },
    {
        "name": RESULT,
        "title": "按编号重看结果",
        "description": (
            "Re-run an earlier shuzi_query by its result_id with the user's current permissions "
            "(only the user who ran it can open it)."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {"result_id": {"type": "string", "maxLength": 64}},
            "required": ["result_id"],
            "additionalProperties": False,
        },
    },
]
for _tool in TOOLS:
    _tool["annotations"] = {"readOnlyHint": True, "destructiveHint": False, "openWorldHint": False}

INSTRUCTIONS = (
    "Comb AI data on the user's own permissions. For a data question call shuzi_find once, then "
    "shuzi_query with the names it gives; answer from the rows, amounts copied as-is."
)

SAME_AS = {FIND: mcp_fast.FIND, QUERY: "cube_query", RESULT: "cube_query"}


TOOL_SCOPES = dict.fromkeys(SAME_AS, SCOPE_QUERY)


CALLS_PER_IP = 120
_by_ip: dict[str, list[float]] = {}


@router.post("/doubao/mcp", response_model=None)
def mcp(request: McpRequest, http: Request, session: SessionDep) -> dict | Response:
    doubao_app.require_enabled(session)

    if request.method != "tools/call" and not mcp_oauth._take(
        _by_ip, client_ip(http), CALLS_PER_IP, 60
    ):
        return Response(status_code=429, headers={"Retry-After": "60"})
    if request.id is None and request.method.startswith("notifications/"):
        return Response(status_code=202)
    if request.method == "initialize":
        return _ok(
            request,
            {
                "protocolVersion": negotiate(request.params.get("protocolVersion")),
                "capabilities": {"tools": {"listChanged": False}},
                "serverInfo": {"name": "shuzi-doubao", "version": "1.0"},
                "instructions": INSTRUCTIONS,
            },
        )
    if request.method == "ping":
        return _ok(request, {})
    if request.method == "tools/list":
        return _ok(request, {"tools": TOOLS})
    if request.method != "tools/call":
        return _error(request, METHOD_NOT_FOUND, f"Unsupported MCP method: {request.method}")
    principal = _principal(http, session)
    return _call(request, session, principal)


def _principal(http: Request, session: Session) -> Principal:
    token = http.headers.get("x-db-access-token", "").strip()
    if not token:
        raise UnauthenticatedError("缺少 X-DB-ACCESS-TOKEN")
    principal = _refresh_user_state(
        session, mcp_oauth.principal_for_request(session, token, mcp_oauth.DOUBAO_MCP)
    )
    if principal.tenant_id != "default" and tenant_gate.family(http.url.path, "POST") is None:
        raise ForbiddenError("该租户还不能使用这类接口（平台级功能只对平台运营方开放）")
    require_legal(session, principal, http.url.path)
    doubao_app.bind_open_id(session, principal, http.headers.get("x-db-openid"))
    bind(session, principal)
    session.info["environment"] = None
    remember_actor(http, principal)
    return principal


def _call(request: McpRequest, session: Session, principal: Principal) -> dict | Response:
    ai_agent.require_tenant_enabled(session, principal)
    name = str(request.params.get("name"))
    arguments = request.params.get("arguments", {})
    if name not in SAME_AS:
        return _error(request, INVALID_PARAMS, f"Unknown MCP tool: {name}")
    if not isinstance(arguments, dict):
        return _error(request, INVALID_PARAMS, "MCP tool arguments must be an object")
    if principal.mcp is None or not mcp_oauth.covers(principal.mcp.scopes, TOOL_SCOPES[name]):
        raise ForbiddenError("这个令牌没有查数的权限")
    disabled = prepare_session(session, principal)
    started = time.monotonic()
    logged: Any = arguments
    try:
        if SAME_AS[name] in disabled:
            result = tool_error(
                f"Tool {name} has been turned off by the platform admin", "TOOL_DISABLED"
            )
        elif mcp_standard.over_limit(f"{principal.tenant_id}:{principal.actor_id}"):
            result = tool_error(
                f"Too many tool calls: at most {mcp_standard.CALLS_PER_MINUTE} per minute. "
                "Wait a minute, then continue",
                "REJECTED",
                retryable=True,
            )
        elif name == FIND:
            try:
                with call_budget(CALL_BUDGET_SECONDS):
                    found = mcp_fast.find(session, principal, arguments, space_id=None)
                result = tool_result(found)
            except (AppError, ValidationError) as exc:
                result = failed(exc, getattr(exc, "message", None) or str(exc))
        else:
            if name == QUERY:
                result_id, query = None, _stored(arguments)
            else:
                result_id = str(arguments.get("result_id") or "")
                query = doubao_app.load_request(session, principal, result_id)
            logged = query
            result = _run(request, session, principal, query, result_id)
    except AppError as exc:
        result = failed(exc, exc.message)
    except ValidationError as exc:
        result = failed(exc, "Invalid arguments")
    mcp_log.record(
        session,
        mcp_log.Call(
            tenant_id=principal.tenant_id,
            actor_type=principal.actor_type,
            actor_id=principal.actor_id,
            via="doubao",
            client_id=principal.mcp.client_id,
            tool=name,
            arguments=logged,
            space_id=None,
        ),
        mcp_log.outcome_of(result),
        int((time.monotonic() - started) * 1000),
        result,
    )
    return _ok(request, result)


def _stored(arguments: dict[str, Any]) -> dict[str, Any]:

    query = dict(arguments.get("query") or {}) if isinstance(arguments.get("query"), dict) else {}
    for key in (*SHAPE_KEYS, "response_format", "compare_shape"):
        query.pop(key, None)
    request = NativeQueryRequest.model_validate({**arguments, "query": query})
    return request.model_dump(
        mode="json",
        by_alias=True,
        exclude_none=True,
        exclude={"cursor", "release_id", "snapshot_set_id"},
    )


def _run(
    request: McpRequest,
    session: Session,
    principal: Principal,
    query: dict[str, Any],
    result_id: str | None,
) -> dict[str, Any]:
    call = McpRequest(
        jsonrpc="2.0",
        id=request.id,
        method="tools/call",
        params={"name": "cube_query", "arguments": query},
    )
    with call_budget(CALL_BUDGET_SECONDS):
        result = dispatch(call, session, get_query_service())
    body = result.get("structuredContent")
    if result.get("isError") or not isinstance(body, dict):
        return result
    if result_id is None:
        result_id = doubao_app.save_request(session, principal, query)
    entity = entity_of(result_id, query, body, system_timezone.rules(session).timezone)
    text = result["content"][0]["text"] if result.get("content") else ""
    return {
        "content": [{"type": "text", "text": f"result_id: {result_id}\n{text}"}],
        "structuredContent": {"entities": [entity]},
        "isError": False,
    }


_GRAINS = {"day", "month", "quarter", "year"}
_OPERATORS = {
    "equals": "是",
    "notEquals": "不是",
    "contains": "包含",
    "notContains": "不包含",
    "startsWith": "开头是",
    "endsWith": "结尾是",
    "gt": "大于",
    "gte": "不小于",
    "lt": "小于",
    "lte": "不大于",
    "set": "有值",
    "notSet": "没有值",
    "inDateRange": "在",
    "notInDateRange": "不在",
    "beforeDate": "早于",
    "afterDate": "晚于",
}


def entity_of(
    result_id: str, request: Mapping[str, Any], body: Mapping[str, Any], tz: str
) -> dict[str, Any]:

    rows: list[dict[str, Any]] = list(body.get("data") or [])
    annotation = body.get("annotation") or {}
    status = body.get("status") or {}
    groups = {g: annotation.get(g) or {} for g in ("measures", "dimensions", "timeDimensions")}
    keys: list[str] = []
    for row in rows:
        keys += [k for k in row if k not in keys]
    if not keys:
        keys = [k for g in ("timeDimensions", "dimensions", "measures") for k in groups[g]]

    keys = [k for k in keys if not any(o != k and o.startswith(k + ".") for o in keys)]
    columns = [_column(k, groups) for k in keys]
    kept = rows[:ENTITY_ROWS]
    measures = [c["label"] for c in columns if c["kind"] == "measure"]
    split = [c["label"] for c in columns if c["kind"] == "dim"]
    title = "、".join(measures) + (f"（按{'、'.join(split)}）" if split else "")
    return {
        "entity_id": result_id,
        "entity_type": ENTITY_TYPE,
        "result_id": result_id,
        "title": title,
        "period": _period(request),
        "data_as_of": _as_of(status, tz),
        "row_count": int(status.get("rows", len(rows))),
        "complete": status.get("complete") is True and len(rows) <= ENTITY_ROWS,
        "stale": bool(status.get("refresh") or status.get("stale")),
        "columns_json": _json(columns),
        "rows_json": _json([[_cell(row.get(k)) for k in keys] for row in kept]),
        "definitions_json": _json(_definitions(keys, groups)),
        "filters_json": _json(_filters((request.get("query") or {}).get("filters") or [])),
        "asks_json": "[]",
    }


def _column(key: str, groups: Mapping[str, Mapping[str, Any]]) -> dict[str, Any]:
    ann = next((groups[g][key] for g in groups if key in groups[g]), None) or {}
    label = ann.get("shortTitle") or ann.get("title") or key.rsplit(".", 1)[-1]
    column: dict[str, Any] = {"label": label}
    if key in groups["measures"]:
        column["kind"] = "measure"
        if ann.get("format") in ("percent", "currency"):
            column["format"] = ann["format"]
    elif key in groups["timeDimensions"] or ann.get("type") == "time":
        column["kind"] = "time"
        grain = key.rsplit(".", 1)[-1] if key.count(".") >= 2 else None
        if isinstance(ann.get("granularity"), dict):
            grain = ann["granularity"].get("name") or grain
        if grain in _GRAINS:
            column["grain"] = grain
    else:
        column["kind"] = "dim"
    return column


def _cell(value: Any) -> str | None:
    if value is None:
        return None
    return value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)


def _period(request: Mapping[str, Any]) -> str:
    for td in (request.get("query") or {}).get("timeDimensions") or []:
        span = td.get("dateRange") if isinstance(td, dict) else None
        if isinstance(span, list) and len(span) == 2:
            return f"{span[0]} ~ {span[1]}"
        if isinstance(span, str):
            return span
    return ""


def _as_of(status: Mapping[str, Any], tz: str) -> str:
    if status.get("live"):
        return "实时"
    raw = status.get("data_as_of")
    if not isinstance(raw, str):
        return ""
    try:
        return datetime.fromisoformat(raw).astimezone(ZoneInfo(tz)).strftime("%Y-%m-%d %H:%M")
    except (ValueError, KeyError):
        return raw


def _definitions(keys: list[str], groups: Mapping[str, Mapping[str, Any]]) -> list[dict]:
    out = []
    for key in keys:
        ann = groups["measures"].get(key) or {}
        if ann.get("description"):
            out.append(
                {
                    "name": ann.get("shortTitle") or ann.get("title") or key,
                    "text": ann["description"],
                }
            )
    return out


def _filters(filters: list[Any]) -> list[str]:

    out: list[str] = []
    for item in filters:
        if isinstance(item, dict) and isinstance(item.get("and"), list):
            out += _filters(item["and"])
        elif (text := _phrase(item, top=True)) is not None:
            out.append(text)
    return out


def _phrase(item: Any, top: bool = False) -> str | None:
    if not isinstance(item, dict):
        return None
    for key, word in (("or", " 或 "), ("and", " 且 ")):
        if isinstance(item.get(key), list):
            parts = [p for p in (_phrase(x) for x in item[key]) if p]
            if len(parts) <= 1:
                return parts[0] if parts else None
            joined = word.join(parts)
            return joined if top else f"（{joined}）"
    member = str(item.get("member") or item.get("dimension") or "").rsplit(".", 1)[-1]
    operator = str(item.get("operator") or "")
    values = "、".join(str(v) for v in item.get("values") or [])
    return " ".join(p for p in (member, _OPERATORS.get(operator, operator), values) if p)


def _json(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def _ok(request: McpRequest, result: dict[str, Any]) -> dict[str, Any]:
    return {"jsonrpc": "2.0", "id": request.id, "result": result}


def _error(request: McpRequest, code: int, message: str) -> JSONResponse:
    return JSONResponse(
        {"jsonrpc": "2.0", "id": request.id, "error": {"code": code, "message": message}}
    )


CALLBACKS_PER_IP = 300
_callbacks_by_ip: dict[str, list[float]] = {}


@router.get("/doubao/auth/login", include_in_schema=False)
def login(
    http: Request, session: SessionDep, state: str = "", code_challenge: str = ""
) -> Response:
    """小程序登录页在网页组件里打开这里：确保小程序的 OAuth 客户端在，再转到平台的授权页
    （登录、单点登录、同意页都是现成的）。客户端编号、回调、资源、作用域都由平台填，小程序只给
    state 和 PKCE。"""
    doubao_app.require_enabled(session)
    if not mcp_oauth._take(_by_ip, client_ip(http), CALLS_PER_IP, 60):
        return Response(status_code=429, headers={"Retry-After": "60"})
    client = doubao_app.ensure_client(session)
    session.commit()
    query = urlencode(
        {
            "response_type": "code",
            "client_id": client.id,
            "redirect_uri": doubao_app.callback_url(),
            "code_challenge": code_challenge,
            "code_challenge_method": "S256",
            "state": state,
        }
    )
    return RedirectResponse(
        f"{API_PREFIX}/oauth/authorize?{query}",
        status_code=302,
        headers=_NO_STORE | {"Referrer-Policy": "no-referrer"},
    )


_CALLBACK_PAGE = """<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>登录完成</title></head>
<body style="font-family:sans-serif;text-align:center;padding-top:30vh;color:#333">
<p>登录完成，正在返回豆包……</p></body></html>"""


@router.get("/doubao/auth/callback", include_in_schema=False)
def callback() -> HTMLResponse:
    return HTMLResponse(_CALLBACK_PAGE, headers=_NO_STORE | {"Referrer-Policy": "no-referrer"})


def _from_doubao(http: Request) -> bool:

    ip = client_ip(http)
    allowed = [a.strip() for a in get_settings().doubao_app_callback_ips.split(",") if a.strip()]
    if allowed and not _ip_in(ip, allowed):
        return False
    return mcp_oauth._take(_callbacks_by_ip, ip, CALLBACKS_PER_IP, 60)


def _ip_in(ip: str, allowed: list[str]) -> bool:

    try:
        address = ipaddress.ip_address(ip)
    except ValueError:
        return False
    for item in allowed:
        try:
            if address in ipaddress.ip_network(item, strict=False):
                return True
        except ValueError:
            continue
    return False


async def _callback(
    http: Request,
    session: Session,
    handler: Callable[[Session, dict[str, Any]], dict[str, Any]],
) -> JSONResponse:
    if not _from_doubao(http):
        return JSONResponse({"code": 1, "msg": "来源不对或请求太频繁"}, status_code=429)
    try:
        body = json.loads(await http.body() or b"{}")
    except ValueError:
        body = None
    if not isinstance(body, dict):
        return JSONResponse({"code": 1, "msg": "请求体不是 JSON 对象"}, status_code=400)

    def run() -> JSONResponse:

        try:
            out = handler(session, body)
        except doubao_app.DoubaoAppError as exc:
            session.rollback()
            return JSONResponse(
                {"code": exc.code, "msg": exc.msg}, status_code=exc.status, headers=_NO_STORE
            )
        session.commit()
        return JSONResponse(out, headers=_NO_STORE)

    return await run_in_threadpool(run)


@router.post("/doubao/auth/fetch_token", include_in_schema=False)
async def fetch_token(http: Request, session: SessionDep) -> JSONResponse:
    return await _callback(http, session, doubao_app.fetch_token)


@router.post("/doubao/auth/refresh_token", include_in_schema=False)
async def refresh_token(http: Request, session: SessionDep) -> JSONResponse:
    return await _callback(http, session, doubao_app.refresh_token)


@router.post("/doubao/auth/delete_userinfo", include_in_schema=False)
async def delete_userinfo(http: Request, session: SessionDep) -> JSONResponse:
    return await _callback(http, session, doubao_app.delete_userinfo)
