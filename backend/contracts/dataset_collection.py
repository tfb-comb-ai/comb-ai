from __future__ import annotations

import re
from datetime import date, datetime
from typing import Annotated, Any, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    SerializerFunctionWrapHandler,
    field_validator,
    model_serializer,
    model_validator,
)

from contracts.common import ColumnCondition, Identifier, Localizations, QuotedIdentifier
from contracts.dataset import ColumnType, DatasetColumn, DatasetSpec
from contracts.prep_steps import PrepStep
from contracts.script import MAX_CODE_CHARS
from contracts.sql import ExternalSource

Identifier_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")


class TableAssetSource(BaseModel):
    """引用一张已有的共享表资产：授权引用，不重复存储（规格 §3.5）。"""

    model_config = ConfigDict(extra="forbid")

    kind: Literal["table_asset"] = "table_asset"
    table_asset_id: str = Field(min_length=1, max_length=64)


NO_UPLOAD = "__none__"


class UploadSource(BaseModel):
    """人上传的表格。

    `upload_id` 指向 `collection_upload` 表里暂存的那份原始文件——
    存原始文件而不是存解析结果，是因为「这一版是从哪个文件来的」事后要
    答得出来，而且改了解析规则（选哪个 sheet、表头在第几行）要能重放。
    """

    model_config = ConfigDict(extra="forbid")

    kind: Literal["upload"] = "upload"

    upload_id: str = Field(default=NO_UPLOAD, min_length=1, max_length=36)
    sheet: str = ""

    @field_validator("upload_id", mode="before")
    @classmethod
    def _blank_means_mapping(cls, value: object) -> object:
        return value or NO_UPLOAD


class DateTableSource(BaseModel):
    """现生成的自然日历（规格 §3.5）。

    不存数据：给定范围和粒度，日历是纯函数算出来的。存下来只会多一份
    要跟着刷新的东西。
    """

    model_config = ConfigDict(extra="forbid")

    kind: Literal["date_table"] = "date_table"
    start: date
    end: date
    grain: Literal["day", "month", "quarter", "year"] = "day"

    @model_validator(mode="after")
    def _ordered(self) -> DateTableSource:
        if self.end < self.start:
            raise ValueError("结束日期不能早于开始日期")
        return self


DateTableColumn = tuple[str, str, str, str]
_LEGACY: list[DateTableColumn] = [
    ("date_key", "date", "日期", "这一行对应的日期（按粒度取当天、当月 / 季 / 年的第一天）"),
    ("year", "integer", "年", "年份，如 2026"),
    ("quarter", "integer", "季度", "季度序号 1–4（要“2026Q3”这样的值用年季度）"),
    ("month", "integer", "月", "月份 1–12"),
    ("day", "integer", "日", "当月的第几天"),
]
_MONTH_LABELS: list[DateTableColumn] = [
    ("year_quarter", "string", "年季度", "年份加季度，如 2026Q3，可直接排序、分组"),
    ("year_month", "string", "年月", "年份加月份，如 2026-07，可直接排序、分组"),
]
_WEEK: list[DateTableColumn] = [
    ("week_of_year", "integer", "周序号", "ISO 周序号 1–53（周一为一周的第一天）"),
    ("year_week", "string", "年周", "ISO 年份加周序号，如 2026-W29，可直接排序、分组"),
    ("weekday", "integer", "星期", "星期几：1 = 周一 … 7 = 周日"),
    ("is_weekend", "boolean", "是否周末", "周六、周日为 true"),
    ("week_start", "date", "周开始日", "这一周的周一"),
    ("week_end", "date", "周结束日", "这一周的周日"),
]
_MONTH_RANGE: list[DateTableColumn] = [
    ("month_start", "date", "月开始日", "当月第一天"),
    ("month_end", "date", "月结束日", "当月最后一天"),
]
_QUARTER_RANGE: list[DateTableColumn] = [
    ("quarter_start", "date", "季开始日", "当季第一天"),
    ("quarter_end", "date", "季结束日", "当季最后一天"),
]
_YEAR_RANGE: list[DateTableColumn] = [
    ("year_start", "date", "年开始日", "当年第一天（1 月 1 日）"),
    ("year_end", "date", "年结束日", "当年最后一天（12 月 31 日）"),
]
DATE_TABLE_COLUMNS: dict[str, list[DateTableColumn]] = {
    "day": [
        *_LEGACY,
        *_MONTH_LABELS,
        *_WEEK,
        *_MONTH_RANGE,
        *_QUARTER_RANGE,
        *_YEAR_RANGE,
    ],
    "month": [*_LEGACY, *_MONTH_LABELS, *_MONTH_RANGE, *_QUARTER_RANGE, *_YEAR_RANGE],
    "quarter": [*_LEGACY, _MONTH_LABELS[0], *_QUARTER_RANGE, *_YEAR_RANGE],
    "year": [*_LEGACY, *_YEAR_RANGE],
}


