from __future__ import annotations

import uuid
from collections.abc import Iterable
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import ColumnElement, CursorResult, delete, exists, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from shuzi_assistant.auth import Principal
from shuzi_assistant.models import (
    ArtifactRow,
    ArtifactVersionRow,
    MessageRow,
    QueryRunRow,
    SessionFileRow,
    SessionRow,
)
from shuzi_assistant.types import CapturedQuery, NewMessage


def _now() -> datetime:
    return datetime.now(timezone.utc)


def scrub(value: Any) -> Any:

    if isinstance(value, str):
        return value.replace("\x00", "\ufffd")
    if isinstance(value, dict):
        return {scrub(k): scrub(v) for k, v in value.items()}
    if isinstance(value, list):
        return [scrub(v) for v in value]
    return value


def _owned(p: Principal) -> tuple[ColumnElement[bool], ColumnElement[bool], ColumnElement[bool]]:

    return (
        SessionRow.tenant_id == p.tenant_id,
        SessionRow.user_id == p.actor_id,
        SessionRow.hidden_at.is_(None),
    )


async def create_session(s: AsyncSession, p: Principal, space_id: str | None = None) -> SessionRow:
    row = SessionRow(tenant_id=p.tenant_id, user_id=p.actor_id, space_id=space_id)
    s.add(row)
    await s.flush()
    return row


async def get_session(s: AsyncSession, p: Principal, session_id: uuid.UUID) -> SessionRow | None:
    return await s.scalar(select(SessionRow).where(SessionRow.id == session_id, *_owned(p)))


async def list_sessions(
    s: AsyncSession,
    p: Principal,
    *,
    q: str | None,
    archived: bool,
    limit: int = 50,
    before: datetime | None = None,
) -> list[SessionRow]:

    stmt = select(SessionRow).where(*_owned(p))
    stmt = stmt.where(
        SessionRow.archived_at.is_not(None) if archived else SessionRow.archived_at.is_(None)
    )
    if before is not None:
        stmt = stmt.where(SessionRow.last_message_at < before)
    if q:
        in_messages = exists().where(
            MessageRow.session_id == SessionRow.id,
            MessageRow.search_text.icontains(q, autoescape=True),
        )
        stmt = stmt.where(or_(SessionRow.title.icontains(q, autoescape=True), in_messages))
    stmt = stmt.order_by(SessionRow.last_message_at.desc()).limit(limit)
    return list((await s.scalars(stmt)).all())


def _rows(result: object) -> int:
    assert isinstance(result, CursorResult)
    return result.rowcount


def _search_text(parts: list[dict]) -> str:
    return "\n".join(str(p["text"]) for p in parts if p.get("type") == "text" and p.get("text"))


async def usage_rows(
    s: AsyncSession, session_id: uuid.UUID
) -> list[tuple[uuid.UUID, uuid.UUID | None, str, dict[str, Any] | None]]:

    result = await s.execute(
        select(MessageRow.id, MessageRow.parent_id, MessageRow.role, MessageRow.usage).where(
            MessageRow.session_id == session_id
        )
    )
    return [tuple(row) for row in result.all()]


async def append_messages(
    s: AsyncSession, session_id: uuid.UUID, parent_id: uuid.UUID | None, messages: list[NewMessage]
) -> list[MessageRow]:

    rows: list[MessageRow] = []
    previous = parent_id
    for message in messages:
        row = MessageRow(
            id=message.id,
            session_id=session_id,
            parent_id=previous,
            role=message.role,
            parts=scrub(message.parts),
            status=message.status,
            search_text=scrub(_search_text(message.parts)),
            llm_model=message.llm_model,
            llm_model_id=message.llm_model_id,
            usage=message.usage,
            prompt_version=message.prompt_version,
            mode=message.mode,
            memories=message.memories,
            thinking=message.thinking,
            created_at=_now(),
        )
        s.add(row)
        await s.flush()
        rows.append(row)
        previous = message.id
    if rows:
        await s.execute(
            update(SessionRow)
            .where(SessionRow.id == session_id)
            .values(head_message_id=rows[-1].id, last_message_at=_now())
        )
    return rows


async def _all_messages(s: AsyncSession, session_id: uuid.UUID) -> dict[uuid.UUID, MessageRow]:
    found = await s.scalars(select(MessageRow).where(MessageRow.session_id == session_id))
    return {m.id: m for m in found}


