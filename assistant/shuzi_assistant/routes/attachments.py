from __future__ import annotations

import re
import uuid
from typing import Any
from urllib.parse import quote

from fastapi import APIRouter, Depends, Request, Response
from starlette.datastructures import UploadFile

from shuzi_assistant import attachment_store, store
from shuzi_assistant.auth import Principal, current_principal
from shuzi_assistant.contracts import AttachmentMeta
from shuzi_assistant.errors import AssistantError
from shuzi_assistant.models import AttachmentRow

router = APIRouter(prefix="/api/v1/assistant/sessions/{session_id}/attachments", tags=["assistant"])

MAX_BYTES = 50 * 1024 * 1024
MAX_TEXT = 2_000_000
MAX_THUMBNAIL = 200_000
KINDS = ("image", "document", "binary")
SOURCES = ("upload", "generated")

_MAX_FIELD_BYTES = 8 * 1024 * 1024
_MEDIA_TYPE = re.compile(r"^[\w.+-]+/[\w.+-]+$")


def _missing() -> AssistantError:
    return AssistantError("NOT_FOUND", "附件不存在", 404)


def _no_session() -> AssistantError:
    return AssistantError("NOT_FOUND", "会话不存在", 404)


def _invalid(message: str) -> AssistantError:
    return AssistantError("INVALID_REQUEST", message, 422)


def _too_big() -> AssistantError:
    return AssistantError("PAYLOAD_TOO_LARGE", "附件超过 50MB", 413)


def _meta(row: Any) -> AttachmentMeta:

    return AttachmentMeta.model_validate(row, from_attributes=True)


def _meta_of(row: AttachmentRow) -> AttachmentMeta:

    return AttachmentMeta(
        id=row.id,
        name=row.name,
        media_type=row.media_type,
        size=row.size,
        kind=row.kind,
        source=row.source,
        thumbnail=row.thumbnail,
        has_text=row.text is not None,
    )


@router.post("", response_model=AttachmentMeta)
async def upload_attachment(
    session_id: uuid.UUID, request: Request, principal: Principal = Depends(current_principal)
) -> AttachmentMeta:
    async with request.app.state.db.session() as s:
        if await store.get_session(s, principal, session_id) is None:
            raise _no_session()

    if int(request.headers.get("content-length") or 0) > MAX_BYTES + 3 * _MAX_FIELD_BYTES:
        raise _too_big()
    async with request.form(max_files=1, max_fields=8, max_part_size=_MAX_FIELD_BYTES) as form:
        upload = form.get("file")
        if not isinstance(upload, UploadFile):
            raise _invalid("缺少文件")
        data = await upload.read(MAX_BYTES + 1)
        if len(data) > MAX_BYTES:
            raise _too_big()
        kind, source = form.get("kind"), form.get("source")
        text, thumbnail = form.get("text") or "", form.get("thumbnail") or ""
        if kind not in KINDS or source not in SOURCES:
            raise _invalid("kind 或 source 的取值不对")
        if not isinstance(text, str) or not isinstance(thumbnail, str):
            raise _invalid("text / thumbnail 要是文字")
        if len(text) > MAX_TEXT or len(thumbnail) > MAX_THUMBNAIL:
            raise _invalid("解析文字或缩略图太长")
        media_type = (upload.content_type or "").split(";")[0].strip().lower()

    if not thumbnail.startswith("data:image/"):
        thumbnail = ""
    cap = request.app.state.settings.attachment_session_bytes
    async with request.app.state.db.session() as s:
        if await attachment_store.session_bytes(s, principal, session_id) + len(data) > cap:
            raise AssistantError(
                "SESSION_ATTACHMENTS_FULL",
                f"这个会话的附件合计超过 {cap // 1024 // 1024}MB，请另开一个会话再传",
                413,
            )
        row = await attachment_store.create(
            s,
            principal,
            session_id,
            name=upload.filename or "未命名",
            media_type=media_type if _MEDIA_TYPE.match(media_type) else "application/octet-stream",
            data=data,
            text=text,
            thumbnail=thumbnail,
            kind=str(kind),
            source=str(source),
        )
        return _meta_of(row)


@router.get("", response_model=list[AttachmentMeta])
async def list_attachments(
    session_id: uuid.UUID, request: Request, principal: Principal = Depends(current_principal)
) -> list[AttachmentMeta]:
    async with request.app.state.db.session() as s:
        if await store.get_session(s, principal, session_id) is None:
            raise _no_session()
        return [_meta(r) for r in await attachment_store.list_for_session(s, principal, session_id)]


@router.get("/{attachment_id}", response_model=AttachmentMeta)
async def get_attachment(
    session_id: uuid.UUID,
    attachment_id: uuid.UUID,
    request: Request,
    principal: Principal = Depends(current_principal),
) -> AttachmentMeta:
    async with request.app.state.db.session() as s:
        if await store.get_session(s, principal, session_id) is None:
            raise _no_session()
        row = await attachment_store.get_meta(s, principal, session_id, attachment_id)
        if row is None:
            raise _missing()
        return _meta(row)


@router.get("/{attachment_id}/raw")
async def get_attachment_raw(
    session_id: uuid.UUID,
    attachment_id: uuid.UUID,
    request: Request,
    principal: Principal = Depends(current_principal),
) -> Response:
    async with request.app.state.db.session() as s:
        if await store.get_session(s, principal, session_id) is None:
            raise _no_session()
        row = await attachment_store.get(s, principal, session_id, attachment_id)
        if row is None:
            raise _missing()

        return Response(
            row.data,
            media_type=row.media_type,
            headers={
                "Content-Disposition": f"attachment; filename*=UTF-8''{quote(row.name)}",
                "X-Content-Type-Options": "nosniff",
            },
        )


@router.get("/{attachment_id}/text")
async def get_attachment_text(
    session_id: uuid.UUID,
    attachment_id: uuid.UUID,
    request: Request,
    principal: Principal = Depends(current_principal),
) -> dict[str, str]:
    async with request.app.state.db.session() as s:
        if await store.get_session(s, principal, session_id) is None:
            raise _no_session()
        row = await attachment_store.get(s, principal, session_id, attachment_id)
        if row is None or row.text is None:
            raise AssistantError("NOT_FOUND", "没有解析出的文字", 404)
        return {"text": row.text}
