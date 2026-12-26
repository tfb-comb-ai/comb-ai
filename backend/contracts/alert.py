from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

AlertChannelKind = Literal["feishu", "wecom", "dingtalk", "email"]
AlertEvent = Literal[
    "failure",
    "recovery",
    "skipping",
    "stale",
    "heartbeat",
    "heartbeat_ok",
    "delivery_failing",
    "test",
]
AlertDeliveryStatus = Literal["pending", "ok", "failed"]


class AlertChannelSave(BaseModel):
    """新建 / 修改一个渠道。

    - 飞书 / 企业微信 / 钉钉群机器人：`url` 新建必填；修改时不填（null）= 保留原值。
      `secret` 是可选的签名密钥（飞书、钉钉）：null = 保留原值，空字符串 = 去掉。
    - 邮件：`recipients`（发信服务用部署时的环境变量，没配时不能建）。
    - `only_platform` 只对全局渠道有意义：只收平台级的告警
      （心跳停了、告警发不出去），不收各空间的执行失败。
    """

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    kind: AlertChannelKind
    name: str = Field(min_length=1, max_length=200)
    url: str | None = Field(default=None, max_length=2000)
    secret: str | None = Field(default=None, max_length=500)
    recipients: list[str] = Field(default_factory=list, max_length=50)
    enabled: bool = True
    only_platform: bool = False


class AlertChannel(BaseModel):
    id: str
    scope: Literal["space", "global"]
    space_id: str | None
    kind: AlertChannelKind
    name: str
    enabled: bool
    only_platform: bool

    url_configured: bool
    url_hint: str | None
    secret_configured: bool

    recipients: list[str]
    recipient_count: int = 0
    created_by: str
    updated_by: str
    created_at: datetime
    updated_at: datetime

    last_status: AlertDeliveryStatus | None = None
    last_sent_at: datetime | None = None


class AlertChannelList(BaseModel):
    items: list[AlertChannel]

    email_available: bool
    email_unavailable_reason: str | None = None

    can_edit: bool = False


class AlertDelivery(BaseModel):
    id: str
    channel_id: str
    channel_name: str
    event: AlertEvent
    title: str
    status: AlertDeliveryStatus
    attempt: int
    error: str | None
    schedule_id: str | None
    run_id: str | None
    created_at: datetime
    sent_at: datetime | None


class AlertTestResult(BaseModel):
    ok: bool
    error: str | None = None