async def messages_by_id(s: AsyncSession, session_id: uuid.UUID) -> dict[uuid.UUID, MessageRow]:
    return await _all_messages(s, session_id)


def walk(rows: dict[uuid.UUID, MessageRow], leaf: uuid.UUID | None) -> list[MessageRow]:

    return _walk(rows, leaf)


def _walk(rows: dict[uuid.UUID, MessageRow], leaf: uuid.UUID | None) -> list[MessageRow]:
    chain: list[MessageRow] = []
    cursor = leaf
    while cursor is not None and cursor in rows:
        chain.append(rows[cursor])
        cursor = rows[cursor].parent_id
    chain.reverse()
    return chain


async def get_branch(
    s: AsyncSession, session_id: uuid.UUID, leaf: uuid.UUID | None = None
) -> list[MessageRow]:

    if leaf is None:
        session = await s.get(SessionRow, session_id)
        if session is None or session.head_message_id is None:
            return []
        leaf = session.head_message_id
    return _walk(await _all_messages(s, session_id), leaf)


async def get_message(
    s: AsyncSession, session_id: uuid.UUID, message_id: uuid.UUID
) -> MessageRow | None:

    return await s.scalar(
        select(MessageRow).where(MessageRow.id == message_id, MessageRow.session_id == session_id)
    )


async def branch_with_siblings(
    s: AsyncSession, session_id: uuid.UUID, head: uuid.UUID | None = None
) -> tuple[list[MessageRow], dict[uuid.UUID, list[uuid.UUID]]]:

    session = await s.get(SessionRow, session_id)
    rows = await _all_messages(s, session_id)
    branch = _walk(rows, head or (session.head_message_id if session else None))
    children: dict[uuid.UUID | None, list[MessageRow]] = {}
    for message in rows.values():
        children.setdefault(message.parent_id, []).append(message)
    siblings = {
        m.id: [c.id for c in sorted(children[m.parent_id], key=lambda c: (c.created_at, str(c.id)))]
        for m in branch
    }
    return branch, siblings


def _leaf_below(rows: dict[uuid.UUID, MessageRow], message_id: uuid.UUID) -> uuid.UUID:

    children: dict[uuid.UUID, list[MessageRow]] = {}
    for message in rows.values():
        if message.parent_id is not None:
            children.setdefault(message.parent_id, []).append(message)
    leaf = message_id
    while leaf in children:
        leaf = max(children[leaf], key=lambda c: (c.created_at, str(c.id))).id
    return leaf


async def branch_through(
    s: AsyncSession, session_id: uuid.UUID, message_id: uuid.UUID
) -> list[MessageRow]:

    rows = await _all_messages(s, session_id)
    if message_id not in rows:
        return []
    return _walk(rows, _leaf_below(rows, message_id))


async def switch_head(s: AsyncSession, session_id: uuid.UUID, message_id: uuid.UUID) -> bool:

    rows = await _all_messages(s, session_id)
    if message_id not in rows:
        return False
    leaf = _leaf_below(rows, message_id)
    await s.execute(
        update(SessionRow).where(SessionRow.id == session_id).values(head_message_id=leaf)
    )
    return True


async def save_query_runs(
    s: AsyncSession, session_id: uuid.UUID, message_id: uuid.UUID | None, runs: list[CapturedQuery]
) -> None:
    for run in runs:
        existing = await s.get(QueryRunRow, (session_id, run.query_id))
        if existing is not None:
            await s.delete(existing)
            await s.flush()
        s.add(
            QueryRunRow(
                session_id=session_id,
                query_id=run.query_id,
                message_id=message_id,
                request=scrub(run.request),
                columns=scrub(run.columns),
                row_count=run.row_count,
                truncated=run.truncated,
                llm_text=scrub(run.llm_text),
            )
        )
    await s.flush()


async def get_query_runs(
    s: AsyncSession, session_id: uuid.UUID, query_ids: Iterable[str]
) -> dict[str, QueryRunRow]:
    ids = list(query_ids)
    if not ids:
        return {}
    rows = await s.scalars(
        select(QueryRunRow).where(
            QueryRunRow.session_id == session_id, QueryRunRow.query_id.in_(ids)
        )
    )
    return {r.query_id: r for r in rows}


async def session_llm_texts(s: AsyncSession, session_id: uuid.UUID) -> list[str]:

    rows = await s.scalars(select(QueryRunRow.llm_text).where(QueryRunRow.session_id == session_id))
    return list(rows)


