import functools
import hashlib
import json
import logging
import secrets
import time
from collections.abc import Collection
from contextlib import nullcontext
from datetime import datetime
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Header, Query, Request, Response
from fastapi.responses import JSONResponse
from pydantic import ValidationError
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from apps.api import mcp_fast, mcp_source, mcp_standard
from apps.api.deps import AdminDep, PrincipalDep, QueryServiceDep, SessionDep, TenantSessionDep
from apps.api.errors import is_lock_timeout
from apps.api.runtime import get_query_service
from contracts.ai_agent import McpCatalogTool, McpToolInfo
from contracts.errors import AppError, ForbiddenError, InvalidRequestError, ResourceBusyError
from contracts.mcp import McpRequest
from contracts.mcp_calls import McpCallDetail, McpCallPage, McpCallSummary
from contracts.mcp_oauth import (
    SCOPE_FACTORY,
    SCOPE_QUERY,
    SCOPE_REPORTS,
    SCOPE_SOURCE,
    SCOPE_SQL,
    SCOPE_WRITE,
)
from modules.codebase import mcp_tools, mcp_write, preagg_tool, profiling
from modules.codebase.mcp_tools import Tool
from modules.cube_gateway import mcp_log, query_guide
from modules.cube_gateway.mcp import (
    ARGUMENTS_NOT_OBJECT,
    CALL_BUDGET_SECONDS,
    FRESHNESS,
    HTTP_STATUS,
    INSTRUCTIONS,
    INVALID_PARAMS,
    MEASURE_INFO,
    ROW_SCOPE,
    SPACE_REFS,
    McpProtocolError,
    annotated,
    call_budget,
    check_envelope,
    complete,
    dispatch,
    failed,
    for_assistant,
    for_clients,
    slim,
    tool_error,
    tool_result,
)
from modules.cube_gateway.mcp import TOOLS as CUBE_TOOLS
from modules.cube_gateway.mcp import error_code as mcp_error_code
from modules.governance import (
    agent_skills,
    ai_agent,
    ai_clients,
    mcp_calls,
    mcp_oauth,
    mcp_spaces,
    metric_center,
    metric_search,
    model_access,
    report_brief,
    report_search,
    table_describe,
)
from modules.governance import users as user_service
from modules.governance.tokens import Principal
from modules.tasks import freshness as task_freshness

router = APIRouter(tags=["mcp"])
log = logging.getLogger(__name__)
MAX_LOGGED_ERROR = 500


def _failed(
    request: McpRequest, principal: Principal, reason: str, exc: Exception | None = None
) -> None:

    if exc is not None and request.params.get("name") == mcp_source.NAME:
        reason = mcp_error_code(exc)
    log.warning(
        "MCP 工具失败 tool=%s actor=%s: %s",
        request.params.get("name"),
        principal.actor_id,
        reason[:MAX_LOGGED_ERROR],
    )


def _invalid(exc: ValidationError) -> str:

    return "Invalid MCP arguments: " + "; ".join(
        f"{'.'.join(map(str, e['loc'])) or 'arguments'}: {e['msg']}" for e in exc.errors()[:5]
    )


