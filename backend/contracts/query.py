from __future__ import annotations

from datetime import date
from typing import Annotated, Any, Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
    model_serializer,
    model_validator,
)

from contracts.common import Identifier, Locale, Localizations, QualifiedName

SortDirection = Literal["asc", "desc"]
DEFAULT_LIMIT = 100_000
MAX_LIMIT = 500_000
NATIVE_MAX_LIMIT = 100_000

UNGROUPED_MAX_ROWS = 5_000


class Column(BaseModel):
    """结果集的列描述。"""

    model_config = ConfigDict(extra="forbid")

    name: str

    label: str = ""
    localizations: Localizations = Field(default_factory=dict)

    type: str

    role: Literal["metric", "dimension"] = "dimension"


class QueryResult(BaseModel):
    """查询结果。

    rows 用二维数组而不是对象数组：同样的数据量下体积明显更小，
    列信息由 columns 描述，前端按下标取值。
    """

    model_config = ConfigDict(extra="forbid")

    columns: list[Column]
    rows: list[list[Any]]
    next_cursor: str | None = None

    version: str
    execution_time_ms: int
    semantic_revision: str | None = None
    engine_version: str | None = None


CubeFilterOperator = Literal[
    "equals",
    "notEquals",
    "contains",
    "notContains",
    "startsWith",
    "notStartsWith",
    "endsWith",
    "notEndsWith",
    "in",
    "notIn",
    "gt",
    "gte",
    "lt",
    "lte",
    "set",
    "notSet",
    "inDateRange",
    "notInDateRange",
    "onTheDate",
    "beforeDate",
    "beforeOrOnDate",
    "afterDate",
    "afterOrOnDate",
    "measureFilter",
]

VALUELESS_OPERATORS = {"set", "notSet", "measureFilter"}


