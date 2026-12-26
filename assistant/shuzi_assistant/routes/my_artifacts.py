from __future__ import annotations

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import or_, select

from shuzi_assistant.auth import Principal, current_principal
from shuzi_assistant.contracts import MyArtifact
from shuzi_assistant.models import ArtifactRow, SessionRow

router = APIRouter(prefix="/api/v1/assistant/artifacts", tags=["assistant"])


@router.get("", response_model=list[MyArtifact])
async def list_my_artifacts(
    request: Request,
    space_id: str | None = Query(default=None, max_length=64),
    q: str | None = Query(default=None, max_length=200),
    limit: int = Query(default=100, ge=1, le=200),
    principal: Principal = Depends(current_principal),
) -> list[MyArtifact]:
    """按最近更新排。`space_id`：只列这个空间里的对话的（加上没绑定空间的老对话）；`q`：标题或对话标题里找。"""
    stmt = (
        select(ArtifactRow, SessionRow.title, SessionRow.space_id)
        .join(SessionRow, SessionRow.id == ArtifactRow.session_id)
        .where(
            SessionRow.tenant_id == principal.tenant_id,
            SessionRow.user_id == principal.actor_id,
            SessionRow.hidden_at.is_(None),
            ArtifactRow.kind != "office",
        )
        .order_by(ArtifactRow.updated_at.desc())
        .limit(limit)
    )
    if space_id:
        stmt = stmt.where(or_(SessionRow.space_id == space_id, SessionRow.space_id.is_(None)))
    if q and q.strip():
        term = q.strip()
        stmt = stmt.where(
            or_(
                ArtifactRow.title.icontains(term, autoescape=True),
                SessionRow.title.icontains(term, autoescape=True),
            )
        )
    async with request.app.state.db.session() as s:
        rows = (await s.execute(stmt)).all()
    return [
        MyArtifact(
            id=row.id,
            kind=row.kind,
            title=row.title,
            latest_version=row.latest_version,
            updated_at=row.updated_at,
            session_id=row.session_id,
            session_title=title,
            space_id=space,
            origin=row.origin,
            saved_to=row.saved_to,
        )
        for row, title, space in rows
    ]
