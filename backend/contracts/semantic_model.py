from datetime import datetime
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from contracts.common import Identifier, Localizations, QualifiedName
from contracts.dataset import DatasetColumn
from contracts.metric_catalog import MetricBadge
from contracts.row_policy import RowPolicyChoice, ViewGrant
from contracts.system_timezone import validate_iana_timezone

WAREHOUSE_BINDING_FIELDS = frozenset(
    {"registration_id", "schema_name", "table", "sql", "primary_key", "columns"}
)


class CubeBinding(BaseModel):
    model_config = ConfigDict(extra="forbid")
    dataset_id: str | None = Field(default=None, min_length=1, max_length=64)
    collection_id: str | None = Field(default=None, min_length=1, max_length=128)
    definition_revision: int | None = Field(default=None, ge=1)
    table_id: str | None = Field(default=None, min_length=1, max_length=128)
    version: str | None = None

    registration_id: str | None = Field(default=None, min_length=1, max_length=36)
    schema_name: str = Field(default="", max_length=128)
    table: str | None = Field(default=None, min_length=1, max_length=128)

    sql: str | None = Field(default=None, min_length=1, max_length=20_000)

    primary_key: list[Identifier] = Field(default_factory=list)

    columns: list[DatasetColumn] = Field(default_factory=list)

    @model_validator(mode="after")
    def _source(self) -> "CubeBinding":
        prepared = (self.collection_id, self.definition_revision, self.table_id)
        if self.registration_id is not None or self.table is not None or self.sql is not None:
            if self.table is not None and self.sql is not None:
                raise ValueError("直连绑定的表和 SQL 只能写一个")
            if (
                self.registration_id is None
                or (self.table is None and self.sql is None)
                or self.dataset_id is not None
                or any(x is not None for x in prepared)
                or self.version is not None
            ):
                raise ValueError("直连绑定要同时指定空间连接和表（或 SQL），不能混用其他来源")
            if not self.primary_key:
                raise ValueError("直连表要声明主键列：数仓表没有物理主键，关联和去重计数要用它")
            if not self.columns:
                raise ValueError("直连绑定缺少列清单")
            missing = set(self.primary_key) - {c.column for c in self.columns}
            if missing:
                raise ValueError(f"主键列不在列清单里: {sorted(missing)}")
            return self
        if self.primary_key or self.columns or self.schema_name:
            raise ValueError("主键与列清单只用于直连绑定")
        if any(x is not None for x in prepared):
            if not all(x is not None for x in prepared) or self.dataset_id is not None:
                raise ValueError("准备绑定必须完整指定数据集、修订、表入口，不能混用旧表资产绑定")
        elif not self.dataset_id:
            raise ValueError("缺少模型来源绑定")
        return self

    def definition_dump(self, *, exclude: set[str] | None = None) -> dict[str, Any]:

        skip = set(exclude or ())
        if not self.registration_id:
            skip |= WAREHOUSE_BINDING_FIELDS
        elif self.sql is None:
            skip.add("sql")
        return self.model_dump(mode="json", exclude=skip)


class SnapshotBinding(BaseModel):
    model_config = ConfigDict(extra="forbid")
    dataset_id: str = Field(min_length=1, max_length=128)
    version: str = Field(min_length=1, max_length=64)
    snapshot_id: str | None = Field(default=None, pattern=r"^[a-f0-9]{64}$")


class CubeLayout(BaseModel):
    model_config = ConfigDict(extra="forbid")
    x: float = 0
    y: float = 0
    role: str = Field(default="", max_length=100)

    width: float | None = Field(default=None, ge=120, le=4000)
    height: float | None = Field(default=None, ge=80, le=4000)