GOVERNANCE_TOOLS: dict[str, Tool] = {
    mcp_spaces.NAME: Tool(
        mcp_spaces.NAME,
        mcp_spaces.TOOL,
        lambda session, principal, arguments, space_id: mcp_spaces.call(
            session, principal, arguments, space_id=space_id
        ),
    ),
    report_brief.NAME: Tool(
        report_brief.NAME,
        report_brief.TOOL,
        lambda session, principal, arguments, space_id: report_brief.call(
            session, principal, arguments, space_id=space_id
        ),
    ),
    report_search.NAME: Tool(
        report_search.NAME,
        report_search.TOOL,
        lambda session, principal, arguments, space_id: report_search.call(
            session, principal, arguments, space_id=space_id
        ),
    ),
    metric_search.NAME: Tool(
        metric_search.NAME,
        metric_search.TOOL,
        lambda session, principal, arguments, space_id: metric_search.call(
            session, principal, arguments, space_id=space_id
        ),
    ),
    model_access.NAME: Tool(
        model_access.NAME,
        model_access.TOOL,
        lambda session, principal, arguments, space_id: model_access.call(
            session, principal, arguments, space_id=space_id
        ),
    ),
    table_describe.NAME: Tool(
        table_describe.NAME,
        table_describe.TOOL,
        lambda session, principal, arguments, space_id: table_describe.call(
            session, principal, arguments, space_id=space_id
        ),
    ),
    **{tool.name: tool for tool in mcp_tools.TOOLS},
    profiling.PROFILE_NAME: Tool(
        profiling.PROFILE_NAME, profiling.PROFILE_SPEC, profiling.profile_tool
    ),
    profiling.KEY_NAME: Tool(profiling.KEY_NAME, profiling.KEY_SPEC, profiling.key_tool),
    **{tool.name: tool for tool in mcp_write.TOOLS},
    preagg_tool.NAME: Tool(
        preagg_tool.NAME,
        preagg_tool.TOOL,
        lambda session, principal, arguments, space_id: preagg_tool.call(
            session, principal, arguments, space_id, service=get_query_service()
        ),
    ),
    mcp_fast.OVERVIEW: Tool(
        mcp_fast.OVERVIEW,
        mcp_fast.OVERVIEW_TOOL,
        lambda session, principal, arguments, space_id: mcp_fast.overview(
            session, principal, arguments, space_id=space_id
        ),
    ),
    mcp_source.NAME: Tool(
        mcp_source.NAME,
        mcp_source.TOOL,
        lambda session, principal, arguments, space_id: mcp_source.call(
            session, principal, arguments, space_id=space_id
        ),
    ),
    mcp_fast.FIND: Tool(
        mcp_fast.FIND,
        mcp_fast.FIND_TOOL,
        lambda session, principal, arguments, space_id: mcp_fast.find(
            session, principal, arguments, space_id=space_id
        ),
    ),
    mcp_fast.FRESHNESS: Tool(
        mcp_fast.FRESHNESS,
        mcp_fast.FRESHNESS_TOOL,
        lambda session, principal, arguments, space_id: mcp_fast.freshness_tool(
            session, principal, arguments, space_id=space_id
        ),
    ),
}


TOOL_SCOPES: dict[str, str] = {
    **dict.fromkeys(
        (
            "cube_list_models",
            "cube_get_metadata",
            "cube_query",
            "cube_values",
            "cube_profile",
            "cube_validate_query",
            "cube_compare",
            mcp_spaces.NAME,
            table_describe.NAME,
            model_access.NAME,
            mcp_fast.OVERVIEW,
            mcp_fast.FRESHNESS,
            mcp_fast.FIND,
        ),
        SCOPE_QUERY,
    ),
    **dict.fromkeys(("cube_sql", "cube_sql_query"), SCOPE_SQL),
    mcp_source.NAME: SCOPE_SOURCE,
    **dict.fromkeys((report_search.NAME, report_brief.NAME, metric_search.NAME), SCOPE_REPORTS),
    **dict.fromkeys(
        (
            "code_list",
            "code_get",
            "change_get",
            "factory_status",
            "code_example",
            "code_validate",
            preagg_tool.NAME,
            profiling.PROFILE_NAME,
            profiling.KEY_NAME,
        ),
        SCOPE_FACTORY,
    ),
    **dict.fromkeys(sorted(mcp_write.NAMES), SCOPE_WRITE),
}


