from __future__ import annotations

import re
from datetime import datetime
from enum import Enum

from pydantic import BaseModel, ConfigDict

VERSION_ID_PATTERN = re.compile(r"^v\d{8}T\d{9}$")
ASOF_PREFIX = "asof:"


class VersionStatus(str, Enum):
    BUILDING = "building"
    READY = "ready"
    FAILED = "failed"
    EXPIRED = "expired"


class VersionRef(BaseModel):
    """一个已确定的版本引用。"""

    model_config = ConfigDict(extra="forbid")

    source_id: str
    version_id: str
    path: str
    created_at: datetime
    status: VersionStatus = VersionStatus.READY
    is_current: bool = False


class VersionManifest(BaseModel):
    """写在版本目录里的 _manifest.json。

    刻意与 PostgreSQL 的版本注册表冗余：即使控制平面数据库丢失，
    也能从文件系统重建版本清单（见 13-技术框架设计.md §6）。
    """

    model_config = ConfigDict(extra="forbid")

    source_id: str
    version_id: str
    created_at: datetime

    row_counts: dict[str, int]

    schemas: dict[str, dict[str, str]]

    synced_since: datetime | None = None
    synced_until: datetime | None = None


def is_version_id(spec: str) -> bool:
    return bool(VERSION_ID_PATTERN.match(spec))


def is_asof(spec: str) -> bool:
    return spec.startswith(ASOF_PREFIX)


def parse_asof(spec: str) -> str:

    if not is_asof(spec):
        raise ValueError(f"不是 asof 表达式: {spec}")
    return spec[len(ASOF_PREFIX) :]


def make_version_id(moment: datetime) -> str:

    return moment.strftime("v%Y%m%dT%H%M%S") + f"{moment.microsecond // 1000:03d}"


__all__ = [
    "ASOF_PREFIX",
    "VersionManifest",
    "VersionRef",
    "VersionStatus",
    "is_asof",
    "is_version_id",
    "make_version_id",
    "parse_asof",
]
