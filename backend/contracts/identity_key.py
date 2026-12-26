from __future__ import annotations

import re
from typing import Final, Literal

from pydantic import BaseModel, ConfigDict, Field

KEY_ID_PATTERN: Final = re.compile(r"^[a-z][a-z0-9_]{0,31}$")
BUILTIN_MATCHES: Final = frozenset({"code", "email", "name"})

KeyState = Literal["ok", "none", "conflict", "duplicate"]


class KeyRuleIn(BaseModel):
    """一个登录方式取某个键的来源：从 IdP 的哪个 claim 取，整段还是取 `@` 前面那截
    （值里没有 `@` 就取整段）。"""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    claim: str = Field(min_length=1, max_length=128)
    take: Literal["whole", "before_at"]


class IdentityKeySave(BaseModel):
    """新建或修改一个权限键。编号在路径里、建了不能改；这里只有显示名和是不是租户默认键。"""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    name: str = Field(min_length=1, max_length=100)

    is_default: bool = False


class IdentityKeyOut(BaseModel):
    id: str
    tenant_id: str
    name: str
    is_default: bool

    rules: int

    pending: int


class UserKeySource(BaseModel):
    """账号在某个键下的一个值从哪来：`source` 是登录方式（提供商）编号，或 `manual`（手填）。"""

    source: str
    value: str


class UserKeyOut(BaseModel):
    """一个账号在一个键下现在的样子。`value` 只在 `state == "ok"` 时有，是原文；
    其余状态（没有 / 冲突 / 重复）这个键对这个账号不起作用，`sources` 说明为什么。"""

    key_id: str
    name: str
    state: KeyState
    value: str | None
    sources: list[UserKeySource]


class UserKeySet(BaseModel):
    """手填 / 清除某个账号的某个键值。`null`（或只有空白）= 清除手填值。"""

    model_config = ConfigDict(extra="forbid")

    value: str | None = Field(default=None, max_length=255)


__all__ = [
    "BUILTIN_MATCHES",
    "KEY_ID_PATTERN",
    "IdentityKeyOut",
    "IdentityKeySave",
    "KeyRuleIn",
    "KeyState",
    "UserKeyOut",
    "UserKeySet",
    "UserKeySource",
]
