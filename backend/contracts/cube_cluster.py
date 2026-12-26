from __future__ import annotations

import re
from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from contracts.semantic_server import (
    ParamCheck,
    RuntimeServiceConfig,
    RuntimeServiceReport,
    Service,
)

Role = Literal["primary", "extension"]
InstanceState = Literal["joining", "online", "drained", "offline"]
DeploymentMode = Literal["pipeline", "agent", "host"]
DeploymentPhase = Literal["api", "dependencies"]


ROLE_SERVICES: dict[str, tuple[Service, ...]] = {
    "primary": ("cube", "cube-refresh-worker", "cubestore"),
    "extension": ("cube",),
}
NODE_ID_PATTERN = r"^[a-z0-9][a-z0-9-]{0,63}$"


class NodeInstanceJoin(BaseModel):
    model_config = ConfigDict(extra="forbid")
    service: Service

    url: str = Field(default="", max_length=255)

    @model_validator(mode="after")
    def _url(self) -> NodeInstanceJoin:

        if (
            self.service == "cube"
            and self.url
            and not re.fullmatch(r"https?://[^\s/]+/?", self.url)
        ):
            raise ValueError("Cube API 地址只能是 http(s)://主机:端口")
        if self.service == "cubestore" and self.url and not re.fullmatch(r"[^\s:/]+:\d+", self.url):
            raise ValueError("Cube Store 地址只能是 主机:端口")
        return self


class NodeJoin(BaseModel):
    model_config = ConfigDict(extra="forbid")
    node_id: str = Field(pattern=NODE_ID_PATTERN)
    hostname: str = Field(default="", max_length=255)
    address: str = Field(default="", max_length=255)
    agent_version: str = Field(default="", max_length=64)
    instances: list[NodeInstanceJoin] = Field(min_length=1)


class NodeJoinOut(BaseModel):
    node_id: str
    cluster_id: str
    role: Role

    secrets: dict[str, str] = Field(default_factory=dict)


class InstanceRuntime(RuntimeServiceConfig):
    version: str
    image: str


class JdbcDriverRef(BaseModel):
    """要铺到机器上的直连驱动：代理按 sha256 拉 /internal/cube/jdbc-drivers/{sha256}。"""

    driver: str
    sha256: str


class NodeRuntime(BaseModel):
    """兼容 2026-10-09 的 RuntimeConfig（revision + services）：旧代理只认这两项。"""

    revision: int
    services: dict[str, InstanceRuntime]

    jdbc: list[JdbcDriverRef] = Field(default_factory=list)

    deployment_reporting: bool = True


class InstanceReport(RuntimeServiceReport):
    ready: bool | None = None
    version: str | None = Field(default=None, max_length=16)
    error: str = Field(default="", max_length=2000)

    jars: str | None = Field(default=None, max_length=4000)


class NodeHeartbeat(BaseModel):
    model_config = ConfigDict(extra="forbid")

    node_id: str | None = Field(default=None, pattern=NODE_ID_PATTERN)
    agent_version: str = Field(default="", max_length=64)

    deployment_mode: DeploymentMode = "pipeline"

    cube_js: str | None = Field(default=None, pattern=r"^[a-f0-9]{64}$")

    jars: list[Annotated[str, Field(max_length=200)]] | None = Field(default=None, max_length=64)
    jars_error: str = Field(default="", max_length=2000)
    services: dict[Service, InstanceReport] = Field(default_factory=dict)


class InstanceOut(BaseModel):
    id: str
    service: str
    url: str
    state: InstanceState
    version: str | None
    target_version: str
    version_mismatch: bool
    drained: bool
    generation: int
    running_generation: int | None
    started_at: datetime | None
    fallback: bool
    error: str


class NodeOut(BaseModel):
    id: str
    role: Role
    hostname: str
    address: str
    agent_version: str
    last_seen_at: datetime | None
    online: bool
    local: bool
    deployment_mode: DeploymentMode = "pipeline"
    deployment_online: bool = False

    cube_js_mismatch: bool = False
    instances: list[InstanceOut]


class JobLogEntry(BaseModel):
    at: datetime
    level: Literal["info", "warn", "error"] = "info"
    message: str


class RollingJobOut(BaseModel):
    id: str
    kind: Literal["restart", "upgrade"]
    automatic: bool = False
    target_version: str | None
    instances: list[str]
    position: int

    step: str

    step_started_at: datetime | None = None
    status: Literal["running", "done", "failed"]
    error: str
    created_by: str
    created_at: datetime
    updated_at: datetime

    log: list[JobLogEntry] = Field(default_factory=list)


class ClusterOverview(BaseModel):
    id: str
    name: str
    target_version: str

    version_mismatch: bool
    nodes: list[NodeOut]

    job: RollingJobOut | None = None

    public_api_url: str = ""


class JoinTokenOut(BaseModel):
    id: str
    role: Role
    prefix: str
    created_by: str
    created_at: datetime
    revoked_at: datetime | None
    last_used_at: datetime | None


class JoinTokenCreated(JoinTokenOut):
    token: str
    command: str


class JoinTokenCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    role: Role


class TargetVersion(BaseModel):
    version: str
    cube_image: str
    cubestore_image: str


class LocalDeployment(BaseModel):
    """宿主部署进程只能执行当前升级任务下发的固定镜像和两个固定阶段。"""

    model_config = ConfigDict(extra="forbid")
    job_id: str
    version: str
    phase: DeploymentPhase

    rollback: bool = False
    images: dict[Service, str]


class LocalDeploymentResult(BaseModel):
    model_config = ConfigDict(extra="forbid")
    job_id: str = Field(min_length=1, max_length=36)
    phase: DeploymentPhase
    status: Literal["applied", "failed"]
    error: str = Field(default="", max_length=2000)


class LocalDeploymentLog(BaseModel):
    """宿主部署执行器在拉镜像、启动服务时回报的进度，原样进任务日志。"""

    model_config = ConfigDict(extra="forbid")
    job_id: str = Field(min_length=1, max_length=36)
    phase: DeploymentPhase
    level: Literal["info", "warn", "error"] = "info"
    message: str = Field(min_length=1, max_length=400)


class InstanceRestartOut(BaseModel):
    generation: int


class VersionOut(BaseModel):
    version: str

    status: Literal["stable", "trial", "unverified"]

    removed_params: list[str]
    current: bool
    published_at: datetime | None = None

    url: str = ""

    param_check: ParamCheck = Field(default_factory=ParamCheck)


class VersionsOut(BaseModel):
    versions: list[VersionOut]

    fetched_at: datetime | None
    error: str

    outbound_blocked: bool = False


class ReleaseNotesOut(BaseModel):
    version: str

    notes: str
    url: str


class TargetVersionSet(BaseModel):
    model_config = ConfigDict(extra="forbid")
    version: str = Field(pattern=r"^\d+\.\d+\.\d+$")

    deploy: bool = False


class ClusterSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")

    public_api_url: str = Field(default="", max_length=255)