class CubeFilter(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    member: QualifiedName | None = None
    operator: CubeFilterOperator | None = None
    values: list[str] | None = Field(
        default=None, description="Omit for set / notSet / measureFilter; numbers may be strings"
    )
    and_: list[CubeFilter] | None = Field(
        default=None, alias="and", description="Group instead of member / operator; nestable"
    )
    or_: list[CubeFilter] | None = Field(default=None, alias="or")

    @model_validator(mode="before")
    @classmethod
    def _cube_spelling(cls, data: Any) -> Any:

        if isinstance(data, dict) and "dimension" in data:
            if "member" in data:
                raise ValueError("filter 里 member 和 dimension 只能给一个")
            data = {("member" if k == "dimension" else k): v for k, v in data.items()}
        return data

    @field_validator("values", mode="before")
    @classmethod
    def _scalar_values(cls, values: Any) -> Any:

        if not isinstance(values, list):
            return values
        out: list[Any] = []
        for value in values:
            if isinstance(value, bool):
                out.append("true" if value else "false")
            elif isinstance(value, int | float):
                out.append(repr(value) if isinstance(value, float) else str(value))
            else:
                out.append(value)
        return out

    @model_validator(mode="after")
    def _shape(self) -> CubeFilter:
        groups = [items for items in (self.and_, self.or_) if items is not None]
        leaf = self.member is not None or self.operator is not None or self.values is not None
        if len(groups) == 1 and groups[0] and not leaf:
            return self
        if not groups and self.member is not None and self.operator is not None:
            if self.operator in VALUELESS_OPERATORS:
                if self.values is not None:
                    raise ValueError(f"operator={self.operator} 不接受 values")
            elif not self.values:
                raise ValueError(f"operator={self.operator} 需要非空 values")
            return self
        raise ValueError("filter 必须是单个成员条件或非空 and/or 组")


ResponseFormat = Literal["default", "compact", "columnar"]
CompareShape = Literal["columns", "cube"]


class CompactData(BaseModel):
    """`responseFormat: "compact"` 时的 data（Cube 1.8.31 原样）：成员名只写一次，每行一个数组。
    没有行时 members 也是空的（Cube 同样）。"""

    model_config = ConfigDict(extra="forbid")

    members: list[str]
    dataset: list[list[Any]]


class ColumnarData(BaseModel):
    """`responseFormat: "columnar"` 时的 data（Cube 1.8.31 原样）：每个成员一列。"""

    model_config = ConfigDict(extra="forbid")

    members: list[str]
    columns: list[list[Any]]


class CubeTimeDimension(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    dimension: QualifiedName
    granularity: Identifier | None = None
    date_range: str | list[str] | None = Field(
        default=None, alias="dateRange", description="[start, end] inclusive, or one date"
    )

    compare_date_range: list[list[str]] | None = Field(
        default=None, alias="compareDateRange", min_length=2, max_length=8
    )

    @model_serializer(mode="wrap")
    def _omit_unset_compare(self, handler: Any) -> Any:

        data = handler(self)
        if isinstance(data, dict):
            for key in ("compareDateRange", "compare_date_range"):
                if data.get(key) is None:
                    data.pop(key, None)
        return data

    @model_validator(mode="after")
    def _date_range(self) -> CubeTimeDimension:

        if isinstance(self.date_range, list):
            if len(self.date_range) == 1:
                self.date_range = [self.date_range[0], self.date_range[0]]
            elif len(self.date_range) != 2:
                raise ValueError("dateRange 数组必须是一个日期或起止两个日期")
        if self.compare_date_range is not None:
            if self.date_range is not None:
                raise ValueError("compareDateRange 和 dateRange 只能给一个")
            for span in self.compare_date_range:
                if len(span) == 1:
                    span.append(span[0])
                if len(span) != 2:
                    raise ValueError("compareDateRange 的每一段是 [起, 止] 两个日期")
                try:
                    start, end = date.fromisoformat(span[0]), date.fromisoformat(span[1])
                except ValueError:
                    raise ValueError(
                        'compareDateRange 的每一段要写成日期 ["2026-10-01", "2026-10-31"]，'
                        "不收 “last week” 这类相对写法"
                    ) from None
                if start > end:
                    raise ValueError("compareDateRange 里起始日期不能晚于结束日期")
        return self


class CubeLoadQuery(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    measures: list[QualifiedName] = Field(default_factory=list)
    dimensions: list[QualifiedName] = Field(default_factory=list)
    time_dimensions: list[CubeTimeDimension] = Field(default_factory=list, alias="timeDimensions")
    segments: list[QualifiedName] = Field(default_factory=list)
    filters: list[CubeFilter] = Field(default_factory=list)
    order: list[tuple[QualifiedName, SortDirection]] = Field(
        default_factory=list, description='[[member, asc|desc]] or {member: "desc"}'
    )
    limit: int = Field(default=1000, ge=1, le=NATIVE_MAX_LIMIT)

    offset: int | None = Field(default=None, ge=0, le=10_000_000)

    total: bool | None = None

    timezone: str | None = Field(default=None, max_length=64)

    ungrouped: bool | None = None

    response_format: ResponseFormat | None = Field(default=None, alias="responseFormat")

    compare_shape: CompareShape | None = Field(default=None, alias="compareShape")

    @model_validator(mode="before")
    @classmethod
    def _cube_spelling(cls, data: Any) -> Any:

        if not isinstance(data, dict):
            return data
        data = {k: v for k, v in data.items() if k not in {"cache", "cacheMode"}}
        if "joinHints" in data:
            raise ValueError(
                "不支持 joinHints：查询只能经视图，视图已经定好了表之间的关联路径，"
                "写了也不改变结果。去掉 joinHints 即可"
            )
        if isinstance(data.get("order"), dict):
            data["order"] = [[member, direction] for member, direction in data["order"].items()]
        return data

    @model_serializer(mode="wrap")
    def _omit_unset_cube_options(self, handler: Any) -> Any:

        data = handler(self)
        if isinstance(data, dict):
            for key in (
                "offset",
                "total",
                "timezone",
                "ungrouped",
                "responseFormat",
                "response_format",
                "compareShape",
                "compare_shape",
            ):
                if data.get(key) is None:
                    data.pop(key, None)
        return data

    @field_validator("timezone")
    @classmethod
    def _timezone(cls, value: str | None) -> str | None:
        if value is None:
            return value
        try:
            ZoneInfo(value)
        except (ZoneInfoNotFoundError, ValueError):
            raise ValueError(f"不认识的时区：{value}（写 IANA 名字，如 Asia/Shanghai）") from None
        return value

    @model_validator(mode="after")
    def _members(self) -> CubeLoadQuery:
        groups = (self.measures, self.dimensions, self.segments)
        if not self.measures and not self.dimensions and not self.time_dimensions:
            raise ValueError("查询至少需要一个输出成员")
        if any(len(items) != len(set(items)) for items in groups):
            raise ValueError("查询成员不能重复")
        ordered = [member for member, _ in self.order]
        if len(ordered) != len(set(ordered)):
            raise ValueError("排序成员不能重复")
        if self.compare_shape is not None and not any(
            t.compare_date_range for t in self.time_dimensions
        ):
            raise ValueError("compareShape 只在 timeDimensions 写了 compareDateRange 时才有用")
        return self


OverlayName = Annotated[str, StringConstraints(pattern=r"^x_[A-Za-z0-9_]{1,100}$")]
OverlayAggregation = Literal[
    "sum", "count", "count_distinct", "avg", "min", "max", "median", "percentile"
]
OverlayFilterOperator = Literal[
    "equals", "notEquals", "gt", "gte", "lt", "lte", "set", "notSet", "contains"
]


class OverlayInput(BaseModel):
    model_config = ConfigDict(extra="forbid")


class OverlayFilter(OverlayInput):
    member: Identifier
    operator: OverlayFilterOperator
    values: list[str] = Field(default_factory=list, max_length=500)


class OverlayMeasure(OverlayInput):
    name: OverlayName
    label: str = Field(default="", max_length=200)

    aggregation: OverlayAggregation = Field(title="OverlayAggregation")
    base: Identifier | None = Field(default=None, description="Dimension (short name)")

    source: Identifier | None = Field(
        default=None,
        description=("Existing measure (short name) to re-aggregate with filters; instead of base"),
    )
    percentile: int | None = Field(
        default=None, ge=0, le=100, description="Required for aggregation=percentile"
    )
    filters: list[OverlayFilter] = Field(
        default_factory=list, max_length=20, title="OverlayFilters"
    )

    @model_validator(mode="after")
    def _base(self) -> OverlayMeasure:
        if self.base is not None and self.source is not None:
            raise ValueError("基础维度（base）与源指标（source）只能给一个")
        if self.base is None and self.source is None and self.aggregation != "count":
            raise ValueError(f"{self.aggregation} 需要基础成员")
        if (self.aggregation == "percentile") != (self.percentile is not None):
            raise ValueError("分位数必须且只能在 percentile 聚合时给出")
        return self


class OverlayRange(OverlayInput):
    lower: str | None = None
    upper: str | None = None


class OverlayGroup(OverlayInput):
    label: str = Field(min_length=1, max_length=200)
    values: list[str] = Field(min_length=1, max_length=500)


class OverlayBin(OverlayInput):
    name: OverlayName
    label: str = Field(default="", max_length=200)
    base: Identifier = Field(description="Dimension (short name)")
    kind: Literal["fixed_width", "custom_range", "custom_group"] = Field(
        description="fixed_width needs width; custom_range ranges; custom_group groups"
    )
    width: str | None = None
    ranges: list[OverlayRange] = Field(default_factory=list, max_length=100)
    groups: list[OverlayGroup] = Field(default_factory=list, max_length=100)
    other_label: str = Field(default="其他", max_length=200)

    @model_validator(mode="after")
    def _shape(self) -> OverlayBin:
        if self.kind == "fixed_width" and self.width is None:
            raise ValueError("固定宽度分箱需要 width")
        if self.kind == "custom_range" and not self.ranges:
            raise ValueError("自定义区间分箱需要 ranges")
        if self.kind == "custom_group" and not self.groups:
            raise ValueError("自定义分组需要 groups")
        return self


class OverlayCalculation(OverlayInput):
    name: OverlayName
    label: str = Field(default="", max_length=200)
    kind: Literal[
        "percent_of_total",
        "rank",
        "running_total",
        "percent_of_previous",
        "percent_change_from_previous",
    ] = Field(
        description=(
            "percent_of_previous / percent_change_from_previous need time_dimension + granularity"
        )
    )
    measure: Identifier = Field(description="Measure (short name)")
    partition: list[Identifier] = Field(
        default_factory=list, max_length=20, description="Per these dimensions"
    )
    descending: bool = True
    time_dimension: Identifier | None = None
    granularity: Literal["day", "week", "month", "quarter", "year"] | None = Field(
        default=None, title="OverlayGranularity"
    )

    @model_validator(mode="after")
    def _time(self) -> OverlayCalculation:
        if self.kind in {"percent_of_previous", "percent_change_from_previous"} and (
            self.time_dimension is None or self.granularity is None
        ):
            raise ValueError("环比 / 占上期需要时间维度与粒度")
        return self


class QueryOverlay(OverlayInput):
    measures: list[OverlayMeasure] = Field(default_factory=list, max_length=50)
    bins: list[OverlayBin] = Field(default_factory=list, max_length=20)
    calculations: list[OverlayCalculation] = Field(default_factory=list, max_length=20)

    @model_validator(mode="after")
    def _unique(self) -> QueryOverlay:
        names = [
            item.name for group in (self.measures, self.bins, self.calculations) for item in group
        ]
        if len(names) != len(set(names)):
            raise ValueError("叠加成员重名")
        return self


class PostCalculation(OverlayInput):
    """DuckDB expression on result rows; double-quote keys ("view.amount")."""

    name: str = Field(pattern=r"^x_c[0-9]{1,3}$", title="PostColumnName")
    sql: str = Field(min_length=1, max_length=8000, title="PostExpression")

    whole_column: bool = Field(default=True, title="PostWholeColumn")

    label: str = Field(default="", max_length=200, title="PostLabel")


class PostProcess(OverlayInput):
    calculations: list[PostCalculation] = Field(
        default_factory=list, max_length=50, title="PostCalculations"
    )

    where: str | None = Field(
        default=None, max_length=8000, title="PostWhere", description="DuckDB boolean expression"
    )
    order: list[tuple[str, Literal["asc", "desc"]]] = Field(
        default_factory=list, max_length=50, title="PostOrder"
    )


JoinOperator = Literal["equals", "notEquals", "contains", "gt", "gte", "lt", "lte", "set", "notSet"]
TableId = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$")]


class QueryJoinKey(OverlayInput):
    member: QualifiedName
    column: Identifier


class QueryJoinWhere(OverlayInput):
    column: Identifier
    operator: JoinOperator = Field(title="JoinOperator")
    values: list[str] = Field(default_factory=list, max_length=500, title="JoinValues")

    @model_validator(mode="after")
    def _values(self) -> QueryJoinWhere:
        if self.operator in {"set", "notSet"}:
            if self.values:
                raise ValueError(f"{self.operator} 不带 values")
        elif self.operator in {"gt", "gte", "lt", "lte"}:
            if len(self.values) != 1:
                raise ValueError(f"{self.operator} 只能带一个值")
        elif not self.values:
            raise ValueError(f"{self.operator} 至少要一个值")
        return self


class QueryJoin(OverlayInput):
    table: TableId = Field(description="Table id")
    on: list[QueryJoinKey] = Field(
        min_length=1,
        max_length=3,
        title="JoinOn",
        description=(
            "member: result dimension key (view.date.month if granular); column: table column"
        ),
    )
    columns: list[Identifier] = Field(
        default_factory=list,
        max_length=20,
        title="JoinColumns",
        description="Table columns to add, keyed <table>.<column>",
    )
    how: Literal["left", "inner"] = Field(default="left", title="JoinHow")
    where: list[QueryJoinWhere] = Field(
        default_factory=list, max_length=20, title="JoinWhereList", description="Table columns only"
    )
    group_by: list[QualifiedName] = Field(
        default_factory=list,
        max_length=10,
        title="JoinGroupBy",
        description=(
            "Re-aggregate by <table>.<column> or result dimensions; only sum/count/min/max measures"
        ),
    )

    @model_validator(mode="before")
    @classmethod
    def _repair(cls, data: Any) -> Any:

        if not isinstance(data, dict) or not isinstance(data.get("table"), str):
            return data
        prefix = f"{data['table']}."
        data = dict(data)

        def bare(value: Any) -> Any:
            return value.removeprefix(prefix) if isinstance(value, str) else value

        if isinstance(data.get("columns"), list):
            data["columns"] = list(dict.fromkeys(bare(c) for c in data["columns"]))
        for key in ("on", "where"):
            if isinstance(data.get(key), list):
                data[key] = [
                    {**item, "column": bare(item.get("column"))} if isinstance(item, dict) else item
                    for item in data[key]
                ]
        if isinstance(data.get("group_by"), list):
            group_by = [
                f"{prefix}{item}" if isinstance(item, str) and "." not in item else item
                for item in data["group_by"]
            ]
            data["group_by"] = group_by
            columns = list(data.get("columns") or [])
            for item in group_by:
                if isinstance(item, str) and item.startswith(prefix):
                    column = item.removeprefix(prefix)
                    if column not in columns:
                        columns.append(column)
            data["columns"] = columns
        return data

    @model_validator(mode="after")
    def _shape(self) -> QueryJoin:
        if len({k.member for k in self.on}) != len(self.on):
            raise ValueError("join.on 的 member 不能重复")
        if len({k.column for k in self.on}) != len(self.on):
            raise ValueError("join.on 的 column 不能重复")
        if len(set(self.columns)) != len(self.columns):
            raise ValueError("join.columns 不能重复")
        if len(set(self.group_by)) != len(self.group_by):
            raise ValueError("join.group_by 不能重复")
        return self


class QueryJoinStats(BaseModel):
    """关联结果的对账：Agent 拿它如实告诉用户哪些行没关联上。只按本页结果算。"""

    model_config = ConfigDict(extra="forbid")

    table: str
    version: str
    rows: int = Field(description="语义模型结果的行数（关联前）")
    matched: int
    unmatched: int
    unmatched_examples: list[dict[str, Any]] = Field(
        default_factory=list, description="没关联上的行的关联键，最多 5 个"
    )
    table_rows: int = Field(description="表里参与关联的行数（筛选之后）")
    unused_keys: int = Field(description="表里没被任何结果行用上的键的个数")
    grouped: bool = False


class NativeQueryRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    model_id: Identifier

    release_id: str | None = Field(default=None, min_length=1, max_length=64)
    snapshot_set_id: str | None = Field(default=None, pattern=r"^[a-f0-9]{64}$")
    view: Identifier
    query: CubeLoadQuery
    cursor: str | None = Field(
        default=None, description="Next page: the previous result's next_cursor"
    )

    overlay: QueryOverlay | None = Field(
        default=None,
        description=(
            "Ad-hoc members (custom measures, bins, table calcs) named x_...; use as view.x_name"
        ),
    )

    post: PostProcess | None = Field(
        default=None, description="Columns (x_c0...), filter and sort on the result rows"
    )

    join: QueryJoin | None = Field(
        default=None,
        exclude_if=lambda value: value is None,
    )


class CompareSpan(BaseModel):
    """Date range, both ends inclusive."""

    model_config = ConfigDict(extra="forbid")

    start: date
    end: date

    @model_validator(mode="after")
    def _ordered(self) -> CompareSpan:
        if self.start > self.end:
            raise ValueError("起始日期不能晚于结束日期")
        return self


class CompareRatio(BaseModel):
    """Ratio decomposition: two additive measures (sum / count).

    The platform computes numerator / denominator.
    """

    model_config = ConfigDict(extra="forbid")

    numerator: QualifiedName = Field(
        description="Numerator measure, view.member; must be additive (sum / count)"
    )
    denominator: QualifiedName = Field(
        description="Denominator measure, view.member; must be additive (sum / count)"
    )


class CompareRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    model_id: Identifier
    view: Identifier
    measure: QualifiedName | None = Field(
        default=None, description="Measure to compare; omit when ratio is given"
    )
    dimensions: list[QualifiedName] = Field(default_factory=list, max_length=2)
    time_dimension: QualifiedName
    current: CompareSpan
    previous: CompareSpan
    filters: list[CubeFilter] = Field(default_factory=list)
    limit: int = Field(default=100, ge=1, le=500)
    ratio: CompareRatio | None = Field(
        default=None,
        exclude_if=lambda value: value is None,
        description="Ratio decomposition: additive numerator and denominator; instead of measure",
    )
    factors: list[QualifiedName] | None = Field(
        default=None,
        min_length=1,
        max_length=3,
        exclude_if=lambda value: value is None,
        description=(
            "Factor decomposition: 1-3 additive measures chained with measure "
            "(e.g. [area]: income = area x unit price)"
        ),
    )

    @model_validator(mode="after")
    def _members(self) -> CompareRequest:
        if (self.measure is None) == (self.ratio is None):
            raise ValueError("measure 和 ratio 要写且只写一个")
        if self.factors is not None and self.measure is None:
            raise ValueError("factors 要和 measure 一起写")
        ratio = [self.ratio.numerator, self.ratio.denominator] if self.ratio else []
        measures = [m for m in [self.measure, *ratio, *(self.factors or [])] if m is not None]
        named = [*measures, *self.dimensions, self.time_dimension]
        if any(not name.startswith(f"{self.view}.") for name in named):
            raise ValueError(f"度量、维度、时间维度都要写成“{self.view}.成员”")
        if len(set(self.dimensions)) != len(self.dimensions):
            raise ValueError("拆分维度不能重复")
        if len(set(measures)) != len(measures):
            raise ValueError("分子、分母、度量和各个因子不能重复")
        return self


class NativeQueryResult(BaseModel):
    model_config = ConfigDict(extra="forbid")

    data: list[dict[str, Any]]
    annotation: dict[str, Any]
    release_id: str
    snapshot_set_id: str
    next_cursor: str | None = None

    total: int | None = None

    join_stats: QueryJoinStats | None = Field(default=None, exclude_if=lambda value: value is None)


class CompiledQuery(BaseModel):
    """查询编译出的 SQL，不执行——供 SQL 预览卡片使用。

    只支持 semantic_model 绑定的查询：直接绑数据快照那条路径不经过
    语义视图，没有"编译成哪张表的 SQL"这个概念。
    """

    model_config = ConfigDict(extra="forbid")

    sql: str
    params: list[Any]


ExportFormat = Literal["parquet", "csv"]
ExportStatus = Literal["pending", "running", "done", "failed"]


class ExportRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    query: NativeQueryRequest
    format: ExportFormat = "parquet"
    locale: Locale | None = None

    header_mode: Literal["raw", "localized"] = "raw"

    idempotency_key: str | None = None

    @model_validator(mode="after")
    def _no_post(self) -> ExportRequest:

        if self.header_mode == "localized" and self.format != "csv":
            raise ValueError("翻译表头仅支持 CSV，Parquet 保留物理字段名")
        if self.query.post is not None:
            raise ValueError("导出暂不支持表计算的结果集后处理")
        if self.query.join is not None:
            raise ValueError("导出暂不支持关联数据表")
        return self


class ExportJob(BaseModel):
    model_config = ConfigDict(extra="forbid")

    job_id: str
    status: ExportStatus

    download_url: str | None = None
    row_count: int | None = None
    error: str | None = None


__all__ = [
    "Column",
    "ColumnarData",
    "CompactData",
    "CompareShape",
    "DEFAULT_LIMIT",
    "ExportFormat",
    "ExportJob",
    "ExportRequest",
    "ExportStatus",
    "MAX_LIMIT",
    "NATIVE_MAX_LIMIT",
    "UNGROUPED_MAX_ROWS",
    "CompareRatio",
    "CompareRequest",
    "CompareSpan",
    "CubeFilter",
    "CubeLoadQuery",
    "CubeTimeDimension",
    "NativeQueryRequest",
    "NativeQueryResult",
    "QueryResult",
    "ResponseFormat",
    "SortDirection",
]
