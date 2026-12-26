from __future__ import annotations

import uuid
from collections.abc import Iterable
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from shuzi_assistant import config_store
from shuzi_assistant.models import (
    MemoryApplicationRow,
    MemoryNoticeRow,
    MemoryRow,
    MemoryVersionRow,
    MessageRow,
    SessionRow,
)
from shuzi_assistant.partial import SINGLE_CALL_META
from shuzi_assistant.skills import scan_secrets

GENERAL_LIMIT = 4000
WORK_LIMIT = 30
BODY_LIMIT = 8000
TITLE_LIMIT = 60
DESCRIPTION_LIMIT = 300
BINDING_LIMIT = 10

Pair = tuple[MemoryRow, MemoryVersionRow]


class MemoryRejectedError(ValueError): ...


class MemoryConflictError(Exception): ...


def check_memory(kind: str, title: str, description: str, body: str, bindings: list[Any]) -> None:

    limit = GENERAL_LIMIT if kind == "general" else BODY_LIMIT
    if len(body) > limit:
        raise MemoryRejectedError(f"正文最多 {limit} 个字符")
    if kind == "work":
        if not title.strip():
            raise MemoryRejectedError("工作说明要有标题")
        if len(title) > TITLE_LIMIT:
            raise MemoryRejectedError(f"标题最多 {TITLE_LIMIT} 个字符")
        if len(description) > DESCRIPTION_LIMIT:
            raise MemoryRejectedError(f"描述最多 {DESCRIPTION_LIMIT} 个字符")
        if not body.strip():
            raise MemoryRejectedError("正文是空的")
        if len(bindings) > BINDING_LIMIT:
            raise MemoryRejectedError(f"绑定对象最多 {BINDING_LIMIT} 个")
    found = scan_secrets(f"{title}\n{description}\n{body}")
    if found:
        raise MemoryRejectedError(f"疑似包含密钥（{'、'.join(found)}），记忆里不能存密钥")


async def _version(s: AsyncSession, memory: MemoryRow) -> MemoryVersionRow:
    row = await s.get(MemoryVersionRow, (memory.id, memory.current_version))
    assert row is not None
    return row


async def _pair(s: AsyncSession, memory: MemoryRow | None) -> Pair | None:
    return (memory, await _version(s, memory)) if memory is not None else None


async def _audit(
    s: AsyncSession, memory: MemoryRow, action: str, actor_id: str, **detail: Any
) -> None:
    await config_store.audit_as(
        s,
        memory.tenant_id,
        actor_id,
        action,
        target=f"memory:{memory.id}",
        detail={"owner_id": memory.owner_id, "kind": memory.kind, **detail},
    )


async def general(s: AsyncSession, tenant_id: str, owner_id: str) -> Pair | None:
    return await _pair(
        s,
        await s.scalar(
            select(MemoryRow).where(
                MemoryRow.tenant_id == tenant_id,
                MemoryRow.owner_id == owner_id,
                MemoryRow.kind == "general",
            )
        ),
    )


async def list_work(s: AsyncSession, tenant_id: str, owner_id: str) -> list[Pair]:
    rows = await s.scalars(
        select(MemoryRow)
        .where(
            MemoryRow.tenant_id == tenant_id,
            MemoryRow.owner_id == owner_id,
            MemoryRow.kind == "work",
        )
        .order_by(MemoryRow.title)
    )
    return [(r, await _version(s, r)) for r in rows]


async def _row(
    s: AsyncSession, tenant_id: str, owner_id: str, memory_id: uuid.UUID
) -> MemoryRow | None:
    return await s.scalar(
        select(MemoryRow).where(
            MemoryRow.id == memory_id,
            MemoryRow.tenant_id == tenant_id,
            MemoryRow.owner_id == owner_id,
        )
    )


async def get(s: AsyncSession, tenant_id: str, owner_id: str, memory_id: uuid.UUID) -> Pair | None:
    return await _pair(s, await _row(s, tenant_id, owner_id, memory_id))


