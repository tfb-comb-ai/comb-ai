from __future__ import annotations

import json
import uuid
from collections.abc import Sequence
from dataclasses import dataclass, field
from typing import Any

from pydantic import ValidationError
from sqlalchemy import or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from shuzi_assistant.memory_store import UnclearProposalError, _proposal
from shuzi_assistant.models import PageComponentRow
from shuzi_assistant.page_kit import Component
from shuzi_assistant.page_kit.custom import ComponentDraft, check_numbering, validate_shape

TOOL = "propose_component"


def to_component(row: PageComponentRow) -> Component:
    return Component(
        id=row.code,
        version=row.version,
        name=row.name,
        description=row.description,
        libs=tuple(row.libs),
        props=tuple(row.props),
        query={},
        runtime=row.runtime,
        css=row.css,
        example=row.example,
    )


@dataclass
class Library:
    mine: list[Component] = field(default_factory=list)
    team: list[Component] = field(default_factory=list)
    taken: dict[str, int] = field(default_factory=dict)
    team_codes: set[str] = field(default_factory=set)

    @property
    def by_key(self) -> dict[str, Component]:
        return {c.key: c for c in [*self.team, *self.mine]}

    @property
    def components(self) -> list[Component]:
        return [*self.team, *self.mine]


async def library(s: AsyncSession, tenant_id: str, owner_id: str) -> Library:
    rows = (
        await s.scalars(
            select(PageComponentRow)
            .where(
                PageComponentRow.tenant_id == tenant_id,
                or_(
                    (PageComponentRow.scope == "user") & (PageComponentRow.owner_id == owner_id),
                    PageComponentRow.scope == "tenant",
                ),
            )
            .order_by(PageComponentRow.code, PageComponentRow.version)
        )
    ).all()
    out = Library()
    for row in rows:
        if row.scope == "user":
            out.taken[row.code] = max(out.taken.get(row.code, 0), row.version)
        else:
            out.team_codes.add(row.code)
        if row.enabled:
            (out.mine if row.scope == "user" else out.team).append(to_component(row))
    return out


def draft_of(part: dict[str, Any]) -> ComponentDraft:

    raw = (part.get("input") or {}).get("component")
    if isinstance(raw, str):
        raw = json.loads(raw)
    return ComponentDraft.model_validate(raw)


async def proposal(
    s: AsyncSession,
    tenant_id: str,
    owner_id: str,
    *,
    session_id: uuid.UUID,
    message_id: uuid.UUID,
    call_id: str,
) -> ComponentDraft:

    _, part = await _proposal(s, tenant_id, owner_id, session_id, message_id, call_id, TOOL)
    try:
        return draft_of(part)
    except (ValidationError, ValueError) as exc:
        raise ValueError(f"提议的格式不对：{exc}") from exc


async def apply_proposal(
    s: AsyncSession,
    tenant_id: str,
    owner_id: str,
    *,
    session_id: uuid.UUID,
    message_id: uuid.UUID,
    call_id: str,
    sources: Sequence[str],
) -> tuple[str, str, PageComponentRow | None]:

    unclear = None
    try:
        _, part = await _proposal(s, tenant_id, owner_id, session_id, message_id, call_id, TOOL)
    except UnclearProposalError as exc:
        unclear = str(exc)
    done = await s.scalar(
        select(PageComponentRow).where(
            PageComponentRow.tenant_id == tenant_id,
            PageComponentRow.message_id == message_id,
            PageComponentRow.call_id == call_id,
        )
    )
    if done is not None:
        return "already", f"组件 {done.code}@{done.version} 已经存过了", done
    if unclear:
        return "invalid", unclear, None
    try:
        draft = draft_of(part)
    except (ValidationError, ValueError) as exc:
        return "invalid", f"提议的格式不对，没有存：{exc}", None
    try:
        component = validate_shape(draft, sources=sources)
    except ValueError as exc:
        return "invalid", f"提议过不了检查，没有存：{exc}", None
    have = await library(s, tenant_id, owner_id)
    try:
        check_numbering(component.id, str(component.version), mine=have.taken, team=have.team_codes)
    except ValueError as exc:
        return "conflict", f"{component.key} 没有存：{exc}", None
    row = PageComponentRow(
        tenant_id=tenant_id,
        scope="user",
        owner_id=owner_id,
        code=component.id,
        version=component.version,
        name=component.name,
        description=component.description,
        props=list(component.props),
        libs=list(component.libs),
        runtime=component.runtime,
        css=component.css,
        example=component.example,
        session_id=session_id,
        message_id=message_id,
        call_id=call_id,
        created_by=owner_id,
    )
    try:
        async with s.begin_nested():
            s.add(row)
    except IntegrityError:
        return "conflict", f"{component.key} 刚被另一次批准占了，没有存", None
    return "applied", f"组件 {component.key}（{component.name}）存好了", row
