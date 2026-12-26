from __future__ import annotations

import uuid
from typing import Literal

from fastapi import APIRouter, Depends, Query, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession

from shuzi_assistant import skill_store
from shuzi_assistant.auth import Principal, current_principal
from shuzi_assistant.contracts import (
    MenuItem,
    SkillCreate,
    SkillDetail,
    SkillEnable,
    SkillRollback,
    SkillSummary,
    SkillUpdate,
    SkillVersionDetail,
    SkillVersionOut,
)
from shuzi_assistant.errors import AssistantError
from shuzi_assistant.models import SkillRow, SkillVersionRow
from shuzi_assistant.skill_store import SkillConflictError
from shuzi_assistant.skills import (
    ParsedSkill,
    SkillError,
    parse_skill_md,
    render_skill_md,
    scan_secrets,
)

router = APIRouter(prefix="/api/v1/assistant/config/skills", tags=["assistant-config"])


def _forbidden() -> AssistantError:
    return AssistantError("FORBIDDEN", "租户技能只有平台管理员能管理", 403)


def _missing() -> AssistantError:
    return AssistantError("NOT_FOUND", "技能不存在", 404)


def _summary(row: SkillRow, version: SkillVersionRow) -> SkillSummary:
    return SkillSummary(
        id=row.id,
        scope=row.scope,
        kind=row.kind,
        name=row.name,
        description=version.description,
        enabled=row.enabled,
        version=version.version,
        updated_at=row.updated_at,
    )


def _markdown(row: SkillRow, version: SkillVersionRow) -> str:
    return render_skill_md(row.name, version.description, version.body)


def _detail(row: SkillRow, version: SkillVersionRow) -> SkillDetail:
    return SkillDetail(
        **_summary(row, version).model_dump(),
        body=version.body,
        markdown=_markdown(row, version),
        note=version.note,
        created_by=version.created_by,
    )


def _parse(markdown: str) -> ParsedSkill:

    try:
        parsed = parse_skill_md(markdown)
    except SkillError as exc:
        raise AssistantError("INVALID_SKILL", str(exc), 422) from exc
    found = scan_secrets(markdown)
    if found:
        raise AssistantError(
            "INVALID_SKILL", f"内容里像是有密钥或口令（{'、'.join(found)}），请去掉再导入", 422
        )
    return parsed


async def _manage(principal: Principal, skill_id: uuid.UUID, s: AsyncSession) -> skill_store.Pair:
    pair = await skill_store.get_skill(s, principal, skill_id)
    if pair is None:
        raise _missing()
    if pair[0].scope == "tenant" and not principal.is_admin:
        raise _forbidden()
    return pair


@router.post("", status_code=201, response_model=SkillSummary)
async def create_skill(
    body: SkillCreate, request: Request, principal: Principal = Depends(current_principal)
) -> SkillSummary:
    if body.scope == "tenant" and not principal.is_admin:
        raise _forbidden()
    parsed = _parse(body.markdown)
    async with request.app.state.db.session() as s:
        try:
            row, version = await skill_store.create_skill(
                s, principal, body.scope, parsed, body.note.strip(), body.kind
            )
        except SkillConflictError as exc:
            code = 422 if "最多" in str(exc) else 409
            raise AssistantError("SKILL_CONFLICT", str(exc), code) from exc
        return _summary(row, version)


@router.get("", response_model=list[SkillSummary])
async def list_skills(
    request: Request,
    scope: Literal["tenant", "user"] = Query(),
    principal: Principal = Depends(current_principal),
) -> list[SkillSummary]:
    if scope == "tenant" and not principal.is_admin:
        raise _forbidden()
    async with request.app.state.db.session() as s:
        return [_summary(r, v) for r, v in await skill_store.list_skills(s, principal, scope)]


@router.get("/menu", response_model=list[MenuItem])
async def skill_menu(
    request: Request, principal: Principal = Depends(current_principal)
) -> list[MenuItem]:
    """输入框 `/` 菜单：这位用户能用的技能和模板（排在 `/{skill_id}` 之前，免得被当成编号）。"""
    async with request.app.state.db.session() as s:
        pairs = await skill_store.menu(s, principal)
    return [
        MenuItem(
            name=row.name,
            description=version.description,
            kind=row.kind,
            scope=row.scope,
            body=version.body if row.kind == "template" else None,
        )
        for row, version in pairs
    ]


