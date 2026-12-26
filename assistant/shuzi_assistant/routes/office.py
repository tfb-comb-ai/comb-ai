from __future__ import annotations

import hashlib
import uuid
from typing import Any

import anyio
from fastapi import Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from shuzi_assistant import memory_store, office_store, store
from shuzi_assistant.auth import Principal
from shuzi_assistant.contracts import (
    ArtifactDetail,
    OfficeLossy,
    OfficeReport,
    OfficeSavedAs,
)
from shuzi_assistant.errors import AssistantError
from shuzi_assistant.models import ArtifactRow
from shuzi_assistant.routes.artifacts import artifact_detail
from shuzi_assistant.routes.files import check_cap, conflict

AI_EDIT_PREFIX = "ai-"


def _no_session() -> AssistantError:
    return AssistantError("NOT_FOUND", "会话不存在", 404)


def _missing() -> AssistantError:
    return AssistantError("NOT_FOUND", "Office 文件不存在", 404)


def _busy() -> AssistantError:
    return AssistantError("SESSION_BUSY", "上一条回答还在生成，请稍后再试", 409)


def ai_edit_id(message_id: uuid.UUID, call_id: str) -> str:

    digest = hashlib.sha1(f"{message_id}:{call_id}".encode(), usedforsecurity=False)
    return f"{AI_EDIT_PREFIX}{digest.hexdigest()}"


async def _office_proposal(
    s: AsyncSession,
    principal: Principal,
    session_id: uuid.UUID,
    artifact_id: uuid.UUID,
    message_id: uuid.UUID,
    call_id: str,
) -> dict[str, Any]:

    try:
        _, part = await memory_store._proposal(
            s,
            principal.tenant_id,
            principal.actor_id,
            session_id,
            message_id,
            call_id,
            tool="office_propose",
        )
    except LookupError:
        raise AssistantError("NOT_FOUND", "提议不存在", 404) from None
    output = part.get("output")
    if not isinstance(output, dict) or str(output.get("artifact_id")) != str(artifact_id):
        raise AssistantError("NOT_FOUND", "提议不是改这份文件的", 404)
    return part


async def store_assistant_version(
    request: Request,
    principal: Principal,
    session_id: uuid.UUID,
    artifact_id: uuid.UUID,
    data: bytes,
    *,
    base_version: int,
    message_id: uuid.UUID,
    edit_id: str,
    lossy: list[OfficeLossy],
    report: OfficeReport,
    saved_as: OfficeSavedAs,
    note: str,
) -> ArtifactDetail:

    db = request.app.state.db
    async with db.session() as s:
        for version in await store.artifact_versions(s, artifact_id):
            if version.edit_id == edit_id and version.source == "assistant":
                return await artifact_detail(s, session_id, artifact_id)
        if not await store.try_acquire_busy(s, session_id):
            raise _busy()
    try:
        async with db.session() as s:
            file = await s.scalar(
                select(ArtifactRow).where(ArtifactRow.id == artifact_id).with_for_update()
            )
            if file is None:
                raise _missing()
            versions = {v.version: v for v in await store.artifact_versions(s, artifact_id)}
            latest = versions[max(versions)]
            if latest.version != base_version:
                raise conflict(latest.version)
            current = office_store.content_of(latest.content)
            if current is None:
                raise AssistantError("INVALID_CONTENT", "这份文件的版本记录坏了", 422)
            if not await office_store.has_blob(
                s, principal.tenant_id, artifact_id, office_store.digest(data)
            ):
                await check_cap(request, s, principal, file.space_id, len(data), current.name)
            sha = await office_store.put_blob(s, principal.tenant_id, artifact_id, data)
            content = current.model_copy(
                update={
                    "sha256": sha,
                    "size": len(data),
                    "lossy": lossy,
                    "report": report,
                    "saved_as": saved_as,
                    "from_attachment": None,
                }
            )
            await store.add_artifact_version(
                s,
                artifact_id,
                office_store.dump(content),
                source="assistant",
                message_id=message_id,
                note=note[:200],
                edit_id=edit_id,
                actor_id=principal.actor_id,
                actor_name=principal.display_name,
                present=[
                    p
                    for p in request.app.state.office_hub.snapshot(
                        principal.tenant_id, artifact_id, principal.actor_id
                    )
                    if p["kind"] != "assistant"
                ],
            )
            return await artifact_detail(s, session_id, artifact_id)
    finally:
        with anyio.CancelScope(shield=True):
            async with db.session() as s:
                await store.release_busy(s, session_id)