class SqlInput(BaseModel):
    """SQL 里的一个别名绑定到什么。`table_id` 和 `table_asset_id` 二选一。

    两种都是**有版本**的输入，区别只在它住在哪儿：
      table_id       —— 本集合里的另一张表，沿用它的准备结果（SQL 接 SQL）
      table_asset_id —— 平台数据表，读它已发布版本的 Parquet

    分成两个字段而不是一个裸 id + 一个 kind：这两者的授权路径完全不同
    （前者跟着本集合走，后者要过 `table_asset_path` 的租户/空间/内部资产
    三道检查），写成一个字段迟早有一处忘了分流。
    """

    model_config = ConfigDict(extra="forbid")
    alias: QuotedIdentifier
    table_id: str = Field(default="", max_length=64)
    table_asset_id: str = Field(default="", max_length=64)

    @model_validator(mode="after")
    def _one_of(self) -> SqlInput:
        if bool(self.table_id) == bool(self.table_asset_id):
            raise ValueError("SQL 输入要么绑本集合里的表，要么绑一张平台数据表，二选一")
        if self.table_id and not Identifier_RE.match(self.table_id):
            raise ValueError("表入口编码只能是字母、数字、下划线，且不能以数字开头")
        return self


class SqlQueryContext(BaseModel):
    """数据集 SQL 的显式执行来源；空库名用连接配置的默认库，未配置时用驱动会话库。"""

    model_config = ConfigDict(extra="forbid")
    connection_id: str = Field(min_length=1, max_length=64)
    schema_name: str = Field(default="", max_length=128, pattern=r"^[^\x00-\x1f\x7f]*$")


class SqlSource(BaseModel):
    """一段 SQL 只在一个来源上执行，来源只由 `query_context` 决定（和 SQL 查询页同一套）：

      query_context 有值 —— **连接来源**：整段 SQL 原样交给那个库（裸表补所选库），
                           不逐表绑定，`inputs` / `externals` 为空。
      query_context 为空 —— **平台来源**：只读 `inputs`（本集合的表、平台数据表），DuckDB 执行。

    下面的 `externals` 只出现在 2026-10-14 之前存下的定义里（自动模式：一段 SQL 混平台表和
    数据源表，取回后在 DuckDB 执行）。照旧能执行，界面不再产出。

    能查三种东西，都要**显式声明**，不从 SQL 文本里反解表名（解析是脆的，
    而且藏起了真正的代价）：

      inputs    —— 本集合里的表、平台数据表。有版本，可复现。
      externals —— 数据源连接里现场取回的一段数据，在这次查询里当一张表。
                   **没有版本**：是取数那一刻的实时数据，而且外部那一侧是
                   整段取回再 join、没有谓词下推，所以应由人写 WHERE 圈定
                   范围。数据集预览分批落盘，超时间或磁盘预算失败，不截断输入。

    三者可以在同一段 SQL 里 join——外部表是被取回来注册进 DuckDB 的，不是
    下推到来源库执行，所以不存在"够不着本地表"的问题。
    """

    model_config = ConfigDict(extra="forbid")
    kind: Literal["sql"] = "sql"
    sql: str = Field(min_length=1, max_length=100_000)
    inputs: list[SqlInput] = Field(default_factory=list, max_length=32)
    externals: list[ExternalSource] = Field(default_factory=list, max_length=8)
    query_context: SqlQueryContext | None = None

    wide_decimals: dict[
        Annotated[str, Field(min_length=1, max_length=200)],
        Annotated[int, Field(ge=0, le=37)] | Literal["text"],
    ] = Field(default_factory=dict, max_length=200)

    @model_serializer(mode="wrap")
    def _omit_empty(self, handler: SerializerFunctionWrapHandler) -> dict[str, object]:

        data: dict[str, object] = handler(self)
        if not self.wide_decimals:
            data.pop("wide_decimals", None)
        return data

    @property
    def connection_ids(self) -> set[str]:

        ids = {item.connection_id for item in self.externals}
        if self.query_context is not None:
            ids.add(self.query_context.connection_id)
        return ids

    @model_validator(mode="after")
    def _aliases(self) -> SqlSource:
        context = self.query_context
        if context is not None and (
            self.inputs
            or any(item.connection_id != context.connection_id for item in self.externals)
        ):
            raise ValueError("显式来源查询只能绑定所选连接的外部表，不能混用准备输入或其他来源")
        if self.wide_decimals and context is None:
            raise ValueError("只有在连接上执行的 SQL 才能设超宽小数的存法")

        aliases = [item.alias.lower() for item in self.inputs]
        aliases += [item.alias.lower() for item in self.externals]
        if len(aliases) != len(set(aliases)) or any(
            alias.startswith("__shuzi_") for alias in aliases
        ):
            raise ValueError("SQL 输入别名必须唯一，且不能使用系统保留前缀")
        return self


