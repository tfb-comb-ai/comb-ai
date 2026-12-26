from __future__ import annotations

from dataclasses import replace
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Header, Request
from fastapi.responses import JSONResponse, Response, StreamingResponse
from starlette.concurrency import run_in_threadpool

from apps.api.deps import client_ip, get_principal
from contracts.ai_agent import AiModelChoice
from contracts.errors import AppError, InvalidRequestError, NotFoundError, UpstreamError
from db.session import session_scope
from modules.governance import ai_agent, anthropic_compat, content_guard, llm_gateway, signup
from modules.governance.tokens import Principal

router = APIRouter(tags=["ai"])


def gateway_principal(
    request: Request, authorization: Annotated[str | None, Header()] = None
) -> Principal:

    with session_scope() as session:
        principal = get_principal(request, session, authorization)
    if signup.is_assistant(authorization, request.headers.get(signup.ASSISTANT_PROOF)):
        principal = replace(principal, assistant=True)
    return principal


@router.get("/ai/llm/models", response_model=list[AiModelChoice], summary="我能用的大模型")
def llm_models(
    principal: Annotated[Principal, Depends(gateway_principal)],
) -> list[AiModelChoice]:
    """任何登录用户都能读；只含对这个人可见的已启用模型，不含服务商地址与密钥。没配置时是空列表。"""
    with session_scope() as session:
        ai_agent.require_tenant_enabled(session, principal)
        return ai_agent.choices(session, principal)


@router.get("/ai/llm/info", summary="某个大模型的名字与上下文窗口（给助手算上下文用量）")
def llm_info(
    principal: Annotated[Principal, Depends(gateway_principal)], model: str | None = None
) -> dict[str, Any]:
    """任何登录用户都能读；缺省 = 默认模型。只给名字和窗口，不含服务商地址与密钥。"""
    with session_scope() as session:
        ai_agent.require_tenant_enabled(session, principal)
        if not ai_agent.visible_models(session, principal):
            raise NotFoundError("管理员还没有配置 AI 服务商")
        row = ai_agent.resolve(session, principal, model).model
        return {
            "model": row.label or row.model,
            "context_window": row.context_window,
            "max_output_tokens": row.max_output_tokens,
        }


def caller(request: Request) -> content_guard.Caller:

    session = content_guard.clean_session(request.headers.get("x-shuzi-session"))
    ip = content_guard.clean_ip(request.headers.get("x-shuzi-client-ip"))
    return content_guard.Caller(
        session=session or request.state.request_id,
        client_ip=ip or content_guard.clean_ip(client_ip(request)),
    )


async def _json_body(request: Request) -> dict[str, Any]:
    try:
        body: Any = await request.json()
    except ValueError as exc:
        raise InvalidRequestError("请求体必须是 JSON") from exc
    if not isinstance(body, dict):
        raise InvalidRequestError("请求体必须是 JSON 对象")
    return body


_SSE_HEADERS = {"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no"}


@router.post("/ai/llm/v1/chat/completions", summary="大模型网关（OpenAI 兼容）")
async def chat_completions(
    request: Request, principal: Annotated[Principal, Depends(gateway_principal)]
) -> Response:
    body = await _json_body(request)

    stream = llm_gateway.stream_chat(
        principal, body, session_factory=session_scope, caller=caller(request)
    )
    try:
        first = await stream.__anext__()
    except StopAsyncIteration as exc:
        raise UpstreamError("AI 服务调用失败") from exc
    if body.get("stream"):
        return StreamingResponse(
            llm_gateway.primed(first, stream),
            media_type="text/event-stream",
            headers=_SSE_HEADERS,
        )
    chunks = [first]
    async for chunk in stream:
        chunks.append(chunk)
    return Response(b"".join(chunks), media_type="application/json")


def _claude_principal(request: Request) -> Principal:

    authorization = request.headers.get("authorization")
    api_key = request.headers.get("x-api-key")
    if not authorization and api_key:
        authorization = f"Bearer {api_key}"
    return gateway_principal(request, authorization)


def _require_enabled(principal: Principal) -> None:
    with session_scope() as session:
        ai_agent.require_tenant_enabled(session, principal)


def _claude_error(exc: AppError) -> JSONResponse:
    return JSONResponse(
        anthropic_compat.error_payload(exc.http_status, exc.message), status_code=exc.http_status
    )


@router.post("/ai/llm/v1/messages", summary="大模型网关（Claude / Anthropic Messages 协议）")
async def claude_messages(request: Request) -> Response:
    try:
        principal = await run_in_threadpool(_claude_principal, request)
        body = await _json_body(request)
        stream = llm_gateway.stream_messages(
            principal,
            body,
            session_factory=session_scope,
            beta=request.headers.get("anthropic-beta"),
            caller=caller(request),
        )
        try:
            first = await stream.__anext__()
        except StopAsyncIteration as exc:
            raise UpstreamError("AI 服务调用失败") from exc
    except AppError as exc:
        return _claude_error(exc)
    if body.get("stream"):
        return StreamingResponse(
            llm_gateway.primed(first, stream), media_type="text/event-stream", headers=_SSE_HEADERS
        )
    await stream.aclose()  # type: ignore[attr-defined]
    return Response(first, media_type="application/json")


@router.post(
    "/ai/llm/v1/messages/count_tokens", summary="估算 Claude 协议请求的输入 token（不出网）"
)
async def claude_count_tokens(request: Request) -> Response:
    try:
        principal = await run_in_threadpool(_claude_principal, request)
        body = await _json_body(request)
        await run_in_threadpool(_require_enabled, principal)
        return JSONResponse({"input_tokens": anthropic_compat.count_tokens(body)})
    except AppError as exc:
        return _claude_error(exc)