def _scope_denied(principal: Principal, name: str) -> ForbiddenError:

    needed = TOOL_SCOPES[name]
    if principal.mcp is None:
        return ForbiddenError(
            f"{name} is not included in an all-access token: create a token with the {needed} scope"
        )
    if principal.mcp.via == "pat":
        return ForbiddenError(
            f"This token lacks the {needed} scope needed for {name}: create a token with it"
        )
    wanted = mcp_oauth.compact_scopes(mcp_oauth.expand_scopes(principal.mcp.scopes) | {needed})
    return ForbiddenError(
        f"This token lacks the {needed} scope needed for {name}: re-authorize in the client",
        params={"oauth_scope": " ".join(wanted)},
        message_key="errors.insufficientScope",
    )


def _in_scope(principal: Principal, name: str) -> bool:

    if principal.mcp is None:
        return not (principal.pat and name == mcp_source.NAME)
    needed = TOOL_SCOPES.get(name)
    return needed is not None and mcp_oauth.covers(principal.mcp.scopes, needed)


def all_tools() -> list[dict[str, Any]]:

    return list(_slimmed())


@functools.cache
def _slimmed() -> tuple[dict[str, Any], ...]:

    return tuple(slim(t) for t in (*CUBE_TOOLS, *(t.spec for t in GOVERNANCE_TOOLS.values())))


@functools.cache
def client_instructions() -> str:

    return FAST_PATHS + INSTRUCTIONS + agent_skills.skills_note()


FAST_PATHS = (
    "FAST PATHS, use these first, no skill needed: 'what data / permissions do I have', 'what "
    "can I ask' -> one call to shuzi_overview; 'is today's data in', 'how recent is the data', "
    "'did X update' -> one call to shuzi_freshness(search=<words naming the data>). Relay their "
    "answer field in the user's language, keep it short, and stop; only call more tools if the "
    "user asks a follow-up. Any data question ('X by Y last month', 'what was Z in October') "
    "-> shuzi_find(metrics=[...], filters=[...]) once, then one cube_query with the names it "
    "gives. When shuzi_find returns result rows, answer from them directly (no skill, no "
    "re-query) unless the user asked for something the rows lack. Keep answers short: the "
    "conclusion first, then a compact table. Send independent calls together in one turn. "
)


@functools.cache
def _definitions_fingerprint() -> str:
    seen = [mcp_standard.client_view(t, ui=True) for t in _slimmed()]
    raw = json.dumps([seen, client_instructions()], ensure_ascii=False, sort_keys=True)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:16]


def fingerprint(disabled: Collection[str] = ()) -> str:

    base = _definitions_fingerprint()
    names = sorted(set(disabled) & {t["name"] for t in _slimmed()})
    if not names:
        return base
    return hashlib.sha256(json.dumps([base, names]).encode("utf-8")).hexdigest()[:16]


def check_tool_names(names: list[str]) -> None:

    known = {spec["name"] for spec in all_tools()}
    unknown = sorted(set(names) - known)
    if unknown:
        raise InvalidRequestError(f"平台 MCP 没有这些工具：{', '.join(unknown)}")


ASSISTANT_NO_WRITE = (
    "The platform's assistant does not change definitions directly: propose with propose_edit "
    "and the user approves the card. External clients connect with a personal access token or "
    "OAuth (mcp:write)."
)


def _write_identity(
    session: Session, http: Request, principal: Principal, name: str
) -> dict[str, Any] | None:

    if principal.mcp is not None:
        if not mcp_oauth.covers(principal.mcp.scopes, SCOPE_WRITE):
            raise _scope_denied(principal, name)
        if principal.mcp.via == "pat":
            return {"client": "pat"}
        from db.oauth_models import OAuthClient

        client = session.get(OAuthClient, principal.mcp.client_id)
        return {
            "client_id": principal.mcp.client_id,
            "client": (client.client_name if client is not None else "") or principal.mcp.client_id,
        }
    return {"client": "pat"} if _is_pat(http) else None


def _from_assistant(http: Request) -> bool:

    via = http.headers.get("x-shuzi-via", "").strip().lower()
    return via == "assistant" or bool(http.headers.get("x-shuzi-space"))


