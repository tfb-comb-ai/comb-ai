from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request

from shuzi_assistant import error_log
from shuzi_assistant.auth import Principal, require_platform_admin
from shuzi_assistant.contracts import ErrorLogEntry

router = APIRouter(prefix="/api/v1/assistant/admin", tags=["assistant-admin"])


@router.get("/error-logs", response_model=list[ErrorLogEntry])
async def error_logs(
    request: Request,
    admin: Principal = Depends(require_platform_admin),
    request_id: Annotated[str, Query(max_length=64)] = "",
    q: Annotated[str, Query(max_length=200)] = "",
    limit: Annotated[int, Query(ge=1, le=500)] = 100,
) -> list[ErrorLogEntry]:
    async with request.app.state.db.session() as s:
        rows = await error_log.search(
            s, request_id=request_id.strip(), keyword=q.strip(), limit=limit
        )
    return [ErrorLogEntry(**row) for row in rows]
