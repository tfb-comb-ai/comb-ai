from __future__ import annotations

import uuid
from typing import Any

from fastapi import APIRouter, Depends, Request, Response

from shuzi_assistant import config_store, memory_store
from shuzi_assistant.auth import Principal, current_principal
from shuzi_assistant.contracts import (
    GeneralSave,
    MemoryApplied,
    MemoryApply,
    MemoryEnabledPut,
    MemoryList,
    MemoryNotice,
    MemoryOut,
    MemoryRollback,
    MemorySource,
    MemoryStaleBinding,
    MemoryVersionOut,
    WorkSave,
)
from shuzi_assistant.errors import AssistantError
from shuzi_assistant.models import MemoryRow, MemoryVersionRow

router = APIRouter(prefix="/api/v1/assistant/memories", tags=["assistant-memories"])
SETTINGS = {"via": "settings"}


def _missing() -> AssistantError:
    return AssistantError("NOT_FOUND", "记忆不存在", 404)


def source_of(version: MemoryVersionRow) -> MemorySource:
    return MemorySource(actor_id=version.created_by, **version.source)


def memory_out(memory: MemoryRow, version: MemoryVersionRow) -> MemoryOut:
    return MemoryOut(
        id=memory.id,
        kind=memory.kind,
        title=memory.title,
        description=memory.description,
        body=version.body,
        enabled=memory.enabled,
        version=memory.current_version,
        bindings=memory.bindings,
        use_count=memory.use_count,
        last_used_at=memory.last_used_at,
        updated_at=memory.updated_at,
        source=source_of(version),
    )


def version_out(version: MemoryVersionRow) -> MemoryVersionOut:
    return MemoryVersionOut(
        version=version.version,
        title=version.title,
        description=version.description,
        body=version.body,
        note=version.note,
        source=source_of(version),
        created_by=version.created_by,
        created_at=version.created_at,
    )


def _rejected(exc: memory_store.MemoryRejectedError) -> AssistantError:
    return AssistantError("INVALID_REQUEST", str(exc), 422)


async def stale_bindings(
    request: Request, viewer: Principal, memories: list[MemoryRow]
) -> dict[tuple[str, str, str], str]:

    by_space: dict[str, set[tuple[str, str]]] = {}
    for memory in memories:
        for b in memory.bindings:
            by_space.setdefault(str(b["space_id"]), set()).add((str(b["kind"]), str(b["code"])))
    out: dict[tuple[str, str, str], str] = {}
    for space_id, objects in by_space.items():
        found = await request.app.state.platform.objects_status(viewer, space_id, sorted(objects))
        out.update(
            {(space_id, k, c): st for (k, c), st in found.items() if st in ("retired", "missing")}
        )
    return out


def _with_stale(out: MemoryOut, stale: dict[tuple[str, str, str], str]) -> MemoryOut:
    out.stale_bindings = [
        MemoryStaleBinding(**b.model_dump(), status=stale[key])
        for b in out.bindings
        if (key := (b.space_id, b.kind, b.code)) in stale
    ]
    return out


async def memory_list(
    request: Request, tenant_id: str, owner_id: str, viewer: Principal
) -> MemoryList:
    async with request.app.state.db.session() as s:
        general = await memory_store.general(s, tenant_id, owner_id)
        work = await memory_store.list_work(s, tenant_id, owner_id)
        settings = await config_store.tenant_settings(
            s, tenant_id, request.app.state.settings.max_tool_rounds
        )
        pending = await memory_store.notice(s, tenant_id, owner_id)
    stale = await stale_bindings(request, viewer, [pair[0] for pair in work])
    return MemoryList(
        general=memory_out(*general) if general else None,
        work=[_with_stale(memory_out(*pair), stale) for pair in work],
        enabled=settings.memory_enabled,
        notice=MemoryNotice(admin_id=pending.admin_id, at=pending.at) if pending else None,
    )


@router.get("", response_model=MemoryList)
async def list_memories(
    request: Request, principal: Principal = Depends(current_principal)
) -> MemoryList:
    return await memory_list(request, principal.tenant_id, principal.actor_id, principal)


@router.post("/notice/dismiss", status_code=204)
async def dismiss_notice(
    request: Request, principal: Principal = Depends(current_principal)
) -> Response:
    """看过“管理员修改了你的记忆”的提示了。"""
    async with request.app.state.db.session() as s:
        await memory_store.dismiss_notice(s, principal.tenant_id, principal.actor_id)
    return Response(status_code=204)


async def save_general(
    request: Request,
    tenant_id: str,
    owner_id: str,
    body: GeneralSave,
    *,
    actor_id: str,
    source: dict[str, Any],
) -> MemoryOut:
    async with request.app.state.db.session() as s:
        try:
            pair = await memory_store.save_general(
                s,
                tenant_id,
                owner_id,
                body=body.body,
                note=body.note.strip(),
                source=source,
                actor_id=actor_id,
            )
        except memory_store.MemoryRejectedError as exc:
            raise _rejected(exc) from exc
        if source.get("via") == "admin":
            await memory_store.notify(s, tenant_id, owner_id, actor_id)
        return memory_out(*pair)


@router.put("/general", response_model=MemoryOut)
async def put_general(
    body: GeneralSave, request: Request, principal: Principal = Depends(current_principal)
) -> MemoryOut:
    return await save_general(
        request,
        principal.tenant_id,
        principal.actor_id,
        body,
        actor_id=principal.actor_id,
        source=SETTINGS,
    )


