from __future__ import annotations

from datetime import datetime
from urllib.parse import urlparse

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

CUSTOM_CODE_MAX = 20_000


DEFAULT_EXCLUDE = ["/embed", "/ai/share", "/login", "/oauth"]


def _https(url: str) -> str:
    parsed = urlparse(url)
    if parsed.scheme != "https" or not parsed.netloc:
        raise ValueError("脚本地址必须是 https:// 开头的完整地址")
    return url


class _Tool(BaseModel):
    model_config = ConfigDict(extra="forbid")

    enabled: bool = False


class Cnzz(_Tool):
    site_id: str = Field(default="", pattern=r"^(\d{1,20})?$")


class Baidu(_Tool):
    site_id: str = Field(default="", pattern=r"^([0-9a-f]{32})?$")


class Ga4(_Tool):
    measurement_id: str = Field(default="", pattern=r"^(G-[A-Z0-9]{4,20})?$")


class Umami(_Tool):
    website_id: str = Field(
        default="",
        pattern=r"^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})?$",
    )
    script_url: str = Field(default="", max_length=500)

    @field_validator("script_url")
    @classmethod
    def _url(cls, v: str) -> str:
        return _https(v) if v else v


class Plausible(_Tool):
    domain: str = Field(
        default="", max_length=253, pattern=r"^([a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9-]+)+)?$"
    )
    script_url: str = Field(default="", max_length=500)

    @field_validator("script_url")
    @classmethod
    def _url(cls, v: str) -> str:
        return _https(v) if v else v


class Custom(_Tool):
    head: str = Field(default="", max_length=CUSTOM_CODE_MAX)


_REQUIRED = {
    "cnzz": ("site_id",),
    "baidu": ("site_id",),
    "ga4": ("measurement_id",),
    "umami": ("website_id", "script_url"),
    "plausible": ("domain", "script_url"),
    "custom": ("head",),
}


class AnalyticsSave(BaseModel):
    model_config = ConfigDict(extra="forbid")

    enabled: bool = False
    cnzz: Cnzz = Field(default_factory=Cnzz)
    baidu: Baidu = Field(default_factory=Baidu)
    ga4: Ga4 = Field(default_factory=Ga4)
    umami: Umami = Field(default_factory=Umami)
    plausible: Plausible = Field(default_factory=Plausible)
    custom: Custom = Field(default_factory=Custom)

    exclude_paths: list[str] = Field(default_factory=lambda: list(DEFAULT_EXCLUDE), max_length=50)

    @field_validator("exclude_paths")
    @classmethod
    def _paths(cls, v: list[str]) -> list[str]:
        out = [p.strip() for p in v if p.strip()]
        for p in out:
            if not p.startswith("/") or len(p) > 200:
                raise ValueError("排除路径要以 / 开头、不超过 200 字")
        return out

    @model_validator(mode="after")
    def _filled(self) -> AnalyticsSave:

        for name, fields in _REQUIRED.items():
            tool = getattr(self, name)
            if tool.enabled and not all(getattr(tool, f) for f in fields):
                raise ValueError(f"{name} 已启用，请填写 {'、'.join(fields)}")
        return self


class AnalyticsOut(AnalyticsSave):
    updated_by: str = ""
    updated_at: datetime | None = None


class AnalyticsPublic(BaseModel):
    """给已登录浏览器的只读配置：只带启用了的工具，没启用的字段一律不出现。"""

    exclude_paths: list[str] = Field(default_factory=list)
    cnzz: Cnzz | None = None
    baidu: Baidu | None = None
    ga4: Ga4 | None = None
    umami: Umami | None = None
    plausible: Plausible | None = None
    custom: Custom | None = None
