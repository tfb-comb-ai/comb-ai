from __future__ import annotations

from datetime import datetime
from typing import Any, Literal, Protocol, runtime_checkable

from pydantic import BaseModel, ConfigDict, Field

from contracts.common import QuotedIdentifier
from contracts.query import Column

MAX_ROW_LIMIT = 5_000


class ExternalSource(BaseModel):
    """从一个数据源现场取一段数据，在这次查询里当一张表用。

    **为什么要显式声明，而不是让人直接在 SQL 里写 `dw.public.dim`。**
    那需要解析 SQL 找出哪些表引用指向外部——解析是脆的，而且藏起了真正的代价：
    外部那一侧是**先整段取回再 join** 的，没有谓词下推。逼你在这里写出
    `WHERE`，正是这个方案要人负责的部分。

    取回走的是和数据库直连节点同一条路：单条 SELECT 闸门 + 超行数直接报错
    （不截断——截断着往下 join 会产出一份看起来正常、其实少了一截的结果）。
    """

    model_config = ConfigDict(extra="forbid")

    alias: QuotedIdentifier
    connection_id: str = Field(min_length=1, max_length=64)
    sql: str = Field(min_length=1, max_length=20_000)

    max_rows: int = Field(default=100_000, ge=1, le=2_000_000)


class SqlRequest(BaseModel):
    """一次 SQL 执行请求。"""

    model_config = ConfigDict(extra="forbid")

    sql: str = Field(min_length=1, max_length=20_000)

    connection_id: str | None = Field(default=None, min_length=1, max_length=64)

    schema_name: str = Field(default="", max_length=128, pattern=r"^[^\x00-\x1f\x7f]*$")

    version: str | None = None
    limit: int = Field(default=500, ge=1, le=MAX_ROW_LIMIT)

    sources: list[ExternalSource] = Field(default_factory=list, max_length=4)


class SqlResult(BaseModel):
    """执行结果。形状与 QueryResult 一致，前端的结果表可以直接复用。"""

    model_config = ConfigDict(extra="forbid")

    columns: list[Column]
    rows: list[list[Any]]
    row_count: int

    truncated: bool
    duration_ms: int

    versions: dict[str, str]

    live_sources: dict[str, int] = Field(default_factory=dict)


class SqlCount(BaseModel):
    """一条查询的总行数（结果被行数上限截断时，前端在后台另外要一次）。"""

    model_config = ConfigDict(extra="forbid")

    total: int


class SqlValidation(BaseModel):
    """只校验不执行的结果（PREPARE）。"""

    model_config = ConfigDict(extra="forbid")

    ok: bool

    error: str | None = None


class SqlColumn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str
    label: str = ""
    description: str = ""
    type: str


class SqlDataset(BaseModel):
    """一张用户可以 SELECT 的表。前端拿它做补全和字段树。"""

    model_config = ConfigDict(extra="forbid")

    name: str

    label: str = ""
    source_id: str

    database: str = "main"

    conflict_with: list[str] = Field(default_factory=list)
    columns: list[SqlColumn] = Field(default_factory=list)


class SqlSchema(BaseModel):
    model_config = ConfigDict(extra="forbid")

    datasets: list[SqlDataset] = Field(default_factory=list)


class SqlHistoryEntry(BaseModel):
    """一条执行历史。点击可回填编辑器。"""

    model_config = ConfigDict(extra="forbid")

    id: str
    sql: str
    version_spec: str | None

    source_kind: Literal["platform", "connection"] | None = None
    connection_id: str | None = None
    status: Literal["success", "failed"]
    row_count: int | None
    duration_ms: int | None
    error: str | None
    executed_at: datetime


@runtime_checkable
class SqlConsole(Protocol):
    def describe(self) -> SqlSchema: ...
    def validate(self, request: SqlRequest) -> SqlValidation: ...
    def execute(self, request: SqlRequest) -> SqlResult: ...


__all__ = [
    "ExternalSource",
    "MAX_ROW_LIMIT",
    "SqlColumn",
    "SqlConsole",
    "SqlDataset",
    "SqlHistoryEntry",
    "SqlRequest",
    "SqlResult",
    "SqlSchema",
    "SqlValidation",
]
