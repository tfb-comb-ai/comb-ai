from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from contracts.code import CodePublishBlocker


class FactoryExportItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: Literal["table", "collection", "model", "report"]
    id: str = Field(min_length=1, max_length=200)


class FactoryExportRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    items: list[FactoryExportItem] = Field(min_length=1, max_length=200)

    title: str = Field(min_length=1, max_length=200)

    deployment_id: str | None = Field(default=None, max_length=64)

    include_data: bool = True

    skip_tables: list[str] = Field(default_factory=list, max_length=2000)


class FactoryExportPlanRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    items: list[FactoryExportItem] = Field(min_length=1, max_length=200)
    deployment_id: str | None = Field(default=None, max_length=64)


class FactoryExportResource(BaseModel):
    """导出向导第 1 步：选定那一版里能导出的资源，按仓库目录排成树。"""

    kind: Literal["table", "collection", "model", "report"]
    id: str
    code: str
    name: str
    directory: str

    report_kind: str = ""


class FactoryExportTable(BaseModel):
    """导出向导第 2 步：要带数据的表（含模型自动带上的数据集里的表）。"""

    kind: Literal["dataset", "table"]
    code: str

    name: str

    table_id: str
    table_name: str = ""
    rows: int


class FactoryImportOptions(BaseModel):
    """导入时的选择：导哪些、目录怎么放。"""

    model_config = ConfigDict(extra="forbid")

    select: list[str] | None = Field(default=None, max_length=500)

    keep_directories: bool = True

    resolutions: dict[str, Literal["replace", "new"]] = Field(default_factory=dict, max_length=500)


class FactoryImportTable(BaseModel):
    table_id: str

    name: str = ""

    rows: int | None = None

    data: Literal["imported", "source", "kept"]


class FactoryImportMatch(BaseModel):
    """目标空间里和包里这一项同名（或同编码）的对象。"""

    code: str
    name: str


class FactoryImportItem(BaseModel):
    kind: Literal[
        "dataset", "model", "table", "chart", "dashboard", "dataapp", "graphic", "perspective"
    ]

    code: str
    name: str

    source_code: str = ""

    match: FactoryImportMatch | None = None
    choice: Literal["replace", "new"] | None = None

    action: Literal["new", "replace", "same"]

    tables: list[FactoryImportTable] = Field(default_factory=list)


class FactoryImportPreview(BaseModel):
    """上传之后、确认之前（设计 2026-10-30-数据工厂导入导出改造 §3.2）：定义已写进一份专门的导入
    变更、数据已暂存，**什么都还没上线**。阻断项和发布前预检同源（`publishing.preflight`）。"""

    change_id: str
    items: list[FactoryImportItem]
    blockers: list[CodePublishBlocker] = Field(default_factory=list)

    warnings: list[str] = Field(default_factory=list)
    approval: Literal["none", "self", "needed"] = "none"

    data_only: bool = False


class FactoryImportConfirm(BaseModel):
    model_config = ConfigDict(extra="forbid")

    mode: Literal["publish", "draft"] = "publish"

    ignore_row_policy: bool = False


class FactoryImportResult(BaseModel):
    state: Literal["published", "awaiting_approval", "draft", "building", "blocked"]
    change_id: str
    deployment_id: str | None = None
    blockers: list[CodePublishBlocker] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)


class FactorySeedRef(BaseModel):
    """「待用的导入数据」里的一项：一个数据集或共享表带来的全部表的数据。"""

    model_config = ConfigDict(extra="forbid")

    kind: Literal["dataset", "table"]
    code: str = Field(min_length=1, max_length=128)


class FactoryImportSeedOut(BaseModel):
    """导入带来的一张表的数据现在怎样（导入的数据不能悄悄丢）。"""

    kind: Literal["dataset", "table"]
    code: str

    table_id: str

    name: str = ""
    table_name: str = ""
    rows: int

    import_id: str | None = None
    created_at: datetime

    status: Literal["staged", "running", "waiting", "used"]
    version: str | None = None
    note: str = ""

    applicable: bool = False


__all__ = [
    "FactoryExportItem",
    "FactoryExportPlanRequest",
    "FactoryExportRequest",
    "FactoryExportResource",
    "FactoryExportTable",
    "FactoryImportConfirm",
    "FactoryImportItem",
    "FactoryImportOptions",
    "FactoryImportPreview",
    "FactoryImportResult",
    "FactoryImportSeedOut",
    "FactoryImportTable",
    "FactorySeedRef",
]
