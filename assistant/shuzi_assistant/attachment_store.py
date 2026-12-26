from __future__ import annotations

import hashlib
import uuid
from collections.abc import Collection, Sequence
from typing import Any

from sqlalchemy import ColumnElement, Uuid, case, func, insert, literal, null, select
from sqlalchemy.ext.asyncio import AsyncSession

from shuzi_assistant import store
from shuzi_assistant.auth import Principal
from shuzi_assistant.errors import AssistantError
from shuzi_assistant.models import AttachmentRow


def _scope(p: Principal, session_id: uuid.UUID) -> tuple[ColumnElement[bool], ...]:
    return (
        AttachmentRow.tenant_id == p.tenant_id,
        AttachmentRow.owner_id == p.actor_id,
        AttachmentRow.session_id == session_id,
    )


MetaRow = Any


_META = (
    AttachmentRow.id,
    AttachmentRow.name,
    AttachmentRow.media_type,
    AttachmentRow.size,
    AttachmentRow.kind,
    AttachmentRow.source,
    AttachmentRow.thumbnail,
    AttachmentRow.text.is_not(None).label("has_text"),
)


async def create(
    s: AsyncSession,
    p: Principal,
    session_id: uuid.UUID,
    *,
    name: str,
    media_type: str,
    data: bytes,
    text: str | None,
    thumbnail: str | None,
    kind: str,
    source: str,
) -> AttachmentRow:

    if await store.get_session(s, p, session_id) is None:
        raise AssistantError("NOT_FOUND", "会话不存在", 404)
    row = AttachmentRow(
        tenant_id=p.tenant_id,
        owner_id=p.actor_id,
        session_id=session_id,
        name=store.scrub(name)[:255],
        media_type=media_type[:200],
        size=len(data),
        sha256=hashlib.sha256(data).hexdigest(),
        kind=kind,
        source=source,
        data=data,
        text=store.scrub(text) if text else None,
        thumbnail=thumbnail or None,
    )
    s.add(row)
    await s.flush()
    return row


async def session_bytes(s: AsyncSession, p: Principal, session_id: uuid.UUID) -> int:

    total = await s.scalar(
        select(func.coalesce(func.sum(AttachmentRow.size), 0)).where(*_scope(p, session_id))
    )
    return int(total or 0)


async def copy_to_session(
    s: AsyncSession,
    p: Principal,
    source_id: uuid.UUID,
    target_id: uuid.UUID,
    ids: Sequence[uuid.UUID],
) -> dict[uuid.UUID, uuid.UUID]:

    if await store.get_session(s, p, target_id) is None:
        raise AssistantError("NOT_FOUND", "会话不存在", 404)
    copied: dict[uuid.UUID, uuid.UUID] = {}
    kept = [c for c in AttachmentRow.__table__.columns if c.name not in ("id", "session_id")]
    for old in ids:
        new = uuid.uuid4()
        result = await s.execute(
            insert(AttachmentRow).from_select(
                ["id", "session_id", *(c.name for c in kept)],
                select(literal(new, Uuid), literal(target_id, Uuid), *kept).where(
                    AttachmentRow.id == old, *_scope(p, source_id)
                ),
            )
        )
        if result.rowcount:  # type: ignore[attr-defined]
            copied[old] = new
    return copied


async def get(
    s: AsyncSession, p: Principal, session_id: uuid.UUID, attachment_id: uuid.UUID
) -> AttachmentRow | None:

    return await s.scalar(
        select(AttachmentRow).where(AttachmentRow.id == attachment_id, *_scope(p, session_id))
    )


async def get_meta(
    s: AsyncSession, p: Principal, session_id: uuid.UUID, attachment_id: uuid.UUID
) -> MetaRow | None:
    result = await s.execute(
        select(*_META).where(AttachmentRow.id == attachment_id, *_scope(p, session_id))
    )
    return result.first()


async def metas(
    s: AsyncSession, p: Principal, session_id: uuid.UUID, ids: Collection[uuid.UUID]
) -> dict[uuid.UUID, MetaRow]:

    if not ids:
        return {}
    result = await s.execute(
        select(*_META).where(AttachmentRow.id.in_(ids), *_scope(p, session_id))
    )
    return {row.id: row for row in result.all()}


async def for_replay(
    s: AsyncSession,
    p: Principal,
    session_id: uuid.UUID,
    ids: Collection[uuid.UUID],
    *,
    with_data: Collection[uuid.UUID],
) -> dict[str, MetaRow]:

    if not ids:
        return {}
    result = await s.execute(
        select(
            AttachmentRow.id,
            AttachmentRow.name,
            AttachmentRow.media_type,
            AttachmentRow.size,
            AttachmentRow.kind,
            case((AttachmentRow.kind != "image", AttachmentRow.text), else_=null()).label("text"),
            case((AttachmentRow.id.in_(with_data), AttachmentRow.data), else_=null()).label("data"),
        ).where(AttachmentRow.id.in_(ids), *_scope(p, session_id))
    )
    return {str(row.id): row for row in result.all()}


async def list_for_session(
    s: AsyncSession, p: Principal, session_id: uuid.UUID
) -> Sequence[MetaRow]:
    result = await s.execute(
        select(*_META).where(*_scope(p, session_id)).order_by(AttachmentRow.created_at)
    )
    return result.all()


async def read_bytes(
    s: AsyncSession, p: Principal, session_id: uuid.UUID, attachment_id: uuid.UUID
) -> bytes | None:
    return await s.scalar(
        select(AttachmentRow.data).where(AttachmentRow.id == attachment_id, *_scope(p, session_id))
    )
