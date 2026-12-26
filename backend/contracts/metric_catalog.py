from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from contracts.common import Identifier

Sensitivity = Literal["public", "internal", "confidential"]

MetricStatus = Literal["draft", "certified", "review", "deprecated"]

LostReason = Literal["model", "member"]


MetricKind = Literal["atomic", "derived", "composite", "custom"]
Additivity = Literal["additive", "semi", "non"]

CompareType = Literal["normal", "yoy", "mom"]
ValueType = Literal["number", "percent"]

NAME_EN = r"^(|[A-Za-z0-9][A-Za-z0-9 .,%&()/'+_:-]*)$"
Lineage = Field(min_length=1, max_length=300)


class MetricFields(BaseModel):
    """人填的业务字段（spec §6.5 “业务”一组）。"""

    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=200)
    alias: list[str] = Field(default_factory=list, max_length=20)
    description: str = Field(default="", max_length=4000)
    definition: str = Field(default="", max_length=8000)
    usage_notes: str = Field(default="", max_length=4000)
    unit: str = Field(default="", max_length=32)
    sensitivity: Sensitivity = "internal"
    domain_id: str | None = Field(default=None, max_length=36)
    tags: list[str] = Field(default_factory=list, max_length=20)
    owner_id: str = Field(default="", max_length=64)
    tech_owner_id: str | None = Field(default=None, max_length=64)

    additivity: Additivity | None = None
    name_en: str = Field(default="", max_length=200, pattern=NAME_EN)

    compare_type: CompareType = "normal"
    base_metric_id: str | None = Field(default=None, max_length=64)

    value_type: ValueType | None = None


class MetricCreate(MetricFields):
    """登记：绑定某个已发布模型的某个度量（按成员稳定编号）。`id` 不给就按成员名生成。"""

    id: Identifier | None = None
    model_id: str = Field(min_length=1, max_length=128)
    member_lineage: str = Lineage


class MetricRegister(BaseModel):
    model_config = ConfigDict(extra="forbid")
    items: list[MetricCreate] = Field(min_length=1, max_length=200)
    reason: str = Field(default="", max_length=500)


class MetricPatch(BaseModel):
    """改业务字段：只带要改的；`reason` 进变更历史。"""

    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, min_length=1, max_length=200)
    alias: list[str] | None = Field(default=None, max_length=20)
    description: str | None = Field(default=None, max_length=4000)
    definition: str | None = Field(default=None, max_length=8000)
    usage_notes: str | None = Field(default=None, max_length=4000)
    unit: str | None = Field(default=None, max_length=32)
    sensitivity: Sensitivity | None = None
    domain_id: str | None = Field(default=None, max_length=36)
    tags: list[str] | None = Field(default=None, max_length=20)
    owner_id: str | None = Field(default=None, max_length=64)
    tech_owner_id: str | None = Field(default=None, max_length=64)
    additivity: Additivity | None = None
    name_en: str | None = Field(default=None, max_length=200, pattern=NAME_EN)
    compare_type: CompareType | None = None
    base_metric_id: str | None = Field(default=None, max_length=64)
    value_type: ValueType | None = None

    reason: str = Field(default="", max_length=500)


class MetricStatusChange(BaseModel):
    """认证 / 确认复核（to=certified）、降级 / 退回（draft）、废弃（deprecated，可写改用哪个）。"""

    model_config = ConfigDict(extra="forbid")

    to: MetricStatus
    note: str = Field(default="", max_length=500)
    replaced_by: str | None = Field(default=None, max_length=64)


class MetricFeature(BaseModel):
    """设 / 取消“常用指标”（只有认证人 / 租户管理员；只给已认证 / 待复核的）。"""

    model_config = ConfigDict(extra="forbid")

    featured: bool
    note: str = Field(default="", max_length=500)


class MetricOwnerHandover(BaseModel):
    """交接负责人：换成指标所在空间的另一个成员（平台级指标：本租户启用的账号）。"""

    model_config = ConfigDict(extra="forbid")

    owner_id: str = Field(min_length=1, max_length=64)
    note: str = Field(default="", max_length=500)


