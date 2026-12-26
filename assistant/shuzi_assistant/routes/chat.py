from __future__ import annotations

import copy
import functools
import json
import logging
import uuid
from collections.abc import AsyncGenerator, AsyncIterator
from dataclasses import dataclass, replace
from datetime import timedelta
from typing import Any

import anyio
from fastapi import APIRouter, Depends, Request, Response
from fastapi.responses import StreamingResponse
from pydantic import TypeAdapter
from pydantic_ai.messages import ModelMessage, ModelResponse
from pydantic_ai.toolsets import AbstractToolset
from pydantic_ai.ui import UIEventStream
from pydantic_ai.ui.vercel_ai import VercelAIAdapter
from pydantic_ai.ui.vercel_ai.request_types import UIMessage
from pydantic_ai.ui.vercel_ai.response_types import (
    DataChunk,
    ErrorChunk,
    TextDeltaChunk,
    TextEndChunk,
    TextStartChunk,
    ToolInputAvailableChunk,
    ToolInputErrorChunk,
    ToolInputStartChunk,
    ToolOutputAvailableChunk,
    ToolOutputErrorChunk,
)
from pydantic_ai.usage import UsageLimits
from sqlalchemy.ext.asyncio import AsyncSession

from shuzi_assistant import (
    attachment_store,
    component_store,
    config_store,
    file_store,
    memory_store,
    office_store,
    page_template_store,
    repo_skills,
    skill_store,
    snippets,
    store,
)
from shuzi_assistant.agent import (
    KEEP_RESULTS,
    REFUSAL,
    CompactInRun,
    ForceSkills,
    NoReply,
    Steer,
    build_agent,
)
from shuzi_assistant.auth import Principal, current_principal
from shuzi_assistant.capabilities import SPACE_TOOLS
from shuzi_assistant.compaction import (
    RECEIPT_MARK,
    estimate_tokens,
    estimated_use,
    should_compact,
    trim_tool_results,
)
from shuzi_assistant.contracts import ATTACHMENT_PART, ChatRequest, SteerRequest
from shuzi_assistant.conversation import active_summary, branch_tokens, compact_branch
from shuzi_assistant.db import Database
from shuzi_assistant.deck_tools import DECK_TOOL, DeckAccess, deck_runner_of, drop_images, ui_output
from shuzi_assistant.errors import AUTH_EXPIRED_TEXT, AssistantError
from shuzi_assistant.history import (
    QUERY_PARTS,
    REFUSAL_META,
    STEER_PART,
    attachment_budget,
    attachment_ids,
    attachment_part,
    expand_attachments,
    inline_steers,
    query_reference,
    recent_images,
    restore_for_replay,
    slim_for_replay,
    split_steers,
    strip_for_storage,
)
from shuzi_assistant.ledger import RequestLedger
from shuzi_assistant.local_tools import (
    KitMemo,
    SkillAccess,
    build_local_toolset,
    chart_queries_of,
    count_chart_versions,
    session_cells,
    session_lookup,
    session_queries,
    session_query_texts,
)
from shuzi_assistant.memory_context import (
    MemoryContext,
    TrackingToolset,
    objects_in_branch,
    objects_in_context,
)
from shuzi_assistant.mentions import (
    MentionError,
    check_mentions,
    mentions_in,
    office_target,
    plain_text,
)
from shuzi_assistant.models import MessageRow, SessionRow
from shuzi_assistant.partial import ERRORED_TEXT, FRAMEWORK_ERRORED_TEXT, PartialParts
from shuzi_assistant.platform import ModelChoice
from shuzi_assistant.project_notes import ProjectNotes
from shuzi_assistant.prompt import (
    build_system_prompt,
    copies_section,
    group_notes,
    office_section,
    prompt_version,
)
from shuzi_assistant.routes.office_ai import bridge_of as office_bridge_of
from shuzi_assistant.streams import MAX_RUN_SECONDS, ActiveStream, Preparation, SteerBox
from shuzi_assistant.todo import latest_todos
from shuzi_assistant.tool_errors import classify
from shuzi_assistant.tool_groups import GROUPS, ToolLoader, initial_groups
from shuzi_assistant.toolsets import (
    COMPARE_TOOL,
    QUERY_TOOLS,
    QueryCapture,
    compact_tools,
    platform_toolset,
)
from shuzi_assistant.types import NewMessage
from shuzi_assistant.usage import cost_of

log = logging.getLogger(__name__)
router = APIRouter(prefix="/api/v1/assistant", tags=["assistant"])
_UI_MESSAGES = TypeAdapter(list[UIMessage])

LIMIT_TEXT = "已达到最大步数仍没有得出结论，请把问题拆小一点再问。"
RETRIES_TEXT = "这一步连续失败了，请换个说法或先确认要用的字段，再试一次。"
LIMIT_EN = "Reached the step limit without an answer. Try splitting the question into smaller ones."
RETRIES_EN = (
    "This step kept failing. Try rephrasing, or check which fields to use first, then try again."
)
NOT_ENABLED_EN = (
    "The AI assistant isn't available to your account. Contact your administrator or the "
    "platform operator."
)
MAX_FAILURE_CHARS = 300


OWN_REFUSALS = {
    "llm_not_configured": (
        "还没有可用的大模型：请管理员在「设置 → 平台管理 → AI 服务」里添加服务商和模型。",
        "No AI model is available yet. Ask an administrator to add a provider and model "
        "under Settings → Platform administration → AI services.",
    ),
    "outbound": (
        "连不上大模型服务商：请管理员检查「设置 → 平台管理 → 出站访问」是否放行了服务商的地址，"
        "以及「AI 服务」里的接口地址是否正确。",
        "Can't reach the AI provider. Ask an administrator to check that Settings → Platform "
        "administration → Outbound access allows the provider's address, and that the API URL "
        "under AI services is correct.",
    ),
}

