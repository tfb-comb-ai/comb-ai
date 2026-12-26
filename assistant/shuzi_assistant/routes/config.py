from __future__ import annotations

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy.exc import IntegrityError

from shuzi_assistant import config_store, memory_store, skill_store
from shuzi_assistant.auth import Principal, current_principal, require_admin
from shuzi_assistant.capabilities import BUILTIN_TOOLS
from shuzi_assistant.contracts import (
    PROMPT_TENANT_LIMIT,
    PROMPT_USER_LIMIT,
    CapabilityOut,
    CapabilityPut,
    ConfigAuditOut,
    ModelSettingOut,
    ModelSettingPut,
    PromptBuiltin,
    PromptPreview,
    PromptRollback,
    PromptSave,
    PromptState,
    TenantSettings,
    TenantSettingsPatch,
)
from shuzi_assistant.errors import AssistantError
from shuzi_assistant.models import MemoryVersionRow, PromptLayerRow
from shuzi_assistant.prompt import BUILTIN_PROMPT, BUILTIN_VERSION, build_system_prompt

router = APIRouter(prefix="/api/v1/assistant/config", tags=["assistant-config"])

_LIMITS = {"tenant": PROMPT_TENANT_LIMIT, "user": PROMPT_USER_LIMIT}


def _state(row: PromptLayerRow | None, scope: str) -> PromptState:
    return PromptState(
        version=row.version if row else 0,
        body=row.body if row else "",
        note=row.note if row else "",
        created_by=row.created_by if row else "",
        created_at=row.created_at if row else None,
        limit=_LIMITS[scope],
    )


def _check_size(body: str, scope: str) -> None:
    if len(body) > _LIMITS[scope]:
        raise AssistantError("INVALID_REQUEST", f"正文最多 {_LIMITS[scope]} 个字符", 422)


async def _save(
    request: Request, p: Principal, scope: str, body: str, note: str, **detail: int
) -> PromptState:
    async with request.app.state.db.session() as s:
        try:
            row = await config_store.save_prompt(s, p, scope, body, note)
            await config_store.audit(
                s,
                p,
                "prompt.rollback" if "from_version" in detail else "prompt.save",
                target=scope,
                detail={"scope": scope, "version": row.version, "note": note, **detail},
            )
        except IntegrityError as exc:
            raise AssistantError("CONFLICT", "有人同时在保存，请刷新后重试", 409) from exc
        return _state(row, scope)


@router.get("/prompts/tenant", response_model=PromptState)
async def get_tenant_prompt(
    request: Request, admin: Principal = Depends(require_admin)
) -> PromptState:
    async with request.app.state.db.session() as s:
        return _state(await config_store.current_prompt(s, admin.tenant_id, "tenant", ""), "tenant")


@router.put("/prompts/tenant", response_model=PromptState)
async def put_tenant_prompt(
    body: PromptSave, request: Request, admin: Principal = Depends(require_admin)
) -> PromptState:
    _check_size(body.body, "tenant")
    if not body.note.strip():
        raise AssistantError("INVALID_REQUEST", "请填写变更说明", 422)
    return await _save(request, admin, "tenant", body.body, body.note.strip())


@router.get("/prompts/tenant/versions", response_model=list[PromptState])
async def tenant_versions(
    request: Request, admin: Principal = Depends(require_admin)
) -> list[PromptState]:
    async with request.app.state.db.session() as s:
        return [_state(r, "tenant") for r in await config_store.prompt_versions(s, admin, "tenant")]


@router.post("/prompts/tenant/rollback", response_model=PromptState)
async def rollback_tenant_prompt(
    body: PromptRollback, request: Request, admin: Principal = Depends(require_admin)
) -> PromptState:
    async with request.app.state.db.session() as s:
        old = await config_store.prompt_version(s, admin, "tenant", body.version)
    if old is None:
        raise AssistantError("NOT_FOUND", "没有这一版", 404)
    return await _save(
        request, admin, "tenant", old.body, body.note.strip(), from_version=body.version
    )


@router.get("/prompts/builtin", response_model=PromptBuiltin)
async def builtin_prompt(admin: Principal = Depends(require_admin)) -> PromptBuiltin:
    return PromptBuiltin(version=BUILTIN_VERSION, text=BUILTIN_PROMPT)


@router.get("/prompts/preview", response_model=PromptPreview)
async def preview_prompt(
    request: Request, locale: str = "zh-CN", admin: Principal = Depends(require_admin)
) -> PromptPreview:
    """拼出内置层、租户层和运行时层（日期用今天，页面上下文为空）。个人层不在内：那是每个人自己的。"""
    async with request.app.state.db.session() as s:
        tenant = await config_store.current_prompt(s, admin.tenant_id, "tenant", "")
        catalog = await skill_store.tenant_catalog(s, admin.tenant_id)
        settings = request.app.state.settings
        tenant_cfg = await config_store.tenant_settings(
            s, admin.tenant_id, settings.max_tool_rounds
        )
    return PromptPreview(
        text=build_system_prompt(
            today=settings.today(),
            timezone=settings.timezone,
            locale=locale[:16],
            context=[],
            tenant_text=tenant.body if tenant else "",
            skills=[(row.name, version.description) for row, version in catalog],
            can_remember=tenant_cfg.memory_enabled,
            can_metrics=True,
            can_compare=True,
        )
    )


