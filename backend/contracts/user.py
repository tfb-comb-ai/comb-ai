from __future__ import annotations

import re
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from contracts.common import Locale
from contracts.mcp_oauth import McpScope

UserRole = Literal["admin", "viewer"]
PageOpenMode = Literal["app_tabs", "browser_tabs"]


CODE_PATTERN = re.compile(r"^[a-z0-9][a-z0-9._-]{0,63}$")


def normalize_code(value: str) -> str:

    value = value.strip().lower()
    if not CODE_PATTERN.match(value):
        raise ValueError("登录码只能用小写字母、数字和 . _ -，且以字母或数字开头")
    return value


class UserInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class UserPreferences(UserInput):
    """本人展示偏好，保存时仅更新明确传入的字段。

    locale=None 清除账号语言选择，客户端使用本地选择或中文默认值。
    页面默认在系统子标签页打开；浏览器标签页模式也是账号偏好，不跟随空间。
    """

    locale: Locale | None = None
    page_open_mode: PageOpenMode = "app_tabs"


class UserIdentityOut(UserInput):
    """一条第三方身份绑定。**一个人可以绑多个**：换了 IdP、同时接了两家公司的
    目录，都不该变成两个账号。"""

    id: str

    provider_id: str
    provider_label: str = ""
    icon: str = "generic"
    issuer: str

    subject: str
    email: str = ""
    linked_at: str | None = None


class UserSummary(UserInput):
    """列表页要的东西。**永远不含口令哈希和令牌哈希**。"""

    id: str
    tenant_id: str

    code: str
    email: str = ""
    email_verified: bool = False
    display_name: str = ""
    role: UserRole
    enabled: bool

    remark: str = ""

    identities: list[UserIdentityOut] = Field(default_factory=list)

    has_password: bool = False

    can_change_password: bool = False

    token_count: int = 0
    created_at: str | None = None
    last_login_at: str | None = None

    source_provider_id: str = ""
    source_label: str = ""

    directory_groups: list[str] = Field(default_factory=list)

    manager_id: str = ""
    manager_name: str = ""
    manager_manual: bool = False
    manager_pending: bool = False

    self_signup: bool = False


class UserCreate(UserInput):
    """**先建账号、再等人登录**，而不是反过来。

    原来账号只在 OIDC 首次登录时才出现，后果是管理员在同事第一次登录之前
    什么都做不了：加不进空间、提不了权、连名字都打不出来。先建一行之后，
    这个人第一次用 SSO 登录时按邮箱归并到这一行，权限已经在那儿等着他了。
    """

    code: str = Field(min_length=1, max_length=64)
    email: str = Field(default="", max_length=320)
    display_name: str = Field(default="", max_length=200)
    role: UserRole = "viewer"
    remark: str = Field(default="", max_length=500)

    password: str = Field(default="", max_length=200)

    @field_validator("code")
    @classmethod
    def _code(cls, value: str) -> str:
        return normalize_code(value)


class UserPatch(UserInput):
    """改哪一项就传哪一项。`None` = 不动，不是"清空"。"""

    code: str | None = Field(default=None, min_length=1, max_length=64)
    email: str | None = Field(default=None, max_length=320)
    display_name: str | None = Field(default=None, max_length=200)
    role: UserRole | None = None
    enabled: bool | None = None
    remark: str | None = Field(default=None, max_length=500)

    @field_validator("code")
    @classmethod
    def _code(cls, value: str | None) -> str | None:
        return None if value is None else normalize_code(value)


class UserManagerSet(UserInput):
    """平台管理员手动设直属上级：给账号编号 = 手动（目录同步不再覆盖）；`null` = 回到跟随目录。"""

    manager_id: str | None = None


class PasswordSet(UserInput):
    """管理员设/重置口令，或本人改自己的。

    改完之后这个账号的所有已签发令牌立刻失效（`auth_version` +1）——
    否则重置口令这件事只挡住了下一次登录，挡不住已经泄漏出去的那个 token。
    """

    password: str = Field(min_length=8, max_length=200)


class UserTokenOut(UserInput):
    """一把 API 令牌的元数据。**永远不含明文**——明文只在创建那一刻给一次。"""

    id: str
    name: str
    enabled: bool = True

    prefix: str = ""
    created_at: str | None = None
    last_used_at: str | None = None
    expires_at: str | None = None

    scopes: list[str] | None = None


class UserTokenCreate(UserInput):
    """建一把新令牌。

    **名字是必填的。** 一个人有好几把的时候，"这把是哪儿在用"只能靠名字回答，
    而撤销一把没有名字的令牌等于抽签。
    """

    name: str = Field(min_length=1, max_length=100)

    expires_in_days: int = Field(default=90, ge=0, le=3650)

    scopes: list[McpScope] | None = Field(default=None, min_length=1)


class UserTokenIssued(UserInput):
    """新建令牌的返回值。`token` 只有这一次能拿到。"""

    token: str
    record: UserTokenOut


__all__ = [
    "CODE_PATTERN",
    "normalize_code",
    "UserIdentityOut",
    "UserTokenCreate",
    "UserTokenIssued",
    "UserTokenOut",
    "PageOpenMode",
    "PasswordSet",
    "UserManagerSet",
    "UserCreate",
    "UserPatch",
    "UserPreferences",
    "UserRole",
    "UserSummary",
]


class DirectorySource(BaseModel):
    """能拉用户清单的 SSO（目前只有 Microsoft Entra ID）。"""

    id: str
    name: str


class DirectoryGroup(BaseModel):
    """SSO 目录（Microsoft Entra）里的一个组。"""

    id: str
    name: str
    description: str = ""


class DirectoryMember(BaseModel):
    """组里的一个人。`existing_code` 非空 = 平台里已经有这个人（按目录编号或邮箱），导入时跳过。"""

    id: str
    name: str = ""
    email: str = ""
    enabled: bool = True
    existing_code: str = ""

    department: str = ""
    job_title: str = ""


class DirectoryImport(BaseModel):
    """从组里挑人导入。**只传编号**：人的信息由服务端重新从目录读，不信浏览器传来的名字和邮箱。"""

    model_config = ConfigDict(extra="forbid")

    group_id: str = Field(default="", max_length=128)
    member_ids: list[str] = Field(min_length=1, max_length=2000)
    role: UserRole = "viewer"


class DirectoryImportResult(BaseModel):
    created: list[str] = Field(default_factory=list)
    skipped: list[str] = Field(default_factory=list)


class DirectorySyncResult(BaseModel):
    """按目录核对离职 / 停用的结果。"""

    checked: int = 0
    disabled: list[str] = Field(default_factory=list)
    skipped: list[str] = Field(default_factory=list)


class UserLookupRequest(BaseModel):
    """界面上显示「谁」的地方一次认一批编号（`POST /users/lookup`）。"""

    model_config = ConfigDict(extra="forbid")

    ids: list[str] = Field(max_length=500)


class UserRef(BaseModel):
    """一个编号对应的人（或系统 / 外部调用方），给日志、作业、审批、版本记录里的「谁」显示用。

    界面上显示名字，点开再看编号和其他信息。最小披露照旧：**不是本租户管理员只给名字**，登录码、邮箱、
    登录方式、启用状态为空 / None。别的租户的编号、删掉的账号都是 `unknown`。"""

    id: str

    kind: Literal["user", "system", "client", "unknown"]
    display_name: str = ""
    code: str = ""
    email: str = ""

    sources: list[str] | None = None
    enabled: bool | None = None