class PythonSource(BaseModel):
    """Python 表（代码管理阶段 3d）：仓库里的 `<表>.py`，输入和 SQL 表一样
    在 `<表>.yaml` 里显式声明。

    构建时 scheduler 把每个输入读成行，交给沙箱里的 `handle(inputs)`（`{别名: [行, …]}`），
    它返回的行就是这张表（隔离与残余风险见 `modules/scripting/sandbox.py`）。只能物化：
    每次查询都跑一遍用户代码既慢又没有版本。

    输入按批从 DuckDB 取、边取边写进沙箱的输入文件，scheduler 进程里不攒整张表；沙箱那一侧
    整份读进来，受 `memory_mb` 兜着。

    ponytail: 沙箱里是 `python3 -S`、没有第三方包，所以交换格式是 JSON（金额是字符串），
    沙箱内整表进内存——适合几百万行以内。要换 Parquet 就得把 pyarrow 的原生库挂进沙箱，
    扩大了不可信代码能碰到的东西，要先定这个取舍。
    """

    model_config = ConfigDict(extra="forbid")
    kind: Literal["python"] = "python"
    code: str = Field(min_length=1, max_length=MAX_CODE_CHARS)
    inputs: list[SqlInput] = Field(default_factory=list, max_length=50)
    timeout_seconds: float = Field(default=300, ge=1, le=600)
    memory_mb: int = Field(default=1024, ge=64, le=4096)

    @model_validator(mode="after")
    def _check(self) -> PythonSource:
        if "def handle" not in self.code:
            raise ValueError("Python 表里必须有一个 handle(inputs) 函数——它是入口")
        aliases = [item.alias.lower() for item in self.inputs]
        if len(aliases) != len(set(aliases)):
            raise ValueError("Python 表的输入别名必须唯一")
        return self


EntrySource = Annotated[
    TableAssetSource | UploadSource | DateTableSource | SqlSource | PythonSource,
    Field(discriminator="kind"),
]


class TableTest(BaseModel):
    """L5 数据测试（代码管理总纲 §3.1）：一段查询，返回不合格的行，返回 0 行才算通过。

    查询里这张表叫 `this`：`select * from this where amount < 0`。构建时对产出跑，有一条不过
    这次构建就失败，部署停在旧快照——和"粒度唯一且非空"这条自动测试同一个位置、同一个后果。
    """

    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=100)
    sql: str = Field(min_length=1, max_length=20_000)


class TableLineage(BaseModel):
    """列的稳定编号（版本管理 spec §5.1）：**只记改过名的列**——没有记录时，列的编号是“表编码.列名”。
    改名时把旧编号记到新列名上，下游据此认出是改名而不是删了再加。没有表级编号：表编码（`id`）是
    模型绑定的目标，本来就不可变。不进表的计算身份（`collection_revisions.calculation` 是白名单），
    也不进部署的数据集指纹（`deploy._dataset_fingerprint`），所以只改它不会触发重建。"""

    model_config = ConfigDict(extra="forbid")
    columns: dict[Identifier, Annotated[str, Field(min_length=1, max_length=300)]] = Field(
        default_factory=dict
    )


