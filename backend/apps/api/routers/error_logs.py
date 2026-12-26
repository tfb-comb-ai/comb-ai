import time
from datetime import datetime

from fastapi import APIRouter, Query, Request, Response

from apps.api.deps import AdminDep, PrincipalDep, SessionDep
from contracts.error_log import ClientErrorReport, ErrorLogEntry
from core.logging import get_logger
from modules.governance import error_log

router = APIRouter(prefix="/admin/error-logs", tags=["admin"])
client_router = APIRouter(prefix="/client-errors", tags=["admin"])
logger = get_logger("frontend")


CLIENT_PER_MINUTE = 20
_client_budget: dict[str, tuple[int, int]] = {}


@router.get("", response_model=list[ErrorLogEntry], summary="查报错日志")
def search_error_logs(
    session: SessionDep,
    admin: AdminDep,
    request_id: str = Query(default="", max_length=64),
    source: str = Query(default="", max_length=32),
    q: str = Query(default="", max_length=200, description="按事件名、报错文字、路径筛"),
    since: datetime | None = Query(default=None, description="只看这之后还出现过的"),
    limit: int = Query(default=100, ge=1, le=500),
) -> list[ErrorLogEntry]:
    return error_log.search(
        session,
        request_id=request_id.strip(),
        source=source,
        keyword=q.strip(),
        since=since,
        limit=limit,
    )


@client_router.post("", status_code=204, summary="上报浏览器里的报错")
def report_client_error(
    body: ClientErrorReport, principal: PrincipalDep, request: Request
) -> Response:
    minute = int(time.monotonic() // 60)
    key = f"{principal.tenant_id}:{principal.actor_id}"
    at, used = _client_budget.get(key, (minute, 0))
    if at != minute:
        used = 0
    if used < CLIENT_PER_MINUTE:
        if len(_client_budget) > 5000:
            _client_budget.clear()
        _client_budget[key] = (minute, used + 1)
        logger.error(
            "frontend_error",
            error_source="frontend",
            error=body.message,
            stack=body.stack,
            path=body.page.split("?", 1)[0],
            kind=body.kind,
            tenant=principal.tenant_id,
            actor=principal.actor_id,
            user_agent=request.headers.get("user-agent", "")[:200],
        )
    return Response(status_code=204)
