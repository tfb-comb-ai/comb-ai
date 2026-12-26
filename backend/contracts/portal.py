from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

PortalNodeKind = Literal["section", "item"]
AudienceType = Literal["everyone", "role", "group", "user"]

MAX_SECTION_DEPTH = 3
MAX_PINS = 5


class _In(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class AudienceEntry(_In):
    """一个主体。`everyone` = 空间全体成员（不带 id）；`group` 是商业功能 `portal_pro`。"""

    type: AudienceType
    id: str = Field(default="", max_length=64)

    @model_validator(mode="after")
    def _id(self) -> AudienceEntry:
        if (self.type == "everyone") != (self.id == ""):
            raise ValueError("everyone 不带 id，其余受众要带 id")
        return self


class PortalReportRef(_In):
    """引用本空间生产环境的一份报表（含别的空间分享过来的别名行）。
    投影编号由（空间, 种类, 编码, 环境）派生，重新部署不变，所以按编号引用。
    也可以只给种类 + 编码（AI 页面刚存成数据应用时浏览器只知道编码），保存时换成编号。
    以后的 share / link / office 引用按 `type` 判别加进来。"""

    type: Literal["report"] = "report"
    file_id: str = Field(default="", max_length=36)

    origin: Literal["assistant"] | None = None
    kind: str = Field(default="", max_length=24, exclude=True)
    code: str = Field(default="", max_length=200, exclude=True)

    @model_validator(mode="after")
    def _either(self) -> PortalReportRef:
        if not self.file_id and not (self.kind and self.code):
            raise ValueError("报表引用要给编号，或给种类 + 编码")
        return self


Audience = list[AudienceEntry]


class PortalNodeCreate(_In):
    parent_id: str | None = Field(default=None, max_length=36)
    kind: PortalNodeKind
    title: str = Field(default="", max_length=200)
    note: str = Field(default="", max_length=500)
    ref: PortalReportRef | None = None

    audience: Audience | None = Field(default=None, max_length=50)

    position: int | None = Field(default=None, ge=0)

    check_only: bool = False

    grant_view: bool = False
    accept_unreachable: bool = False

    @model_validator(mode="after")
    def _shape(self) -> PortalNodeCreate:
        if self.kind == "item" and self.ref is None:
            raise ValueError("条目要引用一份报表")
        if self.kind == "section" and (self.ref is not None or not self.title):
            raise ValueError("栏目要有名字、不能带引用")
        return self


class PortalNodePatch(_In):
    expected_revision: int = Field(ge=1)
    title: str | None = Field(default=None, max_length=200)
    note: str | None = Field(default=None, max_length=500)

    audience: Audience | None = Field(default=None, max_length=50)
    inherit: bool = False
    grant_view: bool = False
    accept_unreachable: bool = False


class PortalMove(_In):
    expected_revision: int = Field(ge=1)
    parent_id: str | None = Field(default=None, max_length=36)
    position: int = Field(ge=0)


class PortalAudienceCheckIn(_In):
    """检查一份报表放到某个位置、给某些人看时，谁打不开。`node_id` = 检查已有节点（改受众时）。"""

    parent_id: str | None = Field(default=None, max_length=36)
    ref: PortalReportRef | None = None
    node_id: str | None = Field(default=None, max_length=36)
    audience: Audience | None = Field(default=None, max_length=50)


class PortalPerson(BaseModel):
    user_id: str
    name: str


class PortalBlockedReport(BaseModel):
    file_id: str
    name: str

    blocked: list[PortalPerson]

    can_grant: bool

    model_blocked: list[PortalPerson] = Field(default_factory=list)
    models: list[str] = Field(default_factory=list)


class PortalAudienceCheck(BaseModel):
    ok: bool

    audience_size: int
    reports: list[PortalBlockedReport]


class PortalReportInfo(BaseModel):
    """条目引用的报表的目录信息（只有名字、种类、负责人、时间，从不带数据行）。"""

    file_id: str
    kind: str
    name: str
    owner_id: str
    owner_name: str
    updated_at: datetime | None

    live: bool
    shared: bool = False


class PortalNode(BaseModel):
    id: str
    space_id: str
    parent_id: str | None
    kind: PortalNodeKind
    position: int

    title: str
    note: str
    own_title: str
    ref: PortalReportRef | None
    audience: Audience | None
    revision: int
    report: PortalReportInfo | None = None

    unreachable: int = 0
    created_at: datetime
    favorite: bool = False
    pinned: bool = False


class PortalTree(BaseModel):
    space_id: str
    space_name: str
    can_maintain: bool

    nodes: list[PortalNode]


class PortalForest(BaseModel):
    """报表中心左栏那一棵树：第一层是我看得到的、有栏目的空间（§11 第 1 条）。"""

    spaces: list[PortalTree]


class PortalHit(BaseModel):
    node: PortalNode
    space_name: str

    path: list[str]


class PortalHome(BaseModel):
    recent: list[PortalHit]
    favorites: list[PortalHit]

    mine: list[PortalHit] = Field(default_factory=list)
    pinned: list[PortalHit]
    new: list[PortalHit]
    report_count: int
    space_count: int


class PortalSearch(BaseModel):
    items: list[PortalHit]
    sections: list[PortalHit]


class PortalItemView(BaseModel):
    """查看页：条目、面包屑、同栏目兄弟（已按受众过滤）。"""

    hit: PortalHit
    siblings: list[PortalNode]
    can_maintain: bool


class PortalOption(BaseModel):
    id: str
    name: str


class PortalAudienceOptions(BaseModel):
    """受众编辑器的选项：这个空间的角色、成员；用户组只在商业功能 `portal_pro` 可用时给。"""

    roles: list[PortalOption]
    people: list[PortalOption]
    groups: list[PortalOption]
    groups_enabled: bool


class PortalMarkSave(_In):
    favorite: bool | None = None
    pinned: bool | None = None


class PortalFromFolders(_In):
    """从报表库的文件夹生成栏目：照文件夹结构建栏目、把里面已发布的报表各加一个条目（§5.9）。"""

    folder_ids: list[str] = Field(min_length=1, max_length=50)
    parent_id: str | None = Field(default=None, max_length=36)

    @field_validator("folder_ids")
    @classmethod
    def _unique(cls, value: list[str]) -> list[str]:
        return list(dict.fromkeys(value))


__all__ = [
    "MAX_PINS",
    "MAX_SECTION_DEPTH",
    "Audience",
    "AudienceEntry",
    "PortalAudienceCheck",
    "PortalAudienceCheckIn",
    "PortalAudienceOptions",
    "PortalBlockedReport",
    "PortalForest",
    "PortalFromFolders",
    "PortalHit",
    "PortalHome",
    "PortalItemView",
    "PortalMarkSave",
    "PortalMove",
    "PortalNode",
    "PortalNodeCreate",
    "PortalNodePatch",
    "PortalOption",
    "PortalPerson",
    "PortalReportInfo",
    "PortalReportRef",
    "PortalSearch",
    "PortalTree",
]