ASSISTANT_HIDDEN = frozenset(
    {mcp_spaces.NAME, mcp_fast.OVERVIEW, mcp_fast.FRESHNESS, mcp_fast.FIND}
)

SHAPED_TOOLS = frozenset({"cube_query", "cube_sql", "cube_validate_query"})


def _rows_for_assistant(called: str | None, params: dict[str, Any]) -> None:

    if called not in SHAPED_TOOLS:
        return
    arguments = params.get("arguments")
    query = arguments.get("query") if isinstance(arguments, dict) else None
    if isinstance(query, dict):
        for key in ("responseFormat", "response_format", "compareShape", "compare_shape"):
            query.pop(key, None)


def _is_pat(http: Request) -> bool:
    credential = http.headers.get("authorization", "").split(" ", 1)[-1].strip()
    return credential.startswith(user_service.TOKEN_PREFIX)


@router.get("/admin/mcp-calls", response_model=McpCallPage)
def list_calls(
    session: TenantSessionDep,
    principal: PrincipalDep,
    user: Annotated[str | None, Query(max_length=64)] = None,
    model: Annotated[str | None, Query(max_length=64)] = None,
    tool: Annotated[str | None, Query(max_length=64)] = None,
    status: Annotated[str | None, Query(max_length=16)] = None,
    since: Annotated[datetime | None, Query(alias="from")] = None,
    until: Annotated[datetime | None, Query(alias="to")] = None,
    before: Annotated[int | None, Query(ge=1)] = None,
    limit: Annotated[int, Query(ge=1, le=200)] = mcp_calls.PAGE,
    mine: bool = False,
    space: Annotated[str | None, Query(max_length=64)] = None,
) -> McpCallPage:
    """MCP 调用明细（第三批 #6）。不是管理员也能调：只看得到自己的、加上自己管理的空间里模型的；
    范围在 `mcp_calls.visibility` 判，结果里的 `scope` 写明是哪一种。"""
    return mcp_calls.calls(
        session,
        principal,
        user=user,
        model=model,
        tool=tool,
        status=status,
        since=since,
        until=until,
        before=before,
        limit=limit,
        mine=mine,
        space=space,
    )


@router.get("/admin/mcp-calls/summary", response_model=McpCallSummary)
def summarize_calls(
    session: TenantSessionDep,
    principal: PrincipalDep,
    group_by: Literal["user", "model", "tool", "day"] = "user",
    since: Annotated[datetime | None, Query(alias="from")] = None,
    until: Annotated[datetime | None, Query(alias="to")] = None,
    user: Annotated[str | None, Query(max_length=64)] = None,
    model: Annotated[str | None, Query(max_length=64)] = None,
    tool: Annotated[str | None, Query(max_length=64)] = None,
    mine: bool = False,
    space: Annotated[str | None, Query(max_length=64)] = None,
) -> McpCallSummary:
    """按人 / 模型 / 工具汇总调用次数、出错次数、耗时分位（同一套可见范围）。"""
    return mcp_calls.summary(
        session,
        principal,
        group_by=group_by,
        since=since,
        until=until,
        user=user,
        model=model,
        tool=tool,
        mine=mine,
        space=space,
    )


@router.get("/admin/mcp-calls/{call_id}", response_model=McpCallDetail)
def get_call(
    call_id: int, session: TenantSessionDep, principal: PrincipalDep, mine: bool = False
) -> McpCallDetail:
    """点开一条：完整参数（含筛选值）和截断后的结果。可见范围同列表（管理员本租户、空间管理员
    自己管理的空间里模型的、其余只有自己的）；看不到的是 404。"""
    return mcp_calls.detail(session, principal, call_id, mine=mine)


