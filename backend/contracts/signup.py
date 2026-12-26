from __future__ import annotations

import re
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator

EMAIL_PATTERN = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
DOMAIN_PATTERN = re.compile(r"^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$")


def normalize_email(value: str) -> str:
    return value.strip().lower()


def normalize_domain(value: str) -> str:
    return value.strip().lower().lstrip("@")


LEGAL_KINDS = ("terms", "privacy")
URL_PATTERN = re.compile(r"^https?://\S+$")


class LegalDoc(BaseModel):
    """一份条文。正文整段就是一个 http(s) 网址时按链接处理，否则按 Markdown 显示。"""

    model_config = ConfigDict(extra="forbid")

    version: str = Field(default="", max_length=64)
    content_zh: str = Field(default="", max_length=200_000)
    content_en: str = Field(default="", max_length=200_000)

    @field_validator("version", "content_zh", "content_en")
    @classmethod
    def _strip(cls, value: str) -> str:
        return value.strip()

    @property
    def configured(self) -> bool:
        return bool(self.content_zh or self.content_en)


class SignupPolicySave(BaseModel):
    model_config = ConfigDict(extra="forbid")

    enabled: bool = False
    domain_restricted: bool = False
    domains: list[str] = Field(default_factory=list, max_length=500)
    turnstile_enabled: bool = False
    turnstile_site_key: str = Field(default="", max_length=200)

    turnstile_secret: str | None = Field(default=None, max_length=200)

    terms: LegalDoc | None = None
    privacy: LegalDoc | None = None
    legal_reconsent: bool = False

    llm_daily_tokens: int | None = Field(default=None, ge=0, le=1_000_000_000)

    llm_total_daily_tokens: int | None = Field(default=None, ge=0, le=1_000_000_000)

    @field_validator("terms", "privacy")
    @classmethod
    def _versioned(cls, value: LegalDoc | None) -> LegalDoc | None:

        if value is not None and value.configured and not value.version:
            raise ValueError("填了条文就要填版本号")
        return value

    @field_validator("turnstile_site_key", "turnstile_secret")
    @classmethod
    def _strip(cls, value: str | None) -> str | None:
        return value.strip() if value is not None else None

    @field_validator("domains")
    @classmethod
    def _domains(cls, value: list[str]) -> list[str]:
        out: list[str] = []
        for raw in value:
            domain = normalize_domain(raw)
            if not domain:
                continue
            if len(domain) > 253 or not DOMAIN_PATTERN.match(domain):
                raise ValueError(f"不是有效的域名：{raw}")
            if domain not in out:
                out.append(domain)
        return out


class SignupPolicyOut(SignupPolicySave):
    terms: LegalDoc = Field(default_factory=LegalDoc)
    privacy: LegalDoc = Field(default_factory=LegalDoc)
    turnstile_secret_set: bool = False
    updated_by: str = ""
    updated_at: datetime | None = None


class SignupProvider(BaseModel):
    """注册页上的「用 GitHub / Google 注册」按钮。"""

    model_config = ConfigDict(extra="forbid")

    id: str
    display_name: str
    icon: str = "generic"


class SignupStatus(BaseModel):
    """登录页 / 注册页用，不登录也能读：只说开没开。域名名单不公开。"""

    model_config = ConfigDict(extra="forbid")

    enabled: bool

    turnstile_site_key: str = ""

    providers: list[SignupProvider] = Field(default_factory=list)


class LegalDocOut(LegalDoc):
    kind: str


class LegalStatus(BaseModel):
    """不登录也能读：填了的条文（没填的不在里面）。公开页面和注册页用。"""

    model_config = ConfigDict(extra="forbid")

    docs: list[LegalDocOut]


class LegalConsentRequest(BaseModel):
    """已登录的人重新同意：写明同意的是哪一版，和现在的对不上就拒绝（页面开着时条文又改了）。"""

    model_config = ConfigDict(extra="forbid")

    versions: dict[str, str] = Field(max_length=len(LEGAL_KINDS))


class SignupCodeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    email: str = Field(min_length=3, max_length=320)

    locale: str = Field(default="zh-CN", max_length=16)

    turnstile_token: str = Field(default="", max_length=2048)

    @field_validator("email")
    @classmethod
    def _email(cls, value: str) -> str:
        email = normalize_email(value)
        if not EMAIL_PATTERN.match(email):
            raise ValueError("邮箱格式不对")
        return email


class SignupRequest(SignupCodeRequest):
    code: str = Field(min_length=6, max_length=6, pattern=r"^\d{6}$")

    password: str = Field(min_length=8, max_length=200)
    display_name: str = Field(default="", max_length=200)

    accept_legal: bool = False

    legal_versions: dict[str, str] = Field(default_factory=dict, max_length=len(LEGAL_KINDS))