class DatasetTableEntry(BaseModel):
    """集合内的稳定表入口。

    **`id` 是语义模型绑定的目标**（22 §2），集合内唯一且永不复用——
    不稳定会让已发布模型的绑定漂到别的表上。

    SQL 来源的输入全部显式声明：本集合里的表、平台数据表（有版本），以及
    数据源里现场取回的一段（无版本）。执行必须经过只读语句闸门、逐输入授权
    和文件沙箱。整表直连（`connection_table`）与工作流输出仍不在本契约中——
    要查数据源里的表，写一段带 WHERE 的 `externals`。
    """

    model_config = ConfigDict(extra="forbid")

    id: Identifier
    name: str = Field(min_length=1, max_length=200)
    description: str = ""
    localizations: Localizations = Field(default_factory=dict)
    source: EntrySource

    prep_steps: list[PrepStep] = Field(default_factory=list, max_length=50)

    columns: list[DatasetColumn] = Field(default_factory=list)

    grain: list[Identifier] = Field(default_factory=list)

    storage_mode: Literal["query_ref", "materialized"] = "query_ref"

    availability: Literal["available", "unavailable"] = "available"

    readiness: Literal["ready", "never_refreshed", "stale"] = "ready"

    unavailable_reason: str = ""

    tests: list[TableTest] = Field(default_factory=list, max_length=50)

    lineage: TableLineage | None = None

    @property
    def direct(self) -> bool:

        return (
            self.storage_mode == "query_ref"
            and isinstance(self.source, SqlSource)
            and self.source.query_context is not None
        )

    @model_validator(mode="after")
    def _check(self) -> DatasetTableEntry:
        names = [c.column for c in self.columns]
        if len(names) != len(set(names)):
            raise ValueError("表入口内列名重复：集合层不许出现歧义命名（规格 §7.7）")

        if self.grain:
            declared = {c.column: c for c in self.columns}
            missing = [g for g in self.grain if g not in declared]
            if missing:
                raise ValueError(f"grain 指向未声明的列: {missing}")
            nullable = [g for g in self.grain if declared[g].nullable]
            if nullable:
                raise ValueError(f"粒度列不能可空: {nullable}")

        if self.storage_mode == "query_ref" and self.readiness != "ready":
            raise ValueError("query_ref 入口没有独立数据，readiness 恒为 ready")
        if isinstance(self.source, PythonSource) and self.storage_mode != "materialized":
            raise ValueError("Python 表只能生成数据（materialized）")
        if self.tests and self.storage_mode != "materialized":
            raise ValueError("数据测试只能加在生成数据（materialized）的表上：构建时对产出跑")
        if len({t.name for t in self.tests}) != len(self.tests):
            raise ValueError("数据测试的名字不能重复")
        if self.storage_mode == "materialized" and "readiness" not in self.model_fields_set:
            self.readiness = "never_refreshed"

        return self


class DatasetCollectionDraft(BaseModel):
    """一个集合的准备定义草稿。整体发布（23 §6.5）。"""

    model_config = ConfigDict(extra="forbid")

    id: Identifier
    name: str = Field(min_length=1, max_length=200)
    description: str = ""
    localizations: Localizations = Field(default_factory=dict)
    space_id: str | None = Field(default=None, max_length=36)
    folder_id: str | None = Field(default=None, max_length=64)
    tags: list[str] = Field(default_factory=list, max_length=20)
    tables: list[DatasetTableEntry] = Field(default_factory=list)

    @model_validator(mode="before")
    @classmethod
    def _drop_domain(cls, data: object) -> object:

        if isinstance(data, dict) and "domain_id" in data:
            return {k: v for k, v in data.items() if k != "domain_id"}
        return data

    @model_validator(mode="after")
    def _check(self) -> DatasetCollectionDraft:
        ids = [t.id for t in self.tables]
        if len(ids) != len(set(ids)):
            raise ValueError("表入口 id 重复：它是模型绑定的目标，必须集合内唯一")
        names = [t.name for t in self.tables]
        if len(names) != len(set(names)):
            raise ValueError("表入口名称重复：集合内显示名必须唯一")
        by_id = {table.id: table for table in self.tables}
        done: set[str] = set()

        def visit(table_id: str, path: set[str]) -> None:
            if table_id in path:
                raise ValueError("SQL 表依赖存在循环")
            if table_id not in by_id:
                raise ValueError(f"SQL 引用的表不存在: {table_id}")
            if table_id in done:
                return
            table = by_id[table_id]
            if isinstance(table.source, (SqlSource, PythonSource)):
                for item in table.source.inputs:
                    if item.table_id:
                        visit(item.table_id, path | {table_id})
            done.add(table_id)

        for table in self.tables:
            visit(table.id, set())
        return self