@router.get("/admin/mcp-tools", response_model=list[McpToolInfo])
def list_tools(session: SessionDep, admin: AdminDep) -> list[McpToolInfo]:
    """管理员开关页用：平台 MCP 的每个工具和它现在是否开着。"""
    disabled = ai_agent.mcp_disabled_tools(session)
    return [
        McpToolInfo(
            name=spec["name"],
            description=str(spec.get("description", "")),
            enabled=spec["name"] not in disabled,
        )
        for spec in all_tools()
    ]


@router.get("/mcp/catalog", response_model=list[McpCatalogTool])
def catalog(session: SessionDep, _principal: PrincipalDep) -> list[McpCatalogTool]:
    """「模型调用」页 MCP 页签的工具清单：全部工具（写工具也列，它们只对个人访问令牌 / OAuth
    令牌出现），带分组、是否只读、是否被管理员关掉。登录就能读：只是工具目录，不含数据。

    没登记进 `tenant_gate.py`：和 `/integrations/ai-clients` 一样先只给默认租户。"""
    disabled = ai_agent.mcp_disabled_tools(session)
    return [
        McpCatalogTool(
            name=spec["name"],
            group=TOOL_SCOPES[spec["name"]],
            description=str(spec.get("description", "")),
            read_only=bool(annotated(spec)["annotations"].get("readOnlyHint", False)),
            enabled=spec["name"] not in disabled,
        )
        for spec in all_tools()
        if spec["name"] not in profiling.NAMES
    ]


LISTEN_RETRY_MS = 60_000


@router.get("/mcp", response_model=None)
def listen(
    http: Request,
    session: SessionDep,
    _principal: PrincipalDep,
    last_event_id: Annotated[str | None, Header(max_length=128)] = None,
) -> Response:
    """Streamable HTTP 的 GET 流（2025-06-18 / 2025-11-25「Listening for Messages from the
    Server」），只用来告诉握手版本的客户端“工具 / 说明变了”。

    轮询式（2025-11-25 规范允许：发一个带事件编号的事件后随时关连接，带 `retry`，客户端过这么久
    带 `Last-Event-ID` 重连）：每次回一个事件就关，不占长连接；事件编号 = `<指纹>.<随机>`。
    客户端带回来的指纹和现在的不一样（中间部署过、管理员开关过工具）→ 这一个事件就是
    `notifications/tools/list_changed`，它重取 tools/list；一样或没带 → 只是个空的占位事件。
    我们没有会话编号，所以不会回 404 让客户端重新握手
    （不按规范处理 404 的客户端会断，豆包工作走握手、不许影响它）。

    `Accept` 里没有 text/event-stream 的照旧 405（和以前没有这个路由时一样）。"""
    if _bad_origin(http):
        return Response(status_code=403)
    if "text/event-stream" not in http.headers.get("accept", ""):
        return Response(status_code=405, headers={"Allow": "POST"})
    current = fingerprint(ai_agent.mcp_disabled_tools(session))
    seen = (last_event_id or "").split(".", 1)[0]
    data = ""
    if seen and seen != current:
        data = json.dumps({"jsonrpc": "2.0", "method": "notifications/tools/list_changed"})
    body = f"id: {current}.{secrets.token_hex(4)}\nretry: {LISTEN_RETRY_MS}\ndata: {data}\n\n"
    return Response(
        body,
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no"},
    )


