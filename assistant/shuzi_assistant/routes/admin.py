from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Path, Query, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession

from shuzi_assistant import admin_store, eval_runner, evals_store, memory_store, store
from shuzi_assistant.auth import Principal, require_admin
from shuzi_assistant.contracts import (
    ATTACHMENT_PART,
    AccessLogOut,
    AdminFeedbackRow,
    AdminSessionDetail,
    AdminSessionOut,
    ArtifactDetail,
    ArtifactSummary,
    EvalCaseOut,
    EvalCaseSave,
    EvalRunOut,
    EvalRunStart,
    GeneralSave,
    MemberMemorySummary,
    MemoryEnabledPut,
    MemoryList,
    MemoryOut,
    MessageOut,
    SessionOut,
    ToolStat,
    WorkSave,
)
from shuzi_assistant.errors import AssistantError
from shuzi_assistant.export import conversation_markdown
from shuzi_assistant.history import attachment_summary
from shuzi_assistant.models import SessionRow
from shuzi_assistant.routes import memories as memory_routes
from shuzi_assistant.routes.artifacts import _summary, artifact_detail
from shuzi_assistant.routes.sessions import _out

router = APIRouter(prefix="/api/v1/assistant/admin", tags=["assistant-admin"])


def _missing() -> AssistantError:
    return AssistantError("NOT_FOUND", "会话不存在", 404)


@router.get("/tool-stats", response_model=list[ToolStat])
async def tool_stats(
    request: Request,
    days: int = Query(default=30, ge=1, le=90),
    admin: Principal = Depends(require_admin),
) -> list[ToolStat]:
    """各工具最近 `days` 天的调用与失败（第零部分：工具可靠性要看得到数）。只限本租户、只有计数。"""
    since = datetime.now(timezone.utc) - timedelta(days=days)
    async with request.app.state.db.session() as s:
        return await admin_store.tool_stats(s, admin.tenant_id, since)


@router.get("/feedback", response_model=list[AdminFeedbackRow])
async def list_feedback(
    request: Request,
    rating: Literal["up", "down"] | None = None,
    reason: Literal["wrong_number", "wrong_definition", "misunderstood", "slow", "other"]
    | None = None,
    llm_model: str | None = Query(default=None, max_length=200),
    prompt_version: str | None = Query(default=None, max_length=64),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    admin: Principal = Depends(require_admin),
) -> list[AdminFeedbackRow]:
    """本租户的答案反馈（管理员）。列表里问题和评论只有前 80 个字，全文要打开会话——
    打开那一步照常写访问记录；列表本身不写。"""
    async with request.app.state.db.session() as s:
        rows = await admin_store.list_feedback(
            s,
            admin.tenant_id,
            rating=rating,
            reason=reason,
            llm_model=llm_model,
            prompt_version=prompt_version,
            limit=limit,
            offset=offset,
        )
    return [
        AdminFeedbackRow(
            session_id=row.session_id,
            message_id=row.message_id,
            user_id=row.user_id,
            rating=row.rating,
            reason=row.reason,
            comment=row.comment,
            llm_model=row.llm_model,
            prompt_version=row.prompt_version,
            question=question,
            created_at=row.created_at,
        )
        for row, question in rows
    ]


@router.post("/feedback/{message_id}/eval-case", response_model=EvalCaseOut, status_code=201)
async def draft_eval_case(
    message_id: uuid.UUID, request: Request, admin: Principal = Depends(require_admin)
) -> EvalCaseOut:
    """把一条有反馈的回答转成评测题**草稿**（不启用）：题面是它回答的问题，存的是当时执行的查询，
    期望值预览用管理员自己的令牌现算——算不出就 400 说原因，不留半截草稿。"""
    async with request.app.state.db.session() as s:
        row = await evals_store.draft_from_feedback(
            s, request.app.state.platform, admin, message_id
        )
        return evals_store.to_out(row)


@router.get("/eval-cases", response_model=list[EvalCaseOut])
async def list_eval_cases(
    request: Request, admin: Principal = Depends(require_admin)
) -> list[EvalCaseOut]:
    async with request.app.state.db.session() as s:
        return [evals_store.to_out(r) for r in await evals_store.list_cases(s, admin.tenant_id)]


@router.post("/eval-cases", response_model=EvalCaseOut, status_code=201)
async def create_eval_case(
    payload: EvalCaseSave, request: Request, admin: Principal = Depends(require_admin)
) -> EvalCaseOut:
    async with request.app.state.db.session() as s:
        return evals_store.to_out(await evals_store.create_case(s, admin, payload))


@router.put("/eval-cases/{case_id}", response_model=EvalCaseOut)
async def update_eval_case(
    case_id: uuid.UUID,
    payload: EvalCaseSave,
    request: Request,
    admin: Principal = Depends(require_admin),
) -> EvalCaseOut:
    async with request.app.state.db.session() as s:
        return evals_store.to_out(await evals_store.update_case(s, admin, case_id, payload))


@router.delete("/eval-cases/{case_id}", status_code=204)
async def delete_eval_case(
    case_id: uuid.UUID, request: Request, admin: Principal = Depends(require_admin)
) -> Response:
    async with request.app.state.db.session() as s:
        await evals_store.delete_case(s, admin, case_id)
    return Response(status_code=204)


