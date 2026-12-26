from __future__ import annotations

import logging
import uuid
from datetime import datetime, timezone

import anyio
from fastapi import APIRouter, Depends, Query, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession

from shuzi_assistant import (
    attachment_store,
    config_store,
    feedback_store,
    file_store,
    store,
    usage,
)
from shuzi_assistant.auth import Principal, current_principal
from shuzi_assistant.compaction import boundary_index, carried_text
from shuzi_assistant.contracts import (
    ATTACHMENT_PART,
    CarryRequest,
    CompactRequest,
    FeedbackOut,
    FeedbackSave,
    ForkRequest,
    HeadSet,
    MessageOut,
    SessionContext,
    SessionCreate,
    SessionDetail,
    SessionOut,
    SessionPatch,
    UsageTotal,
)
from shuzi_assistant.conversation import (
    active_summary,
    branch_tokens,
    carry_summary,
    compact_branch,
)
from shuzi_assistant.errors import AssistantError
from shuzi_assistant.history import attachment_part
from shuzi_assistant.models import SessionRow
from shuzi_assistant.types import NewMessage

log = logging.getLogger(__name__)
router = APIRouter(prefix="/api/v1/assistant/sessions", tags=["assistant"])


def _out(row: SessionRow) -> SessionOut:
    return SessionOut(
        id=row.id,
        title=row.title,
        title_source=row.title_source,
        space_id=row.space_id,
        archived=row.archived_at is not None,
        created_at=row.created_at,
        updated_at=row.updated_at,
        last_message_at=row.last_message_at,
        compacted_through=row.compacted_through,
        generating=row.busy_until is not None and row.busy_until > datetime.now(timezone.utc),
        origin="mcp"
        if row.origin == "mcp"
        else "office_mcp"
        if row.origin == "office_mcp"
        else None,
    )


def _missing() -> AssistantError:
    return AssistantError("NOT_FOUND", "会话不存在", 404)


@router.post("", status_code=201, response_model=SessionOut)
async def create_session(
    request: Request,
    body: SessionCreate | None = None,
    principal: Principal = Depends(current_principal),
) -> SessionOut:
    space_id = (body or SessionCreate()).space_id
    if space_id is not None:
        await request.app.state.platform.require_space(principal, space_id)
    async with request.app.state.db.session() as s:
        row = await store.create_session(s, principal, space_id)
        return _out(row)


@router.get("", response_model=list[SessionOut])
async def list_sessions(
    request: Request,
    q: str | None = Query(default=None, max_length=100),
    archived: bool = False,
    limit: int = Query(default=50, ge=1, le=200),
    before: datetime | None = None,
    principal: Principal = Depends(current_principal),
) -> list[SessionOut]:
    async with request.app.state.db.session() as s:
        rows = await store.list_sessions(
            s, principal, q=q, archived=archived, limit=limit, before=before
        )
        return [_out(r) for r in rows]


async def _detail(s: AsyncSession, row: SessionRow, session_id: uuid.UUID) -> SessionDetail:
    branch, siblings = await store.branch_with_siblings(s, session_id)
    feedback = await feedback_store.for_session(s, session_id)
    return SessionDetail(
        usage_total=UsageTotal(**usage.total(await store.usage_rows(s, session_id))),
        session=_out(row),
        summary=row.summary,
        messages=[
            MessageOut(
                id=m.id,
                parent_id=m.parent_id,
                role=m.role,
                parts=m.parts,
                status=m.status,
                created_at=m.created_at,
                siblings=siblings[m.id],
                llm_model=m.llm_model,
                llm_model_id=m.llm_model_id,
                mode=m.mode,
                memories=m.memories,
                feedback=feedback_store.to_out(feedback[m.id]) if m.id in feedback else None,
                usage=m.usage,
                thinking=m.thinking,
            )
            for m in branch
        ],
    )