@router.post("/mcp", response_model=None)
def call(
    request: McpRequest,
    http: Request,
    session: TenantSessionDep,
    principal: PrincipalDep,
    service: QueryServiceDep,
    x_shuzi_space: Annotated[str | None, Header(max_length=64)] = None,
) -> dict | Response:
    """`tools/call` 每次记一行调用记录（第三批 #6，`mcp_log`）：成功、工具执行错误、协议错误、
    调用前就被拒（作用域、租户没开通）都记，写记录失败只告警。其余方法不记。"""
    if request.method != "tools/call":
        return _call(request, http, session, principal, service, x_shuzi_space)
    started = time.monotonic()
    outcome = mcp_log.Outcome(status="error")
    result: Any = None
    try:
        response = _call(request, http, session, principal, service, x_shuzi_space)
        outcome = _outcome(response)
        result = _body(response) if isinstance(response, Response) else response.get("result")
        return response
    except AppError as exc:
        outcome = mcp_log.Outcome(status="error", error_code=mcp_error_code(exc), error=exc.message)
        result = {"error": {"code": outcome.error_code, "message": exc.message}}
        raise
    finally:
        arguments = request.params.get("arguments")
        if request.params.get("name") == mcp_source.NAME:
            result = mcp_source.loggable(result, outcome.error_code)
            arguments = mcp_source.loggable_arguments(arguments)
            outcome = mcp_source.loggable_outcome(outcome)
        mcp_log.record(
            session,
            mcp_log.Call(
                tenant_id=principal.tenant_id,
                actor_type=principal.actor_type,
                actor_id=principal.actor_id,
                via=_via(http, principal),
                client_id=principal.mcp.client_id if principal.mcp else None,
                tool=str(request.params.get("name") or ""),
                arguments=arguments,
                space_id=x_shuzi_space or None,
            ),
            outcome,
            int((time.monotonic() - started) * 1000),
            result,
        )


def _bad_origin(http: Request) -> bool:
    return mcp_standard.bad_origin(http.headers.get("origin"), http.headers.get("host"))


def _via(http: Request, principal: Principal) -> str:
    if _from_assistant(http):
        return "assistant"
    if principal.mcp is not None:
        return principal.mcp.via
    return "pat" if _is_pat(http) else "login"


def _body(response: Response) -> Any:
    try:
        return json.loads(bytes(response.body))
    except (ValueError, AttributeError):
        return None


def _outcome(response: dict | Response) -> mcp_log.Outcome:

    if isinstance(response, Response):
        error = (_body(response) or {}).get("error") or {}
        return mcp_log.Outcome(
            status="error",
            error_code=str(error.get("code", "")) or None,
            error=error.get("message"),
        )
    return mcp_log.outcome_of(response.get("result"))


def prepare_session(session: Session, principal: Principal) -> set[str]:

    disabled, people_info = ai_agent.mcp_settings(session)

    session.info[mcp_tools.PEOPLE_INFO] = people_info

    session.info[SPACE_REFS] = mcp_spaces.SpaceRefs(session, principal)

    session.info[FRESHNESS] = functools.partial(task_freshness.for_query, session)

    session.info[ROW_SCOPE] = functools.partial(
        model_access.row_scope_for_empty, session, principal
    )
    return disabled


