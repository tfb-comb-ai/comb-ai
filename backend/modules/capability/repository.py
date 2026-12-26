from __future__ import annotations

import json
import uuid
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from contracts.capability import (
    Capability,
    CapabilityDraft,
    CapabilitySummary,
    CapabilityVersion,
    ProviderKind,
    ProviderSource,
    ToolSpec,
    VersionDiff,
)
from contracts.errors import ErrorCode, InvalidRequestError, NotFoundError
from core.crypto import get_cipher
from db.models import CapabilityProvider, CapabilityVersionRow

MASK = "••••"


def _dump_tools(tools: list[ToolSpec]) -> list[dict[str, Any]]:

    return [item.model_dump(mode="json") for item in tools]


def _load_tools(raw: Any) -> list[ToolSpec]:
    if not isinstance(raw, list):
        return []
    out: list[ToolSpec] = []
    for item in raw:
        if isinstance(item, dict):
            try:
                out.append(ToolSpec.model_validate(item))
            except Exception:  # noqa: BLE001
                continue
    return out


def _summary(row: CapabilityProvider, tool_count: int) -> CapabilitySummary:
    return CapabilitySummary(
        id=row.id,
        kind=row.kind,
        label=row.label,
        description=row.description,
        icon=row.icon,
        enabled=row.enabled,
        latest_version=row.latest_version,
        tool_count=tool_count,
        updated_at=row.updated_at,
        updated_by=row.updated_by,
    )


def _counts(session: Session, provider_ids: list[str]) -> dict[str, int]:

    if not provider_ids:
        return {}
    rows = session.execute(
        select(
            CapabilityVersionRow.provider_id,
            CapabilityVersionRow.version,
            CapabilityVersionRow.tools,
        ).where(CapabilityVersionRow.provider_id.in_(provider_ids))
    ).all()
    latest: dict[str, tuple[int, int]] = {}
    for provider_id, version, tools in rows:
        count = len(tools) if isinstance(tools, list) else 0
        if provider_id not in latest or version > latest[provider_id][0]:
            latest[provider_id] = (version, count)
    return {key: value[1] for key, value in latest.items()}


def listing(session: Session) -> list[CapabilitySummary]:
    rows = list(session.scalars(select(CapabilityProvider).order_by(CapabilityProvider.label)))
    counts = _counts(session, [row.id for row in rows])
    return [_summary(row, counts.get(row.id, 0)) for row in rows]


def _row(session: Session, provider_id: str) -> CapabilityProvider:
    row = session.get(CapabilityProvider, provider_id)
    if row is None:
        raise NotFoundError(
            f"没有这个能力（{provider_id}）。它可能已经被删了。",
            code=ErrorCode.INVALID_CONFIG,
        )
    return row


def get(session: Session, provider_id: str, *, version: int = 0) -> Capability:
    row = _row(session, provider_id)
    tools = tools_at(session, provider_id, version or row.latest_version)
    return Capability(
        **_summary(row, len(tools)).model_dump(),
        source=ProviderSource.model_validate(row.source or {}),
        credentials={key: MASK for key in _decode(row.credentials)},
        timeout_seconds=row.timeout_seconds,
        memory_mb=row.memory_mb,
        tools=tools,
    )


def tools_at(session: Session, provider_id: str, version: int) -> list[ToolSpec]:
    _row(session, provider_id)
    row = session.get(CapabilityVersionRow, {"provider_id": provider_id, "version": version})
    if row is None:
        return []
    return _load_tools(row.tools)


def require_tool(session: Session, provider_id: str, version: int, tool_name: str) -> ToolSpec:

    tools = tools_at(session, provider_id, version)
    if not tools:
        raise InvalidRequestError(
            f"能力「{provider_id}」没有第 {version} 版了。这一版可能被删了——把这个节点重新配一遍。",
            code=ErrorCode.INVALID_CONFIG,
        )
    for tool in tools:
        if tool.name == tool_name:
            return tool
    raise InvalidRequestError(
        f"能力「{provider_id}」的第 {version} 版里没有工具「{tool_name}」。"
        f"这一版有：{'、'.join(item.name for item in tools[:20])}",
        code=ErrorCode.INVALID_CONFIG,
    )