QUOTA_EN = {
    "llm_disabled": "AI usage isn't enabled for self-registered accounts on this platform.",
    "llm_quota": "You've reached today's AI usage limit. It resets at 00:00 UTC.",
    "llm_quota_total": "Today's AI usage for registered users is used up. It resets at 00:00 UTC.",
    "llm_quota_daily": "Your AI usage for today is used up. Try again tomorrow or contact your "
    "administrator.",
    "llm_quota_tenant": "Your organization's AI usage for today is used up. Try again tomorrow "
    "or contact the platform operator.",
}


def _english(locale: str) -> bool:
    return not locale.lower().startswith("zh")


def _refusal_text(refusal: str, locale: str) -> str:

    key, _, said = refusal.partition("|")
    if key in OWN_REFUSALS:
        zh, en = OWN_REFUSALS[key]
        return en if _english(locale) else zh
    if _english(locale):
        return QUOTA_EN.get(key, "You've reached today's AI usage limit.")
    return said


ToolFailure = tuple[str, str]


def _one_line(text: str) -> str:
    flat = " ".join(text.split())
    return flat if len(flat) <= MAX_FAILURE_CHARS else flat[:MAX_FAILURE_CHARS] + "…"


def _friendly(
    raw: str, request_id: str, last_failure: ToolFailure | None = None, locale: str = "zh-CN"
) -> str:

    if raw == AUTH_EXPIRED_TEXT:
        return raw
    normalized = raw.lower().replace("-", "_")
    en = _english(locale)
    rid = request_id[:8]
    failure = ""
    if last_failure:
        tool, why = last_failure[0], _one_line(last_failure[1])
        failure = (
            f" The last tool that failed was “{tool}”: {why}"
            if en
            else f"最后一次失败的是工具「{tool}」：{why}"
        )
    if any(
        marker in normalized
        for marker in (
            "request_limit",
            "request limit",
            "tool_calls_limit",
            "tool calls limit",
            "usage limit",
        )
    ):
        if en:
            return "Reached the step limit without an answer." + failure if failure else LIMIT_EN
        return f"已达到最大步数仍没有得出结论。{failure}" if failure else LIMIT_TEXT
    if "context_too_long" in normalized:
        if en:
            return (
                "This conversation is longer than the model's context window. Compact it (the "
                "context usage next to the input box) or start a new conversation."
            )
        return (
            "对话太长，超出了大模型的上下文长度：请手动压缩（输入框旁的上下文用量）或新开一个对话。"
        )
    if "upstream_rejected" in normalized:
        if en:
            return (
                "The AI provider rejected this request, so retrying won't help. Ask an "
                "administrator to check the API key and model name under Settings → Platform "
                f"administration → AI services. (ID {rid})"
            )
        return f"服务商拒绝了这次请求，重试也不会好：请联系管理员检查大模型配置。（编号 {rid}）"
    if "max retries" in normalized:
        if en:
            return "This step kept failing." + failure if failure else RETRIES_EN
        return f"这一步连续失败了。{failure}" if failure else RETRIES_TEXT
    if en:
        return f"This answer failed. Please try again. (ID {rid})"
    return f"这次回答失败了，请重试。（编号 {rid}）"


PLAN_OFF = frozenset(
    {"propose_edit", "propose_memory", "propose_component", "office_propose", DECK_TOOL}
)


def _without(toolset: AbstractToolset[Any], disabled: set[str]) -> AbstractToolset[Any]:

    if not disabled:
        return toolset
    return toolset.filtered(lambda _ctx, tool: tool.name not in disabled)


def _client_id(body: ChatRequest) -> uuid.UUID:

    try:
        return uuid.UUID(str(body.messages[0].get("id")))
    except ValueError:
        return uuid.uuid4()


def _text_of(parts: list[dict[str, Any]]) -> str:
    return "\n".join(str(p.get("text", "")) for p in parts if p.get("type") == "text")


USER_PARTS = frozenset({"text", ATTACHMENT_PART})


def _receipt_only(parts: list[dict[str, Any]]) -> bool:
    texts = [p.get("text", "") for p in parts if p.get("type") == "text"]
    return (
        bool(texts) and len(texts) == len(parts) and all(t.startswith(RECEIPT_MARK) for t in texts)
    )


def _auto_title(parts: list[dict[str, Any]]) -> str:

    text = " ".join(plain_text(_text_of(parts)).split())
    names = [p["data"]["name"] for p in parts if p.get("type") == ATTACHMENT_PART]
    return (text or (names[0] if names else ""))[:30]


async def _user_parts(
    s: AsyncSession, principal: Principal, session_id: uuid.UUID, parts: list[dict[str, Any]]
) -> list[dict[str, Any]]:

    kept = [p for p in parts if p.get("type") in USER_PARTS]
    ids = {uuid.UUID(str(p["data"]["id"])) for p in kept if p["type"] == ATTACHMENT_PART}
    rows = await attachment_store.metas(s, principal, session_id, ids)
    if len(rows) != len(ids):
        raise AssistantError("INVALID_ATTACHMENT", "附件不存在或不属于这个会话", 422)
    return [
        attachment_part(rows[uuid.UUID(str(p["data"]["id"]))])
        if p["type"] == ATTACHMENT_PART
        else p
        for p in kept
    ]


def _query_ids(rows: list[Any]) -> list[str]:
    return [
        p["toolCallId"]
        for m in rows
        for p in m.parts
        if p.get("type") in QUERY_PARTS and "toolCallId" in p
    ]


