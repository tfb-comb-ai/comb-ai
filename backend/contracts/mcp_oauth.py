from __future__ import annotations

import re
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

SCOPE_READ = "mcp:read"


SCOPE_QUERY = "mcp:query"

SCOPE_SQL = "mcp:sql"

SCOPE_REPORTS = "mcp:reports"

SCOPE_FACTORY = "mcp:factory"

SCOPE_PROPOSE = "mcp:propose"


SCOPE_WRITE = "mcp:write"


SCOPE_SOURCE = "mcp:source"

READ_GROUPS = (SCOPE_QUERY, SCOPE_SQL, SCOPE_REPORTS, SCOPE_FACTORY)

SCOPE_GROUPS = (*READ_GROUPS, SCOPE_SOURCE, SCOPE_WRITE, SCOPE_PROPOSE)

SCOPES = (SCOPE_READ, *SCOPE_GROUPS)


McpScope = Literal[
    "mcp:read",
    "mcp:query",
    "mcp:sql",
    "mcp:reports",
    "mcp:factory",
    "mcp:source",
    "mcp:write",
    "mcp:propose",
]

ClientSource = Literal["dcr", "cimd"]
ClientAuthMethod = Literal["none", "client_secret_basic", "client_secret_post"]


class McpOAuthSettings(BaseModel):
    """`issuer` 为空 = 没配平台对外地址（`CONSOLE_BASE_URL`），整个 OAuth 不开放、
    开关打开也不生效。"""

    model_config = ConfigDict(extra="forbid")

    enabled: bool
    default_login_provider: str | None = None
    issuer: str | None = None

    resources: list[str] = Field(default_factory=list)
    updated_by: str = ""
    updated_at: datetime | None = None


class McpOAuthSettingsSave(BaseModel):
    """只改带了的字段。`default_login_provider` 为空 = 授权要登录时显示平台登录页。"""

    model_config = ConfigDict(extra="forbid")

    enabled: bool | None = None
    default_login_provider: str | None = Field(default=None, max_length=64)


class OAuthClientUser(BaseModel):
    """管理员看客户端时“谁在用它”的一个人：本人还有效的授权合起来。
    `user_id` 只给界面当 key，显示用名字和邮箱（选人的规矩：不显示编号）。"""

    model_config = ConfigDict(extra="forbid")

    user_id: str
    name: str
    email: str = ""

    scopes: list[str] = Field(default_factory=list)
    last_used_at: datetime | None = None


class OAuthClientOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    client_id: str
    client_name: str
    source: ClientSource
    auth_method: ClientAuthMethod

    redirect_hosts: list[str]

    verified: bool = False

    trusted_by_policy: bool = False

    blocked: bool = False
    created_at: datetime
    last_used_at: datetime | None = None

    active_grants: int = 0

    max_scopes: list[str] | None = None

    created_ip: str = ""

    users: list[OAuthClientUser] = Field(default_factory=list)


class OAuthClientRef(BaseModel):
    """客户端编号可能是一个 https 地址（CIMD），放不进路径，放请求体。"""

    model_config = ConfigDict(extra="forbid")

    client_id: str = Field(min_length=1, max_length=2048)


class OAuthClientBlock(OAuthClientRef):
    blocked: bool


class OAuthClientScopes(OAuthClientRef):
    """`max_scopes`：分组（`SCOPE_GROUPS`），`None` = 不限。收紧后下一次请求就按新上限算
    （已经发出的令牌、记住的同意都一样）。"""

    max_scopes: list[str] | None = Field(default=None, max_length=len(SCOPE_GROUPS))


ConsentRule = Literal["member_consent_off", "member_scopes"]


class OAuthConsentLimit(BaseModel):
    """本企业的授权策略让这次不能同意 / 收窄了权限（规则名 + 参数，文案在前端）：
    - `member_consent_off`：本企业不允许成员自行授权外部 AI 客户端（只有管理员能授权）；
    - `member_scopes`：成员自行授权最多只能给 `allowed` 这几组，这次要的里 `dropped` 被收掉了
      （`allowed` 和这次要的交集为空时不能同意）。"""

    model_config = ConfigDict(extra="forbid")

    rule: ConsentRule
    allowed: list[str] = Field(default_factory=list)
    dropped: list[str] = Field(default_factory=list)


class OAuthPolicy(BaseModel):
    """一个租户自己的外部 AI 客户端授权策略。本租户的管理员读写。"""

    model_config = ConfigDict(extra="forbid")

    member_consent: bool = True

    member_scopes: list[str] | None = None

    trusted_hosts: list[str] = Field(default_factory=list)

    oauth_enabled: bool = False

    tenant_enabled: bool = True
    updated_by: str = ""
    updated_at: datetime | None = None


