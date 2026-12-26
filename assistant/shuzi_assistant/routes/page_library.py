from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, Request, Response

from shuzi_assistant import page_template_store
from shuzi_assistant.auth import Principal, current_principal
from shuzi_assistant.contracts import (
    PageGallery,
    PageGalleryExample,
    PageGalleryTemplate,
    PageTemplateCreate,
    PageTemplateOut,
)
from shuzi_assistant.errors import AssistantError
from shuzi_assistant.models import PageTemplateRow
from shuzi_assistant.page_kit import load_kit

router = APIRouter(prefix="/api/v1/assistant/page-library", tags=["assistant-page-library"])


def _out(row: PageTemplateRow) -> PageTemplateOut:
    return PageTemplateOut(
        id=row.id,
        name=row.name,
        description=row.description,
        html=row.html,
        created_at=row.created_at,
    )


@router.get("/gallery", response_model=PageGallery)
async def gallery(principal: Principal = Depends(current_principal)) -> PageGallery:
    """内置分析模板的骨架和组件例子（都是平台写的套件数据，同一份给每个人；要登录只是因为整个助手都要）。"""
    del principal
    kit = load_kit()
    return PageGallery(
        templates=[
            PageGalleryTemplate(
                id=t.id,
                name=t.name,
                description=t.description,
                method=t.method,
                steps=list(t.steps),
                components=list(t.components),
                html=t.html,
            )
            for t in kit.templates
            if t.kind == "analysis"
        ],
        examples=[PageGalleryExample(key=c.key, example=c.example) for c in kit.components],
    )


@router.get("/templates", response_model=list[PageTemplateOut])
async def list_templates(
    request: Request, principal: Principal = Depends(current_principal)
) -> list[PageTemplateOut]:
    async with request.app.state.db.session() as s:
        return [_out(row) for row in await page_template_store.list_mine(s, principal)]


@router.post("/templates", response_model=PageTemplateOut, status_code=201)
async def create_template(
    body: PageTemplateCreate,
    request: Request,
    response: Response,
    principal: Principal = Depends(current_principal),
) -> PageTemplateOut:
    """把对话里的一份 HTML 页面（最新一版）另存成我的模板。同一版存过就返回那一份（200）。"""
    async with request.app.state.db.session() as s:
        try:
            saved = await page_template_store.save_from_artifact(
                s,
                principal,
                session_id=body.session_id,
                artifact_id=body.artifact_id,
                name=body.name,
                description=body.description,
            )
        except page_template_store.TemplateError as exc:
            raise AssistantError("TEMPLATE_INVALID", str(exc), 422) from exc
        if saved is None:
            raise AssistantError("NOT_FOUND", "产物不存在", 404)
        row, created = saved
        if not created:
            response.status_code = 200
        return _out(row)


@router.delete("/templates/{template_id}", status_code=204)
async def delete_template(
    template_id: uuid.UUID, request: Request, principal: Principal = Depends(current_principal)
) -> Response:
    async with request.app.state.db.session() as s:
        if not await page_template_store.delete_mine(s, principal, template_id):
            raise AssistantError("NOT_FOUND", "模板不存在", 404)
    return Response(status_code=204)
