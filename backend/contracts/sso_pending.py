from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

PendingStatus = Literal["pending", "bound", "created", "ignored"]


class SsoPendingCandidate(BaseModel):
    """一个候选账号（给管理员挑）。"""

    model_config = ConfigDict(extra="forbid")

    id: str
    code: str
    display_name: str = ""
    email: str = ""
    role: str = "viewer"


class SsoPendingOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    tenant_id: str
    provider_id: str
    provider_name: str = ""

    subject: str
    display_name: str = ""
    email: str = ""

    match_value: str = ""

    reason: str
    message: str = ""
    candidates: list[SsoPendingCandidate] = Field(default_factory=list)
    attempts: int = 1
    status: PendingStatus = "pending"
    created_at: datetime
    updated_at: datetime


class SsoPendingBind(BaseModel):
    model_config = ConfigDict(extra="forbid")

    user_id: str = Field(min_length=1, max_length=36)


class SsoBatchRow(BaseModel):
    """按企业邮箱批量绑定的一行：只列唯一、精确对上的。"""

    model_config = ConfigDict(extra="forbid")

    pending_id: str
    provider_id: str
    display_name: str = ""
    match_value: str
    account: SsoPendingCandidate

    admin: bool = False


class SsoBatchBind(BaseModel):
    model_config = ConfigDict(extra="forbid")

    pending_ids: list[str] = Field(default_factory=list, max_length=2000)

    include_admins: list[str] = Field(default_factory=list, max_length=2000)


class SsoBatchResult(BaseModel):
    model_config = ConfigDict(extra="forbid")

    bound: int
    skipped: int


__all__ = [
    "PendingStatus",
    "SsoBatchBind",
    "SsoBatchResult",
    "SsoBatchRow",
    "SsoPendingBind",
    "SsoPendingCandidate",
    "SsoPendingOut",
]
