from __future__ import annotations

import json
import uuid
from collections.abc import Iterable
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import ColumnElement, delete, func, or_, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from shuzi_assistant.auth import Principal
from shuzi_assistant.models import (
    ArtifactRow,
    ArtifactVersionRow,
    MessageRow,
    OfficeBlobRow,
    SessionFileRow,
    SessionRow,
)


def _mine(p: Principal) -> tuple[ColumnElement[bool], ...]:
    return (
        ArtifactRow.kind == "office",
        ArtifactRow.tenant_id == p.tenant_id,
        ArtifactRow.owner_id == p.actor_id,
        ArtifactRow.hidden_at.is_(None),
    )


def space_mismatch(file_space: str | None, session_space: str | None) -> bool:

    return file_space is not None and session_space is not None and file_space != session_space


async def get_file(
    s: AsyncSession, p: Principal, file_id: uuid.UUID, *, lock: bool = False
) -> ArtifactRow | None:

    query = select(ArtifactRow).where(ArtifactRow.id == file_id, *_mine(p))
    row: ArtifactRow | None = await s.scalar(query.with_for_update() if lock else query)
    return row


async def list_files(s: AsyncSession, p: Principal, space_id: str | None) -> list[ArtifactRow]:

    where: ColumnElement[bool] = ArtifactRow.space_id.is_(None)
    if space_id is not None:
        where = or_(where, ArtifactRow.space_id == space_id)
    rows = await s.scalars(
        select(ArtifactRow)
        .where(*_mine(p), where)
        .order_by(ArtifactRow.pinned_at.desc().nulls_last(), ArtifactRow.updated_at.desc())
    )
    return list(rows)


async def create_file(
    s: AsyncSession,
    p: Principal,
    space_id: str | None,
    title: str,
    content: str,
    *,
    source: str,
    note: str = "",
) -> ArtifactRow:
    now = datetime.now(timezone.utc)
    row = ArtifactRow(
        session_id=None,
        tenant_id=p.tenant_id,
        owner_id=p.actor_id,
        space_id=space_id,
        kind="office",
        title=title,
        latest_version=1,
        created_at=now,
        updated_at=now,
    )
    s.add(row)
    await s.flush()
    s.add(
        ArtifactVersionRow(
            artifact_id=row.id,
            version=1,
            content=content,
            created_at=now,
            source=source,
            note=note[:200],
            actor_id=p.actor_id,
            actor_name=p.display_name or None,
        )
    )
    await s.flush()
    return row


async def link(s: AsyncSession, session_id: uuid.UUID, file_id: uuid.UUID) -> None:

    await s.execute(
        insert(SessionFileRow)
        .values(session_id=session_id, artifact_id=file_id)
        .on_conflict_do_nothing()
    )


async def copy_links(s: AsyncSession, from_session: uuid.UUID, to_session: uuid.UUID) -> None:

    wanted = (
        select(SessionFileRow.artifact_id)
        .join(ArtifactRow, ArtifactRow.id == SessionFileRow.artifact_id)
        .where(SessionFileRow.session_id == from_session, ArtifactRow.hidden_at.is_(None))
    )
    for file_id in (await s.scalars(wanted)).all():
        await link(s, to_session, file_id)


async def linked(s: AsyncSession, session_id: uuid.UUID, file_id: uuid.UUID) -> bool:
    found = await s.scalar(
        select(SessionFileRow.artifact_id).where(
            SessionFileRow.session_id == session_id, SessionFileRow.artifact_id == file_id
        )
    )
    return found is not None


async def owner_bytes(s: AsyncSession, p: Principal, space_id: str | None) -> int:

    space = ArtifactRow.space_id.is_(None) if space_id is None else ArtifactRow.space_id == space_id
    total = await s.scalar(
        select(func.coalesce(func.sum(OfficeBlobRow.size), 0))
        .join(ArtifactRow, ArtifactRow.id == OfficeBlobRow.artifact_id)
        .where(
            ArtifactRow.kind == "office",
            ArtifactRow.tenant_id == p.tenant_id,
            ArtifactRow.owner_id == p.actor_id,
            ArtifactRow.hidden_at.is_(None),
            space,
        )
    )
    return int(total or 0)


async def copy_of_attachment(
    s: AsyncSession, p: Principal, attachment_id: uuid.UUID
) -> ArtifactRow | None:

    rows = await s.execute(
        select(ArtifactRow, ArtifactVersionRow.content)
        .join(ArtifactVersionRow, ArtifactVersionRow.artifact_id == ArtifactRow.id)
        .where(*_mine(p), ArtifactVersionRow.version == 1)
        .order_by(ArtifactRow.created_at)
    )
    wanted = str(attachment_id)
    for row, text in rows.all():
        try:
            if json.loads(text).get("from_attachment") == wanted:
                return row
        except ValueError:
            continue
    return None


async def delete_file(s: AsyncSession, p: Principal, file_id: uuid.UUID, *, hold: bool) -> bool:

    if hold:
        result = await s.execute(
            update(ArtifactRow)
            .where(ArtifactRow.id == file_id, *_mine(p))
            .values(hidden_at=datetime.now(timezone.utc))
        )
    else:
        result = await s.execute(delete(ArtifactRow).where(ArtifactRow.id == file_id, *_mine(p)))
    return bool(result.rowcount)  # type: ignore[attr-defined]


async def latest_contents(s: AsyncSession, rows: list[ArtifactRow]) -> dict[uuid.UUID, str]:

    if not rows:
        return {}
    result = await s.execute(
        select(ArtifactVersionRow.artifact_id, ArtifactVersionRow.content)
        .join(ArtifactRow, ArtifactRow.id == ArtifactVersionRow.artifact_id)
        .where(
            ArtifactVersionRow.artifact_id.in_([r.id for r in rows]),
            ArtifactVersionRow.version == ArtifactRow.latest_version,
        )
    )
    return {row[0]: row[1] for row in result.all()}


async def said(
    s: AsyncSession, p: Principal, message_ids: Iterable[uuid.UUID]
) -> dict[uuid.UUID, list[dict[str, Any]]]:

    ids = set(message_ids)
    if not ids:
        return {}
    result = await s.execute(
        select(MessageRow.id, MessageRow.parts)
        .join(SessionRow, SessionRow.id == MessageRow.session_id)
        .where(
            MessageRow.id.in_(ids),
            MessageRow.role == "user",
            SessionRow.tenant_id == p.tenant_id,
            SessionRow.user_id == p.actor_id,
            SessionRow.hidden_at.is_(None),
        )
    )
    return {row[0]: row[1] for row in result.all()}


async def patch_file(
    s: AsyncSession, p: Principal, file_id: uuid.UUID, *, title: str | None, pinned: bool | None
) -> bool:

    values: dict[str, object] = {}
    if title is not None:
        values["title"] = title
    if pinned is not None:
        values["pinned_at"] = datetime.now(timezone.utc) if pinned else None
    if not values:
        return await get_file(s, p, file_id) is not None
    result = await s.execute(
        update(ArtifactRow).where(ArtifactRow.id == file_id, *_mine(p)).values(**values)
    )
    return bool(result.rowcount)  # type: ignore[attr-defined]
