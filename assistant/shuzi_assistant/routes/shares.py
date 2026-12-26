from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy import select

from shuzi_assistant import share_store, store
from shuzi_assistant.auth import Principal, current_principal
from shuzi_assistant.contracts import (
    ShareArtifactRequest,
    ShareCreate,
    ShareCreated,
    SharedArtifact,
    SharedArtifactContent,
    SharedView,
    ShareOpen,
    ShareOut,
)
from shuzi_assistant.errors import AssistantError
from shuzi_assistant.models import ArtifactVersionRow, ShareRow

router = APIRouter(prefix="/api/v1/assistant", tags=["assistant-share"])


def _out(row: ShareRow) -> ShareOut:
    return ShareOut(
        id=row.id,
        kind=row.kind,
        created_at=row.created_at,
        revoked_at=row.revoked_at,
        artifact_id=row.artifact_id,
        artifact_version=row.artifact_version,
        open_count=row.open_count,
        last_opened_at=row.last_opened_at,
        hide_author=row.hide_author,
    )


@router.post("/sessions/{session_id}/shares", response_model=ShareCreated, status_code=201)
async def create_share(
    session_id: uuid.UUID,
    body: ShareCreate,
    request: Request,
    principal: Principal = Depends(current_principal),
) -> ShareCreated:
    """生成分享链接。令牌只在这里返回一次。会话没有绑定空间 → 400；不是自己的会话 → 404。"""
    async with request.app.state.db.session() as s:
        session = await store.get_session(s, principal, session_id)
        if session is None:
            raise AssistantError("NOT_FOUND", "会话不存在", 404)
        row, token = await share_store.create(
            s, request.app.state.platform, principal, session, body
        )
        return ShareCreated(id=row.id, token=token, created_at=row.created_at)


@router.get("/sessions/{session_id}/shares", response_model=list[ShareOut])
async def list_shares(
    session_id: uuid.UUID, request: Request, principal: Principal = Depends(current_principal)
) -> list[ShareOut]:
    async with request.app.state.db.session() as s:
        if await store.get_session(s, principal, session_id) is None:
            raise AssistantError("NOT_FOUND", "会话不存在", 404)
        return [_out(r) for r in await share_store.list_for_session(s, session_id)]


@router.delete("/shares/{share_id}", status_code=204)
async def revoke_share(
    share_id: uuid.UUID, request: Request, principal: Principal = Depends(current_principal)
) -> Response:
    async with request.app.state.db.session() as s:
        await share_store.revoke(s, principal, share_id)
    return Response(status_code=204)


@router.post("/shares/open", response_model=SharedView)
async def open_share(
    body: ShareOpen, request: Request, principal: Principal = Depends(current_principal)
) -> SharedView:
    """打开分享。成功（含正文被去掉的情形）计一次打开；404 不计。
    永远不返回 `llm_text` 和思考过程。"""
    async with request.app.state.db.session() as s:
        opened = await share_store.open_share(s, request.app.state.platform, principal, body.token)
        share = opened.share
        artifact: SharedArtifact | None = None
        if share.kind == "artifact" and share.artifact_id is not None:
            row = await store.get_artifact(s, share.session_id, share.artifact_id)
            if row is None or share.artifact_version is None:
                raise share_store.gone()
            artifact = SharedArtifact(
                id=row.id,
                kind=row.kind,
                title=row.title if opened.show_text else "",
                version=share.artifact_version,
            )
        await share_store.count_open(s, share.id)
        head = opened.branch[-1] if opened.branch else None
        return SharedView(
            kind=share.kind,
            title=share.title if opened.show_text else "",
            author_name="" if share.hide_author else share.author_name,
            created_at=share.created_at,
            text_written_at=head.created_at if head else None,
            show_text=opened.show_text,
            messages=share_store.view_messages(opened),
            artifact=artifact,
        )


@router.post("/shares/artifact", response_model=SharedArtifactContent)
async def shared_artifact(
    body: ShareArtifactRequest,
    request: Request,
    principal: Principal = Depends(current_principal),
) -> SharedArtifactContent:
    """分享里某份产物这一版的内容。只给快照里出现过的产物和版本（产物分享就是那一个）；
    没有正文权限时：报告只剩图和表的围栏块，HTML / SVG / Mermaid 不给。不计打开次数。"""
    async with request.app.state.db.session() as s:
        opened = await share_store.open_share(s, request.app.state.platform, principal, body.token)
        share = opened.share
        if share.kind == "artifact":
            allowed: dict[str, set[int]] = {str(share.artifact_id): {share.artifact_version or 0}}
        else:
            allowed = share_store.artifact_versions_in(opened.branch)
        versions = allowed.get(str(body.artifact_id))
        if not versions:
            raise AssistantError("NOT_FOUND", "产物不在这个分享里", 404)
        version = body.version if body.version is not None else max(versions)
        if version not in versions:
            raise AssistantError("NOT_FOUND", "产物的这一版不在这个分享里", 404)
        artifact = await store.get_artifact(s, share.session_id, body.artifact_id)
        content = await s.scalar(
            select(ArtifactVersionRow.content).where(
                ArtifactVersionRow.artifact_id == body.artifact_id,
                ArtifactVersionRow.version == version,
            )
        )
        if artifact is None or content is None:
            raise AssistantError("NOT_FOUND", "产物不存在", 404)
        removed = False
        if not opened.show_text:
            if artifact.kind != "report":
                raise AssistantError(
                    "FORBIDDEN", "这份内容按作者的数据范围写成，你的数据范围不同", 403
                )
            content, removed = share_store.blocks_only(content), True
        return SharedArtifactContent(
            id=artifact.id,
            kind=artifact.kind,
            title=artifact.title if opened.show_text else "",
            version=version,
            content=content,
            text_removed=removed,
        )