@router.post("/eval-cases/{case_id}/recompute", response_model=EvalCaseOut)
async def recompute_eval_case(
    case_id: uuid.UUID, request: Request, admin: Principal = Depends(require_admin)
) -> EvalCaseOut:
    """用调用者自己的令牌把这道题的查询现算一遍，刷新界面上显示的期望值预览。"""
    async with request.app.state.db.session() as s:
        row = await evals_store.recompute(s, request.app.state.platform, admin, case_id)
        return evals_store.to_out(row)


@router.post("/eval-runs", response_model=EvalRunOut, status_code=202)
async def start_eval_run(
    request: Request,
    body: EvalRunStart | None = None,
    admin: Principal = Depends(require_admin),
) -> EvalRunOut:
    """后台跑一遍本租户启用的评测题（最多 50 题）：每题先用调用者的令牌现算期望值，
    再向助手提问打分。立刻返回 `running` 的那一行，调用方轮询 `GET /eval-runs/{id}`。"""
    return await eval_runner.start(request.app, admin, body.memory if body else True)


@router.get("/eval-runs", response_model=list[EvalRunOut])
async def list_eval_runs(
    request: Request,
    limit: int = Query(default=20, ge=1, le=100),
    admin: Principal = Depends(require_admin),
) -> list[EvalRunOut]:
    async with request.app.state.db.session() as s:
        return [
            evals_store.run_out(r) for r in await evals_store.list_runs(s, admin.tenant_id, limit)
        ]


@router.get("/eval-runs/{run_id}", response_model=EvalRunOut)
async def get_eval_run(
    run_id: uuid.UUID, request: Request, admin: Principal = Depends(require_admin)
) -> EvalRunOut:
    async with request.app.state.db.session() as s:
        return evals_store.run_out(await evals_store.get_run(s, admin.tenant_id, run_id))


@router.get("/sessions", response_model=list[AdminSessionOut])
async def list_sessions(
    request: Request,
    user_id: str | None = Query(default=None, max_length=64),
    q: str | None = Query(default=None, max_length=100),
    since: datetime | None = None,
    until: datetime | None = None,
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    admin: Principal = Depends(require_admin),
) -> list[AdminSessionOut]:
    async with request.app.state.db.session() as s:
        rows = await admin_store.list_sessions(
            s,
            admin.tenant_id,
            user_id=user_id,
            q=q,
            since=since,
            until=until,
            limit=limit,
            offset=offset,
        )
    return [
        AdminSessionOut(
            id=row.id,
            owner_id=row.user_id,
            title=row.title,
            created_at=row.created_at,
            last_message_at=row.last_message_at,
            message_count=count,
            archived=row.archived_at is not None,
            hidden=row.hidden_at is not None,
            failed_steps=failed,
        )
        for row, count, failed in rows
    ]


async def _load(
    s: AsyncSession, admin: Principal, session_id: uuid.UUID, head: uuid.UUID | None
) -> tuple[SessionRow, SessionOut, list[MessageOut]]:
    row = await admin_store.get_session(s, admin.tenant_id, session_id)
    if row is None:
        raise _missing()
    if head is not None and not await admin_store.has_message(s, session_id, head):
        raise AssistantError("NOT_FOUND", "消息不存在", 404)
    branch, siblings = await store.branch_with_siblings(s, session_id, head)
    messages = [
        MessageOut(
            id=m.id,
            parent_id=m.parent_id,
            role=m.role,
            parts=[
                attachment_summary(p) if p.get("type") == ATTACHMENT_PART else p for p in m.parts
            ],
            status=m.status,
            created_at=m.created_at,
            siblings=siblings[m.id],
            memories=m.memories,
            llm_model=m.llm_model,
            llm_model_id=m.llm_model_id,
            mode=m.mode,
            usage=m.usage,
            thinking=m.thinking,
        )
        for m in branch
    ]
    return row, _out(row), messages


@router.get("/sessions/{session_id}", response_model=AdminSessionDetail)
async def get_session(
    session_id: uuid.UUID,
    request: Request,
    head: uuid.UUID | None = None,
    admin: Principal = Depends(require_admin),
) -> AdminSessionDetail:
    async with request.app.state.db.session() as s:
        row, out, messages = await _load(s, admin, session_id, head)
        await admin_store.log_access(s, admin, row, "view")
        return AdminSessionDetail(
            session=out,
            summary=row.summary,
            messages=messages,
            owner_id=row.user_id,
            hidden=row.hidden_at is not None,
        )


@router.get("/sessions/{session_id}/export")
async def export_session(
    session_id: uuid.UUID, request: Request, admin: Principal = Depends(require_admin)
) -> Response:
    async with request.app.state.db.session() as s:
        row, _, messages = await _load(s, admin, session_id, None)
        await admin_store.log_access(s, admin, row, "export")
        text = conversation_markdown(row.title, row.user_id, messages)
    return Response(text, media_type="text/markdown; charset=utf-8")


