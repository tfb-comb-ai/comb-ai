from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

InboxKind = Literal[
    "approve", "returned", "failed", "import_data", "sso_pending", "row_policy_stale"
]


NoticeKind = Literal[
    "approved",
    "returned",
    "live",
    "live_failed",
    "build_failed",
    "imported",
    "import_failed",
    "data_applied",
]


class InboxResource(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: str
    code: str


class InboxTodo(BaseModel):
    """一件等这个人处理的事。处理完（批准、再次申请、重新上线……）下次就不再返回。"""

    model_config = ConfigDict(extra="forbid")

    kind: InboxKind

    source: Literal["publish", "apply"] | None = None

    id: str

    space_id: str | None = None
    space_name: str = ""
    title: str = ""
    resources: list[InboxResource] = Field(default_factory=list)

    actor: str = ""
    actor_name: str = ""

    detail: str = ""

    count: int = 1

    stale: Literal["failed", "stale", "paused"] | None = None
    at: datetime


class InboxNotice(BaseModel):
    """一件发生过的事，只给收件人本人。"""

    model_config = ConfigDict(extra="forbid")

    id: str
    kind: NoticeKind

    source: Literal["change", "apply", "deployment", "data"]
    ref_id: str
    space_id: str | None = None
    space_name: str = ""
    title: str = ""
    resources: list[InboxResource] = Field(default_factory=list)
    actor: str = ""
    actor_name: str = ""
    detail: str = ""
    read: bool
    at: datetime


class Inbox(BaseModel):
    model_config = ConfigDict(extra="forbid")

    items: list[InboxTodo]

    notices: list[InboxNotice]


class InboxRead(BaseModel):
    """标已读：只对本人的通知起作用，别的编号不理会。"""

    model_config = ConfigDict(extra="forbid")

    ids: list[str] = Field(min_length=1, max_length=200)
