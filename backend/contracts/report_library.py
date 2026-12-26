import re
from datetime import datetime
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from contracts.common import Localizations
from contracts.query import NATIVE_MAX_LIMIT
from contracts.semantic_model import PublishedSemanticModel

LibraryKind = Literal["folder", "graphic", "perspective", "chart", "dashboard", "dataapp"]


CHART_TIME_GRAINS = ("raw", "day", "week", "month", "quarter", "year")


class LibraryInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class SemanticViewBinding(LibraryInput):
    """绑定到语义模型的一个视图。口径由语义层保证。"""

    kind: Literal["cube"] = "cube"
    model: PublishedSemanticModel
    view_name: str = Field(min_length=1, max_length=200)


class DatasetBinding(LibraryInput):
    """绑定到一张物理数据表。

    数据工厂里的内部表资产和数据集是同一个实体（`DatasetAsset` 就是
    `DatasetSpec` 包了层审计字段），所以这里只有一种绑定，不分两套。

    读的是明细，**不经过任何语义口径**。version=None 表示跟随当前版本。
    """

    kind: Literal["dataset"] = "dataset"
    dataset_id: str = Field(min_length=1, max_length=64)
    version: str | None = Field(default=None, max_length=64)


ReportBinding = Annotated[SemanticViewBinding | DatasetBinding, Field(discriminator="kind")]


class ChartSort(BaseModel):
    model_config = ConfigDict(extra="allow", populate_by_name=True)
    field_id: str = Field(alias="fieldId")
    descending: bool = False


CHART_METRIC_TYPES = (
    "sum",
    "count",
    "count_distinct",
    "average",
    "min",
    "max",
    "median",
    "percentile",
)

CHART_CALCULATION_TEMPLATES = (
    "percent_of_column_total",
    "rank_in_column",
    "running_total",
    "percent_of_previous_value",
    "percent_change_from_previous",
    "window_function",
)

_SQL_REFERENCE = re.compile(r"\$\{((?!(lightdash|ld)\.)[a-zA-Z0-9_.-]+)\}")


class ChartAdditionalMetric(BaseModel):
    """自定义指标：对视图里的一个维度做聚合。`sql` 由图表编辑器生成、不采信——
    翻译只用 `baseDimensionName`，所以它必须有。"""

    model_config = ConfigDict(extra="allow", populate_by_name=True)
    name: str = Field(min_length=1)
    table: str = Field(min_length=1)
    type: str
    base_dimension_name: str = Field(alias="baseDimensionName", min_length=1)

    @field_validator("type")
    @classmethod
    def _translatable(cls, value: str) -> str:
        if value not in CHART_METRIC_TYPES:
            raise ValueError(f"自定义指标类型 {value} 暂不支持")
        return value


class ChartCustomDimension(BaseModel):
    model_config = ConfigDict(extra="allow", populate_by_name=True)
    id: str = Field(min_length=1)
    type: str
    dimension_id: str = Field(default="", alias="dimensionId")

    @model_validator(mode="after")
    def _bin_only(self) -> "ChartCustomDimension":
        if self.type != "bin":
            raise ValueError("SQL 自定义维度将在 1b-4 支持（写回数据集）")
        if not self.dimension_id:
            raise ValueError("分箱维度缺少 dimensionId")
        return self


class ChartTableCalculation(BaseModel):
    model_config = ConfigDict(extra="allow", populate_by_name=True)
    name: str = Field(min_length=1)
    template: dict[str, Any] | None = None
    formula: str | None = None
    sql: str | None = None

    @model_validator(mode="after")
    def _computable(self) -> "ChartTableCalculation":
        if self.template is None:
            if not (self.formula or self.sql):
                raise ValueError("表计算需要公式、SQL 或模板")
            return self
        if self.template.get("type") not in CHART_CALCULATION_TEMPLATES:
            raise ValueError(f"不支持的表计算模板：{self.template.get('type')}")
        field = self.template.get("fieldId")
        if field is None and self.template.get("type") != "window_function":
            raise ValueError("表计算模板缺少 fieldId")
        return self

    def references(self) -> set[str]:

        refs: set[str] = set()
        if self.template is not None:
            if isinstance(self.template.get("fieldId"), str):
                refs.add(self.template["fieldId"])
            for item in self.template.get("orderBy") or []:
                if isinstance(item, dict) and isinstance(item.get("fieldId"), str):
                    refs.add(item["fieldId"])
            refs |= {p for p in self.template.get("partitionBy") or [] if isinstance(p, str)}
        if self.sql:
            refs |= {m.group(1).replace(".", "_") for m in _SQL_REFERENCE.finditer(self.sql)}
        return refs