async def save_work(
    request: Request,
    tenant_id: str,
    owner_id: str,
    body: WorkSave,
    memory_id: uuid.UUID | None,
    *,
    actor_id: str,
    source: dict[str, Any],
) -> MemoryOut:
    async with request.app.state.db.session() as s:
        try:
            pair = await memory_store.save_work(
                s,
                tenant_id,
                owner_id,
                memory_id=memory_id,
                title=body.title,
                description=body.description,
                body=body.body,
                bindings=[b.model_dump() for b in body.bindings],
                note=body.note.strip(),
                source=source,
                actor_id=actor_id,
            )
        except memory_store.MemoryRejectedError as exc:
            raise _rejected(exc) from exc
        except memory_store.MemoryConflictError as exc:
            raise AssistantError(
                "CONFLICT", f"已经有一份叫「{body.title.strip()}」的工作说明", 409
            ) from exc
        except LookupError as exc:
            raise _missing() from exc
        if source.get("via") == "admin":
            await memory_store.notify(s, tenant_id, owner_id, actor_id)
        return memory_out(*pair)


@router.post("", response_model=MemoryOut, status_code=201)
async def create_work(
    body: WorkSave, request: Request, principal: Principal = Depends(current_principal)
) -> MemoryOut:
    return await save_work(
        request,
        principal.tenant_id,
        principal.actor_id,
        body,
        None,
        actor_id=principal.actor_id,
        source=SETTINGS,
    )


@router.put("/{memory_id}", response_model=MemoryOut)
async def update_work(
    memory_id: uuid.UUID,
    body: WorkSave,
    request: Request,
    principal: Principal = Depends(current_principal),
) -> MemoryOut:
    return await save_work(
        request,
        principal.tenant_id,
        principal.actor_id,
        body,
        memory_id,
        actor_id=principal.actor_id,
        source=SETTINGS,
    )


@router.put("/{memory_id}/enabled", response_model=MemoryOut)
async def put_enabled(
    memory_id: uuid.UUID,
    body: MemoryEnabledPut,
    request: Request,
    principal: Principal = Depends(current_principal),
) -> MemoryOut:
    async with request.app.state.db.session() as s:
        try:
            pair = await memory_store.set_enabled(
                s,
                principal.tenant_id,
                principal.actor_id,
                memory_id,
                body.enabled,
                actor_id=principal.actor_id,
            )
        except LookupError as exc:
            raise _missing() from exc
        return memory_out(*pair)


@router.delete("/{memory_id}", status_code=204)
async def delete_memory(
    memory_id: uuid.UUID, request: Request, principal: Principal = Depends(current_principal)
) -> Response:
    async with request.app.state.db.session() as s:
        if not await memory_store.delete(
            s, principal.tenant_id, principal.actor_id, memory_id, actor_id=principal.actor_id
        ):
            raise _missing()
    return Response(status_code=204)


@router.get("/{memory_id}/versions", response_model=list[MemoryVersionOut])
async def list_versions(
    memory_id: uuid.UUID, request: Request, principal: Principal = Depends(current_principal)
) -> list[MemoryVersionOut]:
    async with request.app.state.db.session() as s:
        pair = await memory_store.get(s, principal.tenant_id, principal.actor_id, memory_id)
        if pair is None:
            raise _missing()
        return [version_out(v) for v in await memory_store.versions(s, pair[0])]


@router.post("/{memory_id}/rollback", response_model=MemoryOut)
async def rollback(
    memory_id: uuid.UUID,
    body: MemoryRollback,
    request: Request,
    principal: Principal = Depends(current_principal),
) -> MemoryOut:
    async with request.app.state.db.session() as s:
        try:
            pair = await memory_store.rollback(
                s,
                principal.tenant_id,
                principal.actor_id,
                memory_id,
                body.version,
                actor_id=principal.actor_id,
                source={"via": "rollback"},
            )
        except memory_store.MemoryRejectedError as exc:
            raise _rejected(exc) from exc
        except LookupError as exc:
            raise _missing() from exc
        return memory_out(*pair)


@router.post("/apply", response_model=MemoryApplied)
async def apply_proposal(
    body: MemoryApply, request: Request, principal: Principal = Depends(current_principal)
) -> MemoryApplied:
    """用户在对话里批准了一次 `propose_memory`。写什么按库里存的那次提议定，浏览器只传是哪一次。"""
    async with request.app.state.db.session() as s:
        settings = await config_store.tenant_settings(
            s, principal.tenant_id, request.app.state.settings.max_tool_rounds
        )
        if not settings.memory_enabled:
            raise AssistantError("MEMORY_DISABLED", "管理员关掉了个人记忆，提议不能写入", 422)
        try:
            status, message, pair = await memory_store.apply_proposal(
                s,
                principal.tenant_id,
                principal.actor_id,
                session_id=body.session_id,
                message_id=body.message_id,
                call_id=body.call_id,
                body=body.body,
                actor_id=principal.actor_id,
            )
        except memory_store.MemoryRejectedError as exc:
            raise _rejected(exc) from exc
        except LookupError as exc:
            raise AssistantError("NOT_FOUND", "提议不存在", 404) from exc
        return MemoryApplied(
            status=status,
            message=message,
            memory=memory_out(*pair) if pair else None,
        )
