from __future__ import annotations

from typing import Any

from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from shuzi_assistant import memory_store
from shuzi_assistant.auth import Principal
from shuzi_assistant.contracts import TenantSettings
from shuzi_assistant.models import (
    CapabilityRow,
    ConfigAuditRow,
    MemoryVersionRow,
    ModelSettingRow,
    PromptLayerRow,
    SettingRow,
)
from shuzi_assistant.page_kit import DEFAULT_SOURCES


def _owner(p: Principal, scope: str) -> str:
    return "" if scope == "tenant" else p.actor_id


async def audit(
    s: AsyncSession,
    p: Principal,
    action: str,
    target: str = "",
    detail: dict[str, Any] | None = None,
) -> None:

    await audit_as(s, p.tenant_id, p.actor_id, action, target, detail)


async def audit_as(
    s: AsyncSession,
    tenant_id: str,
    actor_id: str,
    action: str,
    target: str = "",
    detail: dict[str, Any] | None = None,
) -> None:

    s.add(
        ConfigAuditRow(
            tenant_id=tenant_id,
            actor_id=actor_id,
            action=action,
            target=target,
            detail=detail or {},
        )
    )
    await s.flush()


async def current_prompt(
    s: AsyncSession, tenant_id: str, scope: str, owner_id: str
) -> PromptLayerRow | None:
    return await s.scalar(
        select(PromptLayerRow)
        .where(
            PromptLayerRow.tenant_id == tenant_id,
            PromptLayerRow.scope == scope,
            PromptLayerRow.owner_id == owner_id,
        )
        .order_by(PromptLayerRow.version.desc())
        .limit(1)
    )


async def prompt_versions(s: AsyncSession, p: Principal, scope: str) -> list[PromptLayerRow]:
    rows = await s.scalars(
        select(PromptLayerRow)
        .where(
            PromptLayerRow.tenant_id == p.tenant_id,
            PromptLayerRow.scope == scope,
            PromptLayerRow.owner_id == _owner(p, scope),
        )
        .order_by(PromptLayerRow.version.desc())
    )
    return list(rows.all())


async def save_prompt(
    s: AsyncSession, p: Principal, scope: str, body: str, note: str
) -> PromptLayerRow:

    owner = _owner(p, scope)
    latest = await s.scalar(
        select(func.max(PromptLayerRow.version)).where(
            PromptLayerRow.tenant_id == p.tenant_id,
            PromptLayerRow.scope == scope,
            PromptLayerRow.owner_id == owner,
        )
    )
    row = PromptLayerRow(
        tenant_id=p.tenant_id,
        scope=scope,
        owner_id=owner,
        version=(latest or 0) + 1,
        body=body,
        note=note,
        created_by=p.actor_id,
    )
    s.add(row)
    await s.flush()
    return row


async def prompt_version(
    s: AsyncSession, p: Principal, scope: str, version: int
) -> PromptLayerRow | None:
    return await s.scalar(
        select(PromptLayerRow).where(
            PromptLayerRow.tenant_id == p.tenant_id,
            PromptLayerRow.scope == scope,
            PromptLayerRow.owner_id == _owner(p, scope),
            PromptLayerRow.version == version,
        )
    )


async def layers_for(
    s: AsyncSession, p: Principal
) -> tuple[PromptLayerRow | None, MemoryVersionRow | None]:

    general = await memory_store.general(s, p.tenant_id, p.actor_id)
    return await current_prompt(s, p.tenant_id, "tenant", ""), general[1] if general else None


async def capability_states(s: AsyncSession, tenant_id: str) -> dict[str, bool]:
    rows = await s.scalars(
        select(CapabilityRow).where(
            CapabilityRow.tenant_id == tenant_id, CapabilityRow.kind == "tool"
        )
    )
    return {r.key: r.enabled for r in rows}


async def disabled_tools(s: AsyncSession, tenant_id: str) -> set[str]:
    return {key for key, enabled in (await capability_states(s, tenant_id)).items() if not enabled}