@router.get("/{skill_id}", response_model=SkillDetail)
async def get_skill(
    skill_id: uuid.UUID, request: Request, principal: Principal = Depends(current_principal)
) -> SkillDetail:
    async with request.app.state.db.session() as s:
        return _detail(*await _manage(principal, skill_id, s))


@router.put("/{skill_id}", response_model=SkillSummary)
async def update_skill(
    skill_id: uuid.UUID,
    body: SkillUpdate,
    request: Request,
    principal: Principal = Depends(current_principal),
) -> SkillSummary:
    parsed = _parse(body.markdown)
    async with request.app.state.db.session() as s:
        row, _ = await _manage(principal, skill_id, s)
        if parsed.name != row.name:
            raise AssistantError("INVALID_SKILL", "名称不能改（要换名请新建一个技能）", 422)
        version = await skill_store.add_version(s, principal, row, parsed, body.note.strip())
        return _summary(row, version)


@router.patch("/{skill_id}", response_model=SkillSummary)
async def enable_skill(
    skill_id: uuid.UUID,
    body: SkillEnable,
    request: Request,
    principal: Principal = Depends(current_principal),
) -> SkillSummary:
    async with request.app.state.db.session() as s:
        row, version = await _manage(principal, skill_id, s)
        await skill_store.set_enabled(s, principal, row, body.enabled)
        return _summary(row, version)


@router.delete("/{skill_id}", status_code=204)
async def delete_skill(
    skill_id: uuid.UUID, request: Request, principal: Principal = Depends(current_principal)
) -> Response:
    async with request.app.state.db.session() as s:
        row, _ = await _manage(principal, skill_id, s)
        await skill_store.delete_skill(s, principal, row)
    return Response(status_code=204)


@router.get("/{skill_id}/versions", response_model=list[SkillVersionOut])
async def skill_versions(
    skill_id: uuid.UUID, request: Request, principal: Principal = Depends(current_principal)
) -> list[SkillVersionOut]:
    async with request.app.state.db.session() as s:
        row, _ = await _manage(principal, skill_id, s)
        return [
            SkillVersionOut(
                version=v.version,
                description=v.description,
                note=v.note,
                created_by=v.created_by,
                created_at=v.created_at,
            )
            for v in await skill_store.versions(s, row)
        ]


@router.get("/{skill_id}/versions/{version}", response_model=SkillVersionDetail)
async def skill_version(
    skill_id: uuid.UUID,
    version: int,
    request: Request,
    principal: Principal = Depends(current_principal),
) -> SkillVersionDetail:
    async with request.app.state.db.session() as s:
        row, _ = await _manage(principal, skill_id, s)
        old = await skill_store.version_of(s, row, version)
        if old is None:
            raise AssistantError("NOT_FOUND", "没有这一版", 404)
        return SkillVersionDetail(
            version=old.version,
            description=old.description,
            note=old.note,
            created_by=old.created_by,
            created_at=old.created_at,
            body=old.body,
            markdown=_markdown(row, old),
        )


@router.post("/{skill_id}/rollback", response_model=SkillSummary)
async def rollback_skill(
    skill_id: uuid.UUID,
    body: SkillRollback,
    request: Request,
    principal: Principal = Depends(current_principal),
) -> SkillSummary:
    async with request.app.state.db.session() as s:
        row, _ = await _manage(principal, skill_id, s)
        old = await skill_store.version_of(s, row, body.version)
        if old is None:
            raise AssistantError("NOT_FOUND", "没有这一版", 404)
        version = await skill_store.add_version(
            s,
            principal,
            row,
            ParsedSkill(name=row.name, description=old.description, body=old.body),
            body.note.strip(),
            action="skill.rollback",
            detail={"from_version": body.version},
        )
        return _summary(row, version)


@router.get("/{skill_id}/export")
async def export_skill(
    skill_id: uuid.UUID, request: Request, principal: Principal = Depends(current_principal)
) -> Response:
    async with request.app.state.db.session() as s:
        row, version = await _manage(principal, skill_id, s)
        text = _markdown(row, version)
        name = row.name
    return Response(
        text,
        media_type="text/markdown; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{name}.md"'},
    )
