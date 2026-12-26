from __future__ import annotations

from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

from contracts.common import Identifier
from contracts.query import NativeQueryRequest, NativeQueryResult


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class CubeLogFilter(_Strict):
    """筛选只留成员与运算符（and / or 嵌套），不留值。"""

    member: str | None = Field(default=None, max_length=200)
    operator: str | None = Field(default=None, max_length=32)
    and_: list[CubeLogFilter] | None = Field(default=None, alias="and", max_length=50)
    or_: list[CubeLogFilter] | None = Field(default=None, alias="or", max_length=50)


class CubeLogTimeDimension(_Strict):
    dimension: str | None = Field(default=None, max_length=200)
    granularity: str | None = Field(default=None, max_length=32)


class CubeLogQuery(_Strict):
    measures: list[Annotated[str, Field(max_length=200)]] = Field(
        default_factory=list, max_length=100
    )
    dimensions: list[Annotated[str, Field(max_length=200)]] = Field(
        default_factory=list, max_length=100
    )
    time_dimensions: list[CubeLogTimeDimension] = Field(default_factory=list, max_length=20)
    filters: list[CubeLogFilter] = Field(default_factory=list, max_length=50)
    limit: int | None = Field(default=None, ge=0)


class CubeLogEvent(_Strict):
    at: datetime
    level: Literal["info", "warn", "error"]
    message: str = Field(min_length=1, max_length=100)
    request_id: str | None = Field(default=None, max_length=64)
    duration_ms: int | None = Field(default=None, ge=0, le=2_000_000_000)

    queue_ms: int | None = Field(default=None, ge=0, le=2_000_000_000)
    queue_size: int | None = Field(default=None, ge=0, le=2_000_000_000)
    api_type: str | None = Field(default=None, max_length=32)
    tenant: str | None = Field(default=None, max_length=64)
    model: str | None = Field(default=None, max_length=64)
    error: str | None = Field(default=None, max_length=500)
    warning: str | None = Field(default=None, max_length=500)
    query: CubeLogQuery | None = None

    waiting_for: str | None = Field(default=None, max_length=64)


class CubeLogBatch(_Strict):
    instance: str = Field(min_length=1, max_length=200)
    dropped: int = Field(default=0, ge=0)
    events: list[CubeLogEvent] = Field(max_length=500)


class CubeSqlAuth(_Strict):
    """cube.js checkSqlAuth 转来的 PG 登录：用户名是语义模型 ID，密码是个人访问令牌。

    Cube 的 checkSqlAuth 拿不到连接串里的库名，所以模型只能放在用户名里。
    """

    user: Identifier
    password: str = Field(min_length=1, max_length=512)


class CubeSqlSession(_Strict):
    """SQL 通道每次查询的复查：上下文由后端签出、Cube 原样带回，客户端改不了。

    `credential` 是 PG 端口登录用的令牌记录 ID（sql-auth 一定带上）。没有它的只有一种：
    平台 MCP 的 `cube_sql_query` 由后端按调用者现签的一次性上下文（经 `/cubesql`，一条查询一个
    短期 JWT，签之前刚按调用者解析过模型授权和快照），这时复查账号还在、没停用。"""

    tenant: str = Field(pattern=r"^[A-Za-z0-9_-]{1,64}$")
    actor: str = Field(min_length=1, max_length=64)
    artifact: str = Field(min_length=1, max_length=64)
    credential: str | None = Field(default=None, min_length=1, max_length=36)


class CubeInstanceStatus(BaseModel):
    instance: str
    ready: bool
    latency_ms: int | None = None
    calls_24h: int = 0
    errors_24h: int = 0
    p95_ms: int | None = None


class CubeUsageDay(BaseModel):
    day: str
    calls: int
    errors: int


class CubeUsageModel(BaseModel):
    model_id: str | None
    calls: int
    errors: int
    p50_ms: int | None
    p95_ms: int | None


class CubeUsage(BaseModel):
    daily: list[CubeUsageDay]
    models: list[CubeUsageModel]


class QueryLogItem(BaseModel):
    id: int
    occurred_at: datetime
    kind: str
    status: str
    model_id: str | None
    instance: str | None
    actor_id: str | None
    metrics: list[str]
    dimensions: list[str]
    row_count: int
    duration_ms: int
    error: str | None


class QueryLogPage(BaseModel):
    items: list[QueryLogItem]
    next_before_id: int | None = None


class EngineLogItem(BaseModel):
    id: int
    occurred_at: datetime
    instance: str
    level: str
    message: str
    request_id: str | None
    model_key: str | None
    duration_ms: int | None
    detail: dict


class EngineLogPage(BaseModel):
    items: list[EngineLogItem]
    next_before_id: int | None = None


class CubeInspectRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    request: NativeQueryRequest
    instance: str | None = Field(default=None, max_length=200)
    compile_only: bool = False


class CubeInspectResult(BaseModel):
    cube_query: dict
    sql: str
    params: list
    instance: str | None
    duration_ms: int
    result: NativeQueryResult | None = None