def revisions(session: Session, provider_id: str) -> list[CapabilityVersion]:
    rows = session.scalars(
        select(CapabilityVersionRow)
        .where(CapabilityVersionRow.provider_id == provider_id)
        .order_by(CapabilityVersionRow.version.desc())
    ).all()
    return [
        CapabilityVersion(
            provider_id=row.provider_id,
            version=row.version,
            tools=_load_tools(row.tools),
            note=row.note,
            created_at=row.created_at,
            created_by=row.created_by,
        )
        for row in rows
    ]


def _encode(credentials: dict[str, str]) -> str:

    if not credentials:
        return ""
    return get_cipher().encrypt(json.dumps(credentials, ensure_ascii=False))


def _decode(blob: str) -> dict[str, str]:

    if not blob:
        return {}
    try:
        parsed = json.loads(get_cipher().decrypt(blob))
    except Exception:  # noqa: BLE001
        return {}
    if not isinstance(parsed, dict):
        return {}
    return {str(key): str(value) for key, value in parsed.items()}


def plain_credentials(session: Session, provider_id: str) -> dict[str, str]:

    return _decode(_row(session, provider_id).credentials)


def create(session: Session, draft: CapabilityDraft, *, actor: str = "") -> str:
    draft.check()
    provider_id = f"cap_{uuid.uuid4().hex[:12]}"
    session.add(
        CapabilityProvider(
            id=provider_id,
            kind=draft.kind,
            label=draft.label,
            description=draft.description,
            icon=draft.icon,
            enabled=draft.enabled,
            source=draft.source.model_dump(mode="json"),
            credentials=_encode(draft.credentials),
            latest_version=0,
            timeout_seconds=draft.timeout_seconds,
            memory_mb=draft.memory_mb,
            updated_at=datetime.now(timezone.utc),
            updated_by=actor,
        )
    )
    session.flush()
    return provider_id


def update(session: Session, provider_id: str, draft: CapabilityDraft, *, actor: str = "") -> None:
    draft.check()
    row = _row(session, provider_id)
    if row.kind != draft.kind:
        raise InvalidRequestError(
            "不能改一个能力的类型。删掉重建——类型变了，它的每一版快照都不再适用。",
            code=ErrorCode.INVALID_CONFIG,
        )
    row.label = draft.label
    row.description = draft.description
    row.icon = draft.icon
    row.enabled = draft.enabled
    row.source = draft.source.model_dump(mode="json")
    row.timeout_seconds = draft.timeout_seconds
    row.memory_mb = draft.memory_mb

    existing = _decode(row.credentials)
    row.credentials = _encode(
        {
            key: (existing.get(key, "") if value == MASK else value)
            for key, value in draft.credentials.items()
        }
    )
    row.updated_at = datetime.now(timezone.utc)
    row.updated_by = actor
    session.flush()


def remove(session: Session, provider_id: str) -> None:
    session.delete(_row(session, provider_id))
    session.flush()


def diff_tools(before: list[ToolSpec], after: list[ToolSpec]) -> VersionDiff:

    old = {item.name: item for item in before}
    new = {item.name: item for item in after}
    changed = [
        name
        for name in old.keys() & new.keys()
        if old[name].model_dump(mode="json") != new[name].model_dump(mode="json")
    ]
    return VersionDiff(
        added=sorted(new.keys() - old.keys()),
        removed=sorted(old.keys() - new.keys()),
        changed=sorted(changed),
    )


def save_version(
    session: Session,
    provider_id: str,
    tools: list[ToolSpec],
    *,
    note: str = "",
    actor: str = "",
) -> tuple[int, bool, VersionDiff]:

    row = _row(session, provider_id)
    previous = tools_at(session, provider_id, row.latest_version) if row.latest_version else []
    diff = diff_tools(previous, tools)
    if row.latest_version and diff.empty:
        return row.latest_version, False, diff

    version = row.latest_version + 1
    session.add(
        CapabilityVersionRow(
            provider_id=provider_id,
            version=version,
            tools=_dump_tools(tools),
            note=note,
            created_at=datetime.now(timezone.utc),
            created_by=actor,
        )
    )
    row.latest_version = version
    row.updated_at = datetime.now(timezone.utc)
    row.updated_by = actor
    session.flush()
    return version, True, diff


def kind_of(session: Session, provider_id: str) -> ProviderKind:
    return _row(session, provider_id).kind  # type: ignore[return-value]


__all__ = [
    "MASK",
    "create",
    "diff_tools",
    "get",
    "kind_of",
    "listing",
    "plain_credentials",
    "remove",
    "require_tool",
    "revisions",
    "save_version",
    "tools_at",
    "update",
]