class ChartMetricQuery(BaseModel):
    """图表的指标查询配置。只给后端依赖其语义的部分建模——字段引用
    必须属于绑定的 View（校验在 service 层，那里才有发布的成员清单）；
    其余键（时区、覆盖格式等）原样透传。"""

    model_config = ConfigDict(extra="allow", populate_by_name=True)
    explore_name: str = Field(alias="exploreName")
    dimensions: list[str] = Field(default_factory=list)
    metrics: list[str] = Field(default_factory=list)
    filters: dict[str, Any] = Field(default_factory=dict)
    sorts: list[ChartSort] = Field(default_factory=list)
    limit: int = Field(ge=1, le=NATIVE_MAX_LIMIT)
    table_calculations: list[ChartTableCalculation] = Field(
        default_factory=list, alias="tableCalculations"
    )
    additional_metrics: list[ChartAdditionalMetric] | None = Field(
        default=None, alias="additionalMetrics"
    )
    custom_dimensions: list[ChartCustomDimension] | None = Field(
        default=None, alias="customDimensions"
    )

    def field_ids(self) -> set[str]:

        ids = {*self.dimensions, *self.metrics, *(s.field_id for s in self.sorts)}
        for m in self.additional_metrics or []:
            ids.add(f"{m.table}_{m.base_dimension_name}")
        for d in self.custom_dimensions or []:
            ids.add(d.dimension_id)
        for c in self.table_calculations:
            ids |= c.references()

        def walk(node: Any) -> None:
            if isinstance(node, dict):
                target = node.get("target")
                if isinstance(target, dict) and isinstance(target.get("fieldId"), str):
                    ids.add(target["fieldId"])
                for value in node.values():
                    walk(value)
            elif isinstance(node, list):
                for value in node:
                    walk(value)

        walk(self.filters)
        return ids

    def custom_ids(self) -> set[str]:

        return {
            *(f"{m.table}_{m.name}" for m in self.additional_metrics or []),
            *(d.id for d in self.custom_dimensions or []),
            *(c.name for c in self.table_calculations),
        }


class ChartConfig(BaseModel):
    """图表定义。纯展示部分（chartConfig / tableConfig / pivotConfig）结构透传。"""

    model_config = ConfigDict(extra="allow", populate_by_name=True)
    table_name: str = Field(alias="tableName")
    metric_query: ChartMetricQuery = Field(alias="metricQuery")
    chart_config: dict[str, Any] = Field(alias="chartConfig")
    table_config: dict[str, Any] = Field(default_factory=dict, alias="tableConfig")
    pivot_config: dict[str, Any] | None = Field(default=None, alias="pivotConfig")
    description: str | None = None


class DashboardChart(LibraryInput):
    """看板内嵌图表：自带绑定与图表定义（与 chart 文件的文档同形），随看板一起版本化。"""

    binding: SemanticViewBinding
    config: dict[str, Any]


class DashboardConfig(BaseModel):
    """看板定义。布局、页签、筛选结构透传；内嵌图表单独建模——保存时要按各自的
    绑定校验字段、以发布为准规范化模型元数据，和 chart 文件同一套。"""

    model_config = ConfigDict(extra="allow")
    tiles: list[dict[str, Any]] = Field(default_factory=list, max_length=500)
    filters: dict[str, Any] = Field(default_factory=dict)
    tabs: list[dict[str, Any]] = Field(default_factory=list, max_length=100)

    charts: dict[str, DashboardChart] = Field(default_factory=dict, max_length=200)


DATA_APP_MAX_HTML = 1_500_000


class DataAppConfig(LibraryInput):
    """Data App（子项目 5）：一份自包含的单文件 HTML（脚本、样式内联）。

    宿主在无 same-origin 的沙箱 iframe 里渲染，注入禁一切网络的 CSP，数据只能经 postMessage
    由宿主按用户权限代取。"""

    html: str = Field(min_length=1, max_length=DATA_APP_MAX_HTML)


class ReportDocument(LibraryInput):
    localizations: Localizations = Field(default_factory=dict)

    kind: Literal["graphic", "perspective", "chart", "dashboard", "dataapp"]

    binding: ReportBinding | None = None
    config: dict[str, Any] | list[dict[str, Any]] | None = None

    @model_validator(mode="after")
    def _check(self) -> "ReportDocument":
        if self.kind == "dataapp":
            if self.binding is not None:
                raise ValueError("Data App 没有数据绑定：数据由宿主按用户权限代取")
            if not isinstance(self.config, dict):
                raise ValueError("Data App 需要 HTML 配置")
            DataAppConfig.model_validate(self.config)
            return self
        if self.kind == "dashboard":
            if self.binding is not None:
                raise ValueError("看板没有单一绑定：图表各自绑定视图")
            if not isinstance(self.config, dict):
                raise ValueError("看板配置格式不对")
            dashboard = DashboardConfig.model_validate(self.config)
            for embedded in dashboard.charts.values():
                ReportDocument(kind="chart", binding=embedded.binding, config=embedded.config)
            return self
        if self.binding is None:
            raise ValueError("报表缺少数据绑定")
        if self.kind == "graphic" and self.binding.kind != "dataset":
            raise ValueError(
                "可视化图表只能绑定数据表：它的聚合发生在浏览器里，"
                "接语义模型等于对已聚合的度量再聚合一次，AVG 与比率会静默出错"
            )
        if self.config is not None and (
            (self.kind == "graphic" and not isinstance(self.config, list))
            or (self.kind == "perspective" and not isinstance(self.config, dict))
        ):
            raise ValueError("分析配置格式与编辑器类型不匹配")
        if self.kind == "chart":
            if not isinstance(self.binding, SemanticViewBinding):
                raise ValueError("图表只能绑定语义模型的视图")
            if self.config is not None:
                if not isinstance(self.config, dict):
                    raise ValueError("分析配置格式与编辑器类型不匹配")
                chart = ChartConfig.model_validate(self.config)
                explore = f"{self.binding.model.id}__{self.binding.view_name}"
                if chart.table_name != explore or chart.metric_query.explore_name != explore:
                    raise ValueError("图表的 Explore 与绑定的模型视图不一致")
        return self


