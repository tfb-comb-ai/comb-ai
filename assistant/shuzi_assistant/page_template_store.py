from __future__ import annotations

import re
import uuid

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from shuzi_assistant import store
from shuzi_assistant.auth import Principal
from shuzi_assistant.models import PageTemplateRow

MAX_TEMPLATES = 50

MAX_HTML = 200_000
STYLE_PLACEHOLDER = "STYLE_ID"

PROMPT_LIMIT = 20_000

_ROOT = re.compile(r"<html\b[^>]*>", re.IGNORECASE)
_STYLE_ATTR = re.compile(r"""(\bdata-style\s*=\s*)("[^"]*"|'[^']*')""", re.IGNORECASE)


class TemplateError(ValueError): ...


def skeleton_of(html: str) -> str:

    root = _ROOT.search(html)
    if root is None:
        return html
    tag = root.group(0)
    if _STYLE_ATTR.search(tag):
        new = _STYLE_ATTR.sub(lambda m: f'{m.group(1)}"{STYLE_PLACEHOLDER}"', tag, count=1)
    else:
        new = tag[:-1].rstrip() + f' data-style="{STYLE_PLACEHOLDER}">'
    return html[: root.start()] + new + html[root.end() :]


async def list_mine(s: AsyncSession, p: Principal) -> list[PageTemplateRow]:
    rows = await s.execute(
        select(PageTemplateRow)
        .where(PageTemplateRow.tenant_id == p.tenant_id, PageTemplateRow.owner_id == p.actor_id)
        .order_by(PageTemplateRow.created_at.desc())
    )
    return list(rows.scalars())


async def get_mine(s: AsyncSession, p: Principal, template_id: uuid.UUID) -> PageTemplateRow | None:
    row = await s.get(PageTemplateRow, template_id)
    if row is None or row.tenant_id != p.tenant_id or row.owner_id != p.actor_id:
        return None
    return row


async def save_from_artifact(
    s: AsyncSession,
    p: Principal,
    *,
    session_id: uuid.UUID,
    artifact_id: uuid.UUID,
    name: str,
    description: str,
) -> tuple[PageTemplateRow, bool] | None:

    if await store.get_session(s, p, session_id) is None:
        return None
    artifact = await store.get_artifact(s, session_id, artifact_id)
    if artifact is None:
        return None
    if artifact.kind != "html":
        raise TemplateError("只有 HTML 页面能存成模板")
    content = await store.latest_artifact_content(s, artifact)
    if not content:
        raise TemplateError("这份页面还没有内容")
    if len(content) > MAX_HTML:
        raise TemplateError(f"页面太长（超过 {MAX_HTML:,} 字符），存不成模板")

    def same() -> object:
        return select(PageTemplateRow).where(
            PageTemplateRow.tenant_id == p.tenant_id,
            PageTemplateRow.owner_id == p.actor_id,
            PageTemplateRow.artifact_id == artifact_id,
            PageTemplateRow.artifact_version == artifact.latest_version,
        )

    existing = (await s.execute(same())).scalar_one_or_none()  # type: ignore[call-overload]
    if existing is not None:
        return existing, False
    if len(await list_mine(s, p)) >= MAX_TEMPLATES:
        raise TemplateError(f"最多存 {MAX_TEMPLATES} 份模板，先删掉几份不用的")
    row = PageTemplateRow(
        tenant_id=p.tenant_id,
        owner_id=p.actor_id,
        name=name.strip() or artifact.title[:40],
        description=description.strip(),
        html=skeleton_of(content),
        artifact_id=artifact_id,
        artifact_version=artifact.latest_version,
    )
    try:
        async with s.begin_nested():
            s.add(row)
    except IntegrityError:
        existing = (await s.execute(same())).scalar_one()  # type: ignore[call-overload]
        return existing, False
    await s.flush()
    return row, True


async def delete_mine(s: AsyncSession, p: Principal, template_id: uuid.UUID) -> bool:
    row = await get_mine(s, p, template_id)
    if row is None:
        return False
    await s.delete(row)
    await s.flush()
    return True