@router.get("/{session_id}", response_model=SessionDetail)
async def get_session(
    session_id: uuid.UUID, request: Request, principal: Principal = Depends(current_principal)
) -> SessionDetail:
    async with request.app.state.db.session() as s:
        row = await store.get_session(s, principal, session_id)
        if row is None:
            raise _missing()
        return await _detail(s, row, session_id)


@router.put("/{session_id}/messages/{message_id}/feedback", response_model=FeedbackOut)
async def put_feedback(
    session_id: uuid.UUID,
    message_id: uuid.UUID,
    body: FeedbackSave,
    request: Request,
    principal: Principal = Depends(current_principal),
) -> FeedbackOut:
    """给一条助手回答点赞 / 点踩（已经有就覆盖）。别人的、隐藏的会话与不存在一样 404；
    不是本会话的消息 404；用户自己的消息不能评（400）。"""
    async with request.app.state.db.session() as s:
        if await store.get_session(s, principal, session_id) is None:
            raise _missing()
        message = await store.get_message(s, session_id, message_id)
        if message is None:
            raise AssistantError("NOT_FOUND", "消息不存在", 404)
        if message.role != "assistant":
            raise AssistantError("INVALID_REQUEST", "只能评价助手的回答", 400)
        row = await feedback_store.save(s, principal, session_id, message, body)
        return feedback_store.to_out(row)


@router.delete("/{session_id}/messages/{message_id}/feedback", status_code=204)
async def delete_feedback(
    session_id: uuid.UUID,
    message_id: uuid.UUID,
    request: Request,
    principal: Principal = Depends(current_principal),
) -> Response:
    """撤回反馈；没有也 204。"""
    async with request.app.state.db.session() as s:
        if await store.get_session(s, principal, session_id) is None:
            raise _missing()
        await feedback_store.withdraw(s, session_id, message_id)
    return Response(status_code=204)


@router.put("/{session_id}/head", response_model=SessionDetail)
async def set_head(
    session_id: uuid.UUID,
    body: HeadSet,
    request: Request,
    principal: Principal = Depends(current_principal),
) -> SessionDetail:
    """切分支：head 指到包含该消息的那条分支的叶子。别的会话的消息 id 一律 404。"""
    state = request.app.state
    async with state.db.session() as s:
        row = await store.get_session(s, principal, session_id)
        if row is None:
            raise _missing()
        if not await store.try_acquire_busy(s, session_id):
            raise AssistantError("SESSION_BUSY", "上一条回答还在生成，请稍后再试", 409)
    try:
        async with state.db.session() as s:
            if await store.get_session(s, principal, session_id) is None:
                raise _missing()
            if not await store.switch_head(s, session_id, body.message_id):
                raise AssistantError("NOT_FOUND", "消息不存在", 404)
    finally:
        with anyio.CancelScope(shield=True):
            async with state.db.session() as s:
                await store.release_busy(s, session_id)
    return await get_session(session_id, request, principal)


@router.post("/{session_id}/compact", response_model=SessionContext)
async def compact_now(
    session_id: uuid.UUID,
    request: Request,
    body: CompactRequest | None = None,
    principal: Principal = Depends(current_principal),
    model: str | None = Query(
        default=None, max_length=32, description="按这个大模型的窗口算；缺省 = 默认模型"
    ),
) -> SessionContext:
    """手动压缩（不管阈值）。和聊天一样要拿忙锁：压缩时不能同时在生成。"""
    state = request.app.state
    async with state.db.session() as s:
        row = await store.get_session(s, principal, session_id)
        if row is None:
            raise _missing()
        if not await store.try_acquire_busy(s, session_id):
            raise AssistantError("SESSION_BUSY", "上一条回答还在生成，请稍后再试", 409)
    try:
        async with state.db.session() as s:
            branch = await store.get_branch(s, session_id)
            row = await store.get_session(s, principal, session_id)
        assert row is not None
        summary, covered = active_summary(row.summary, row.compacted_through, branch)

        if boundary_index(branch[covered:], state.settings.keep_recent) is None:
            raise AssistantError("NOTHING_TO_COMPACT", "没有可以压缩的内容", 409)
        done = await compact_branch(
            state.db,
            session_id,
            branch,
            summary=summary,
            covered=covered,
            summarizer=state.summarizer(principal.in_chat(request, session_id), model),
            keep_recent=state.settings.keep_recent,
            limit=state.settings.summary_limit,
            keep=body.keep if body else None,
        )
        if done is None:
            raise _summary_failed()
    finally:
        with anyio.CancelScope(shield=True):
            async with state.db.session() as s:
                await store.release_busy(s, session_id)
    return await get_context(session_id, request, principal, model)