def _call(
    request: McpRequest,
    http: Request,
    session: Session,
    principal: Principal,
    service: Any,
    x_shuzi_space: str | None,
) -> dict | Response:
    if _bad_origin(http):
        return Response(status_code=403)

    ai_agent.require_tenant_enabled(session, principal)

    if request.id is None and request.method.startswith("notifications/"):
        return Response(status_code=202)
    space_id = x_shuzi_space or None
    disabled = prepare_session(session, principal)

    called = str(request.params.get("name")) if request.method == "tools/call" else None
    assistant = _from_assistant(http)

    session.info[MEASURE_INFO] = not assistant

    session.info[mcp_fast.LANG] = http.headers.get("accept-language", "")

    profiler_ok = assistant and principal.mcp is None and not principal.pat
    if called in profiling.NAMES and not profiler_ok:
        profiling.denied(
            session,
            principal,
            called,
            request.params.get("arguments"),
            "pat" if principal.pat else "not_assistant",
        )
        _failed(request, principal, "建模摸底只给平台助手")
        return _result(request, tool_error(profiling.ASSISTANT_ONLY, "FORBIDDEN"))

    if called in TOOL_SCOPES and not _in_scope(principal, called):
        raise _scope_denied(principal, called)
    if assistant:
        _rows_for_assistant(called, request.params)
    writer = (
        _write_identity(session, http, principal, called)
        if called in mcp_write.NAMES and not assistant
        else None
    )

    lists_write = not assistant and (principal.mcp is not None or _is_pat(http))

    hidden = (ASSISTANT_HIDDEN if assistant else frozenset()) | (
        frozenset() if profiler_ok else profiling.NAMES
    )

    source_off = assistant and not mcp_source.declared(http.headers)
    if source_off:
        hidden |= {mcp_source.NAME}

    modern = True
    try:
        modern = check_envelope(request, http.headers)
        result: dict[str, Any]
        name = str(request.params.get("name"))
        governance = GOVERNANCE_TOOLS.get(name) if request.method == "tools/call" else None
        arguments = request.params.get("arguments", {})
        if request.method == "tools/call" and not isinstance(arguments, dict):
            raise McpProtocolError(INVALID_PARAMS, ARGUMENTS_NOT_OBJECT)
        if called in mcp_write.NAMES and writer is None:
            _failed(request, principal, "登录令牌调写工具")
            result = tool_error(ASSISTANT_NO_WRITE, "FORBIDDEN")
        elif called == mcp_source.NAME and source_off:
            _failed(request, principal, "助手版本不支持查询数据源")
            result = tool_error("This assistant version cannot use source_query", "FORBIDDEN")
        elif (
            called is not None
            and not assistant
            and mcp_standard.over_limit(f"{principal.tenant_id}:{principal.actor_id}")
        ):
            _failed(request, principal, "调用太频繁")
            result = tool_error(
                f"Too many tool calls: at most {mcp_standard.CALLS_PER_MINUTE} per minute. "
                "Wait a minute, then continue",
                "REJECTED",
                retryable=True,
            )
        elif request.method in mcp_standard.RESOURCE_METHODS and not assistant:
            result = mcp_standard.resources(request, modern=modern)
        elif request.method == "tools/call" and name in disabled:
            _failed(request, principal, "工具已被管理员关闭")
            result = tool_error(
                f"Tool {name} has been turned off by the platform admin", "TOOL_DISABLED"
            )
        elif governance is not None:
            if called in mcp_write.NAMES:
                session.info[mcp_write.VIA] = writer
            try:
                with call_budget(CALL_BUDGET_SECONDS) if not assistant else nullcontext():
                    called_back = governance.call(session, principal, arguments, space_id)
                result = tool_result(called_back)
            except AppError as exc:
                if assistant and called == model_access.NAME:
                    raise

                _failed(request, principal, exc.message, exc)
                result = failed(exc, exc.message)
        else:
            limited = request.method == "tools/call" and not assistant
            with call_budget(CALL_BUDGET_SECONDS) if limited else nullcontext():
                result = dispatch(request, session, service, space_id=space_id)
            if called == "cube_get_metadata":
                result = _with_metric_badges(session, principal, arguments, result)
            if request.method == "tools/list":
                listed = [
                    t
                    for t in all_tools()
                    if t["name"] not in disabled
                    and t["name"] not in hidden
                    and (lists_write or t["name"] not in mcp_write.NAMES)
                    and _in_scope(principal, t["name"])
                    and (t["name"] != mcp_source.NAME or mcp_source.listable(session, principal))
                ]

                names = {t["name"] for t in listed}
                ui = mcp_standard.wants_ui(request, modern=modern)
                tools = [
                    annotated(
                        for_assistant(t)
                        if assistant
                        else mcp_standard.client_view(for_clients(t, names), ui=ui)
                    )
                    for t in listed
                ]
                result = {**result, "tools": tools}
        if not assistant and request.method in ("initialize", "server/discover"):
            result = _for_clients(result, request)
        if assistant and result.get("isError"):
            result = {**result, "content": result["content"][:1]}
        if not assistant:
            result = mcp_standard.without_empty_card(called, result)
        return _result(request, result)
    except McpProtocolError as exc:
        if request.method == "tools/call":
            _failed(request, principal, exc.message)
        return _error(request, exc.code, exc.message, exc.data, modern=modern)
    except OperationalError as exc:
        if request.method != "tools/call" or not is_lock_timeout(exc):
            raise

        session.rollback()
        busy = ResourceBusyError()
        _failed(request, principal, busy.message)
        result = tool_error(busy.message, mcp_error_code(busy), retryable=True)
        if assistant:
            result = {**result, "content": result["content"][:1]}
        else:
            result = mcp_standard.without_empty_card(called, result)
        return _result(request, result)
    except (AppError, ValidationError) as exc:
        message = exc.message if isinstance(exc, AppError) else _invalid(exc)
        _failed(request, principal, message, exc)
        if request.method == "tools/call" and not assistant:
            if called in SHAPED_TOOLS and mcp_error_code(exc) == "INVALID_PARAMS":
                message += query_guide.for_error(message)
            return _result(request, mcp_standard.without_empty_card(called, failed(exc, message)))

        return _error(request, INVALID_PARAMS, message, modern=modern)