async def _write(
    s: AsyncSession,
    memory: MemoryRow,
    *,
    title: str,
    description: str,
    body: str,
    note: str,
    source: dict[str, Any],
    actor_id: str,
) -> Pair:
    latest = await s.scalar(
        select(func.max(MemoryVersionRow.version)).where(MemoryVersionRow.memory_id == memory.id)
    )
    version = MemoryVersionRow(
        memory_id=memory.id,
        version=(latest or 0) + 1,
        title=title,
        description=description,
        body=body,
        note=note,
        source=source,
        created_by=actor_id,
    )
    s.add(version)
    memory.title, memory.description, memory.current_version = title, description, version.version
    memory.updated_at = datetime.now(timezone.utc)
    await s.flush()
    await _audit(s, memory, "memory.save", actor_id, version=version.version, via=source.get("via"))
    return memory, version


async def save_general(
    s: AsyncSession,
    tenant_id: str,
    owner_id: str,
    *,
    body: str,
    note: str,
    source: dict[str, Any],
    actor_id: str,
) -> Pair:
    check_memory("general", "", "", body, [])
    found = await general(s, tenant_id, owner_id)
    if found is None:
        memory = MemoryRow(
            tenant_id=tenant_id, owner_id=owner_id, kind="general", title="", current_version=0
        )
        s.add(memory)
        await s.flush()
    else:
        memory = found[0]
    return await _write(
        s, memory, title="", description="", body=body, note=note, source=source, actor_id=actor_id
    )


async def save_work(
    s: AsyncSession,
    tenant_id: str,
    owner_id: str,
    *,
    memory_id: uuid.UUID | None,
    title: str,
    description: str,
    body: str,
    bindings: list[dict[str, Any]],
    note: str,
    source: dict[str, Any],
    actor_id: str,
) -> Pair:

    title, description = title.strip(), description.strip()
    check_memory("work", title, description, body, bindings)
    if memory_id is None:
        count = await s.scalar(
            select(func.count()).where(
                MemoryRow.tenant_id == tenant_id,
                MemoryRow.owner_id == owner_id,
                MemoryRow.kind == "work",
            )
        )
        if (count or 0) >= WORK_LIMIT:
            raise MemoryRejectedError(f"工作说明最多 {WORK_LIMIT} 份，先删掉不用的")
        memory = MemoryRow(
            tenant_id=tenant_id, owner_id=owner_id, kind="work", title=title, current_version=0
        )
    else:
        found = await _row(s, tenant_id, owner_id, memory_id)
        if found is None or found.kind != "work":
            raise LookupError(memory_id)
        memory = found
    memory.title, memory.bindings = title, bindings
    try:
        async with s.begin_nested():
            if memory_id is None:
                s.add(memory)
            await s.flush()
    except IntegrityError as exc:
        raise MemoryConflictError(title) from exc
    return await _write(
        s,
        memory,
        title=title,
        description=description,
        body=body,
        note=note,
        source=source,
        actor_id=actor_id,
    )


async def set_enabled(
    s: AsyncSession,
    tenant_id: str,
    owner_id: str,
    memory_id: uuid.UUID,
    enabled: bool,
    *,
    actor_id: str,
) -> Pair:
    memory = await _row(s, tenant_id, owner_id, memory_id)
    if memory is None:
        raise LookupError(memory_id)
    if memory.enabled != enabled:
        memory.enabled = enabled
        await s.flush()
        await _audit(s, memory, "memory.enable", actor_id, enabled=enabled)
    return memory, await _version(s, memory)


async def delete(
    s: AsyncSession, tenant_id: str, owner_id: str, memory_id: uuid.UUID, *, actor_id: str
) -> bool:
    memory = await _row(s, tenant_id, owner_id, memory_id)
    if memory is None:
        return False
    await _audit(s, memory, "memory.delete", actor_id, title=memory.title)
    await s.delete(memory)
    await s.flush()
    return True


async def versions(s: AsyncSession, memory: MemoryRow) -> list[MemoryVersionRow]:
    rows = await s.scalars(
        select(MemoryVersionRow)
        .where(MemoryVersionRow.memory_id == memory.id)
        .order_by(MemoryVersionRow.version.desc())
    )
    return list(rows)