async def all_query_ids(s: AsyncSession, session_id: uuid.UUID) -> set[str]:

    rows = await s.scalars(select(QueryRunRow.query_id).where(QueryRunRow.session_id == session_id))
    return set(rows)


async def set_summary(
    s: AsyncSession, session_id: uuid.UUID, summary: str, through: uuid.UUID
) -> None:
    await s.execute(
        update(SessionRow)
        .where(SessionRow.id == session_id)
        .values(summary=scrub(summary), compacted_through=through)
    )


async def latest_query_run(s: AsyncSession, session_id: uuid.UUID) -> QueryRunRow | None:
    return await s.scalar(
        select(QueryRunRow)
        .where(QueryRunRow.session_id == session_id)
        .order_by(QueryRunRow.executed_at.desc())
        .limit(1)
    )


async def rename_session(
    s: AsyncSession, p: Principal, session_id: uuid.UUID, title: str
) -> SessionRow | None:
    row = await get_session(s, p, session_id)
    if row is not None:
        row.title, row.title_source = title, "user"
        await s.flush()
    return row


async def set_auto_title(s: AsyncSession, session_id: uuid.UUID, title: str) -> None:

    await s.execute(
        update(SessionRow)
        .where(
            SessionRow.id == session_id, SessionRow.title == "", SessionRow.title_source == "auto"
        )
        .values(title=title)
    )


async def set_archived(
    s: AsyncSession, p: Principal, session_id: uuid.UUID, archived: bool
) -> SessionRow | None:
    row = await get_session(s, p, session_id)
    if row is not None:
        row.archived_at = _now() if archived else None
        await s.flush()
    return row


async def delete_session(
    s: AsyncSession, p: Principal, session_id: uuid.UUID, *, hold: bool = False
) -> bool:

    if hold:
        result = await s.execute(
            update(SessionRow)
            .where(SessionRow.id == session_id, *_owned(p))
            .values(hidden_at=_now())
        )
    else:
        result = await s.execute(delete(SessionRow).where(SessionRow.id == session_id, *_owned(p)))
    return bool(_rows(result))


async def try_acquire_busy(s: AsyncSession, session_id: uuid.UUID, seconds: int = 600) -> bool:

    now = _now()
    result = await s.execute(
        update(SessionRow)
        .where(
            SessionRow.id == session_id,
            or_(SessionRow.busy_until.is_(None), SessionRow.busy_until < now),
        )
        .values(busy_until=now + timedelta(seconds=seconds))
    )
    return bool(_rows(result))


async def release_busy(s: AsyncSession, session_id: uuid.UUID) -> None:
    await s.execute(update(SessionRow).where(SessionRow.id == session_id).values(busy_until=None))


async def create_artifact(
    s: AsyncSession,
    session_id: uuid.UUID,
    kind: str,
    title: str,
    content: str,
    *,
    message_id: uuid.UUID | None = None,
    note: str = "",
    source: str = "assistant",
    origin: dict[str, Any] | None = None,
    edit_id: str | None = None,
) -> ArtifactRow:
    now = _now()
    row = ArtifactRow(
        session_id=session_id,
        kind=kind,
        title=title,
        origin=origin,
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
            message_id=message_id,
            note=note[:200],
            edit_id=edit_id,
        )
    )
    await s.flush()
    return row


async def find_copy(
    s: AsyncSession, session_id: uuid.UUID, kind: str, code: str
) -> ArtifactRow | None:

    return await s.scalar(
        select(ArtifactRow)
        .where(
            ArtifactRow.session_id == session_id,
            ArtifactRow.origin["kind"].astext == kind,
            ArtifactRow.origin["code"].astext == code,
        )
        .order_by(ArtifactRow.created_at)
        .limit(1)
    )


async def add_artifact_version(
    s: AsyncSession,
    artifact_id: uuid.UUID,
    content: str,
    title: str | None = None,
    *,
    source: str = "assistant",
    message_id: uuid.UUID | None = None,
    note: str = "",
    edit_id: str | None = None,
    actor_id: str | None = None,
    actor_name: str | None = None,
    present: list[dict[str, Any]] | None = None,
) -> int:

    row = await s.get(ArtifactRow, artifact_id)
    assert row is not None
    row.latest_version += 1
    row.updated_at = _now()
    if title:
        row.title = title
    s.add(
        ArtifactVersionRow(
            artifact_id=artifact_id,
            version=row.latest_version,
            content=content,
            created_at=row.updated_at,
            source=source,
            message_id=message_id,
            note=note[:200],
            edit_id=edit_id,
            actor_id=actor_id,
            actor_name=actor_name,
            present=present,
        )
    )
    await s.flush()
    return row.latest_version


