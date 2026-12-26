from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel

LogLevel = Literal["debug", "info", "warning", "error", "critical"]


class LogStream(BaseModel):
    """一个日志流 = 日志根目录下一层或两层里的一个 `*.log`，连同它轮转出的 `.gz`。"""

    id: str

    service: str
    name: str

    size_bytes: int

    files: int

    updated_at: datetime

    oldest_at: datetime


class LogStreamList(BaseModel):
    available: bool
    reason: Literal["not_configured", "missing"] | None = None
    streams: list[LogStream] = []


class LogLine(BaseModel):
    id: str
    file: str

    kind: Literal["json", "access", "text"]
    ts: datetime | None = None
    level: str | None = None
    event: str | None = None
    logger: str | None = None
    request_id: str | None = None

    user_id: str | None = None
    user: str | None = None
    method: str | None = None
    path: str | None = None
    status: int | None = None
    duration_ms: int | None = None

    text: str
    truncated: bool = False


class LogPage(BaseModel):
    lines: list[LogLine]

    next_cursor: str | None = None

    truncated: bool = False

    scanned_until: datetime | None = None

    scanned_bytes: int = 0