def _summary_failed() -> AssistantError:
    return AssistantError("SUMMARY_FAILED", "摘要没有生成出来，请稍后重试", 502)


@router.post("/{session_id}/fork", status_code=201, response_model=SessionOut)
async def fork_session(
    session_id: uuid.UUID,
    body: ForkRequest,
    request: Request,
    principal: Principal = Depends(current_principal),
) -> SessionOut:
    """从任一条消息另开会话：新会话同一个空间，第一条是带过去的摘要（开头到这条，当前分支）。
    只读原会话，不拿它的忙锁；摘要失败什么都不建。"""
    state = request.app.state
    async with state.db.session() as s:
        row = await store.get_session(s, principal, session_id)
        if row is None:
            raise _missing()
        if await store.get_message(s, session_id, body.message_id) is None:
            raise AssistantError("NOT_FOUND", "消息不存在", 404)
        branch = await store.get_branch(s, session_id, body.message_id)

        if branch and branch[-1].role == "assistant":
            current = await store.get_branch(s, session_id)
            ids = [m.id for m in current]
            if body.message_id in ids:
                end = ids.index(body.message_id)
                while end + 1 < len(current) and current[end + 1].role == "assistant":
                    end += 1
                branch = current[: end + 1]
        title, space_id = row.title, row.space_id
    summary, covered = active_summary(row.summary, row.compacted_through, branch)
    try:
        text = await carry_summary(
            branch[covered:],
            summary,
            state.summarizer(principal.in_chat(request, session_id), body.model),
            limit=state.settings.summary_limit,
        )
    except Exception:
        log.warning("另开会话的摘要失败 session=%s", session_id, exc_info=True)
        raise _summary_failed() from None
    meta = {"session_id": str(session_id), "message_id": str(body.message_id), "title": title}

    wanted = list(
        dict.fromkeys(
            uuid.UUID(str((p.get("data") or {}).get("id")))
            for m in branch
            for p in m.parts
            if p.get("type") == ATTACHMENT_PART
        )
    )
    async with state.db.session() as s:
        new = await store.create_session(s, principal, space_id)
        new.title = f"{title or '对话'}（另开）"[:100]

        copied = await attachment_store.copy_to_session(s, principal, session_id, new.id, wanted)

        await file_store.copy_links(s, session_id, new.id)
        metas = await attachment_store.metas(s, principal, new.id, list(copied.values()))
        await store.append_messages(
            s,
            new.id,
            None,
            [
                NewMessage(
                    id=uuid.uuid4(),
                    role="user",
                    parts=[
                        {"type": "text", "text": carried_text(meta, text)},
                        *(attachment_part(metas[i]) for i in copied.values() if i in metas),
                    ],
                )
            ],
        )
        await s.refresh(new)
        return _out(new)


