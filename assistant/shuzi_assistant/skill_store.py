from __future__ import annotations

import uuid
from functools import cache

from sqlalchemy import and_, delete, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from shuzi_assistant import config_store, craft_catalog
from shuzi_assistant.auth import Principal
from shuzi_assistant.models import SkillRow, SkillVersionRow
from shuzi_assistant.skills import ParsedSkill, parse_skill_md

LIMITS = {"tenant": 50, "user": 10}
CATALOG_LIMIT = 20

Pair = tuple[SkillRow, SkillVersionRow]


class SkillConflictError(Exception): ...


def _owner(p: Principal, scope: str) -> str:
    return "" if scope == "tenant" else p.actor_id


async def _current(s: AsyncSession, skill: SkillRow) -> SkillVersionRow:
    row = await s.get(SkillVersionRow, (skill.id, skill.current_version))
    assert row is not None
    return row


async def list_skills(s: AsyncSession, p: Principal, scope: str) -> list[Pair]:
    rows = await s.scalars(
        select(SkillRow)
        .where(
            SkillRow.tenant_id == p.tenant_id,
            SkillRow.scope == scope,
            SkillRow.owner_id == _owner(p, scope),
        )
        .order_by(SkillRow.name)
    )
    return [(r, await _current(s, r)) for r in rows]


async def get_skill(s: AsyncSession, p: Principal, skill_id: uuid.UUID) -> Pair | None:

    row = await s.scalar(
        select(SkillRow).where(SkillRow.id == skill_id, SkillRow.tenant_id == p.tenant_id)
    )
    if row is None or (row.scope == "user" and row.owner_id != p.actor_id):
        return None
    return row, await _current(s, row)


async def create_skill(
    s: AsyncSession, p: Principal, scope: str, parsed: ParsedSkill, note: str, kind: str = "skill"
) -> Pair:
    owner = _owner(p, scope)
    count = await s.scalar(
        select(func.count()).where(
            SkillRow.tenant_id == p.tenant_id, SkillRow.scope == scope, SkillRow.owner_id == owner
        )
    )
    if (count or 0) >= LIMITS[scope]:
        label = "租户技能" if scope == "tenant" else "个人技能"
        raise SkillConflictError(f"{label}最多 {LIMITS[scope]} 个")

    same_layer = and_(SkillRow.scope == scope, SkillRow.owner_id == owner)
    clash = same_layer if scope == "tenant" else or_(same_layer, SkillRow.scope == "tenant")
    taken = await s.scalar(
        select(func.count()).where(
            SkillRow.tenant_id == p.tenant_id, SkillRow.name == parsed.name, clash
        )
    )
    if taken:
        raise SkillConflictError(f"已经有叫 {parsed.name} 的技能")
    row = SkillRow(
        tenant_id=p.tenant_id,
        scope=scope,
        owner_id=owner,
        name=parsed.name,
        kind=kind,
        enabled=False,
    )
    s.add(row)
    await s.flush()
    version = SkillVersionRow(
        skill_id=row.id,
        version=1,
        description=parsed.description,
        body=parsed.body,
        note=note,
        created_by=p.actor_id,
    )
    s.add(version)
    await s.flush()
    await config_store.audit(
        s, p, "skill.create", target=f"{scope}:{row.name}", detail={"version": 1, "note": note}
    )
    return row, version


async def add_version(
    s: AsyncSession,
    p: Principal,
    row: SkillRow,
    parsed: ParsedSkill,
    note: str,
    *,
    action: str = "skill.update",
    detail: dict[str, object] | None = None,
) -> SkillVersionRow:
    version = SkillVersionRow(
        skill_id=row.id,
        version=row.current_version + 1,
        description=parsed.description,
        body=parsed.body,
        note=note,
        created_by=p.actor_id,
    )
    s.add(version)
    row.current_version = version.version
    await s.flush()
    await config_store.audit(
        s,
        p,
        action,
        target=f"{row.scope}:{row.name}",
        detail={"version": version.version, "note": note, **(detail or {})},
    )
    return version


async def version_of(s: AsyncSession, row: SkillRow, version: int) -> SkillVersionRow | None:
    return await s.get(SkillVersionRow, (row.id, version))


async def versions(s: AsyncSession, row: SkillRow) -> list[SkillVersionRow]:
    found = await s.scalars(
        select(SkillVersionRow)
        .where(SkillVersionRow.skill_id == row.id)
        .order_by(SkillVersionRow.version.desc())
    )
    return list(found.all())


async def set_enabled(s: AsyncSession, p: Principal, row: SkillRow, enabled: bool) -> None:
    if row.enabled == enabled:
        return
    row.enabled = enabled
    await s.flush()
    await config_store.audit(
        s, p, "skill.enable" if enabled else "skill.disable", target=f"{row.scope}:{row.name}"
    )


async def delete_skill(s: AsyncSession, p: Principal, row: SkillRow) -> None:
    await s.execute(delete(SkillRow).where(SkillRow.id == row.id))
    await config_store.audit(s, p, "skill.delete", target=f"{row.scope}:{row.name}")


async def _enabled_rows(s: AsyncSession, p: Principal, kinds: tuple[str, ...]) -> list[SkillRow]:

    tenant = await s.scalars(
        select(SkillRow)
        .where(
            SkillRow.tenant_id == p.tenant_id,
            SkillRow.scope == "tenant",
            SkillRow.enabled,
            SkillRow.kind.in_(kinds),
        )
        .order_by(SkillRow.name)
    )
    mine = await s.scalars(
        select(SkillRow)
        .where(
            SkillRow.tenant_id == p.tenant_id,
            SkillRow.scope == "user",
            SkillRow.owner_id == p.actor_id,
            SkillRow.enabled,
            SkillRow.kind.in_(kinds),
        )
        .order_by(SkillRow.name)
    )
    rows = list(tenant.all())
    names = {r.name for r in rows}
    return rows + [r for r in mine if r.name not in names]


async def enabled_catalog(s: AsyncSession, p: Principal) -> list[Pair]:

    rows = await _enabled_rows(s, p, ("skill",))
    return [(r, await _current(s, r)) for r in rows[:CATALOG_LIMIT]]


async def menu(s: AsyncSession, p: Principal) -> list[Pair]:

    skills = await enabled_catalog(s, p)
    templates = await _enabled_rows(s, p, ("template",))
    return skills + [(r, await _current(s, r)) for r in templates]


async def tenant_catalog(s: AsyncSession, tenant_id: str) -> list[Pair]:

    rows = await s.scalars(
        select(SkillRow)
        .where(
            SkillRow.tenant_id == tenant_id,
            SkillRow.scope == "tenant",
            SkillRow.enabled,
            SkillRow.kind == "skill",
        )
        .order_by(SkillRow.name)
        .limit(CATALOG_LIMIT)
    )
    return [(r, await _current(s, r)) for r in rows]


async def builtin_catalog(s: AsyncSession, p: Principal) -> list[ParsedSkill]:

    taken = set(
        await s.scalars(
            select(SkillRow.name).where(
                SkillRow.tenant_id == p.tenant_id,
                or_(
                    SkillRow.scope == "tenant",
                    and_(SkillRow.scope == "user", SkillRow.owner_id == p.actor_id),
                ),
            )
        )
    )
    return [k for k in [*craft_catalog.skills(), deck_skill()] if k.name not in taken]


@cache
def deck_skill() -> ParsedSkill:

    return parse_skill_md((craft_catalog.DATA / "skills" / "deck" / "SKILL.md").read_text())
