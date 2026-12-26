from __future__ import annotations

import uuid
from datetime import datetime, timezone

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from shuzi_assistant.auth import Principal
from shuzi_assistant.contracts import FeedbackOut, FeedbackSave
from shuzi_assistant.models import FeedbackRow, MessageRow


def to_out(row: FeedbackRow) -> FeedbackOut:
    return FeedbackOut(
        rating=row.rating,
        reason=row.reason,
        comment=row.comment,
        updated_at=row.updated_at,
    )


async def save(
    s: AsyncSession,
    p: Principal,
    session_id: uuid.UUID,
    message: MessageRow,
    body: FeedbackSave,
) -> FeedbackRow:

    now = datetime.now(timezone.utc)
    row = await s.get(FeedbackRow, message.id)
    if row is None:
        row = FeedbackRow(
            message_id=message.id,
            session_id=session_id,
            tenant_id=p.tenant_id,
            user_id=p.actor_id,
            prompt_version=message.prompt_version,
            llm_model=message.llm_model,
            created_at=now,
        )
        s.add(row)
    row.rating, row.reason, row.comment, row.updated_at = (
        body.rating,
        body.reason,
        body.comment,
        now,
    )
    await s.flush()
    return row


async def withdraw(s: AsyncSession, session_id: uuid.UUID, message_id: uuid.UUID) -> None:

    await s.execute(
        delete(FeedbackRow).where(
            FeedbackRow.message_id == message_id, FeedbackRow.session_id == session_id
        )
    )


async def for_session(s: AsyncSession, session_id: uuid.UUID) -> dict[uuid.UUID, FeedbackRow]:
    rows = await s.scalars(select(FeedbackRow).where(FeedbackRow.session_id == session_id))
    return {row.message_id: row for row in rows}
