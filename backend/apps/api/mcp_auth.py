from __future__ import annotations

from fastapi import Request
from starlette.concurrency import run_in_threadpool

from contracts.errors import AppError
from modules.governance import mcp_oauth


async def challenge_headers(request: Request, exc: AppError) -> dict[str, str]:
    if request.url.path.rstrip("/") != mcp_oauth.PLATFORM_MCP or exc.http_status not in (401, 403):
        return {}
    scope = (exc.params or {}).get("oauth_scope") if exc.http_status == 403 else None
    if exc.http_status == 403 and not scope:
        return {}
    if not await run_in_threadpool(mcp_oauth.enabled_cached):
        return {}
    if scope:
        return {"WWW-Authenticate": mcp_oauth.challenge(error="insufficient_scope", scope=scope)}
    has_token = request.headers.get("authorization", "").lower().startswith("bearer ")
    return {"WWW-Authenticate": mcp_oauth.challenge(error="invalid_token" if has_token else None)}