@dataclass(frozen=True)
class _Choice:
    model_id: str | None
    model_label: str | None
    model_text: str
    price: dict[str, Any] | None = None

    vision: bool = False
    thinking: str | None = None
    thinking_label: str | None = None


async def _resolve_choice(request: Request, principal: Principal, body: ChatRequest) -> _Choice:

    state = request.app.state
    async with state.db.session() as s:
        instructions = await config_store.model_instructions(s, principal.tenant_id)
    available = {c.id: c for c in await state.platform.list_models(principal.token)}
    if not available:
        denied = await state.platform.access_denied(principal.token)
        if denied:
            message = NOT_ENABLED_EN if _english(body.locale) else denied
            raise AssistantError("AI_NOT_ENABLED", message, 403)
    chosen: ModelChoice | None = None
    model_id: str | None
    if body.model:
        if available and body.model not in available:
            raise AssistantError("INVALID_MODEL", "这个模型不可用", 422)
        chosen = available.get(body.model)
        model_id = body.model
    else:
        chosen = next((c for c in available.values() if c.is_default), None)
        model_id = chosen.id if chosen else None
    label = None
    if body.thinking is not None and available:
        label = chosen.thinking_label(body.thinking) if chosen else None
        if label is None:
            raise AssistantError("INVALID_THINKING", "这个大模型没有这一档思考强度", 422)
    return _Choice(
        model_id=model_id,
        model_label=chosen.label if chosen else None,
        model_text=instructions.get(model_id or "", ""),
        price=chosen.price if chosen else None,
        vision=chosen is not None and "image" in chosen.input_modalities,
        thinking=body.thinking,
        thinking_label=label,
    )


async def _check_skills(db: Database, principal: Principal, names: list[str]) -> None:

    if not names:
        return
    async with db.session() as s:
        usable = {row.name for row, _ in await skill_store.enabled_catalog(s, principal)}
        if "load_skill" in await config_store.disabled_tools(s, principal.tenant_id):
            usable = set()
    unknown = [name for name in names if name not in usable]
    if unknown:
        raise AssistantError("UNKNOWN_SKILL", f"这些技能现在用不了：{'、'.join(unknown)}", 422)


def _check_marks(body: ChatRequest) -> None:

    if body.trigger != "submit-message":
        return
    parts = body.messages[0].get("parts", [])
    text = "".join(str(p.get("text", "")) for p in parts if p.get("type") == "text")
    files = {
        str(p["data"]["id"])
        for p in parts
        if p.get("type") == ATTACHMENT_PART and isinstance(p.get("data"), dict)
    }
    try:
        check_mentions(
            text,
            style_tag=body.style_tag,
            analysis_tag=body.analysis_tag,
            page_template=str(body.page_template) if body.page_template else None,
            skills=body.skills,
            attachment_ids=files,
        )
    except MentionError as error:
        raise AssistantError("INVALID_MENTION", str(error), 422) from None


async def _check_office(
    db: Database, principal: Principal, session_id: uuid.UUID, body: ChatRequest
) -> None:

    wanted: set[tuple[str, int]] = set()
    for item in body.context:
        if item.office is not None:
            wanted.add((str(item.office.artifact_id), item.office.version))
    if body.trigger == "submit-message":
        parts = body.messages[0].get("parts", [])
        text = "".join(str(p.get("text", "")) for p in parts if p.get("type") == "text")
        for mention in mentions_in(text):
            if mention.kind != "office":
                continue
            target = office_target(mention.id)
            if target is None:
                raise AssistantError("INVALID_MENTION", "Office 选区标签的编号不对", 422)
            wanted.add(target)
    if not wanted:
        return
    async with db.session() as s:
        for artifact_id, version in wanted:
            try:
                parsed = uuid.UUID(artifact_id)
            except ValueError:
                raise AssistantError("INVALID_MENTION", "Office 选区标签的编号不对", 422) from None
            row = await store.get_artifact(s, session_id, parsed)
            if row is None:
                row = await file_store.get_file(s, principal, parsed)
                if row is not None:
                    session = await s.get(SessionRow, session_id)
                    space = session.space_id if session is not None else None
                    if file_store.space_mismatch(row.space_id, space):
                        raise AssistantError(
                            "SPACE_MISMATCH", "这份 Office 文件在别的空间里，不能带进这个对话", 422
                        )
                    await file_store.link(s, session_id, parsed)
            if row is None or row.kind != "office" or not 1 <= version <= row.latest_version:
                raise AssistantError(
                    "INVALID_MENTION", "Office 选区指向的文件不存在或你读不到", 422
                )


async def _snippets(
    state: Any, principal: Principal, session_id: uuid.UUID, body: ChatRequest
) -> str:

    wanted = any(
        item.snippet is not None or (item.element is not None and item.element.source is not None)
        for item in body.context
    )
    if not wanted:
        return ""
    async with state.db.session() as s:
        row = await s.get(SessionRow, session_id)
        space_id = row.space_id if row else None
        found = await snippets.resolve(
            s, principal, session_id, space_id, body.context, state.platform
        )

        found += await snippets.element_sources(s, session_id, body.context)
    return snippets.section(found)


async def _my_template(
    db: Database, principal: Principal, template_id: uuid.UUID | None
) -> tuple[str, str, str] | None:

    if template_id is None:
        return None
    async with db.session() as s:
        row = await page_template_store.get_mine(s, principal, template_id)
    if row is None:
        raise AssistantError("UNKNOWN_TEMPLATE", "这份模板不存在或已删除", 422)
    return row.name, row.description, row.html


