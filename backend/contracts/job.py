from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

JobKind = Literal["workflow", "export", "landing", "dataset"]


JobStatus = Literal["queued", "running", "success", "failed", "cancelled", "skipped"]


JobBucket = Literal["active", "done"]

ACTIVE_STATUSES: tuple[JobStatus, ...] = ("queued", "running")


class Job(BaseModel):
    """队列里的一件活儿。"""

    model_config = ConfigDict(extra="forbid")

    id: str
    kind: JobKind

    title: str
    status: JobStatus

    raw_status: str = ""
    actor_id: str = ""
    queued_at: datetime
    started_at: datetime | None = None
    finished_at: datetime | None = None
    error: str | None = None

    note: str = ""

    workflow_id: str | None = None
    version: int | None = None
    trigger_type: str | None = None
    rows_written: int | None = None
    version_id: str | None = None

    lane: str = ""
    worker_id: str | None = None
    heartbeat_at: datetime | None = None

    cancellable: bool = False
    cancel_requested: bool = False

    uncancellable_reason: str = ""

    detail_href: str = ""

    progress_done: int | None = None
    progress_total: int | None = None
    collection_id: str | None = None


class JobPage(BaseModel):
    """一页作业，外加各桶的计数。

    计数**单独给**，不从当前这一页数——列表是截断过的，
    照着页里的行数说"队列里有 3 个"会在第 4 个开始骗人。
    """

    model_config = ConfigDict(extra="forbid")

    items: list[Job] = Field(default_factory=list)
    active_count: int = 0
    done_count: int = 0


__all__ = ["ACTIVE_STATUSES", "Job", "JobBucket", "JobKind", "JobPage", "JobStatus"]