async def rollback(
    s: AsyncSession,
    tenant_id: str,
    owner_id: str,
    memory_id: uuid.UUID,
    version: int,
    *,
    actor_id: str,
    source: dict[str, Any],
) -> Pair:
    memory = await _row(s, tenant_id, owner_id, memory_id)
    old = await s.get(MemoryVersionRow, (memory_id, version)) if memory else None
    if memory is None or old is None:
        raise LookupError(memory_id)
    check_memory(memory.kind, old.title, old.description, old.body, memory.bindings)
    return await _write(
        s,
        memory,
        title=old.title,
        description=old.description,
        body=old.body,
        note=f"恢复到第 {version} 版",
        source={**source, "from_version": version},
        actor_id=actor_id,
    )


async def mark_used(s: AsyncSession, ids: Iterable[uuid.UUID]) -> None:
    wanted = list(set(ids))
    if wanted:
        await s.execute(
            update(MemoryRow)
            .where(MemoryRow.id.in_(wanted))
            .values(
                use_count=MemoryRow.use_count + 1,
                last_used_at=func.now(),
                updated_at=MemoryRow.updated_at,
            )
        )


class UnclearProposalError(ValueError):
    def __init__(self, output: dict[str, Any] | None = None) -> None:
        super().__init__("无法确认这份提议是否完整，请让助手重新提议")
        self.output = output


async def _proposal(
    s: AsyncSession,
    tenant_id: str,
    owner_id: str,
    session_id: uuid.UUID,
    message_id: uuid.UUID,
    call_id: str,
    tool: str = "propose_memory",
) -> tuple[SessionRow, dict[str, Any]]:

    session = await s.scalar(
        select(SessionRow).where(
            SessionRow.id == session_id,
            SessionRow.tenant_id == tenant_id,
            SessionRow.user_id == owner_id,
            SessionRow.hidden_at.is_(None),
        )
    )
    message = await s.get(MessageRow, message_id) if session else None
    if session is None or message is None or message.session_id != session_id:
        raise LookupError(message_id)

    calls: list[dict[str, Any]] = []
    whole = True
    while message is not None and message.role == "assistant":
        if found := [part for part in message.parts if part.get("toolCallId") == call_id]:
            calls.extend(found)
            whole = message.status == "complete"
        message = await s.scalar(
            select(MessageRow).where(
                MessageRow.session_id == session_id,
                MessageRow.parent_id == message.id,
                MessageRow.role == "assistant",
            )
        )
    kind = f"tool-{tool}"
    last = calls[-1] if calls else {}
    if last.get("type") == kind and last.get("state") == "output-available":
        output = last.get("output")
        own = isinstance(output, dict) and output.get("proposed") is True
        if not own or not (whole or last.get("callProviderMetadata") == SINGLE_CALL_META):
            raise UnclearProposalError(output if own else None)
        return session, last
    if len(calls) > 1 and any(part.get("type") == kind for part in calls):
        raise UnclearProposalError
    raise LookupError(call_id)