async def set_capability(
    s: AsyncSession, p: Principal, key: str, enabled: bool
) -> tuple[bool, bool]:

    row = await s.get(CapabilityRow, (p.tenant_id, "tool", key))
    old = row.enabled if row else True
    if old == enabled:
        return old, enabled
    if row is None:
        s.add(
            CapabilityRow(
                tenant_id=p.tenant_id, kind="tool", key=key, enabled=enabled, updated_by=p.actor_id
            )
        )
    else:
        row.enabled, row.updated_by = enabled, p.actor_id
    await s.flush()
    await audit(
        s,
        p,
        "capability.update",
        target=f"tool:{key}",
        detail={"enabled": {"old": old, "new": enabled}},
    )
    return old, enabled


_ROUNDS, _RETENTION, _HOLD = "max_tool_rounds", "retention_days", "compliance_hold"
_AUTO_APPLY, _MEMORY = "auto_apply", "memory_enabled"
_PAGE_SOURCES = "page_sources"


async def tenant_settings(s: AsyncSession, tenant_id: str, default_rounds: int) -> TenantSettings:
    rows = await s.scalars(select(SettingRow).where(SettingRow.tenant_id == tenant_id))
    values = {r.key: r.value for r in rows}
    return TenantSettings(
        max_tool_rounds=int(values.get(_ROUNDS, default_rounds)),
        retention_days=values.get(_RETENTION),
        compliance_hold=bool(values.get(_HOLD, False)),
        auto_apply=bool(values.get(_AUTO_APPLY, True)),
        memory_enabled=bool(values.get(_MEMORY, True)),
        page_sources=list(values.get(_PAGE_SOURCES, DEFAULT_SOURCES)),
    )


async def put_settings(
    s: AsyncSession, p: Principal, changes: dict[str, Any], default_rounds: int
) -> TenantSettings:

    before = await tenant_settings(s, p.tenant_id, default_rounds)
    detail: dict[str, Any] = {}
    for key, new in changes.items():
        old = getattr(before, key)
        if old == new:
            continue
        detail[key] = {"old": old, "new": new}
        if new is None:
            await s.execute(
                delete(SettingRow).where(SettingRow.tenant_id == p.tenant_id, SettingRow.key == key)
            )
            continue
        row = await s.get(SettingRow, (p.tenant_id, key))
        if row is None:
            s.add(SettingRow(tenant_id=p.tenant_id, key=key, value=new, updated_by=p.actor_id))
        else:
            row.value, row.updated_by = new, p.actor_id
    await s.flush()
    if detail:
        await audit(s, p, "settings.update", target="", detail=detail)
    return await tenant_settings(s, p.tenant_id, default_rounds)


async def list_audit(
    s: AsyncSession, tenant_id: str, limit: int, offset: int
) -> list[ConfigAuditRow]:
    rows = await s.scalars(
        select(ConfigAuditRow)
        .where(ConfigAuditRow.tenant_id == tenant_id)
        .order_by(ConfigAuditRow.at.desc(), ConfigAuditRow.id)
        .limit(limit)
        .offset(offset)
    )
    return list(rows.all())


async def model_instructions(s: AsyncSession, tenant_id: str) -> dict[str, str]:
    rows = await s.scalars(select(ModelSettingRow).where(ModelSettingRow.tenant_id == tenant_id))
    return {r.model_id: r.instructions for r in rows}


async def put_model_instructions(
    s: AsyncSession, p: Principal, model_id: str, instructions: str
) -> str:

    text = instructions.strip()
    row = await s.get(ModelSettingRow, (p.tenant_id, model_id))
    if not text:
        if row is not None:
            await s.delete(row)
    elif row is None:
        s.add(
            ModelSettingRow(
                tenant_id=p.tenant_id, model_id=model_id, instructions=text, updated_by=p.actor_id
            )
        )
    else:
        row.instructions, row.updated_by = text, p.actor_id
    await s.flush()
    await audit(s, p, "model_setting.update", target=model_id, detail={"length": len(text)})
    return text