def _said(text: str) -> tuple[TextStartChunk, TextDeltaChunk, TextEndChunk]:

    text_id = f"said-{uuid.uuid4()}"
    return (
        TextStartChunk(id=text_id, provider_metadata=REFUSAL_META),
        TextDeltaChunk(id=text_id, delta=text),
        TextEndChunk(id=text_id),
    )


class _Tap:
    def __init__(self) -> None:
        self.parts = PartialParts()
        self.completed = False
        self.errored = False
        self.refused = False

    def say(self, text: str) -> tuple[Any, ...]:

        self.errored = True
        show = self.parts.has_tool_error
        chunks = _said(text)
        for chunk in chunks:
            self.parts.feed(chunk)
        return chunks if show else ()


class _Adapter(VercelAIAdapter[None, Any]):
    raised: Exception | None = None

    def build_event_stream(self) -> UIEventStream[Any, Any, None, Any]:
        stream = super().build_event_stream()
        on_error = stream.on_error

        def remember(error: Exception) -> AsyncIterator[Any]:
            self.raised = error
            return on_error(error)

        stream.on_error = remember  # type: ignore[method-assign]
        return stream


@router.post("/chat")
async def chat(
    request: Request, body: ChatRequest, principal: Principal = Depends(current_principal)
) -> Response:
    state = request.app.state
    db: Database = state.db
    preparing: Preparation | None = None

    principal = principal.in_chat(request, body.id)
    try:
        async with db.session() as s:
            session = await store.get_session(s, principal, body.id)
            if session is None:
                raise AssistantError("NOT_FOUND", "会话不存在", 404)
            if not await store.try_acquire_busy(s, session.id, seconds=MAX_RUN_SECONDS + 60):
                raise AssistantError("SESSION_BUSY", "上一条回答还在生成，请稍后再试", 409)

            preparing = state.streams.prepare(body.id)
        with preparing.scope:
            response = await _start(request, body, principal, body.id)
        if preparing.scope.cancel_called:
            preparing.finishing = True
            if not preparing.stopped:
                raise AssistantError(
                    "GENERATION_TIMEOUT",
                    "这次回答生成超时，已停止，请重试或把问题拆小一点再问。",
                    504,
                )
            await _release(db, body.id)
            state.streams.preparation_stopped(body.id, preparing)
            return _abort_response()
        return response
    except BaseException:
        if preparing is not None:
            preparing.finishing = True
            await _release(db, body.id)
        raise
    finally:
        if preparing is not None:
            state.streams.prepared(body.id, preparing)


def _abort_response() -> Response:
    return Response(
        'data: {"type":"abort"}\n\ndata: [DONE]\n\n',
        media_type="text/event-stream",
        headers={
            "x-vercel-ai-ui-message-stream": "v1",
            "X-Accel-Buffering": "no",
            "Cache-Control": "no-cache, no-transform",
        },
    )


def _stream_response(stream: ActiveStream) -> StreamingResponse:
    return StreamingResponse(
        stream.subscribe(),
        media_type="text/event-stream",
        headers={
            "x-vercel-ai-ui-message-stream": "v1",
            "x-assistant-stream-id": str(stream.stream_id),
            "X-Accel-Buffering": "no",
            "Cache-Control": "no-cache, no-transform",
        },
    )


@router.get("/sessions/{session_id}/stream")
async def resume_stream(
    session_id: uuid.UUID,
    request: Request,
    principal: Principal = Depends(current_principal),
    user_message_id: uuid.UUID | None = None,
) -> Response:
    """回放本轮完整事件前缀并继续实时接收；先核对会话归属，绝不启动第二次生成。"""
    async with request.app.state.db.session() as s:
        if await store.get_session(s, principal, session_id) is None:
            raise AssistantError("NOT_FOUND", "会话不存在", 404)
    stream = request.app.state.streams.get(session_id)
    if stream is not None and stream.environment_id != principal.environment_id:
        environment = stream.environment_id or "生产"
        raise AssistantError(
            "ENVIRONMENT_MISMATCH",
            f"本轮回答正在其他数据环境生成，请切回该环境（{environment}）后继续查看。",
            409,
        )
    if stream is not None and (user_message_id is None or user_message_id == stream.stream_id):
        return _stream_response(stream)
    if stream is None and request.app.state.streams.was_stopped(session_id):
        return _abort_response()
    return Response(status_code=204)


@router.post("/sessions/{session_id}/stop", status_code=204)
async def stop_stream(
    session_id: uuid.UUID,
    request: Request,
    principal: Principal = Depends(current_principal),
) -> Response:
    async with request.app.state.db.session() as s:
        if await store.get_session(s, principal, session_id) is None:
            raise AssistantError("NOT_FOUND", "会话不存在", 404)
    await request.app.state.streams.stop(session_id)
    return Response(status_code=204)


def _not_generating() -> AssistantError:
    return AssistantError("NOT_GENERATING", "这一轮已经结束，插话会作为下一条消息发出", 409)


@router.post("/sessions/{session_id}/steer", status_code=202)
async def steer(
    session_id: uuid.UUID,
    body: SteerRequest,
    request: Request,
    principal: Principal = Depends(current_principal),
) -> dict[str, bool]:
    """生成中插话：放进这一轮的插话箱，当前这一步之后送到大模型。没有在生成（或已经收尾）是 409，
    浏览器改成排到下一条。"""
    async with request.app.state.db.session() as s:
        if await store.get_session(s, principal, session_id) is None:
            raise AssistantError("NOT_FOUND", "会话不存在", 404)
    stream = request.app.state.streams.get(session_id)
    if (
        stream is None
        or stream.steer is None
        or stream.environment_id != principal.environment_id
        or not stream.steer.push(body.id, body.text)
    ):
        raise _not_generating()
    return {"accepted": True}


