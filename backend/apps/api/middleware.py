from __future__ import annotations

import asyncio
import re
import time
import uuid
from collections.abc import Awaitable, Callable
from typing import Any

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import Response

from core.logging import channel_var, get_logger, request_id_var

logger = get_logger(__name__)

REQUEST_ID_HEADER = "X-Request-Id"


_VALID_REQUEST_ID = re.compile(r"[A-Za-z0-9-]{1,36}")


QUIET_PATHS = frozenset(
    {
        ("GET", "/health"),
        ("GET", "/ready"),
        ("GET", "/api/v1/health"),
        ("GET", "/api/v1/internal/cube/runtime-config"),
        ("POST", "/api/v1/internal/cube/runtime-status"),
        ("GET", "/api/v1/internal/cube/local-deployment"),
        ("GET", "/api/v1/internal/cube/refresh-contexts"),
        ("POST", "/api/v1/internal/cube/logs"),
        ("GET", "/api/v1/internal/cube/target-version"),
    }
)
SLOW_MS = 3000


def channel_of(request: Request) -> str:

    if request.headers.get("x-shuzi-via", "").strip().lower() == "assistant":
        return "assistant"
    if request.url.path.startswith("/api/v1/mcp"):
        return "mcp"
    credential = request.headers.get("authorization", "").split(" ", 1)[-1].strip()
    return "api" if credential.startswith("pat_") else "web"


class RequestContextMiddleware(BaseHTTPMiddleware):
    async def dispatch(
        self, request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        inbound = request.headers.get(REQUEST_ID_HEADER, "")
        request_id = inbound if _VALID_REQUEST_ID.fullmatch(inbound) else str(uuid.uuid4())
        request.state.request_id = request_id
        token = request_id_var.set(request_id)
        channel = channel_var.set(channel_of(request))
        started = time.perf_counter()

        try:
            response = await call_next(request)
        finally:
            request_id_var.reset(token)
            channel_var.reset(channel)

        elapsed_ms = int((time.perf_counter() - started) * 1000)
        response.headers[REQUEST_ID_HEADER] = request_id

        if elapsed_ms > SLOW_MS:
            log = logger.warning
        elif response.status_code < 400 and (request.method, request.url.path) in QUIET_PATHS:
            log = logger.debug
        else:
            log = logger.info

        log(
            "http_request",
            request_id=request_id,
            method=request.method,
            path=request.url.path,
            status=response.status_code,
            duration_ms=elapsed_ms,
            **actor_fields(request),
        )
        return response


def actor_fields(request: Request) -> dict[str, str]:

    user_id = getattr(request.state, "log_user_id", None)
    if not user_id:
        return {}
    return {"user_id": user_id, "user": getattr(request.state, "log_user", "") or user_id}


CUBE_BOUND = (
    "/api/v1/query",
    "/api/v1/filter-values",
    "/api/v1/schema",
    "/api/v1/mcp",
    "/api/v1/doubao/mcp",
)

CUBE_BOUND_CONCURRENCY = 15


class CubeBoundLimit:
    def __init__(self, app: Any) -> None:
        self.app = app
        self.gate = asyncio.Semaphore(CUBE_BOUND_CONCURRENCY)

    async def __call__(self, scope: Any, receive: Any, send: Any) -> None:
        if scope["type"] == "http" and scope["path"].startswith(CUBE_BOUND):
            async with self.gate:
                await self.app(scope, receive, send)
            return
        await self.app(scope, receive, send)
