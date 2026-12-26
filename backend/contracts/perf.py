from __future__ import annotations

from datetime import datetime
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from contracts.query import NativeQueryRequest

PerfLayer = Literal["prepare", "network", "platform", "cube", "database", "postprocess", "render"]
PerfSeverity = Literal["high", "medium", "info"]


PerfAction = Literal[
    "try_time_range", "try_limit", "try_granularity", "ask_assistant", "contact_admin", "none"
]
PerfStatus = Literal["queued", "running", "done", "failed"]
PerfSource = Literal["chart", "dashboard", "trial", "record"]


RequestId = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9-]{1,36}$")]


class PerfStage(BaseModel):
    """一段耗时。`ms` 为空 = 没量到（比如从监控记录进来，没有浏览器那几段）。

    `detail` 放这一段内部的细分，约定：platform = `{"resolve": ms, "authorize": ms}`，
    cube = `{"cube_meta": ms, "cube_load": ms}`；规则 `cube_compile` 读 `cube_meta`。"""

    model_config = ConfigDict(extra="forbid")

    layer: PerfLayer
    ms: int | None
    detail: dict[str, int | str] = Field(default_factory=dict)


class PerfFinding(BaseModel):
    model_config = ConfigDict(extra="forbid")

    rule: str
    severity: PerfSeverity
    layer: PerfLayer

    params: dict[str, str | int | float] = Field(default_factory=dict)
    action: PerfAction

    node: int | None = None

    estimated: bool = False


class ClientTimingIn(BaseModel):
    """浏览器自己量到的那几段（适配层平时只在内存里留最近一次，点分析时带上来）。"""

    model_config = ConfigDict(extra="forbid")

    prepare_ms: int | None = Field(default=None, ge=0)
    network_ms: int | None = Field(default=None, ge=0)
    render_ms: int | None = Field(default=None, ge=0)

    server_ms: dict[str, Annotated[int, Field(ge=0)]] = Field(default_factory=dict, max_length=32)
    bytes: int | None = Field(default=None, ge=0)
    rows: int | None = Field(default=None, ge=0)

    request_ids: list[RequestId] = Field(default_factory=list, max_length=20)


class PerfAnalysisSubmit(BaseModel):
    model_config = ConfigDict(extra="forbid")

    request: NativeQueryRequest
    source: PerfSource
    report_id: str | None = Field(default=None, max_length=128)
    tile_id: str | None = Field(default=None, max_length=128)
    client: ClientTimingIn | None = None


class PerfPreviewSubmit(PerfAnalysisSubmit):
    """试查询里的分析：模型还在草稿里，要钉住变更的预览产物，所以多带这三个编号。"""

    space_id: str = Field(min_length=1, max_length=64)
    change_id: str = Field(min_length=1, max_length=64)
    artifact_id: str = Field(min_length=1, max_length=128)


class PerfAnalysisResult(BaseModel):
    model_config = ConfigDict(extra="forbid")

    stages: list[PerfStage]

    plan: list[dict[str, Any]] | None = None

    plan_mode: Literal["analyze", "estimate", "none"] = "none"
    sql: str = ""
    findings: list[PerfFinding] = Field(default_factory=list)

    cube: dict[str, int] = Field(default_factory=dict)


class PerfAnalysisOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    status: PerfStatus

    queue_position: int | None = None
    error: str | None = None
    created_at: datetime
    finished_at: datetime | None = None
    result: PerfAnalysisResult | None = None


PerfRecordSource = Literal[
    "chart", "dashboard", "trial", "explore", "dataapp", "assistant", "export", "api"
]


class PerfMonitoringSettings(BaseModel):
    """平台总开关。关着时各空间的监控清单都不生效。"""

    model_config = ConfigDict(extra="forbid")

    enabled: bool = False
    updated_by: str = ""
    updated_at: datetime | None = None


class PerfMonitoringSettingsSave(BaseModel):
    model_config = ConfigDict(extra="forbid")

    enabled: bool


class PerfWatchOut(BaseModel):
    """空间里一个模型的监控状态。`enabled` = 有一行且没到期；到期的行还在，`expired` 为真
    （界面要写「已到期」），关掉才删行。"""

    model_config = ConfigDict(extra="forbid")

    model_id: str
    name: str
    enabled: bool
    enabled_by: str | None = None
    enabled_by_name: str | None = None
    enabled_at: datetime | None = None
    expires_at: datetime | None = None
    expired: bool = False


class PerfWatchList(BaseModel):
    model_config = ConfigDict(extra="forbid")

    platform_enabled: bool
    models: list[PerfWatchOut]


class PerfWatchUpdate(BaseModel):
    """打开 / 关闭。再打开一次 = 以这一次为准，到期时间从现在起重新算（幂等）。"""

    model_config = ConfigDict(extra="forbid")

    enabled: bool
    hours: Literal[1, 24, 168] = 24


class PerfClientTimingReport(BaseModel):
    """浏览器取数之后补报自己量到的 ①准备 ②网络 ⑦渲染（`X-Shuzi-Perf-Record: 1` 才报）。"""

    model_config = ConfigDict(extra="forbid")

    request_id: RequestId
    timing: ClientTimingIn


class PerfRecordItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: int
    occurred_at: datetime
    request_id: str
    model_id: str
    source: PerfRecordSource
    report_id: str | None = None
    tile_id: str | None = None
    actor_id: str
    status: str
    row_count: int
    total_ms: int


class PerfRecordList(BaseModel):
    model_config = ConfigDict(extra="forbid")

    items: list[PerfRecordItem]

    next_before_id: int | None = None


class PerfRecordDetail(PerfRecordItem):
    request: dict[str, Any]

    stages: list[PerfStage]

    cube: dict[str, int] = Field(default_factory=dict)

    findings: list[PerfFinding] = Field(default_factory=list)


class PerfSummaryRow(BaseModel):
    """按模型的汇总，人人（编辑者以上）可看，不含发起人和查询条件。"""

    model_config = ConfigDict(extra="forbid")

    model_id: str
    count: int

    slow_count: int
    slowest_ms: int
