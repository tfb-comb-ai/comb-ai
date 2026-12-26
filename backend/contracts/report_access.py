from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

ShareMode = Literal["sharer", "viewer"]
AccessChannel = Literal["app", "embed"]


class EmbedShareCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    mode: ShareMode

    expires_days: int | None = Field(default=None, ge=1, le=3650)

    hide_sharer: bool | None = None

    allowed_origins: list[str] = Field(default_factory=list, max_length=20)
    note: str = Field(default="", max_length=200)


class EmbedShare(BaseModel):
    id: str
    file_id: str
    mode: ShareMode
    note: str
    allowed_origins: list[str]
    created_by: str
    created_by_name: str

    hide_sharer: bool = False
    created_at: datetime
    expires_at: datetime | None
    revoked_at: datetime | None

    token_hint: str
    active: bool

    path: str


class EmbedShareCreated(EmbedShare):
    token: str | None = None


class EmbedReport(BaseModel):
    """嵌入页取到的报表：目前只开放数据应用（自包含 HTML，取数经宿主代取）。"""

    name: str
    kind: str
    html: str
    mode: ShareMode

    shared_by: str
    space_id: str
    file_id: str

    can_export: bool = False


class ReportViewIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    channel: AccessChannel = "app"
    share_id: str | None = Field(default=None, max_length=36)
    parent_origin: str = Field(default="", max_length=300)
    referrer: str = Field(default="", max_length=500)


class AccessLogEntry(BaseModel):
    occurred_at: datetime
    channel: AccessChannel
    share_id: str | None
    share_mode: ShareMode | None
    visitor: str
    parent_origin: str
    referrer: str
    ip: str
    device: str


class AccessCount(BaseModel):
    key: str
    views: int
    visitors: int


class AccessDay(BaseModel):
    day: str
    views: int
    visitors: int


class AccessReport(BaseModel):
    days: int
    views: int
    visitors: int
    last_view: datetime | None
    daily: list[AccessDay]
    by_channel: list[AccessCount]
    by_source: list[AccessCount]
    by_visitor: list[AccessCount]
    recent: list[AccessLogEntry]