async def apply_proposal(
    s: AsyncSession,
    tenant_id: str,
    owner_id: str,
    *,
    session_id: uuid.UUID,
    message_id: uuid.UUID,
    call_id: str,
    body: str | None,
    actor_id: str,
) -> tuple[str, str, Pair | None]:

    from shuzi_assistant.memory_ops import (
        CHANGE,
        CreateChange,
        DeleteChange,
        GeneralChange,
        apply_ops,
    )

    done_before = await s.get(MemoryApplicationRow, (session_id, message_id, call_id)) is not None
    try:
        session, part = await _proposal(s, tenant_id, owner_id, session_id, message_id, call_id)
    except UnclearProposalError as exc:
        if not done_before:
            return "invalid", str(exc), None
    if done_before:
        return "already", "这个提议已经写入过了", None
    try:
        change = CHANGE.validate_python((part.get("input") or {}).get("change"))
    except ValueError as exc:
        return "invalid", f"提议的格式不对，没有写入：{exc}", None
    output = part.get("output")
    base = int(output.get("base_version") or 0) if isinstance(output, dict) else 0
    source = {"via": "chat", "session_id": str(session_id), "message_id": str(message_id)}

    def done(
        pair: Pair | None, memory_id: uuid.UUID | None, text: str
    ) -> tuple[str, str, Pair | None]:
        s.add(
            MemoryApplicationRow(
                session_id=session_id,
                message_id=message_id,
                call_id=call_id,
                memory_id=memory_id,
                status="applied",
            )
        )
        return "applied", text, pair

    def changed(current: int) -> tuple[str, str, None]:
        if current != base:
            return "conflict", "这份说明在提议之后被改过，提议套不上现在的正文，没有写入", None
        return "invalid", "提议套不上现在的正文，没有写入", None

    if isinstance(change, GeneralChange):
        found = await general(s, tenant_id, owner_id)
        current = found[0].current_version if found else 0
        if body is None:
            try:
                body = apply_ops(
                    found[1].body if found else "", [o.model_dump() for o in change.ops]
                )
            except ValueError:
                return changed(current)
        pair = await save_general(
            s, tenant_id, owner_id, body=body, note="对话里记下", source=source, actor_id=actor_id
        )
        return done(pair, pair[0].id, f"通用说明已写入第 {pair[0].current_version} 版")
    titles = {pair[0].title: pair for pair in await list_work(s, tenant_id, owner_id)}
    if isinstance(change, CreateChange):
        if change.title.strip() in titles:
            return "conflict", f"已经有一份叫「{change.title.strip()}」的工作说明，没有新建", None
        if change.bind and session.space_id is None:
            return "invalid", "这个对话没有绑定空间，不能绑定对象", None
        bindings = [
            {"space_id": session.space_id, "kind": b.kind, "code": b.code} for b in change.bind
        ]
        try:
            pair = await save_work(
                s,
                tenant_id,
                owner_id,
                memory_id=None,
                title=change.title,
                description=change.description,
                body=change.body if body is None else body,
                bindings=bindings,
                note="对话里记下",
                source=source,
                actor_id=actor_id,
            )
        except MemoryConflictError:
            return "conflict", f"已经有一份叫「{change.title.strip()}」的工作说明，没有新建", None
        return done(pair, pair[0].id, f"已新建「{pair[0].title}」")
    target = titles.get(change.title)
    if target is None:
        return "conflict", f"「{change.title}」这份工作说明已经不在了，没有写入", None
    if isinstance(change, DeleteChange):
        await delete(s, tenant_id, owner_id, target[0].id, actor_id=actor_id)
        return done(None, target[0].id, f"已删除「{change.title}」")
    if body is None:
        try:
            body = apply_ops(target[1].body, [o.model_dump() for o in change.ops])
        except ValueError:
            return changed(target[0].current_version)
    pair = await save_work(
        s,
        tenant_id,
        owner_id,
        memory_id=target[0].id,
        title=target[0].title,
        description=target[0].description,
        body=body,
        bindings=target[0].bindings,
        note="对话里修改",
        source=source,
        actor_id=actor_id,
    )
    return done(pair, pair[0].id, f"「{pair[0].title}」已写入第 {pair[0].current_version} 版")


async def members(s: AsyncSession, tenant_id: str) -> list[tuple[str, int, int, datetime]]:

    general_version = func.max(MemoryRow.current_version).filter(MemoryRow.kind == "general")
    rows = await s.execute(
        select(
            MemoryRow.owner_id,
            func.coalesce(general_version, 0),
            func.count().filter(MemoryRow.kind == "work"),
            func.max(MemoryRow.updated_at),
        )
        .where(MemoryRow.tenant_id == tenant_id)
        .group_by(MemoryRow.owner_id)
        .order_by(MemoryRow.owner_id)
    )
    return [(r[0], int(r[1]), int(r[2]), r[3]) for r in rows]


async def notify(s: AsyncSession, tenant_id: str, owner_id: str, admin_id: str) -> None:

    row = await s.get(MemoryNoticeRow, (tenant_id, owner_id))
    if row is None:
        s.add(MemoryNoticeRow(tenant_id=tenant_id, owner_id=owner_id, admin_id=admin_id))
    else:
        row.admin_id, row.at = admin_id, datetime.now(timezone.utc)
    await s.flush()


async def notice(s: AsyncSession, tenant_id: str, owner_id: str) -> MemoryNoticeRow | None:
    return await s.get(MemoryNoticeRow, (tenant_id, owner_id))


async def dismiss_notice(s: AsyncSession, tenant_id: str, owner_id: str) -> None:
    row = await s.get(MemoryNoticeRow, (tenant_id, owner_id))
    if row is not None:
        await s.delete(row)
        await s.flush()
