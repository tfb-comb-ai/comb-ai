from __future__ import annotations

import re
import uuid
from datetime import datetime

from sqlalchemy import String, cast, func, select, true
from sqlalchemy import column as sql_column
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from shuzi_assistant.auth import Principal
from shuzi_assistant.contracts import ToolStat
from shuzi_assistant.models import AdminAccessLogRow, FeedbackRow, MessageRow, SessionRow
from shuzi_assistant.tool_errors import classify

FAILED_STATES = ("output-error", "input-error")

ID_PREFIX = re.compile(r"[0-9a-f]{8}(-[0-9a-f-]{0,27})?")


async def list_sessions(
    s: AsyncSession,
    tenant_id: str,
    *,
    user_id: str | None,
    q: str | None,
    since: datetime | None,
    until: datetime | None,
    limit: int,
    offset: int,
) -> list[tuple[SessionRow, int, int]]:

    count = (
        select(func.count())
        .where(MessageRow.session_id == SessionRow.id)
        .scalar_subquery()
        .label("message_count")
    )

    elements = func.jsonb_array_elements(MessageRow.parts)
    part = elements.table_valued(sql_column("value", JSONB)).lateral("part")
    failed = (
        select(func.count())
        .select_from(MessageRow)
        .join(part, true())
        .where(
            MessageRow.session_id == SessionRow.id,
            MessageRow.role == "assistant",
            part.c.value["type"].astext.like("tool-%"),
            part.c.value["state"].astext.in_(FAILED_STATES),
        )
        .correlate(SessionRow)
        .scalar_subquery()
        .label("failed_steps")
    )
    stmt = select(SessionRow, count, failed).where(SessionRow.tenant_id == tenant_id)
    if user_id:
        stmt = stmt.where(SessionRow.user_id == user_id)
    if since is not None:
        stmt = stmt.where(SessionRow.last_message_at >= since)
    if until is not None:
        stmt = stmt.where(SessionRow.last_message_at < until)
    if q:
        in_messages = (
            select(MessageRow.id)
            .where(
                MessageRow.session_id == SessionRow.id,
                MessageRow.search_text.icontains(q, autoescape=True),
            )
            .exists()
        )
        matches = SessionRow.title.icontains(q, autoescape=True) | in_messages
        prefix = q.strip().lower()
        if ID_PREFIX.fullmatch(prefix):
            matches |= cast(SessionRow.id, String).startswith(prefix, autoescape=True)
        stmt = stmt.where(matches)
    stmt = stmt.order_by(SessionRow.last_message_at.desc()).limit(limit).offset(offset)
    return [(row, n, f) for row, n, f in (await s.execute(stmt)).all()]


async def list_feedback(
    s: AsyncSession,
    tenant_id: str,
    *,
    rating: str | None,
    reason: str | None,
    llm_model: str | None,
    prompt_version: str | None,
    limit: int,
    offset: int,
) -> list[tuple[FeedbackRow, str]]:

    question = aliased(MessageRow)
    stmt = (
        select(FeedbackRow, func.coalesce(question.search_text, ""))
        .join(MessageRow, MessageRow.id == FeedbackRow.message_id)
        .outerjoin(question, question.id == MessageRow.parent_id)
        .where(FeedbackRow.tenant_id == tenant_id)
    )
    for column, value in (
        (FeedbackRow.rating, rating),
        (FeedbackRow.reason, reason),
        (FeedbackRow.llm_model, llm_model),
        (FeedbackRow.prompt_version, prompt_version),
    ):
        if value:
            stmt = stmt.where(column == value)
    stmt = stmt.order_by(FeedbackRow.created_at.desc(), FeedbackRow.message_id).limit(limit)
    return [(row, text) for row, text in (await s.execute(stmt.offset(offset))).all()]


async def get_session(s: AsyncSession, tenant_id: str, session_id: uuid.UUID) -> SessionRow | None:

    return await s.scalar(
        select(SessionRow).where(SessionRow.id == session_id, SessionRow.tenant_id == tenant_id)
    )


async def has_message(s: AsyncSession, session_id: uuid.UUID, message_id: uuid.UUID) -> bool:
    return (
        await s.scalar(
            select(MessageRow.id).where(
                MessageRow.id == message_id, MessageRow.session_id == session_id
            )
        )
    ) is not None


async def log_access(s: AsyncSession, admin: Principal, session: SessionRow, action: str) -> None:
    s.add(
        AdminAccessLogRow(
            tenant_id=admin.tenant_id,
            admin_id=admin.actor_id,
            owner_id=session.user_id,
            session_id=session.id,
            action=action,
        )
    )
    await s.flush()


async def log_memory_access(s: AsyncSession, admin: Principal, owner_id: str) -> None:

    s.add(
        AdminAccessLogRow(
            tenant_id=admin.tenant_id,
            admin_id=admin.actor_id,
            owner_id=owner_id,
            session_id=None,
            action="memory_view",
        )
    )
    await s.flush()


async def access_log(
    s: AsyncSession,
    tenant_id: str,
    *,
    admin_id: str | None,
    session_id: uuid.UUID | None,
    limit: int,
    offset: int,
) -> list[AdminAccessLogRow]:
    stmt = select(AdminAccessLogRow).where(AdminAccessLogRow.tenant_id == tenant_id)
    if admin_id:
        stmt = stmt.where(AdminAccessLogRow.admin_id == admin_id)
    if session_id:
        stmt = stmt.where(AdminAccessLogRow.session_id == session_id)
    stmt = (
        stmt.order_by(AdminAccessLogRow.at.desc(), AdminAccessLogRow.id).limit(limit).offset(offset)
    )
    return list((await s.scalars(stmt)).all())


async def tool_stats(s: AsyncSession, tenant_id: str, since: datetime) -> list[ToolStat]:

    elements = func.jsonb_array_elements(MessageRow.parts)
    part = elements.table_valued(sql_column("value", JSONB)).lateral("part")
    kind = part.c.value["type"].astext
    rows = await s.execute(
        select(kind, part.c.value["state"].astext, part.c.value["errorText"].astext)
        .select_from(MessageRow)
        .join(SessionRow, SessionRow.id == MessageRow.session_id)
        .join(part, true())
        .where(
            SessionRow.tenant_id == tenant_id,
            MessageRow.role == "assistant",
            MessageRow.created_at >= since,
            kind.like("tool-%"),
        )
    )
    stats: dict[str, ToolStat] = {}
    for part_type, state, error in rows.all():
        tool = part_type.removeprefix("tool-")
        stat = stats.setdefault(tool, ToolStat(tool=tool, calls=0, failures=0, classes={}))
        stat.calls += 1
        if state in FAILED_STATES:
            stat.failures += 1
            group = classify(tool, error or "")
            stat.classes[group] = stat.classes.get(group, 0) + 1
    return sorted(stats.values(), key=lambda stat: (-stat.calls, stat.tool))
