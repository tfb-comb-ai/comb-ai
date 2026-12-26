from __future__ import annotations

import re
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

Group = Literal["cube", "cube-refresh-worker", "pg", "cubestore", "platform"]
Service = Literal["cube", "cube-refresh-worker", "cubestore"]
Kind = Literal["int", "float", "bool", "enum", "duration", "size"]

GROUPS: tuple[Group, ...] = ("cube", "cube-refresh-worker", "pg", "cubestore", "platform")
SERVICES: tuple[Service, ...] = ("cube", "cube-refresh-worker", "cubestore")

STATUS_SERVICES: tuple[str, ...] = (*SERVICES, "cube-agent")

_SAFE = re.compile(r"^[A-Za-z0-9._-]+$")
_UNITS = {
    "B": 1,
    "kB": 1024,
    "KB": 1024,
    "kb": 1024,
    "KiB": 1024,
    "MB": 1024**2,
    "mb": 1024**2,
    "MiB": 1024**2,
    "GB": 1024**3,
    "gb": 1024**3,
    "GiB": 1024**3,
}
_DURATION = {"s": 1, "m": 60, "h": 3600}
_TRUE = {"true", "on", "1", "yes"}
_FALSE = {"false", "off", "0", "no"}


class ParamSpec(BaseModel):
    """一个可配置参数。`default` 为 None 表示不设置时用 Cube / PostgreSQL 的内置值。"""

    model_config = ConfigDict(extra="forbid", frozen=True)
    group: Group
    key: str = Field(pattern=r"^[A-Za-z0-9_]+$")
    kind: Kind
    minimum: float | None = None
    maximum: float | None = None
    choices: list[str] = Field(default_factory=list)

    units: list[str] = Field(default_factory=list)
    default: str | None = None
    restart: bool = True

    description: dict[str, str] = Field(default_factory=dict)


def size_bytes(value: str) -> float:
    match = re.fullmatch(r"(\d+(?:\.\d+)?)([A-Za-z]+)", value)
    if match is None or match.group(2) not in _UNITS:
        raise ValueError(f"无法识别的大小: {value}")
    return float(match.group(1)) * _UNITS[match.group(2)]


def normalize(spec: ParamSpec, raw: object) -> str:
    text = str(raw)
    if any(ord(char) < 32 for char in text):
        raise ValueError(f"{spec.key} 的值不能含换行等控制字符")
    text = text.strip(" ")
    if isinstance(raw, bool):
        text = "true" if raw else "false"
    if not text or not _SAFE.fullmatch(text):
        raise ValueError(f"{spec.key} 的值只能含字母、数字、点、下划线和连字符")
    measured: float
    if spec.kind == "bool":
        lowered = text.lower()
        if lowered not in _TRUE | _FALSE:
            raise ValueError(f"{spec.key} 只能是 true 或 false")
        on = lowered in _TRUE

        return ("on" if on else "off") if spec.group == "pg" else ("true" if on else "false")
    if spec.kind == "enum":
        if text.lower() not in spec.choices:
            raise ValueError(f"{spec.key} 只能是 {', '.join(spec.choices)}")
        return text.lower()
    if spec.kind == "int":
        if not re.fullmatch(r"\d+", text):
            raise ValueError(f"{spec.key} 必须是整数")
        measured = int(text)
        text = str(int(text))
    elif spec.kind == "float":
        if not re.fullmatch(r"\d+(\.\d+)?", text):
            raise ValueError(f"{spec.key} 必须是数字")
        measured = float(text)
    elif spec.kind == "duration":
        match = re.fullmatch(r"(\d+)(s|m|h)?", text)
        if match is None:
            raise ValueError(f"{spec.key} 写成秒数或 30s / 10m / 1h")
        measured = int(match.group(1)) * _DURATION[match.group(2) or "s"]
    else:
        match = re.fullmatch(r"\d+([A-Za-z]+)", text)
        if match is None or match.group(1) not in spec.units:
            raise ValueError(f"{spec.key} 要带单位：{' / '.join(spec.units)}")
        measured = size_bytes(text)
    if spec.minimum is not None and measured < spec.minimum:
        raise ValueError(f"{spec.key} 不能小于下限")
    if spec.maximum is not None and measured > spec.maximum:
        raise ValueError(f"{spec.key} 不能大于上限")
    return text


class SemanticServerSettings(BaseModel):
    """按分组存显式设置过的键；同名键（如 CUBEJS_LOG_LEVEL）在两个服务上可以不同。

    这里只查结构；键是否可配置、值是否合法按目标版本的目录查（cube_gateway.runtime_config）。"""

    model_config = ConfigDict(extra="forbid")
    values: dict[str, dict[str, str]] = Field(default_factory=dict)

    @field_validator("values", mode="before")
    @classmethod
    def _shape(cls, raw: object) -> dict[str, dict[str, str]]:
        if not isinstance(raw, dict):
            raise ValueError("values 必须是按分组的对象")
        result: dict[str, dict[str, str]] = {}
        for group, items in raw.items():
            if group not in GROUPS:
                raise ValueError(f"未知分组: {group}")
            if not isinstance(items, dict):
                raise ValueError(f"{group} 必须是对象")
            for key, value in items.items():
                if value is None or value == "":
                    continue
                if isinstance(value, bool):
                    value = "true" if value else "false"
                result.setdefault(group, {})[str(key)] = str(value)
        return result


class SemanticServerSave(SemanticServerSettings):
    expected_revision: int = Field(ge=0)

    clear: list[str] = Field(default_factory=list, max_length=200)


class DefaultChange(BaseModel):
    previous: str
    current: str


class ParamCheck(BaseModel):
    """按 Cube 官方源码核对某个版本的参数（参数随版本设计 §2.6）。没核对过 checked 为 false。"""

    checked: bool = False
    checked_at: datetime | None = None

    error: str = ""

    outbound_blocked: bool = False

    missing: list[str] = Field(default_factory=list)

    defaults: dict[str, DefaultChange] = Field(default_factory=dict)

    added: list[str] = Field(default_factory=list)


class SemanticServerOut(BaseModel):
    version: str
    catalog: list[ParamSpec]
    values: dict[str, dict[str, str]]

    inactive: dict[str, dict[str, str]] = Field(default_factory=dict)

    running_versions: dict[str, int] = Field(default_factory=dict)
    check: ParamCheck = Field(default_factory=ParamCheck)
    revision: int
    updated_by: str = ""
    updated_at: datetime | None = None


class SemanticServerRestart(BaseModel):
    model_config = ConfigDict(extra="forbid")
    services: list[Service] = Field(min_length=1, max_length=3)

    @field_validator("services")
    @classmethod
    def _dedupe(cls, services: list[Service]) -> list[Service]:
        return list(dict.fromkeys(services))


class SemanticServerRestartOut(BaseModel):
    generations: dict[str, int]


class ServiceStatus(BaseModel):
    service: str
    online: bool
    generation: int = 0
    running_generation: int | None = None
    started_at: datetime | None = None
    fallback: bool = False
    pending_restart: bool = False
    reported_at: datetime | None = None


class SemanticServerStatus(BaseModel):
    services: list[ServiceStatus]


class RuntimeServiceConfig(BaseModel):
    env: dict[str, str]
    env_hash: str
    generation: int


class RuntimeServiceReport(BaseModel):
    model_config = ConfigDict(extra="ignore")
    generation: int = Field(default=0, ge=0)
    env_hash: str = Field(default="", max_length=64, pattern=r"^[a-f0-9]*$")
    started_at: datetime | None = None
    fallback: bool = False
