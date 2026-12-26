from __future__ import annotations

from datetime import datetime
from typing import Any

from pydantic import BaseModel, Field


class ErrorLogEntry(BaseModel):
    id: str

    occurred_at: datetime
    last_seen_at: datetime
    count: int = 1

    source: str
    host: str = ""
    level: str
    event: str
    logger: str = ""
    message: str = ""
    request_id: str = ""
    method: str = ""
    path: str = ""

    traceback: str = ""
    detail: dict[str, Any] = Field(default_factory=dict)


class ClientErrorReport(BaseModel):
    """浏览器里没接住的报错（window.onerror / unhandledrejection / React 错误边界），
    上报进报错日志。"""

    model_config = {"extra": "forbid"}

    kind: str = Field(default="error", max_length=32)
    message: str = Field(max_length=2000)
    stack: str = Field(default="", max_length=8000)

    page: str = Field(default="", max_length=500)