ActingLevel = Literal["manager", "space", "admin"]


class MetricRef(BaseModel):
    """指标树里的一个节点：模型里的一个度量，登记过就带指标编号和状态。"""

    member_lineage: str
    member: str
    title: str
    kind: MetricKind
    metric_id: str | None = None
    metric_code: str | None = None
    name: str | None = None
    status: MetricStatus | None = None


class MetricBinding(BaseModel):
    """现算：指标在模型里的位置。`view` / `field` 是取数用的对外名（第一个暴露它的公开视图）。"""

    model_name: str
    space_id: str | None = None
    release_id: str | None = None

    cube: str = Field(title="MetricBindingCube")
    member: str
    view: str | None = None
    field: str | None = None
    aggregation: str = Field(default="", title="MetricBindingAggregation")
    sql: str = ""
    filters: list[str] = Field(default_factory=list)
    qualifiers: list[str] = Field(default_factory=list)
    format: str | None = None

    source: dict[str, Any] = Field(default_factory=dict)
    source_label: str = ""


class MetricSummary(BaseModel):
    """目录列表的一行。"""

    id: str
    code: str = ""
    name: str
    alias: list[str]
    status: MetricStatus
    kind: MetricKind | None
    unit: str
    sensitivity: Sensitivity
    domain_id: str | None
    owner_id: str
    owner_name: str = ""
    model_id: str
    model_name: str = ""
    view: str | None = None
    field: str | None = None
    lost: bool = False
    lost_reason: LostReason | None = None
    children: int = 0
    replaced_by: str | None = None
    updated_at: datetime
    name_en: str = ""
    featured: bool = False
    compare_type: CompareType = "normal"
    base_metric_id: str | None = None

    value_type: ValueType = "number"

    code_managed: bool = False
    space_id: str | None = None

    owner_left: bool = False
    effective_owner_ids: list[str] = Field(default_factory=list)


class MetricDimension(BaseModel):
    """指标在它的视图里能不能按这个维度下钻（由模型的关联推出，只走多对一）。"""

    field: str
    title: str
    group: str
    available: bool


class MetricView(MetricFields):
    """详情：存的 + 现算的（`kind` 起往下）。"""

    id: str
    code: str = ""
    model_id: str
    member_lineage: str
    status: MetricStatus
    certified_by: str | None = None
    certified_by_name: str = ""
    certified_at: datetime | None = None
    replaced_by: str | None = None
    created_by: str | None = None
    updated_at: datetime
    owner_name: str = ""
    tech_owner_name: str = ""
    code_managed: bool = False
    kind: MetricKind | None = None
    additivity_inferred: Additivity | None = None
    formula: str = ""
    binding: MetricBinding | None = None
    parents: list[MetricRef] = Field(default_factory=list)
    children: list[MetricRef] = Field(default_factory=list)
    dimensions: list[MetricDimension] = Field(default_factory=list)
    lost: bool = False
    lost_reason: LostReason | None = None
    fingerprint_changed: bool = False
    can_edit: bool = False
    can_certify: bool = False
    featured: bool = False
    value_type_inferred: ValueType | None = None
    base_metric_name: str = ""
    space_id: str | None = None
    owner_left: bool = False
    effective_owner_ids: list[str] = Field(default_factory=list)
    effective_owner_names: dict[str, str] = Field(default_factory=dict)
    acting_level: ActingLevel | None = None
    acting_depth: int | None = None
    can_handover: bool = False


class UnregisteredMeasure(BaseModel):
    """模型里还没登记成指标的度量（待登记页签）。名字 / 说明 / 单位从模型成员带过来。"""

    model_id: str
    model_name: str
    member_lineage: str
    member: str
    view: str | None
    field: str | None
    title: str
    description: str = ""
    unit: str = ""
    kind: MetricKind


class MetricUsageReport(BaseModel):
    id: str
    kind: str
    name: str
    space_id: str
    charts: int


class MetricUsage(BaseModel):
    reports: list[MetricUsageReport]
    hidden: int = 0