@router.post("/{session_id}/carry", response_model=SessionDetail)
async def carry_branch(
    session_id: uuid.UUID,
    body: CarryRequest,
    request: Request,
    principal: Principal = Depends(current_principal),
) -> SessionDetail:
    """切分支时把离开的分支的要点带过去：摘要 `from` 分支从分叉点之后的部分，作为一条用户行接在 `to`
    后面，head 指向它。和聊天一样拿忙锁。"""
    state = request.app.state
    async with state.db.session() as s:
        row = await store.get_session(s, principal, session_id)
        if row is None:
            raise _missing()
        if not await store.try_acquire_busy(s, session_id):
            raise AssistantError("SESSION_BUSY", "上一条回答还在生成，请稍后再试", 409)
    try:
        async with state.db.session() as s:
            left = await store.branch_through(s, session_id, body.from_message_id)
            target = await store.branch_through(s, session_id, body.to_message_id)
        if not left or not target:
            raise AssistantError("NOT_FOUND", "消息不存在", 404)
        shared = 0
        while shared < min(len(left), len(target)) and left[shared].id == target[shared].id:
            shared += 1
        abandoned = left[shared:]
        if not abandoned:
            raise AssistantError("NOTHING_TO_CARRY", "离开的分支没有新的内容", 422)
        try:
            text = await carry_summary(
                abandoned,
                None,
                state.summarizer(principal.in_chat(request, session_id), body.model),
                limit=state.settings.summary_limit,
            )
        except Exception:
            log.warning("带上分支要点的摘要失败 session=%s", session_id, exc_info=True)
            raise _summary_failed() from None
        meta = {"session_id": str(session_id), "message_id": str(body.from_message_id), "title": ""}
        async with state.db.session() as s:
            await store.append_messages(
                s,
                session_id,
                target[-1].id,
                [
                    NewMessage(
                        id=uuid.uuid4(),
                        role="user",
                        parts=[{"type": "text", "text": carried_text(meta, text)}],
                    )
                ],
            )
    finally:
        with anyio.CancelScope(shield=True):
            async with state.db.session() as s:
                await store.release_busy(s, session_id)
    return await get_session(session_id, request, principal)


@router.get("/{session_id}/context", response_model=SessionContext)
async def get_context(
    session_id: uuid.UUID,
    request: Request,
    principal: Principal = Depends(current_principal),
    model: str | None = Query(
        default=None, max_length=32, description="按这个大模型的窗口算；缺省 = 默认模型"
    ),
) -> SessionContext:
    async with request.app.state.db.session() as s:
        row = await store.get_session(s, principal, session_id)
        if row is None:
            raise _missing()
        branch = await store.get_branch(s, session_id)
        rows = await store.usage_rows(s, session_id)
    summary, covered = active_summary(row.summary, row.compacted_through, branch)
    info = await request.app.state.platform.llm_info(principal.token, model)
    return SessionContext(
        usage_total=UsageTotal(**usage.total(rows)),
        used_tokens=branch_tokens(branch),
        window=info.context_window if info else None,
        compacted=summary is not None,
        summary=summary,
        kept_from=branch[covered].id if summary is not None and covered < len(branch) else None,
    )


@router.patch("/{session_id}", response_model=SessionOut)
async def patch_session(
    session_id: uuid.UUID,
    body: SessionPatch,
    request: Request,
    principal: Principal = Depends(current_principal),
) -> SessionOut:
    async with request.app.state.db.session() as s:
        row = await store.get_session(s, principal, session_id)
        if row is None:
            raise _missing()
        if body.title is not None:
            await store.rename_session(s, principal, session_id, body.title.strip())
        if body.archived is not None:
            await store.set_archived(s, principal, session_id, body.archived)
        await s.refresh(row)
        return _out(row)


@router.delete("/{session_id}", status_code=204)
async def delete_session(
    session_id: uuid.UUID, request: Request, principal: Principal = Depends(current_principal)
) -> Response:
    async with request.app.state.db.session() as s:
        config = await config_store.tenant_settings(
            s, principal.tenant_id, request.app.state.settings.max_tool_rounds
        )

        if not await store.delete_session(s, principal, session_id, hold=config.compliance_hold):
            raise _missing()
    return Response(status_code=204)