class LibraryCreate(LibraryInput):
    keep_both: bool = False
    name: str = Field(min_length=1, max_length=200)
    kind: LibraryKind
    parent_id: str | None = None
    document: ReportDocument | None = None

    @field_validator("name", mode="before")
    @classmethod
    def valid_name(cls, value: str) -> str:
        if not isinstance(value, str):
            raise ValueError("名称必须是文本")
        if value.strip() in {".", ".."} or any(ord(c) < 32 or c in "/\\" for c in value):
            raise ValueError("名称不能包含路径分隔符、控制字符或相对路径")
        return value


class LibraryAction(LibraryInput):
    expected_revision: int = Field(ge=1)


class LibraryMove(LibraryAction):
    keep_both: bool = False
    name: str = Field(min_length=1, max_length=200)
    parent_id: str | None = None

    @field_validator("name", mode="before")
    @classmethod
    def valid_name(cls, value: str) -> str:
        return LibraryCreate.valid_name(value)


class LibraryReference(LibraryInput):
    """目录里的"关联引用"：看板放了哪些图表 / 一张图表被哪些看板用了。"""

    kind: Literal["chart", "dashboard"]
    id: str
    name: str


class LibraryItem(LibraryInput):
    localizations: Localizations = Field(default_factory=dict)
    source_file_id: str | None = None
    id: str
    space_id: str
    parent_id: str | None
    name: str
    kind: LibraryKind
    path: str
    revision: int
    latest_version: int
    published_version: int | None
    created_by: str
    updated_by: str
    created_at: datetime
    updated_at: datetime
    deleted_at: datetime | None
    expires_at: datetime | None
    trash_root_id: str | None

    created_by_name: str | None = None
    updated_by_name: str | None = None

    chart_type: str | None = None
    tile_count: int | None = None
    metric_count: int | None = None
    dimension_count: int | None = None

    share_count: int | None = None
    references: list[LibraryReference] = Field(default_factory=list)


class ReportFile(LibraryItem):
    document: ReportDocument | None


class LibraryPage(LibraryInput):
    items: list[LibraryItem]
    total: int
    offset: int
    limit: int


class ReportVersion(LibraryInput):
    version: int
    note: str
    actor_id: str

    actor_name: str | None = Field(default=None, title="ReportVersionActorName")
    created_at: datetime
    reason: Literal["save", "publish", "restore"]


class ReportVersionDetail(ReportVersion):
    document: ReportDocument


class LibraryNameCheck(LibraryInput):
    name: str = Field(min_length=1, max_length=200)
    parent_id: str | None = None
    exclude_id: str | None = None

    @field_validator("name", mode="before")
    @classmethod
    def valid_name(cls, value: str) -> str:
        return LibraryCreate.valid_name(value)


class LibraryNameResult(LibraryInput):
    conflict: bool
    suggested_name: str


class ReportDerive(LibraryInput):
    """在本空间加一条引用，指向别的空间共享来的已发布报表。"""

    source_space_id: str
    source_file_id: str
    name: str = Field(min_length=1, max_length=200)
    parent_id: str | None = None
    keep_both: bool = False

    @field_validator("name", mode="before")
    @classmethod
    def valid_name(cls, value: str) -> str:
        return LibraryCreate.valid_name(value)


class ReportCopySource(LibraryInput):
    """另存副本：取源报表的内容。副本是代码仓库里的新资源，由调用方存进当前变更。"""

    source_space_id: str
    source_file_id: str


class ReportShare(LibraryAction):
    target_space_id: str | None = None
    recipient_user_id: str | None = None
    allow_copy: bool = False


class ReportGrant(LibraryInput):
    target_space_id: str
    target_space_name: str
    target_owner_id: str
    recipient_user_id: str | None = None
    allow_copy: bool


class SharedReport(LibraryInput):
    file: LibraryItem
    source_space_name: str
    source_owner_id: str
    allow_copy: bool