class MetricDomainNode(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str | None = Field(default=None, max_length=36)
    parent_id: str | None = Field(default=None, max_length=36)
    name: str = Field(min_length=1, max_length=100)
    position: int = Field(default=0, ge=0, le=10_000)
    certifiers: list[str] = Field(default_factory=list, max_length=50)


class MetricDomainOut(MetricDomainNode):
    id: str | None = None
    certifier_names: dict[str, str] = Field(default_factory=dict)
    space_id: str | None = None
    count: int = 0
    mine: bool = False


class MetricDomainSave(BaseModel):
    """整棵主题树一次存（最多两层）。不在这里的主题删掉，挂在上面的指标变成“未归主题”。"""

    model_config = ConfigDict(extra="forbid")
    domains: list[MetricDomainNode] = Field(max_length=500)


class MetricBadge(BaseModel):
    """字段树上的标记：取数页 / 图表编辑器的度量旁带上它（`/schema` 的成员）。"""

    id: str
    code: str = ""
    name: str
    status: MetricStatus
    featured: bool = False


class MetricDefinitionDiff(BaseModel):
    """治理页的对比：认证那一刻的定义和现在的定义（指纹的原料，按稳定编号作键）。只读、给人看。"""

    certified: dict[str, Any] | None = None
    current: dict[str, Any] | None = None
    certified_at: datetime | None = None


class MetricRevisionOut(BaseModel):
    id: str
    action: str
    actor_id: str
    reason: str
    snapshot: dict[str, Any]
    occurred_at: datetime


class MetricCodeProblem(BaseModel):
    """`metrics.yaml` 里的一处问题。`metric_id` 是出问题的那一条（文件整体的问题为空）。"""

    severity: Literal["error", "warning"] = "error"
    message: str
    metric_id: str | None = None


class MetricCodeFile(BaseModel):
    """一个模型的指标目录文件（`GET /metric-code/{model_id}`，第 4 项方案 B）。

    文件在模型所在空间代码仓库里、模型目录下：`<模型目录>/metrics.yaml`，读的是主线。
    `base` = `{路径: blob}`（还没有文件时为空），保存时原样带回做基线检查。
    `mode`：apply = 保存即生效；review = 提交审批；blocked = 编辑页不能改（`blocked_reason`），
    去代码仓库（高级）改。"""

    model_id: str
    model_name: str
    space_id: str
    path: str
    exists: bool
    text: str
    base: dict[str, str] = Field(default_factory=dict)
    mode: Literal["apply", "review", "blocked"]
    blocked_reason: str = ""
    problems: list[MetricCodeProblem] = Field(default_factory=list)


class MetricCodeCheck(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: str = Field(max_length=2_000_000)


class MetricCodeSave(BaseModel):
    """保存 `metrics.yaml`（`POST /metric-code/{model_id}`）：能直接应用就同步应用（像报表），
    开了审批的空间提交审批。`idempotency_key` 同一次点击的重试带同一个。"""

    model_config = ConfigDict(extra="forbid")
    text: str = Field(max_length=2_000_000)
    base: dict[str, str] = Field(default_factory=dict)
    note: str = Field(default="", max_length=500)
    idempotency_key: str = Field(min_length=1, max_length=64)


__all__ = [
    "ActingLevel",
    "MetricOwnerHandover",
    "MetricCodeCheck",
    "MetricCodeFile",
    "MetricCodeProblem",
    "MetricCodeSave",
    "CompareType",
    "MetricBadge",
    "MetricBinding",
    "MetricCreate",
    "MetricDefinitionDiff",
    "MetricDomainNode",
    "MetricDomainOut",
    "MetricDomainSave",
    "MetricFeature",
    "MetricFields",
    "MetricKind",
    "MetricPatch",
    "MetricRef",
    "MetricRegister",
    "MetricRevisionOut",
    "MetricStatus",
    "MetricStatusChange",
    "MetricSummary",
    "MetricUsage",
    "MetricUsageReport",
    "MetricView",
    "UnregisteredMeasure",
    "ValueType",
]
