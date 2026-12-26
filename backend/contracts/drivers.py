from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field


class PlatformDriverOut(BaseModel):
    """一种库的平台驱动：测连接、浏览库表、导入数据都用它。换版本靠升级镜像。"""

    kind: str
    label: str

    dialect: str

    module: str
    package: str
    version: str

    path: str
    installed: bool
    error: str = ""


class OracleClientOut(BaseModel):
    """Oracle 的客户端模式：配了 SHUZI_ORACLE_CLIENT_DIR 且加载成功是 thick，否则 thin。"""

    mode: Literal["thin", "thick"]
    lib_dir: str
    version: str
    error: str


DriverInstanceState = Literal[
    "active", "pending_restart", "syncing", "sync_failed", "offline", "unknown", "missing"
]


class JdbcDriverOut(BaseModel):
    id: str
    driver: str
    sha256: str | None
    filename: str
    version: str
    driver_class: str
    size: int
    source: Literal["download", "upload"]
    status: Literal["downloading", "ready", "failed"]
    error: str
    active: bool
    created_at: datetime
    created_by: str

    path: str


class DriverInstanceStatus(BaseModel):
    instance: str
    node: str
    service: str
    state: DriverInstanceState

    loaded: str
    message: str = ""


class JdbcDefaultOut(BaseModel):
    """随后端镜像提供的默认 JAR；与 Cube 原生 builtin 驱动是两种来源。"""

    filename: str
    version: str
    driver_class: str
    size: int
    sha256: str


class JdbcCatalogOut(BaseModel):
    id: str
    label: str
    kinds: list[str]
    driver_class: str

    builtin: bool

    downloadable: bool
    download_url: str
    download_version: str

    help_url: str
    current: JdbcDriverOut | None

    default_driver: JdbcDefaultOut | None = None
    default_error: str = ""

    available_versions: list[JdbcDriverOut] = Field(default_factory=list)

    pending: JdbcDriverOut | None
    instances: list[DriverInstanceStatus]
    needs_restart: bool


class DriversOverview(BaseModel):
    jdbc: list[JdbcCatalogOut]
    jar_dir: str
    platform: list[PlatformDriverOut]
    oracle: OracleClientOut