ADMIN_SOURCE = {"via": "admin"}
OwnerId = Annotated[str, Path(min_length=1, max_length=64)]


@router.get("/memories", response_model=list[MemberMemorySummary])
async def list_member_memories(
    request: Request, admin: Principal = Depends(require_admin)
) -> list[MemberMemorySummary]:
    async with request.app.state.db.session() as s:
        rows = await memory_store.members(s, admin.tenant_id)
    return [
        MemberMemorySummary(owner_id=o, general_version=g, work_count=w, updated_at=at)
        for o, g, w, at in rows
    ]


@router.get("/memories/{owner_id}", response_model=MemoryList)
async def get_member_memory(
    owner_id: OwnerId, request: Request, admin: Principal = Depends(require_admin)
) -> MemoryList:
    async with request.app.state.db.session() as s:
        await admin_store.log_memory_access(s, admin, owner_id)
    return await memory_routes.memory_list(request, admin.tenant_id, owner_id, admin)


@router.put("/memories/{owner_id}/general", response_model=MemoryOut)
async def put_member_general(
    owner_id: OwnerId,
    body: GeneralSave,
    request: Request,
    admin: Principal = Depends(require_admin),
) -> MemoryOut:
    return await memory_routes.save_general(
        request, admin.tenant_id, owner_id, body, actor_id=admin.actor_id, source=ADMIN_SOURCE
    )


@router.put("/memories/{owner_id}/{memory_id}", response_model=MemoryOut)
async def put_member_work(
    owner_id: OwnerId,
    memory_id: uuid.UUID,
    body: WorkSave,
    request: Request,
    admin: Principal = Depends(require_admin),
) -> MemoryOut:
    return await memory_routes.save_work(
        request,
        admin.tenant_id,
        owner_id,
        body,
        memory_id,
        actor_id=admin.actor_id,
        source=ADMIN_SOURCE,
    )


@router.put("/memories/{owner_id}/{memory_id}/enabled", response_model=MemoryOut)
async def put_member_enabled(
    owner_id: OwnerId,
    memory_id: uuid.UUID,
    body: MemoryEnabledPut,
    request: Request,
    admin: Principal = Depends(require_admin),
) -> MemoryOut:
    async with request.app.state.db.session() as s:
        try:
            pair = await memory_store.set_enabled(
                s, admin.tenant_id, owner_id, memory_id, body.enabled, actor_id=admin.actor_id
            )
        except LookupError as exc:
            raise AssistantError("NOT_FOUND", "记忆不存在", 404) from exc
        await memory_store.notify(s, admin.tenant_id, owner_id, admin.actor_id)
        return memory_routes.memory_out(*pair)


@router.delete("/memories/{owner_id}/{memory_id}", status_code=204)
async def delete_member_memory(
    owner_id: OwnerId,
    memory_id: uuid.UUID,
    request: Request,
    admin: Principal = Depends(require_admin),
) -> Response:
    async with request.app.state.db.session() as s:
        if not await memory_store.delete(
            s, admin.tenant_id, owner_id, memory_id, actor_id=admin.actor_id
        ):
            raise AssistantError("NOT_FOUND", "记忆不存在", 404)
        await memory_store.notify(s, admin.tenant_id, owner_id, admin.actor_id)
    return Response(status_code=204)


@router.get("/access-log", response_model=list[AccessLogOut])
async def access_log(
    request: Request,
    admin_id: str | None = Query(default=None, max_length=64),
    session_id: uuid.UUID | None = None,
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    admin: Principal = Depends(require_admin),
) -> list[AccessLogOut]:
    async with request.app.state.db.session() as s:
        rows = await admin_store.access_log(
            s, admin.tenant_id, admin_id=admin_id, session_id=session_id, limit=limit, offset=offset
        )
    return [
        AccessLogOut(
            id=r.id,
            admin_id=r.admin_id,
            owner_id=r.owner_id,
            session_id=r.session_id,
            action=r.action,
            at=r.at,
        )
        for r in rows
    ]


@router.get("/sessions/{session_id}/artifacts", response_model=list[ArtifactSummary])
async def list_artifacts(
    session_id: uuid.UUID, request: Request, admin: Principal = Depends(require_admin)
) -> list[ArtifactSummary]:
    """审阅一个会话时看它的产物（报告 / 页面 / 图）。打开会话那一次已经记过审阅记录。"""
    async with request.app.state.db.session() as s:
        if await admin_store.get_session(s, admin.tenant_id, session_id) is None:
            raise _missing()

        rows = await store.list_artifacts(s, session_id, hidden=True)
        return [ArtifactSummary(**_summary(r)) for r in rows]


@router.get("/sessions/{session_id}/artifacts/{artifact_id}", response_model=ArtifactDetail)
async def get_artifact(
    session_id: uuid.UUID,
    artifact_id: uuid.UUID,
    request: Request,
    admin: Principal = Depends(require_admin),
) -> ArtifactDetail:
    async with request.app.state.db.session() as s:
        if await admin_store.get_session(s, admin.tenant_id, session_id) is None:
            raise _missing()
        return await artifact_detail(s, session_id, artifact_id, hidden=True)