SnapshotStatus = Literal["building", "ready", "failed", "cancelled", "staged", "preview"]
SnapshotTrigger = Literal["publish", "manual", "schedule"]


class SnapshotTable(BaseModel):
    """数据集版本里的一张表。"""

    asset_id: str
    version_id: str
    rows: int = 0

    origin: Literal["built", "reused", "cascade", "imported"]
    from_number: int | None = None

    note: str = ""


class CollectionSnapshotRecord(BaseModel):
    """数据集版本（「第 N 版」）。"""

    id: str
    collection_id: str
    number: int
    definition_revision: int
    trigger: SnapshotTrigger
    status: SnapshotStatus
    tables: dict[str, SnapshotTable] = Field(default_factory=dict)
    failed_tables: dict[str, str] = Field(default_factory=dict)

    error: str | None = None
    retry_of: str | None = None
    job_id: str | None = None
    created_by: str = ""
    created_at: datetime
    finished_at: datetime | None = None

    current: bool = False


class CollectionRefreshRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    tables: list[str] | None = None

    retry_of: str | None = None


class CollectionScheduleSave(BaseModel):
    """设数据集的定时刷新。
    `cron` 空 = 关掉；`tables` 空 = 全部要生成数据的表。
    `timezone`：按哪个时区解释 cron（定时刷新第 2 期）。不带 = UTC——现在的对话框按 UTC 写 cron、
    不传这一项，照旧按 UTC 存才不改它的触发时刻；新的配置界面传时区（`contracts.task`，
    默认 Asia/Shanghai）。
    """

    model_config = ConfigDict(extra="forbid")
    cron: str | None = Field(default=None, max_length=100)
    tables: list[str] = Field(default_factory=list, max_length=200)
    timezone: str | None = Field(default=None, max_length=64)


class CollectionSchedule(BaseModel):
    cron: str | None
    tables: list[str]
    set_by: str = ""
    updated_at: datetime | None = None

    timezone: str | None = None
    schedule_id: str | None = None
    next_fire_at: datetime | None = None


class BuildProgress(BaseModel):
    total: int = 0
    done: int = 0
    current_table: str = ""
    current_started_at: datetime | None = None

    rows: int = 0


class ModelFollow(BaseModel):
    """一次刷新之后，一个绑了这个数据集的已发布模型切没切到新数据（定时刷新第 1 期）。

    `advanced`：切过去了；`unchanged`：本来就在这一版（或更新的一版）上、或绑的不是这一版定义；
    `blocked`：没切——`reason` 写明为什么（数据结构变了、编译出的模型变了、绑定解析失败……），
    模型继续出上一份数据。版本号是数据集的版本号（第 N 版），不是数据版本编号。"""

    model_id: str
    status: Literal["advanced", "unchanged", "blocked"]
    reason: str = ""
    from_version: int | None = None
    to_version: int | None = None


class CollectionFollow(BaseModel):
    """刷新作业构建成功之后的两步：等这一版每张表的副本发布到查询库，再把绑它的已发布模型切过去。

    只有有已发布模型绑着这个数据集时才有；这两步走完之前作业仍是 running（不能先报成功、
    模型却还在读旧数据）。`stage`：replicas → models → done / failed；`waiting` 是眼下在等什么。"""

    stage: Literal["replicas", "models", "done", "failed"]
    snapshot_number: int | None = None
    started_at: datetime
    finished_at: datetime | None = None
    waiting: str = ""
    error: str = ""
    models: list[ModelFollow] = Field(default_factory=list)