class SemanticModelDraft(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: Identifier
    name: str = Field(min_length=1, max_length=200)
    description: str = ""
    localizations: Localizations = Field(default_factory=dict)
    view_localizations: dict[Identifier, Localizations] = Field(default_factory=dict)
    member_localizations: dict[QualifiedName, Localizations] = Field(default_factory=dict)
    folder_id: str | None = Field(default=None, max_length=64)

    space_id: str | None = Field(default=None, max_length=36)
    native: dict[str, Any] = Field(default_factory=lambda: {"cubes": [], "views": []})
    bindings: dict[Identifier, CubeBinding] = Field(default_factory=dict)
    layout: dict[Identifier, CubeLayout] = Field(default_factory=dict)

    collections: list[str] = Field(default_factory=list, max_length=500)

    timezone: str = "UTC"

    row_policy: RowPolicyChoice | None = None

    view_groups: dict[str, list[ViewGrant]] | None = None

    @field_validator("view_groups", mode="before")
    @classmethod
    def _grants(cls, value: Any) -> Any:

        if isinstance(value, dict):
            return {
                view: [{"group": g} if isinstance(g, str) else g for g in grants]
                for view, grants in value.items()
            }
        return value

    lineage: dict[QualifiedName, Annotated[str, Field(min_length=1, max_length=300)]] = Field(
        default_factory=dict
    )

    @field_validator("timezone")
    @classmethod
    def _check_timezone(cls, value: str) -> str:
        return validate_iana_timezone(value)

    @model_validator(mode="after")
    def _one_source(self) -> "SemanticModelDraft":

        registrations = {b.registration_id for b in self.bindings.values() if b.registration_id}
        if not registrations:
            return self
        if len(registrations) > 1 or any(
            not b.registration_id and not b.collection_id for b in self.bindings.values()
        ):
            raise ValueError(
                "一个模型只能有一个数据源：要么全部是本地表，要么全部来自同一个直连连接"
            )
        if not self.space_id:
            raise ValueError("直连模型必须属于某个空间：数仓表的授权按空间批准")
        return self


class SemanticModelSave(BaseModel):
    model_config = ConfigDict(extra="forbid")
    draft: SemanticModelDraft
    expected_revision: int = Field(default=0, ge=0)


class SemanticModelNoteCreate(BaseModel):
    content: str = Field(default="", max_length=4000)
    x: float = Field(allow_inf_nan=False)
    y: float = Field(allow_inf_nan=False)


class SemanticModelNoteUpdate(SemanticModelNoteCreate):
    expected_revision: int = Field(ge=1)


class SemanticModelNoteRecord(SemanticModelNoteCreate):
    id: str
    model_id: str
    author_id: str
    author_name: str
    revision: int
    updated_at: datetime


class SemanticModelRecord(BaseModel):
    draft: SemanticModelDraft
    revision: int
    published_revision: str | None = None
    published_artifact_id: str | None = None
    published_release_id: str | None = None
    published_model_key: str | None = None
    current_snapshot_set_id: str | None = None
    updated_at: datetime


class SemanticModelAction(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_revision: int = Field(ge=1)


class SemanticModelValidation(BaseModel):
    artifact_id: str
    model_key: str
    snapshot_set_id: str
    semantic_revision: str
    snapshots: dict[str, SnapshotBinding]
    metadata: dict[str, Any]
    timezone: str


class SemanticModelPublication(SemanticModelValidation):
    release_id: str
    model_id: str
    published_at: datetime


class SemanticModelLineageSource(BaseModel):
    """取数页的数据流转图谱用：线上（已发布）那一版的模型定义，不是正在改的草稿；
    `sources` 是每张表的数据来源名（数据集 / 表），图上认得出。"""

    name: str
    native: dict[str, Any]
    bindings: dict[str, CubeBinding]
    sources: dict[str, str] = Field(default_factory=dict)


DISPLAY_UNITS = frozenset(
    {"auto", "autoZh", "thousands", "millions", "billions", "qian", "wan", "baiwan", "yi"}
)


MAX_SYNONYMS = 10
MAX_SYNONYM_LENGTH = 30


class FilterValue(BaseModel):
    value: str = Field(max_length=200)
    label: str | None = Field(default=None, max_length=200)


class PublishedSemanticMember(BaseModel):
    name: str
    label: str
    type: str
    description: str = ""
    localizations: Localizations = Field(default_factory=dict)

    format: str | None = None

    agg_type: str | None = None

    decimals: int | None = Field(default=None, ge=0, le=10)
    unit: str | None = None

    filter_values: list["FilterValue"] | None = None

    sql: str = ""

    metric: MetricBadge | None = None

    synonyms: list[str] | None = None

    drill_members: list[str] | None = None


class PublishedSemanticView(BaseModel):
    name: str
    title: str = ""
    description: str = ""
    localizations: Localizations = Field(default_factory=dict)

    synonyms: list[str] | None = None
    measures: list[PublishedSemanticMember]
    dimensions: list[PublishedSemanticMember]


class PublishedSemanticModel(BaseModel):
    id: str
    name: str
    description: str = ""
    localizations: Localizations = Field(default_factory=dict)
    semantic_revision: str
    views: list[str]
    release_id: str
    artifact_id: str
    members: list[PublishedSemanticView]

    timezone: str = "UTC"

    space_id: str | None = None

    space_name: str | None = None

    hidden_views: int = 0


class SemanticModelMetadata(PublishedSemanticModel):
    snapshot_set_id: str | None


class SemanticModelIssue(BaseModel):
    """一条静态检查问题。path 只用名字不用下标，编辑时下标会漂，名字不会。"""

    model_config = ConfigDict(extra="forbid")
    severity: Literal["error", "warning", "info"]
    code: str
    path: list[str]
    message: str


class SemanticModelCheckRequest(BaseModel):
    """未保存的草稿也能检查，所以不用 Draft：新模型 id 为空会整请求 422。

    bindings 的键用 str 而不是 Identifier：非法 cube 名要作为一条 issue 报出来，
    而不是让整次检查 422、别的问题一条都看不到。
    """

    model_config = ConfigDict(extra="forbid")
    native: dict[str, Any]
    bindings: dict[str, CubeBinding]

    space_id: str | None = Field(default=None, max_length=36)


class SemanticModelCheck(BaseModel):
    issues: list[SemanticModelIssue] = Field(default_factory=list)


class RowScopeRule(BaseModel):
    """一条行权限规则对调用者的结果：`all` 看全部、`values` 按 `values` 个取值筛、
    `none` 一个都没有（权限表里没有你的行、账号对不上 → 这个模型对你没有数据）。
    只给被筛的成员和个数，不给规则名和取值。"""

    member: str
    scope: Literal["all", "values", "none"]
    values: int = 0


class ModelRowAccess(BaseModel):
    mode: Literal["unrestricted", "rules"]
    rules: list[RowScopeRule] = Field(default_factory=list)


class ViewAccessItem(BaseModel):
    view: str
    visible: bool

    fields: Literal["all", "partial", "none"]

    masked: int = 0


class ModelViewAccess(BaseModel):
    enabled: bool
    views: list[ViewAccessItem] = Field(default_factory=list)


class ModelDataAccess(BaseModel):
    """「我在这个模型上的数据权限」（`GET /semantic-models/{id}/my-access`、MCP `cube_my_access`，
    2026-12-08）：只回答调用者自己，查不到数时先看这里是行权限还是视图与字段权限。"""

    model_id: str
    rows: ModelRowAccess
    views: ModelViewAccess

    summary: str