def _for_clients(result: dict[str, Any], request: McpRequest) -> dict[str, Any]:

    out = {**result, "instructions": client_instructions()}
    handshake = "protocolVersion" in result
    out["capabilities"] = {
        **mcp_standard.capabilities({"listChanged": True} if handshake else {}),
        **mcp_standard.doubao_ui(request),
    }
    return out


def _with_metric_badges(
    session: Session, principal: Principal, arguments: dict[str, Any], result: dict[str, Any]
) -> dict[str, Any]:

    body = result.get("structuredContent")
    model_id = arguments.get("model_id")
    if result.get("isError") or not isinstance(body, dict) or not isinstance(model_id, str):
        return result
    access = metric_center.Access(session, principal)
    badges = {
        f"{view}.{field}": badge.model_dump(mode="json", include={"id", "code", "name", "status"})
        for (view, field), badge in metric_center.badges(
            session, principal.tenant_id, model_id, access
        ).items()
    }

    def mark(member: dict[str, Any], name: str) -> None:
        member.pop("metric", None)
        if name in badges:
            member["metric"] = badges[name]

    for view in body.get("members") or []:
        for measure in view.get("measures") or []:
            mark(measure, f"{view.get('name')}.{measure.get('name')}")
    for view in body.get("views") or []:
        for member in view.get("members") or [] if isinstance(view, dict) else []:
            if member.get("kind") == "measure":
                mark(member, str(member.get("name")))
    text = json.dumps(body, ensure_ascii=False, separators=(",", ":"))
    return {**result, "content": [{"type": "text", "text": text}], "structuredContent": body}


def _result(request: McpRequest, result: dict[str, Any]) -> dict[str, Any]:
    return {"jsonrpc": "2.0", "id": request.id, "result": _identified(complete(result))}


SERVER_INFO_META = "io.modelcontextprotocol/serverInfo"


def _identified(result: dict[str, Any]) -> dict[str, Any]:

    extra = ai_clients.server_identity()
    if extra is None:
        return result
    meta = result.get("_meta") or {}
    out = {
        **result,
        "_meta": {**meta, SERVER_INFO_META: {**meta.get(SERVER_INFO_META, {}), **extra}},
    }
    if isinstance(result.get("serverInfo"), dict):
        out["serverInfo"] = {**result["serverInfo"], **extra}
    return out


def _error(
    request: McpRequest, code: int, message: str, data: Any = None, *, modern: bool
) -> JSONResponse:

    error: dict[str, Any] = {"code": code, "message": message}
    if data is not None:
        error["data"] = data
    return JSONResponse(
        {"jsonrpc": "2.0", "id": request.id, "error": error},
        status_code=HTTP_STATUS.get(code, 200) if modern else 200,
    )