class CollectionBuildJob(BaseModel):
    """进行中（或刚结束）的一个构建任务。"""

    job_id: str
    collection_id: str
    kind: Literal["publish", "refresh"]
    trigger: SnapshotTrigger
    status: Literal["queued", "running", "success", "failed", "cancelled"]
    progress: BuildProgress = Field(default_factory=BuildProgress)
    snapshot_number: int | None = None
    definition_revision: int | None = None
    actor_id: str = ""
    created_at: datetime
    started_at: datetime | None = None
    cancel_requested: bool = False
    error: str | None = None

    follow: CollectionFollow | None = None


class CollectionStatus(BaseModel):
    """数据工厂列表每个数据集的一行状态。"""

    collection_id: str
    current: CollectionSnapshotRecord | None = None
    active: CollectionBuildJob | None = None

    last_failure: CollectionSnapshotRecord | None = None


class DatasetCollectionRecord(BaseModel):
    """读回来的集合：草稿 + 两个版本指针。"""

    model_config = ConfigDict(extra="forbid")

    draft: DatasetCollectionDraft
    draft_revision: int = 0
    published_revision: int | None = None


class PreviewFilters(BaseModel):
    """预览按筛选从全量取数。

    只对直接查连接的 SQL 表有用：它的预览只读来源的前 N 行，筛选只在这 N 行里找。
    带上筛选重新预览时，条件放进发给来源的查询里；`types` 是列的平台类型，数值列的值写成数字。
    """

    model_config = ConfigDict(extra="forbid")

    filters: list[ColumnCondition] = Field(default_factory=list, max_length=50)
    types: dict[str, ColumnType] = Field(default_factory=dict)


class PreviewValues(PreviewFilters):
    """筛选器的取值清单从来源取：预览只读了来源的前 N 行时，清单只从这 N 行里列，
    后面的值根本勾不到。`filters` 是别的列上的筛选（清单跟着缩小），这一列自己的筛选不算。"""

    column: Identifier
    search: str = Field(default="", max_length=200)
    limit: int = Field(default=200, ge=1, le=1000)


class CollectionPreviewResult(BaseModel):
    """预览的可读结果页；读取中或中断后也可包含明确标识的部分结果。"""

    model_config = ConfigDict(extra="forbid")

    columns: list[DatasetColumn]
    rows: list[dict[str, Any]]

    total_rows: int | None = 0
    page: int = 1
    page_size: int = 200

    matched_rows: int | None = 0
    complete: bool = True

    available_rows: int = 0

    has_more: bool = False

    capped: bool = False


class CollectionPublishResult(BaseModel):
    """构建成功（发布或刷新）时作业 `result` 的形状——`collection_builds._finish_ready`
    写的那份。沿用这个形状是为了让 `GET /jobs/{id}` 与已有前端不用改。

    发布：`published_revision` 是刚发布的修订，`tables` 是它的定义（含逐表可用性）。
    刷新：`published_revision` 是所在的已发布修订，`tables` 是该修订的定义。
    每张表生成了什么数据看版本记录（`CollectionSnapshotRecord`），不在这里。

    **`published_revision` 不代表 `tables` 里每一张都能用**（规格 §7.4）：
    某个表入口验证不过时发布照常进行，那张表会带着 `availability="unavailable"`
    和 `unavailable_reason` 一起出现在这里，不会被整体拒绝挡掉。下游（包括
    这个响应最终喂到的界面）必须逐条看 `tables[i].availability`，不能看见
    `status == "success"` 就当成"全部表可用"。
    """

    model_config = ConfigDict(extra="forbid")

    published_revision: int
    tables: list[DatasetTableEntry]


class CollectionMaterializeResult(BaseModel):
    """历史 `kind="materialize"` 成功行的 `result` 形状。逐表物化已下线、不再产生新行，
    但旧作业行还在库里，`CollectionJobRecord` 读它们时要认得这个形状（`extra="forbid"`）。

    只报落地结果本身，不带 `columns`/`rows`：物化产出已经是一个 TableAsset，
    要看数据去查那张资产的版本，不该在作业结果里再背一份重复的行数据。
    """

    model_config = ConfigDict(extra="forbid")

    table_id: str
    table_asset_id: str
    version_id: str | None = None
    definition_revision: int | None = None
    readiness: Literal["ready", "never_refreshed", "stale"]


