from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

TaskKind = Literal["dataset", "environment"]


TaskRunKind = Literal["dataset", "environment", "workflow"]

TaskTriggerMode = Literal["cron", "upstream"]
TaskRunStatus = Literal[
    "queued", "running", "succeeded", "failed", "skipped", "missed", "cancelled"
]

TaskRunTrigger = Literal["schedule", "manual", "upstream", "retry", "catchup"]
TaskNodeStatus = Literal[
    "pending", "waiting", "running", "succeeded", "failed", "blocked", "skipped"
]


TaskNodeKind = Literal["dataset", "check", "models", "environment", "workflow"]

DEFAULT_TIMEZONE = "Asia/Shanghai"


class TaskScheduleSave(BaseModel):
    """设一个计划。`cron` 五段，按 `timezone` 解释；`tables` 空 = 全部要生成数据的表。

    `trigger_mode = "upstream"`（「上游更新后」，只有数据集能选）：不按时间，它（选的表）
    读的共享表出了
    新版本就触发，两次至少隔 `min_interval_seconds`；这时 `cron` 不用填、存成空的。"""

    model_config = ConfigDict(extra="forbid")
    cron: str = Field(default="", max_length=100)
    trigger_mode: TaskTriggerMode = "cron"
    min_interval_seconds: int = Field(default=600, ge=60, le=86400)
    timezone: str = Field(default=DEFAULT_TIMEZONE, max_length=64)
    tables: list[str] = Field(default_factory=list, max_length=200)
    enabled: bool = True

    retry_max: int = Field(default=0, ge=0, le=10)
    retry_interval_seconds: int = Field(default=300, ge=10, le=86400)

    timeout_seconds: int = Field(default=21600, ge=60, le=7 * 86400)
    with_upstream: bool = True
    after: list[str] = Field(default_factory=list, max_length=50)
    channel_ids: list[str] = Field(default_factory=list, max_length=20)
    stale_after_hours: int | None = Field(default=None, ge=1, le=24 * 60)

    @model_validator(mode="after")
    def _cron_needed(self) -> TaskScheduleSave:
        if self.trigger_mode == "cron" and not self.cron.strip():
            raise ValueError("按时间触发要填 cron")
        return self


class TaskSchedule(BaseModel):
    id: str
    space_id: str | None
    kind: TaskKind
    target_id: str
    cron: str
    timezone: str
    tables: list[str]
    enabled: bool

    next_fire_at: datetime | None
    retry_max: int
    retry_interval_seconds: int
    timeout_seconds: int
    with_upstream: bool
    after: list[str]
    channel_ids: list[str]
    stale_after_hours: int | None
    consecutive_skips: int
    trigger_mode: TaskTriggerMode = "cron"
    min_interval_seconds: int = 600
    created_by: str
    updated_by: str
    created_at: datetime
    updated_at: datetime

    last_run_id: str | None = None
    last_status: TaskRunStatus | None = None
    last_finished_at: datetime | None = None

    data_as_of: datetime | None = None


class TaskRunNode(BaseModel):
    key: str
    kind: TaskNodeKind
    target_id: str | None
    after: list[str]
    status: TaskNodeStatus
    attempt: int
    job_id: str | None
    next_attempt_at: datetime | None
    started_at: datetime | None
    finished_at: datetime | None
    error: str | None
    detail: dict[str, Any]


class TaskRunEvent(BaseModel):
    id: int
    node_key: str | None
    level: Literal["info", "warning", "error"]
    message: str
    detail: dict[str, Any]
    created_at: datetime


class TaskRun(BaseModel):
    """一次执行。`id` 就是执行编号：调度器、构建作业里和它有关的日志行都带 `task_run_id`。

    `kind = "workflow"`：工作流自己的一次运行（`workflow_run`，第 5 期在任务中心一起列），`id`
    是运行编号、
    `target_id` 是工作流编号，只读——详情、停止都在工作流运行记录页（`/workflows/runs?run=<编号>`）。
    触发方式按工作流的记（定时 = schedule，手动 / 接口 = manual），状态 success → succeeded、
    挂起等它自己的上游（waiting）→ running。"""

    id: str
    schedule_id: str | None
    space_id: str | None
    kind: TaskRunKind
    target_id: str
    scheduled_for: datetime | None
    trigger: TaskRunTrigger
    status: TaskRunStatus
    reason: str | None
    actor_id: str
    retry_of: str | None
    cancel_requested: bool
    retry_max: int
    retry_interval_seconds: int
    timeout_seconds: int
    created_at: datetime
    started_at: datetime | None
    finished_at: datetime | None


class TaskRunDetail(TaskRun):
    plan: dict[str, Any]
    nodes: list[TaskRunNode]
    events: list[TaskRunEvent]


class TaskRunPage(BaseModel):
    items: list[TaskRun]

    next_cursor: str | None = None


class TaskPlanNode(BaseModel):
    key: str
    kind: TaskNodeKind
    target_id: str | None
    after: list[str] = Field(default_factory=list)

    tables: list[str] = Field(default_factory=list)

    added: dict[str, str] = Field(default_factory=dict)

    reason: str | None = None


class TaskPlanRequest(BaseModel):
    """预览一个数据集计划的执行图（配置对话框里，保存之前看）。"""

    model_config = ConfigDict(extra="forbid")
    collection_id: str = Field(min_length=1, max_length=128)
    tables: list[str] = Field(default_factory=list, max_length=200)
    with_upstream: bool = True
    after: list[str] = Field(default_factory=list, max_length=50)


class TaskPlanPreview(BaseModel):
    """给对象和选项，回执行图预览（`POST /spaces/{sid}/tasks/preview`，第 2 期 Task B 实现）。"""

    nodes: list[TaskPlanNode]

    cycle: list[str] = Field(default_factory=list)

    unchecked_upstreams: list[str] = Field(default_factory=list)
    notes: list[str] = Field(default_factory=list)

    watch: list[str] = Field(default_factory=list)


class DataFreshness(BaseModel):
    """数据截至 / 下次刷新（设计 §4.3 最后一条、§4.6 最后一条）：从已有记录现推，不另存。

    数据集：现在用的那一版（最新可用版本）什么时候出的、是哪次定时任务执行出的（不是定时任务出的为空）。
    模型：它眼下读的各份数据里**最旧**的那一份（数仓直连的表读实时数据，不算，`live` 标出来）。
    `next_refresh_at` 只在有启用着的定时任务时才有（数据集自己的、所在空间生产环境的；模型取它绑的
    数据集里最早的一个）——没配定时的东西不给任何提醒，只给数据截至。"""

    as_of: datetime | None = None
    run_id: str | None = None

    source_kind: Literal["dataset", "table"] | None = None
    source_id: str | None = None
    live: bool = False
    next_refresh_at: datetime | None = None
