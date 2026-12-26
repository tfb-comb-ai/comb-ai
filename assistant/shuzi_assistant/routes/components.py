from __future__ import annotations

from fastapi import APIRouter, Depends, Request

from shuzi_assistant import component_store, config_store
from shuzi_assistant.auth import Principal, current_principal
from shuzi_assistant.contracts import (
    ComponentApplied,
    ComponentApply,
    ComponentOut,
    ComponentPreview,
)
from shuzi_assistant.errors import AssistantError
from shuzi_assistant.models import PageComponentRow
from shuzi_assistant.page_kit.custom import preview_page, validate_shape

router = APIRouter(prefix="/api/v1/assistant/components", tags=["assistant-components"])


def _missing() -> AssistantError:
    return AssistantError("NOT_FOUND", "提议不存在", 404)


def component_out(row: PageComponentRow) -> ComponentOut:
    return ComponentOut(
        id=row.id,
        key=f"{row.code}@{row.version}",
        code=row.code,
        version=row.version,
        name=row.name,
        description=row.description,
        scope=row.scope,
        enabled=row.enabled,
        created_at=row.created_at,
    )


async def _sources(request: Request, s, tenant_id: str) -> list[str]:  # type: ignore[no-untyped-def]
    settings = await config_store.tenant_settings(
        s, tenant_id, request.app.state.settings.max_tool_rounds
    )
    return settings.page_sources


@router.post("/apply", response_model=ComponentApplied)
async def apply_proposal(
    body: ComponentApply, request: Request, principal: Principal = Depends(current_principal)
) -> ComponentApplied:
    """用户在对话里批准了一次 `propose_component`：按库里存的那次入参存一版。"""
    async with request.app.state.db.session() as s:
        try:
            status, message, row = await component_store.apply_proposal(
                s,
                principal.tenant_id,
                principal.actor_id,
                session_id=body.session_id,
                message_id=body.message_id,
                call_id=body.call_id,
                sources=await _sources(request, s, principal.tenant_id),
            )
        except LookupError as exc:
            raise _missing() from exc
        return ComponentApplied(
            status=status,
            message=message,
            component=component_out(row) if row else None,
        )


@router.post("/preview", response_model=ComponentPreview)
async def preview(
    body: ComponentApply, request: Request, principal: Principal = Depends(current_principal)
) -> ComponentPreview:
    """卡片上的预览页：用提议里的例子和定义拼成整页，不写任何东西；浏览器拿它在页面沙箱里真画一遍。"""
    async with request.app.state.db.session() as s:
        try:
            draft = await component_store.proposal(
                s,
                principal.tenant_id,
                principal.actor_id,
                session_id=body.session_id,
                message_id=body.message_id,
                call_id=body.call_id,
            )
        except LookupError as exc:
            raise _missing() from exc
        except ValueError as exc:
            return ComponentPreview(key="", html="", problems=[str(exc)])
        sources = await _sources(request, s, principal.tenant_id)
    try:
        component = validate_shape(draft, sources=sources)
    except ValueError as exc:
        return ComponentPreview(key=draft.key, html="", problems=[str(exc)])
    return ComponentPreview(key=component.key, html=preview_page(component), problems=[])