class CollectionColumnValues(BaseModel):
    """一列里都有哪些值，给筛选器当勾选清单用。

    `distinct` 是"一共有多少种"，`values` 只是其中的前若干种——清单列了 200 个
    而实际有 5 万种时，界面要说得出来，不能让人勾完这 200 个就以为是全选。
    """

    model_config = ConfigDict(extra="forbid")

    column: str
    values: list[str] = Field(default_factory=list)

    distinct: int | None = 0
    truncated: bool = False


class CollectionRunLogEntry(BaseModel):
    """一条执行记录。**不含数据行**——那是 `CollectionJobRecord.result` 的事，
    只给发起人；记录是给"我上次写的是什么"用的，同集合的人都该看得见。

    `sql` 从作业当时钉住的 `definition` 里取：SQL 后来被改过也不影响这条记录，
    它记的是**那一次跑的是什么**。存不下当时的定义就为空，不去猜当前的 SQL——
    拿现在的 SQL 冒充历史那一次，比空着更坏。
    """

    model_config = ConfigDict(extra="forbid")

    job_id: str
    kind: str
    table_id: str = ""
    status: str

    actor_id: str = ""
    started_at: str = ""
    finished_at: str = ""
    sql: str = ""
    error: str = ""
    row_count: int | None = None


class CollectionJobRecord(BaseModel):
    """`GET /dataset-collections/jobs/{job_id}` 的响应形状。

    这个端点原来没有 `response_model`（`get_collection_job` 直接手拼 dict），
    生成器抓不到它，Task 11 的前端只能手写一份 `CollectionJob` 类型镜像它——
    两边一旦漂移不会有任何报错。这里补上契约，让它和其它端点一样进
    `contracts.gen.ts`。

    **`result` 怎么定型**：`preview`、`publish`、`materialize` 成功时的形状
    两两不同（columns+rows / published_revision+tables /
    table_asset_id+readiness），而三者都不在 JSON 里带一个自我说明"我是哪一
    种"的字段——真正区分它们的是这条记录自己的 `kind`。给 `result` 打一个
    判别式联合、再让 `kind` 去驱动它，需要一个跨字段的校验器，而这三个模型
    的字段集合本来就两两不相交（`extra="forbid"` 保证了这一点：一份 preview
    的 dict 拿去验证 `CollectionPublishResult` 必然因为缺字段或多字段直接
    报错），所以一个普通的 `A | B | C` 联合已经能唯一确定是哪一种，不需要
    再造一个判别字段去维护。
    预览读取中或中断后也可以返回部分结果；调用方必须结合 `status` 和
    `result.complete` 判断完整性。只有成功且完整的结果可以用于采用列、
    全量排序与筛选，不能把已有页面当成查询的全部产出。
    """

    model_config = ConfigDict(extra="forbid")

    job_id: str
    collection_id: str
    kind: Literal["preview", "publish", "materialize", "refresh"]
    table_id: str
    status: Literal["queued", "running", "success", "failed", "cancelled"]
    result: (
        CollectionPreviewResult | CollectionPublishResult | CollectionMaterializeResult | None
    ) = None
    error: str | None = None
    follow: CollectionFollow | None = None


__all__ = [
    "CollectionJobRecord",
    "CollectionMaterializeResult",
    "CollectionPreviewResult",
    "CollectionPublishResult",
    "DatasetCollectionDraft",
    "DatasetCollectionRecord",
    "DatasetTableEntry",
    "PythonSource",
]


class CollectionPublishedRevision(BaseModel):
    revision: int
    definition: DatasetCollectionDraft

    created_at: datetime


class CollectionTableCandidate(BaseModel):
    collection_id: str
    collection_name: str
    definition_revision: int
    table_id: str
    name: str
    columns: list[DatasetColumn]
    grain: list[str]
    storage_mode: Literal["query_ref", "materialized"]

    direct: bool = False

    unstored: bool = False
    available: bool
    reason: str = ""
    table_asset_id: str | None = None
    version: str | None = None
    dataset: DatasetSpec | None = None