@router.delete("/sessions/{session_id}/steer/{steer_id}")
async def withdraw_steer(
    session_id: uuid.UUID,
    steer_id: str,
    request: Request,
    principal: Principal = Depends(current_principal),
) -> dict[str, bool]:
    """撤回还没送出去的插话；已经送出去的撤不回（withdrawn: false）。"""
    async with request.app.state.db.session() as s:
        if await store.get_session(s, principal, session_id) is None:
            raise AssistantError("NOT_FOUND", "会话不存在", 404)
    stream = request.app.state.streams.get(session_id)
    withdrawn = bool(stream and stream.steer and stream.steer.withdraw(steer_id))
    return {"withdrawn": withdrawn}


async def _release(db: Database, session_id: uuid.UUID) -> None:
    with anyio.CancelScope(shield=True):
        async with db.session() as s:
            await store.release_busy(s, session_id)


async def _start(
    request: Request, body: ChatRequest, principal: Principal, session_id: uuid.UUID
) -> StreamingResponse:
    state = request.app.state
    settings, db = state.settings, state.db
    request_id = request.headers.get("x-request-id") or str(uuid.uuid4())
    _check_marks(body)
    await _check_office(db, principal, session_id, body)
    snippet_text = await _snippets(state, principal, session_id, body)
    choice = await _resolve_choice(request, principal, body)
    await _check_skills(db, principal, body.skills)
    my_template = await _my_template(db, principal, body.page_template)
    async with db.session() as s:
        if body.trigger == "regenerate-message":
            target = await store.get_message(s, session_id, body.message_id)  # type: ignore[arg-type]
            if target is None:
                raise AssistantError("NOT_FOUND", "消息不存在", 404)
            if target.role != "user":
                raise AssistantError("INVALID_TARGET", "只能从用户消息重新生成", 422)
            user_row, parent_id = target, target.parent_id
            user_parts = [p for p in target.parts if p.get("type") in USER_PARTS]
        else:
            user_parts = await _user_parts(s, principal, session_id, body.messages[0]["parts"])
            if body.edit_message_id is not None:
                edited = await store.get_message(s, session_id, body.edit_message_id)
                if edited is None:
                    raise AssistantError("NOT_FOUND", "消息不存在", 404)
                if edited.role != "user":
                    raise AssistantError("INVALID_TARGET", "只能编辑用户消息", 422)
                parent_id = edited.parent_id
            elif body.parent_message_id is not None:
                parent = await store.get_message(s, session_id, body.parent_message_id)
                if parent is None:
                    raise AssistantError("NOT_FOUND", "消息不存在", 404)
                parent_id = parent.id
            else:
                head = await s.get(SessionRow, session_id)
                parent_id = head.head_message_id if head else None
            new_id = _client_id(body)
            if await s.get(MessageRow, new_id) is not None:
                raise AssistantError("DUPLICATE_MESSAGE", "这条消息已经发过了", 409)
            user_row = None
        branch = await store.get_branch(s, session_id, parent_id) if parent_id else []
        session_row = await s.get(SessionRow, session_id)
        if body.trigger == "regenerate-message" and session_row is not None:
            assert user_row is not None

            session_row.head_message_id = user_row.id

        silent = (
            session_row is not None
            and session_row.origin in ("office_mcp", "mcp")
            and _receipt_only(user_parts)
        )
        stored_summary = session_row.summary if session_row else None
        stored_through = session_row.compacted_through if session_row else None

        space_id = session_row.space_id if session_row else None
        runs = await store.get_query_runs(s, session_id, _query_ids(branch))
        taken = await store.all_query_ids(s, session_id)
        if user_row is None:
            [user_row] = await store.append_messages(
                s, session_id, parent_id, [NewMessage(id=new_id, role="user", parts=user_parts)]
            )
            await store.set_auto_title(s, session_id, _auto_title(user_parts))

    summary, covered = active_summary(stored_summary, stored_through, branch)
    info = await state.platform.llm_info(principal.token, choice.model_id)
    window = info.context_window if info else None

    model_label = choice.model_label or (info.model if info and info.model else None)

    async def replay(skip: int) -> tuple[list[ModelMessage], dict[str, Any]]:

        history = [
            {"id": str(m.id), "role": m.role, "parts": copy.deepcopy(m.parts)}
            for m in branch[skip:]
            if m.parts
        ]
        user_message = {"id": str(user_row.id), "role": "user", "parts": user_parts}
        if ids := attachment_ids([*history, user_message]):
            sent = recent_images([*history, user_message]) if choice.vision else set()
            async with db.session() as s:
                rows = await attachment_store.for_replay(
                    s,
                    principal,
                    session_id,
                    {uuid.UUID(i) for i in ids},
                    with_data={uuid.UUID(i) for i in sent},
                )
            *history, user_message = expand_attachments(
                [*history, user_message],
                rows,
                vision=choice.vision,
                text_budget=attachment_budget(window),
            )
        return VercelAIAdapter.load_messages(
            _UI_MESSAGES.validate_python(
                split_steers(
                    restore_for_replay(
                        slim_for_replay(history),
                        runs,
                        max_age=timedelta(hours=settings.query_replay_hours),
                        environment_id=principal.environment_id,
                        limit=settings.query_replay_limit,
                    )
                )
            )
        ), user_message

    capture, tap = QueryCapture(taken), _Tap()
    steer_box = SteerBox()

    async def revalidate() -> None:
        await state.platform.whoami(
            principal.token, fresh=True, environment_id=principal.environment_id
        )

    platform_tools = platform_toolset(
        principal,
        platform_url=settings.platform_url,
        limit=settings.tool_result_limit,
        query_limit=settings.query_result_limit,
        capture=capture,
        revalidate=revalidate,
        space_id=space_id,
    )
    async with db.session() as s:
        tenant_layer, user_layer = await config_store.layers_for(s, principal)
        disabled = await config_store.disabled_tools(s, principal.tenant_id)
        tenant_cfg = await config_store.tenant_settings(
            s, principal.tenant_id, settings.max_tool_rounds
        )
        catalog = await skill_store.enabled_catalog(s, principal)
        builtin = await skill_store.builtin_catalog(s, principal)

        components = await component_store.library(s, principal.tenant_id, principal.actor_id)
        if tenant_cfg.memory_enabled and body.memory:
            general = await memory_store.general(s, principal.tenant_id, principal.actor_id)
            work = await memory_store.list_work(s, principal.tenant_id, principal.actor_id)
        else:
            user_layer, general, work = None, None, []
    memory = MemoryContext(
        general,
        work,
        space_id=space_id,
        budget=(window or 64_000) // 10,
        seen=objects_in_context(body.context) | objects_in_branch(branch),
        catalog="load_memory" not in disabled,
        enabled=tenant_cfg.memory_enabled,
    )

    project = ProjectNotes(
        lambda objects: state.platform.agents_chain(principal, space_id, objects),
        space_id=space_id if body.memory else None,
    )
    await project.load(memory.seen)
    if space_id is None:
        disabled = disabled | SPACE_TOOLS
    if body.plan:
        disabled = disabled | PLAN_OFF

    if not await deck_runner_of(state).usable():
        disabled = disabled | {DECK_TOOL}
    async with db.session() as s:
        artifacts = await store.list_artifacts(s, session_id)

    available = {g for g, tools in GROUPS.items() if tools - disabled}
    if not tenant_cfg.memory_enabled:
        available.discard("memory")
    if "propose_edit" in disabled:
        available.discard("edit")

    def notes(group: str) -> str:
        text = group_notes(
            group,
            can_create=not {"code_list", "code_example", "code_validate"} & disabled,
            can_reports=not {"propose_edit", "code_get", "code_list"} & disabled,
            can_page_kit="page_kit" not in disabled,
            can_page_status="page_status" not in disabled,
        )

        return f"{text}\n\n{skill_store.deck_skill().body}" if group == "deck" else text

    loader = ToolLoader(
        available,
        initial_groups(
            text=_text_of(user_parts),
            context_kinds=[item.kind for item in body.context],
            history_parts=(part for m in branch for part in m.parts or []),
            has_html=any(row.kind == "html" for row in artifacts),
            has_copies=any(row.origin for row in artifacts),
            page_tags=bool(body.style_tag or body.analysis_tag or my_template),
        ),
        notes,
        offer="load_tools" not in disabled,
    )
    loadable = sorted(available - loader.loaded) if loader.offer else []

    hidden = {t for g, tools in GROUPS.items() if g not in loader.loaded for t in tools}
    shown_off = disabled | hidden

    async with db.session() as s:
        copies = copies_section(
            [(str(row.id), row.title, row.origin) for row in artifacts if row.origin],
            can_publish=not {"propose_edit", "code_get"} & shown_off,
        )

        offices = []
        for row in artifacts:
            if row.kind != "office":
                continue
            content = office_store.content_of(await store.latest_artifact_content(s, row) or "")
            if content is not None:
                offices.append((str(row.id), row.title, content.format, row.latest_version))
        office = office_section(
            offices,
            can_read="office_read" not in disabled,
            can_propose="office_propose" not in disabled,
        )

    repo_found, skills_commit = repo_skills.from_platform(
        await state.platform.space_skills(principal, space_id) if space_id else None
    )
    skill_list = repo_skills.merge(
        [(row.name, v.description, v.body) for row, v in catalog if row.scope == "tenant"],
        repo_found,
        [(row.name, v.description, v.body) for row, v in catalog if row.scope != "tenant"],
        [
            (k.name, k.description, k.body)
            for k in builtin
            if (k.name == "deck" and "deck" in loader.loaded) or (k.name != "deck" and offices)
        ],
    )
    if not any(skill is mine for skill in skill_list for mine in repo_found):
        skills_commit = None

    def system_prompt(summary: str | None) -> str:
        return build_system_prompt(
            today=settings.today(),
            timezone=settings.timezone,
            locale=body.locale,
            context=body.context,
            tenant_text=tenant_layer.body if tenant_layer else "",
            user_text=user_layer.body if user_layer else "",
            skills=[(name, description) for name, description, _ in skill_list],
            summary=summary,
            model_text=choice.model_text,
            environment_id=principal.environment_id,
            space_id=space_id,
            can_propose=not {"propose_edit", "code_get"} & shown_off,
            can_create=not {"code_list", "code_example", "code_validate"} & shown_off,
            can_reports=not {"propose_edit", "code_get", "code_list"} & shown_off,
            can_remember=tenant_cfg.memory_enabled and "propose_memory" not in shown_off,
            plan=body.plan,
            can_page_kit="page_kit" not in shown_off,
            page_style=body.page_style,
            can_components="propose_component" not in shown_off,
            can_page_status="page_status" not in shown_off,
            can_metrics="metric_search" not in shown_off,
            can_my_access="cube_my_access" not in shown_off,
            can_join_tables=any(item.kind == "table" for item in body.context)
            and not {"table_describe", "cube_query"} & shown_off,
            can_deck=DECK_TOOL not in shown_off,
            can_compare="cube_compare" not in shown_off,
            loadable=loadable,
            factory="off" if "factory" not in available else "loaded",
            style_tag=body.style_tag,
            analysis_tag=body.analysis_tag,
            my_template=my_template,
            office=office,
            snippets=snippet_text,
        )

    message_history, user_message = await replay(covered)

    estimate = estimated_use(
        estimate_tokens(
            [
                *trim_tool_results(message_history, KEEP_RESULTS),
                *VercelAIAdapter.load_messages(_UI_MESSAGES.validate_python([user_message])),
            ]
        ),
        estimate_tokens(
            [], system_prompt(summary), copies, project.instructions(), memory.instructions()
        ),
        window,
    )
    if should_compact(max(branch_tokens(branch), estimate), window, settings.compact_threshold):
        done = await compact_branch(
            db,
            session_id,
            branch,
            summary=summary,
            covered=covered,
            summarizer=state.summarizer(principal, choice.model_id),
            keep_recent=settings.keep_recent,
            limit=settings.summary_limit,
        )
        if done is not None:
            summary, covered = active_summary(done.summary, done.through, branch)
            message_history, user_message = await replay(covered)
    instructions = system_prompt(summary)
    version = prompt_version(
        tenant_layer.version if tenant_layer else 0,
        user_layer.version if user_layer else 0,
    )
    run_input = VercelAIAdapter.build_run_input(
        json.dumps(
            {
                "id": str(session_id),
                "trigger": "submit-message",
                "messages": [user_message],
            }
        ).encode()
    )
    assistant_id = uuid.uuid4()
    ledger = RequestLedger()
    kit_memo = KitMemo()
    adapter = _Adapter(
        build_agent(
            state.model_factory(principal, choice.model_id),
            extra=[
                NoReply(silent),
                ForceSkills(body.skills),
                Steer(steer_box),
                CompactInRun(
                    state.summarizer(principal, choice.model_id),
                    window=window,
                    threshold=settings.compact_threshold,
                    on_shrink=kit_memo.forget,
                ),
                loader,
                ledger,
            ],
        ),
        run_input,
        accept=request.headers.get("accept"),
        sdk_version=6,
        server_message_id=str(assistant_id),
    )

    async def on_complete(result: Any) -> None:
        dumped = inline_steers(
            [
                m.model_dump(by_alias=True, exclude_none=True, mode="json")
                for m in VercelAIAdapter.dump_messages(result.new_messages(), sdk_version=6)
            ],
            steer_box.delivered,
        )
        usage = result.usage

        turn_usage: dict[str, Any] = {
            "input_tokens": usage.input_tokens,
            "output_tokens": usage.output_tokens,
            "requests": usage.requests,
            "cache_read_tokens": usage.cache_read_tokens,
            "steps": ledger.steps,
        }

        last = next(
            (
                m
                for m in reversed(result.new_messages())
                if isinstance(m, ModelResponse) and m.usage.input_tokens
            ),
            None,
        )
        if last is not None:
            turn_usage["context_tokens"] = last.usage.input_tokens + last.usage.output_tokens
        priced = cost_of(usage.input_tokens, usage.output_tokens, choice.price)
        if priced:
            turn_usage["cost"], turn_usage["currency"] = priced
        stripped, runs = strip_for_storage(drop_images(dumped), capture.by_call, taken)
        messages = [
            NewMessage(
                id=assistant_id if index == 0 else uuid.uuid4(),
                role=m["role"],
                parts=m["parts"],
                prompt_version=version
                + (f".p{commit[:7]}" if (commit := project.commit()) else "")
                + (f".s{skills_commit[:7]}" if skills_commit else ""),
                llm_model=model_label,
                llm_model_id=choice.model_id,
                thinking=choice.thinking_label,
            )
            for index, m in enumerate(stripped)
            if m.get("parts")
        ]
        if messages:
            messages[0] = replace(messages[0], usage=turn_usage)
        used = memory.used()
        if messages and used:
            messages[0] = replace(messages[0], memories=used)
        async with db.session() as s:
            await memory_store.mark_used(s, [uuid.UUID(u["id"]) for u in used])
            rows = await store.append_messages(s, session_id, user_row.id, messages)
            await store.save_query_runs(s, session_id, rows[-1].id if rows else None, runs)
        tap.completed = True

    events = adapter.run_stream(
        message_history=message_history,
        instructions=[
            instructions,
            *([copies] if copies else []),
            project.instructions,
            memory.instructions,
        ],
        toolsets=[
            TrackingToolset(_without(platform_tools, disabled), memory, project),
            TrackingToolset(
                _without(
                    compact_tools(
                        build_local_toolset(
                            lookup=session_lookup(db, session_id, capture),
                            chart_versions=count_chart_versions(branch),
                            chart_queries=chart_queries_of(branch),
                            query_cells=session_cells(db, session_id, capture),
                            db=db,
                            session_id=session_id,
                            skills=SkillAccess({name: body for name, _, body in skill_list}),
                            memory=memory,
                            page_sources=tenant_cfg.page_sources,
                            page_style=body.style_tag or body.page_style,
                            message_id=user_row.id,
                            components=components,
                            principal=principal if offices else None,
                            queries=session_queries(db, session_id, capture),
                            query_texts=session_query_texts(db, session_id, capture),
                            run_query=functools.partial(state.platform.run_query, principal),
                            office_bridge=office_bridge_of(request),
                            kit_memo=kit_memo,
                            page_board=state.page_status,
                            status_wait=settings.page_status_wait,
                            todos=latest_todos(m.parts for m in branch),
                            deck=None
                            if DECK_TOOL in disabled
                            else DeckAccess(
                                principal,
                                deck_runner_of(state),
                                vision=choice.vision,
                                model_images=settings.deck_model_images,
                                owner_bytes=settings.office_owner_bytes,
                            ),
                        )
                    ),
                    disabled,
                ),
                memory,
                project,
            ),
        ],
        usage_limits=UsageLimits(request_limit=tenant_cfg.max_tool_rounds + 1),
        model_settings={"extra_body": {"thinking": choice.thinking}} if choice.thinking else None,
        on_complete=on_complete,
    )

    async def guarded() -> AsyncGenerator[Any, None]:
        tool_names: dict[str, str] = {}
        query_outputs: dict[str, int] = {}
        last_failure: ToolFailure | None = None
        async for event in events:
            if isinstance(event, ErrorChunk) and event.error_text.startswith(REFUSAL):
                tap.errored = tap.refused = True
                refusal = event.error_text.removeprefix(REFUSAL)
                if refusal.split("|", 1)[0] in OWN_REFUSALS:
                    log.error(
                        "大模型网关拒绝 request_id=%s session_id=%s message_id=%s: %s",
                        request_id,
                        session_id,
                        assistant_id,
                        refusal,
                        extra={"request_id": request_id},
                    )
                else:
                    log.warning("大模型网关拒绝 request_id=%s: %s", request_id, refusal)
                for said_chunk in _said(_refusal_text(refusal, body.locale)):
                    tap.parts.feed(said_chunk)
                    yield said_chunk
                continue
            if isinstance(event, ErrorChunk):
                text = _friendly(event.error_text, request_id, last_failure, body.locale)
                event = event.model_copy(update={"error_text": text})
                for said_chunk in tap.say(text):
                    yield said_chunk
            elif isinstance(event, ToolOutputErrorChunk) and (
                event.error_text == FRAMEWORK_ERRORED_TEXT
            ):
                event = event.model_copy(update={"error_text": ERRORED_TEXT})
            elif isinstance(event, ToolInputStartChunk | ToolInputAvailableChunk):
                tool_names[event.tool_call_id] = event.tool_name
            elif isinstance(event, ToolInputErrorChunk | ToolOutputErrorChunk):
                name = (
                    event.tool_name
                    if isinstance(event, ToolInputErrorChunk)
                    else tool_names.get(event.tool_call_id, "?")
                )
                last_failure = (name, event.error_text)
                log.warning(
                    "助手工具失败 request_id=%s tool=%s class=%s: %s",
                    request_id,
                    name,
                    classify(name, event.error_text),
                    _one_line(event.error_text),
                )
            elif (
                isinstance(event, ToolOutputAvailableChunk)
                and tool_names.get(event.tool_call_id) in QUERY_TOOLS
            ):
                offset = query_outputs.get(event.tool_call_id, 0)
                captured = capture.by_call.get(event.tool_call_id, [])
                if offset < len(captured):
                    query = captured[offset]
                    query_outputs[event.tool_call_id] = offset + 1
                    event = event.model_copy(
                        update={
                            "output": query_reference(
                                query, with_request=tool_names[event.tool_call_id] == COMPARE_TOOL
                            )
                        }
                    )
                else:
                    log.warning("查询输出缺少采集引用 request_id=%s", request_id)
                    event = event.model_copy(
                        update={
                            "output": {
                                "queryId": event.tool_call_id,
                                "columns": [],
                                "rowCount": 0,
                                "truncated": True,
                            }
                        }
                    )
            elif (
                isinstance(event, ToolOutputAvailableChunk)
                and tool_names.get(event.tool_call_id) == DECK_TOOL
            ):
                event = event.model_copy(update={"output": ui_output(event.output)})
            if isinstance(event, ToolOutputAvailableChunk):
                last_failure = None
            tap.parts.feed(event)
            yield event

            for steer_id, text in steer_box.announce():
                chunk = DataChunk(type=STEER_PART, data={"id": steer_id, "text": text})
                tap.parts.feed(chunk)
                yield chunk

    guarded_events = guarded()
    stream: ActiveStream

    async def finish(error: str | None) -> None:
        steer_box.close()
        try:
            await guarded_events.aclose()
            close = getattr(events, "aclose", None)
            if close is not None:
                await close()
        finally:
            if error:
                if not (tap.completed or tap.errored):
                    encoder = adapter.build_event_stream()
                    for chunk in tap.say(error):
                        stream.push(encoder.encode_event(chunk))
                tap.errored = True
            if tap.errored and (error or not tap.refused):
                raised = stream.failure or adapter.raised
                log.error(
                    "助手运行出错 request_id=%s session_id=%s message_id=%s type=%s: %s",
                    request_id,
                    session_id,
                    assistant_id,
                    type(raised).__name__ if raised else "-",
                    error or raised,
                    exc_info=raised,
                    extra={"request_id": request_id},
                )
            try:
                await _finish(db, session_id, user_row.id, tap, assistant_id)
            except BaseException:
                await _release(db, session_id)
                raise

    stream = state.streams.start(
        session_id,
        user_row.id,
        adapter.encode_stream(guarded_events),
        finish,
        environment_id=principal.environment_id,
    )
    stream.steer = steer_box
    return _stream_response(stream)


async def _finish(
    db: Database, session_id: uuid.UUID, user_id: uuid.UUID, tap: _Tap, assistant_id: uuid.UUID
) -> None:

    async with db.session() as s:
        if not tap.completed:
            parts = tap.parts.finalize()
            await store.append_messages(
                s,
                session_id,
                user_id,
                [
                    NewMessage(
                        id=assistant_id,
                        role="assistant",
                        parts=parts,
                        status="error" if tap.errored else "interrupted",
                    )
                ],
            )
        await store.release_busy(s, session_id)