_LABEL = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
_TRUSTED_HOST = re.compile(rf"^(?:\*\.(?={_LABEL}\.{_LABEL}))?(?:{_LABEL}\.)*{_LABEL}$")


def normalize_trusted_host(value: str) -> str:

    raw = value.strip().lower().removesuffix(".")
    head, sep, port = raw.rpartition(":")
    if sep and head and port.isdigit():
        raw = head
    if len(raw) > 253 or not _TRUSTED_HOST.match(raw):
        raise ValueError(
            "可信来源只收主机名（如 claude.ai，或 *.example.com 匹配一层子域）："
            f"{value.strip()[:200]}"
        )
    return raw


class OAuthPolicySave(BaseModel):
    """只改带了的字段。`member_scopes` 显式写 `null` 或全选 = 不限；不能是空列表
    （完全不让成员授权请关掉 `member_consent`）。`trusted_hosts` 只收主机名，带协议 / 路径 /
    写法不对的通配 422。"""

    model_config = ConfigDict(extra="forbid")

    member_consent: bool | None = None
    member_scopes: list[str] | None = Field(default=None, max_length=len(SCOPES))
    trusted_hosts: list[str] | None = Field(default=None, max_length=100)

    @field_validator("trusted_hosts")
    @classmethod
    def _hosts(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            return None
        return [normalize_trusted_host(h) for h in value if h.strip()]


class OAuthConsentInfo(BaseModel):
    """同意页显示什么。`skip`：不用再问（`remembered` 同意过同样的作用域、
    `trusted_host` 已验证来源的主机名在本企业策略的可信来源里），
    页面直接替用户点“同意”——判断在服务端，页面不自己猜。"""

    model_config = ConfigDict(extra="forbid")

    request: str
    client_id: str
    client_name: str
    client_uri: str | None = None
    source: ClientSource
    redirect_host: str

    loopback: bool
    scopes: list[str]

    groups: list[str] = Field(default_factory=list)

    checked: list[str] = Field(default_factory=list)
    resource: str
    skip: Literal["remembered", "trusted_host"] | None = None

    limits: list[OAuthConsentLimit] = Field(default_factory=list)

    can_approve: bool = True

    error: str | None = None
    error_description: str | None = None


class OAuthConsentDecision(BaseModel):
    model_config = ConfigDict(extra="forbid")

    request: str = Field(min_length=1, max_length=64)
    approve: bool

    scopes: list[str] | None = Field(default=None, max_length=len(SCOPE_GROUPS))


class OAuthConsentResult(BaseModel):
    """浏览器接着去的地址：客户端的回调（带 `code` 或 `error`、`state`、`iss`）。"""

    model_config = ConfigDict(extra="forbid")

    redirect: str


class OAuthDeviceLookup(BaseModel):
    """验证页提交的用户验证码（放请求体，不进访问日志的地址里）。大小写、空格、连字符不计较。"""

    model_config = ConfigDict(extra="forbid")

    user_code: str = Field(min_length=1, max_length=64)


class OAuthDeviceInfo(BaseModel):
    """设备授权（RFC 8628）的验证页显示什么；各项含义同 `OAuthConsentInfo`。
    没有 `skip`：设备授权一律要人当面确认。"""

    model_config = ConfigDict(extra="forbid")

    client_name: str
    groups: list[str] = Field(default_factory=list)

    checked: list[str] = Field(default_factory=list)
    limits: list[OAuthConsentLimit] = Field(default_factory=list)
    can_approve: bool


class OAuthDeviceDecision(OAuthDeviceLookup):
    approve: bool

    scopes: list[str] | None = Field(default=None, max_length=len(SCOPE_GROUPS))


class OAuthGrantOut(BaseModel):
    """「已授权的应用」的一行：我授权过的一个客户端（同一客户端的几次授权并成一行）。
    豆包工作这类客户端每台设备各自登记一个客户端编号，所以一行就是一台设备上的一个客户端；
    设备信息取这个客户端最近一次授权的。"""

    model_config = ConfigDict(extra="forbid")

    client_id: str
    client_name: str
    redirect_hosts: list[str]
    scopes: list[str]
    resources: list[str]
    created_at: datetime
    last_used_at: datetime | None = None

    device: str | None = None

    authorized_ip: str | None = None

    client_created_ip: str | None = None