async def rewrite_artifact_version(
    s: AsyncSession,
    artifact_id: uuid.UUID,
    version: int,
    content: str,
    note: str,
    *,
    present: list[dict[str, Any]] | None = None,
    title: str | None = None,
) -> None:

    row = await s.get(ArtifactRow, artifact_id)
    target = await s.get(ArtifactVersionRow, (artifact_id, version))
    assert row is not None and target is not None
    row.updated_at = _now()
    if title:
        row.title = title
    target.content = content
    target.note = note[:200]
    if present:
        seen = {(p["kind"], p["id"]) for p in target.present or []}
        target.present = [
            *(target.present or []),
            *(p for p in present if (p["kind"], p["id"]) not in seen),
        ]
    target.created_at = row.updated_at
    await s.flush()


def _in_session(session_id: uuid.UUID, *, hidden: bool = False) -> ColumnElement[bool]:

    referenced: ColumnElement[bool] = exists().where(
        SessionFileRow.session_id == session_id, SessionFileRow.artifact_id == ArtifactRow.id
    )
    if not hidden:
        referenced = referenced & ArtifactRow.hidden_at.is_(None)
    return or_(ArtifactRow.session_id == session_id, referenced)


async def get_artifact(
    s: AsyncSession, session_id: uuid.UUID, artifact_id: uuid.UUID, *, hidden: bool = False
) -> ArtifactRow | None:

    return await s.scalar(
        select(ArtifactRow).where(
            ArtifactRow.id == artifact_id, _in_session(session_id, hidden=hidden)
        )
    )


async def list_artifacts(
    s: AsyncSession, session_id: uuid.UUID, *, hidden: bool = False
) -> list[ArtifactRow]:

    rows = await s.scalars(
        select(ArtifactRow)
        .where(_in_session(session_id, hidden=hidden))
        .order_by(ArtifactRow.updated_at.desc())
    )
    return list(rows)


async def artifact_versions(s: AsyncSession, artifact_id: uuid.UUID) -> list[ArtifactVersionRow]:
    rows = await s.scalars(
        select(ArtifactVersionRow)
        .where(ArtifactVersionRow.artifact_id == artifact_id)
        .order_by(ArtifactVersionRow.version)
    )
    return list(rows)


async def user_message_parts(
    s: AsyncSession, session_id: uuid.UUID, message_ids: Iterable[uuid.UUID]
) -> dict[uuid.UUID, list[dict[str, Any]]]:

    ids = set(message_ids)
    if not ids:
        return {}
    result = await s.execute(
        select(MessageRow.id, MessageRow.parts).where(
            MessageRow.session_id == session_id, MessageRow.id.in_(ids), MessageRow.role == "user"
        )
    )
    return {row[0]: row[1] for row in result.all()}


async def set_version_marked(
    s: AsyncSession,
    artifact_id: uuid.UUID,
    version: int,
    marked: bool,
    *,
    name: str | None = None,
    remark: str | None = None,
) -> bool:

    values: dict[str, Any] = {"marked": marked}
    if not marked:
        values |= {"name": None, "remark": ""}
    elif name is not None:
        values |= {"name": name[:80], "remark": (remark or "").strip()[:200]}
    result = await s.execute(
        update(ArtifactVersionRow)
        .where(ArtifactVersionRow.artifact_id == artifact_id, ArtifactVersionRow.version == version)
        .values(**values)
    )
    return _rows(result) > 0


async def artifact_version_content(
    s: AsyncSession, artifact_id: uuid.UUID, version: int
) -> str | None:
    return await s.scalar(
        select(ArtifactVersionRow.content).where(
            ArtifactVersionRow.artifact_id == artifact_id, ArtifactVersionRow.version == version
        )
    )


async def latest_artifact_content(s: AsyncSession, artifact: ArtifactRow) -> str | None:
    return await s.scalar(
        select(ArtifactVersionRow.content).where(
            ArtifactVersionRow.artifact_id == artifact.id,
            ArtifactVersionRow.version == artifact.latest_version,
        )
    )