@router.get("/prompts/user", response_model=PromptState)
async def get_user_prompt(
    request: Request, principal: Principal = Depends(current_principal)
) -> PromptState:
    async with request.app.state.db.session() as s:
        general = await memory_store.general(s, principal.tenant_id, principal.actor_id)
    return _general_state(general[1] if general else None)


@router.put("/prompts/user", response_model=PromptState)
async def put_user_prompt(
    body: PromptSave, request: Request, principal: Principal = Depends(current_principal)
) -> PromptState:
    async with request.app.state.db.session() as s:
        try:
            _, version = await memory_store.save_general(
                s,
                principal.tenant_id,
                principal.actor_id,
                body=body.body,
                note=body.note.strip(),
                source={"via": "settings"},
                actor_id=principal.actor_id,
            )
        except memory_store.MemoryRejectedError as exc:
            raise AssistantError("INVALID_REQUEST", str(exc), 422) from exc
        return _general_state(version)


def _general_state(version: MemoryVersionRow | None) -> PromptState:
    return PromptState(
        version=version.version if version else 0,
        body=version.body if version else "",
        note=version.note if version else "",
        created_by=version.created_by if version else "",
        created_at=version.created_at if version else None,
        limit=PROMPT_USER_LIMIT,
    )


@router.get("/capabilities", response_model=list[CapabilityOut])
async def list_capabilities(
    request: Request, admin: Principal = Depends(require_admin)
) -> list[CapabilityOut]:
    async with request.app.state.db.session() as s:
        states = await config_store.capability_states(s, admin.tenant_id)
    return [
        CapabilityOut(kind="tool", key=key, risk=risk, enabled=states.get(key, True))
        for key, risk in BUILTIN_TOOLS.items()
    ]


@router.put("/capabilities/tool/{key}", response_model=CapabilityOut)
async def put_capability(
    key: str, body: CapabilityPut, request: Request, admin: Principal = Depends(require_admin)
) -> CapabilityOut:
    if key not in BUILTIN_TOOLS:
        raise AssistantError("NOT_FOUND", "没有这个工具", 404)
    async with request.app.state.db.session() as s:
        await config_store.set_capability(s, admin, key, body.enabled)
    return CapabilityOut(kind="tool", key=key, risk=BUILTIN_TOOLS[key], enabled=body.enabled)


@router.get("/settings", response_model=TenantSettings)
async def get_settings(
    request: Request, admin: Principal = Depends(require_admin)
) -> TenantSettings:
    default = request.app.state.settings.max_tool_rounds
    async with request.app.state.db.session() as s:
        return await config_store.tenant_settings(s, admin.tenant_id, default)


@router.put("/settings", response_model=TenantSettings)
async def put_settings(
    body: TenantSettingsPatch, request: Request, admin: Principal = Depends(require_admin)
) -> TenantSettings:
    default = request.app.state.settings.max_tool_rounds
    changes = {name: getattr(body, name) for name in body.model_fields_set}
    async with request.app.state.db.session() as s:
        return await config_store.put_settings(s, admin, changes, default)


@router.get("/audit", response_model=list[ConfigAuditOut])
async def config_audit(
    request: Request,
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    admin: Principal = Depends(require_admin),
) -> list[ConfigAuditOut]:
    async with request.app.state.db.session() as s:
        rows = await config_store.list_audit(s, admin.tenant_id, limit, offset)
    return [
        ConfigAuditOut(
            id=r.id, actor_id=r.actor_id, action=r.action, target=r.target, detail=r.detail, at=r.at
        )
        for r in rows
    ]


@router.get("/model-settings", response_model=list[ModelSettingOut])
async def list_model_settings(
    request: Request, admin: Principal = Depends(require_admin)
) -> list[ModelSettingOut]:
    async with request.app.state.db.session() as s:
        found = await config_store.model_instructions(s, admin.tenant_id)
    return [ModelSettingOut(model_id=k, instructions=v) for k, v in sorted(found.items())]


@router.put("/model-settings/{model_id}", response_model=ModelSettingOut)
async def put_model_setting(
    model_id: str,
    body: ModelSettingPut,
    request: Request,
    admin: Principal = Depends(require_admin),
) -> ModelSettingOut:
    if not model_id.isdigit() or len(model_id) > 32:
        raise AssistantError("INVALID_REQUEST", "模型 id 不合法", 422)
    async with request.app.state.db.session() as s:
        text = await config_store.put_model_instructions(s, admin, model_id, body.instructions)
    return ModelSettingOut(model_id=model_id, instructions=text)
