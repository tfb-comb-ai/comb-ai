from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict

DownloadKind = Literal[
    "query", "workflow", "debug_output", "client_file", "table_data", "factory_package"
]
DownloadStatus = Literal["pending", "running", "done", "failed", "cancelled", "expired"]


class DownloadItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    kind: DownloadKind

    title: str
    format: str
    status: DownloadStatus
    size_bytes: int | None = None
    row_count: int | None = None
    error: str | None = None
    created_at: datetime
    finished_at: datetime | None = None

    expires_at: datetime | None = None
    cancellable: bool = False


class DownloadPage(BaseModel):
    model_config = ConfigDict(extra="forbid")

    items: list[DownloadItem]
    total: int

    active_count: int


__all__ = ["DownloadItem", "DownloadKind", "DownloadPage", "DownloadStatus"]
