from __future__ import annotations

import re
import uuid

from fastapi import APIRouter, Depends, Request, Response

from shuzi_assistant import file_store, office_store
from shuzi_assistant.auth import Principal, current_principal
from shuzi_assistant.errors import AssistantError

router = APIRouter(prefix="/api/v1/assistant/files", tags=["assistant"])
_SHA = re.compile(r"^[0-9a-f]{64}$")
_PNG = b"\x89PNG\r\n\x1a\n"


@router.get("/{file_id}/previews/{sha256}")
async def deck_preview(
    file_id: uuid.UUID,
    sha256: str,
    request: Request,
    principal: Principal = Depends(current_principal),
) -> Response:
    missing = AssistantError("NOT_FOUND", "缩略图不存在", 404)
    if not _SHA.match(sha256):
        raise missing
    async with request.app.state.db.session() as s:
        if await file_store.get_file(s, principal, file_id) is None:
            raise missing
        data = await office_store.read_blob(s, principal.tenant_id, file_id, sha256)
    if data is None or not data.startswith(_PNG):
        raise missing
    return Response(
        data,
        media_type="image/png",
        headers={
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "private, max-age=31536000, immutable",
        },
    )
