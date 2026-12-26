from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel

McpCallScope = Literal["tenant", "spaces", "self"]


class McpCallEntry(BaseModel):
    id: int
    request_id: str
    occurred_at: datetime
    actor_type: str
    actor_id: str
    actor_name: str = ""
    via: str
    client_id: str | None = None
    tool: str
    model_id: str | None = None
    model_name: str = ""
    view: str | None = None
    space_id: str | None = None
    status: str
    error_code: str | None = None
    error: str | None = None
    rows: int | None = None
    truncated: bool | None = None
    duration_ms: int

    args_summary: dict[str, Any]


class McpCallDetail(McpCallEntry):
    """点开一条：完整参数（含筛选值，令牌 / 密钥类字段写入前已去掉）和截断后的结果
    （前 100 行 / 64KB）。超过 64KB 的存成 `{"truncated_text": 前 64KB 的 JSON 文本}`。
    异步写入前的那一两秒里查不到明细，两项都是 null。"""

    arguments: Any = None
    arguments_truncated: bool = False
    result: Any = None
    result_truncated: bool = False


class McpCallPage(BaseModel):
    scope: McpCallScope
    items: list[McpCallEntry]

    next_cursor: int | None = None


class McpCallStat(BaseModel):
    key: str
    label: str = ""
    calls: int
    errors: int
    p50_ms: int
    p90_ms: int
    last_at: datetime


class McpCallSummary(BaseModel):
    scope: McpCallScope

    group_by: Literal["user", "model", "tool", "day"]
    since: datetime
    until: datetime
    rows: list[McpCallStat]
