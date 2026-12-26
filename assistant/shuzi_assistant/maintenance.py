from __future__ import annotations

import asyncio
import json
import time

from starlette.types import ASGIApp, Receive, Scope, Send

SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}

EXEMPT_PREFIX = "/api/v1/assistant/admin/database"


class Maintenance:
    def __init__(self) -> None:
        self.active = False
        self.inflight = 0

    async def drained(self, timeout: float) -> bool:

        deadline = time.monotonic() + timeout
        while self.inflight > 0:
            if time.monotonic() >= deadline:
                return False
            await asyncio.sleep(0.05)
        return True


class MaintenanceGate:
    def __init__(self, app: ASGIApp, state: Maintenance) -> None:
        self.app = app
        self.state = state

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if (
            scope["type"] != "http"
            or scope["method"] in SAFE_METHODS
            or scope["path"].startswith(EXEMPT_PREFIX)
        ):
            await self.app(scope, receive, send)
            return
        if self.state.active:
            body = json.dumps(
                {"error": {"code": "MAINTENANCE", "message": "助手正在迁移数据库，请稍后再试"}},
                ensure_ascii=False,
            ).encode()
            await send(
                {
                    "type": "http.response.start",
                    "status": 503,
                    "headers": [
                        (b"content-type", b"application/json; charset=utf-8"),
                        (b"retry-after", b"30"),
                    ],
                }
            )
            await send({"type": "http.response.body", "body": body})
            return
        self.state.inflight += 1
        try:
            await self.app(scope, receive, send)
        finally:
            self.state.inflight -= 1
