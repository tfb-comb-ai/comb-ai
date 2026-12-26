from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from contracts.common import ColumnCondition
from contracts.dataset import ColumnType, DatasetColumn, DatasetSpec
from contracts.script import MAX_CODE_CHARS

NodeKind = Literal[
    "start",
    "http",
    "poll",
    "iterate",
    "transform",
    "rename",
    "template",
    "condition",
    "loop",
    "aggregate",
    "database",
    "object",
    "file",
    "notify",
    "write",
    "script",
    "tool",
    "land",
    "end",
]
HttpMethod = Literal["GET", "POST"]


class StartConfig(BaseModel):
    """开始节点：整张图唯一的入口。

    它不只是个标记。**启动参数放在这里**，下游用 `{{开始.参数名}}` 引用——
    取数管道十有八九要按期间、按场景跑，把年份写死在 URL 里，
    换个期间就得改图、重新发布一版。
    """

    model_config = ConfigDict(extra="forbid")

    params: dict[str, str] = Field(default_factory=dict)


class EndConfig(BaseModel):
    """结束节点：整张图唯一的出口。

    有它才说得清"跑完了"是什么意思。有条件分支时，"最后一个节点"不止一个，
    到底算不算跑完只能靠人去数；所有路径都汇到 end，这件事就变成一个事实。
    """

    model_config = ConfigDict(extra="forbid")

    note: str = ""


class HttpConfig(BaseModel):
    """调一个接口。可分页，也可以只取一个值（比如 token 或 runId）。

    **异步任务的两步都用它**，只是配置不同：「提交取数任务」POST 之后只取一个值拿到任务 ID；
    「取回结果」GET `…/{{提交取数任务}}/result` 并打开「等结果就绪」——反复请求，直到完成
    标志位置有值。同一种节点、做不同的事，节点的概念不分叉。
    """

    model_config = ConfigDict(extra="forbid")

    method: HttpMethod = "GET"
    url: str = ""
    headers: dict[str, str] = Field(default_factory=dict)
    query: dict[str, str] = Field(default_factory=dict)

    body: str = ""

    items_path: str = "$"

    pluck: str = ""

    page_param: str = ""
    has_more_path: str = ""
    max_pages: int = Field(default=200, ge=1, le=10_000)

    ready_path: str = ""

    success_path: str = "$.status"

    message_path: str = "$.message"

    interval_seconds: float = Field(default=10.0, ge=1, le=600)

    timeout_seconds: float = Field(default=86_400.0, ge=5, le=604_800)


class PollConfig(BaseModel):
    """轮询等待（旧节点）：反复问一个结果地址，直到上游的异步任务跑完。

    **新图用「HTTP 请求」打开「等结果就绪」**，两者跑的是同一段逻辑——分成两种节点会让
    "取回结果到底是不是一个 HTTP 请求"说不清。这个节点只为存量的图还能跑而留着，
    不再出现在添加节点的菜单里。
    """

    model_config = ConfigDict(extra="forbid")

    url: str = ""
    headers: dict[str, str] = Field(default_factory=dict)
    query: dict[str, str] = Field(default_factory=dict)

    ready_path: str = "$.data"

    items_path: str = "$.data"

    success_path: str = "$.status"

    message_path: str = "$.message"

    interval_seconds: float = Field(default=10.0, ge=1, le=600)

    timeout_seconds: float = Field(default=86_400.0, ge=5, le=604_800)

    @model_validator(mode="before")
    @classmethod
    def _accept_legacy_attempts(cls, data: Any) -> Any:

        if not isinstance(data, dict) or "max_attempts" not in data:
            return data
        rest = {k: v for k, v in data.items() if k != "max_attempts"}
        if "timeout_seconds" in rest:
            return rest
        interval = float(rest.get("interval_seconds") or 10.0)
        attempts = int(data["max_attempts"] or 1)
        rest["timeout_seconds"] = max(5.0, min(3600.0, interval * attempts))
        return rest


ConditionOperator = Literal[
    "eq", "ne", "gt", "gte", "lt", "lte", "contains", "not_contains", "empty", "not_empty"
]


class Condition(BaseModel):
    """一个判断。left 是 {{}} 表达式，right 是字面量。"""

    model_config = ConfigDict(extra="forbid")

    left: str
    operator: ConditionOperator = "eq"
    right: str = ""


class ConditionConfig(BaseModel):
    """条件分支：满足就走 true 出口，否则走 false 出口。

    只支持一层 and/or，不支持嵌套。嵌套条件在画布上是很难读的东西——
    真需要复杂判断时，用两个串联的条件节点表达比嵌套清楚。
    """

    model_config = ConfigDict(extra="forbid")

    conditions: list[Condition] = Field(default_factory=list)
    logic: Literal["and", "or"] = "and"


TransformStepKind = Literal[
    "source",
    "filter",
    "distinct",
    "sort",
    "slice",
    "select",
    "rename",
    "cast",
    "compute",
    "aggregate",
    "join",
    "union",
]
JoinKind = Literal["inner", "left", "right", "full"]
SetOp = Literal["union", "intersect", "except"]


class RenameRule(BaseModel):
    model_config = ConfigDict(extra="forbid")

    source: str
    target: str


class ColumnCast(BaseModel):
    """把一列转成另一种类型。"""

    model_config = ConfigDict(extra="forbid")

    column: str
    type: ColumnType


AggregateFunc = Literal["count", "count_distinct", "sum", "avg", "min", "max"]


class Aggregation(BaseModel):
    """一个聚合产出列。"""

    model_config = ConfigDict(extra="forbid")

    func: AggregateFunc = "sum"

    column: str = ""

    alias: str = ""


class JoinKey(BaseModel):
    model_config = ConfigDict(extra="forbid")

    left: str
    right: str


SortDirection = Literal["asc", "desc"]


class SortColumn(BaseModel):
    """按哪一列、往哪个方向排。"""

    model_config = ConfigDict(extra="forbid")

    column: str
    direction: SortDirection = "asc"


ColumnMode = Literal[
    "all",
    "include",
    "exclude",
]


class TransformStep(BaseModel):
    """流水线里的一步。

    **用一个带 `kind` 的扁平模型，不用判别联合。** 联合类型在前端要按 kind
    切换不同的表单模型，改一步的类型就得整条重建；扁平之后换类型只是换 kind，
    填过的字段还留着——这在"先过滤再改成排序"这种试错里差别很大。

    代价是每种步骤只用到自己那几个字段，其余留空。编译时按 kind 只读该读的。
    """

    model_config = ConfigDict(extra="forbid")

    kind: TransformStepKind

    enabled: bool = True

    input: str = ""

    filters: list[ColumnCondition] = Field(default_factory=list)

    columns: list[str] = Field(default_factory=list)
    column_mode: ColumnMode = "all"

    order_by: list[SortColumn] = Field(default_factory=list)

    offset: int = Field(default=0, ge=0)
    limit: int | None = Field(default=None, ge=1)

    rules: list[RenameRule] = Field(default_factory=list)

    casts: list[ColumnCast] = Field(default_factory=list)

    column: str = ""
    expression: str = ""

    measures: list[Aggregation] = Field(default_factory=list)

    how: JoinKind = "inner"
    on: list[JoinKey] = Field(default_factory=list)

    set_op: SetOp = "union"


class TransformConfig(BaseModel):
    """处理上一步的数据。两种模式。

    `sql`：自由 SQL。上一步的行以表名 `input` 提供，各上游还按**节点名**
    各有一张表——`FROM "取合同" a JOIN "取主体" b ON …` 就是这么来的。
    SQL 里可以用 `{{}}` 引用上游，最常见的是 `WHERE year = '{{开始.year}}'`。

    `steps`：可视化流水线，一步一步配，编译成同一条 SQL 交给同一个沙箱跑。
    **界面上永远能看到编译出来的 SQL，也能一键切过去接着改**——UI 表达不了的
    东西（子查询、多层窗口）从那儿接手，不用从头写。

    默认 `sql`：存量的图都是那么配的，换默认值等于把它们全改了语义。
    """

    model_config = ConfigDict(extra="forbid")

    mode: Literal["sql", "steps"] = "sql"
    sql: str = "SELECT * FROM input"
    steps: list[TransformStep] = Field(default_factory=list)


class NodeIssue(BaseModel):
    """一个节点还缺什么。"""

    model_config = ConfigDict(extra="forbid")

    node_id: str
    label: str
    kind: str
    problems: list[str] = Field(default_factory=list)


class FlowCheck(BaseModel):
    """运行前的体检结果。

    **一次说完所有问题，不是只报第一条。** 只报第一条的话，人改一个跑一次，
    一条五节点的流程要跑五轮才配得完——而每一轮都在上游真建一次任务、
    真拉一次数据，那些副作用撤不回来。

    分成两类：`issues` 是"该填的没填"（逐节点列出来，画布可以直接标红），
    `blocking` 是图本身的毛病（缺出口、引用了不存在的节点），它只有一句话，
    因为图的结构错了就没法继续往下查节点了。
    """

    model_config = ConfigDict(extra="forbid")

    ok: bool = True
    issues: list[NodeIssue] = Field(default_factory=list)
    blocking: str = ""


class CompiledSteps(BaseModel):
    """步骤流水线编译出来的 SQL。

    **配到一半是常态**，所以缺配不是 400 而是这里的 `error`：编辑器上永远
    显示"当前这份配置会跑出什么"，缺哪一步就说缺哪一步。用红色的接口错误来
    表达"你还没填完"，会让人以为坏了。
    """

    model_config = ConfigDict(extra="forbid")

    sql: str = ""
    error: str = ""


class IterateConfig(BaseModel):
    """对上游的每一行各调一次接口，把结果汇总起来。

    为「先拉列表再逐个拉详情」这个形态而生——它在取数里太常见，而用通用的
    子图迭代来表达是杀鸡用牛刀（还要处理子图的变量作用域）。

    请求配置里用 `{{item.字段}}` 引用当前这一行。
    """

    model_config = ConfigDict(extra="forbid")

    method: HttpMethod = "GET"
    url: str = ""
    headers: dict[str, str] = Field(default_factory=dict)
    query: dict[str, str] = Field(default_factory=dict)
    body: str = ""
    items_path: str = "$"

    concurrency: int = Field(default=4, ge=1, le=32)

    on_error: Literal["stop", "skip"] = "stop"

    max_items: int = Field(default=10_000, ge=1, le=1_000_000)


class ScriptConfig(BaseModel):
    """跑一段仓库里的 Python 脚本（代码管理阶段 3c）。

    **文件里只写 `script: <脚本编码>`。** 部署（以及变更里的试运行）把那段脚本当时的代码和执行
    预算内联进 `source` / `timeout_seconds` / `memory_mb`——跑的是部署那一刻的脚本。脚本会被定时
    任务反复执行，改一行就改掉了此后每一次的出数结果；内联之后，改脚本要经评审、合并、再部署，
    已上线的快照不会被悄悄改掉。原来靠节点钉"脚本的第几版"防这件事，脚本表没了，钉版本也就不用了。

    脚本跑在一个内核级的牢里：断网、文件系统只读且只有白名单、内存和墙钟有配额、
    **拿不到凭证**。要联网就用 HTTP 节点，那条路上有 SSRF 白名单——
    从脚本里绕开它等于把工作流变成后门。细节和残余风险见
    `modules/scripting/sandbox.py` 的模块注释。
    """

    model_config = ConfigDict(extra="forbid")

    script: str = Field(default="", max_length=64)

    source: str = Field(default="", max_length=MAX_CODE_CHARS)
    timeout_seconds: float = Field(default=30, ge=1, le=600)
    memory_mb: int = Field(default=256, ge=64, le=4096)


class ToolConfig(BaseModel):
    """调能力目录里的一个外部工具。

    **这是"宿主节点"。** 图里只有一种 `tool` 节点，底下挂的是 OpenAPI 工具、
    MCP 服务器还是 `.difypkg` 插件包，图不关心——和 Dify 的 `tool` 节点带
    `{provider_id, tool_name, plugin_unique_identifier}` 是同一件事
    （18 号文 §2 查证，19 号文 §2 设计）。

    **三个字段都要钉住。** 只钉 provider 不钉版本的话，别人刷新一次 OpenAPI
    文本就改掉了这张图此后每一次的出数结果，而不会有任何提示。
    """

    model_config = ConfigDict(extra="forbid")

    provider_id: str = ""

    provider_version: int = Field(default=0, ge=0)
    tool_name: str = ""

    parameters: dict[str, Any] = Field(default_factory=dict)

    items_path: str = ""


class RenameConfig(BaseModel):
    """字段改名与选列。

    上游给的字段名往往是 `Entity` / `Amount` 这种，而落地列要 `entity_id` /
    `amount`。用 SQL 也能做（`SELECT Entity AS entity_id`），但改名是个高频、
    机械的动作，配成一张映射表比写 SQL 直观，也更容易在画布上一眼看懂。
    """

    model_config = ConfigDict(extra="forbid")

    rules: list[RenameRule] = Field(default_factory=list)

    keep_unmapped: bool = True


class TemplateConfig(BaseModel):
    """Jinja2 模板，产出一个字符串。

    用途是给下游 HTTP 节点构造请求体或 URL——`{{}}` 那套简单替换表达不了
    循环和条件（比如"把上游的 100 个 ID 拼成一个 JSON 数组"）。

    跑在 `SandboxedEnvironment` 里：模板内容来自用户输入，裸 Jinja 环境能
    通过属性访问从 `''.__class__` 一路爬到 `os`。
    """

    model_config = ConfigDict(extra="forbid")

    template: str = ""


class LoopConfig(BaseModel):
    """重复调一个接口，直到停止条件成立。

    为**游标翻页**而生：下一页的游标藏在上一页的响应里，页数事先不知道。
    `http` 的 `page_param` 只能表达"页码 +1"，表达不了这个。

    请求里用 `{{loop.cursor}}` 引用上一轮取到的游标，`{{loop.index}}` 是第几轮。
    """

    model_config = ConfigDict(extra="forbid")

    method: HttpMethod = "GET"
    url: str = ""
    headers: dict[str, str] = Field(default_factory=dict)
    query: dict[str, str] = Field(default_factory=dict)
    body: str = ""
    items_path: str = "$"

    cursor_path: str = ""

    initial_cursor: str = ""

    has_more_path: str = ""

    max_iterations: int = Field(default=100, ge=1, le=10_000)
    interval_seconds: float = Field(default=0, ge=0, le=60)


class AggregateConfig(BaseModel):
    """把多条上游分支的产出并成一份。

    条件分支之后经常要汇合：两条路各自取到数，下游只想要"那一份"。
    引擎本来就会把多个上游的行拼起来，但**拼法说不清**——这个节点把它显式化：
    是全都要（concat），还是只要第一个有产出的（first）。
    """

    model_config = ConfigDict(extra="forbid")

    mode: Literal["concat", "first"] = "concat"

    dedupe_by: list[str] = Field(default_factory=list)


class DatabaseConfig(BaseModel):
    """从一个数据源（数据库连接）里查数。

    连接不在这里配——选一个在「数据接入 → 数据源」里建好的。
    连接串和口令归那边管，换库、轮换口令不用翻每一条工作流。

    **两种模式，一份执行。** `sql` 是自由 SQL；`ui` 是选表、选列、加条件、
    排序、取第几行到第几行，由系统按目标库的方言编译成 SQL。

    UI 模式不只是"不用写 SQL"，它**比手写 SQL 可移植**：同一份配置在
    PG / MySQL / Oracle / SQL Server 上都对，而手写的 SQL 换个库就得改引号
    （MySQL 是反引号、SQL Server 是方括号）和分页语法（Oracle 是
    `FETCH FIRST n ROWS ONLY`、SQL Server 是 `TOP n`）。
    """

    model_config = ConfigDict(extra="forbid")

    connection_id: str = ""

    mode: Literal["sql", "ui"] = "sql"

    sql: str = ""

    schema_name: str = ""
    table: str = ""
    column_mode: ColumnMode = "all"

    columns: list[str] = Field(default_factory=list)

    filters: list[ColumnCondition] = Field(default_factory=list)
    order_by: list[SortColumn] = Field(default_factory=list)

    offset: int = Field(default=0, ge=0)

    max_rows: int = Field(default=200_000, ge=1, le=5_000_000)
    timeout_seconds: int = Field(default=60, ge=1, le=3600)

    @model_validator(mode="after")
    def _check(self) -> DatabaseConfig:
        if self.mode == "ui" and self.column_mode != "all" and not self.columns:
            raise ValueError(
                "查询列选了「选择列」或「排除列」，却一列都没选。要全部列的话把它改回「所有列」"
            )
        return self


FileFormat = Literal["csv", "json", "jsonl", "parquet", "xlsx"]


class ObjectConfig(BaseModel):
    """从对象存储取一个文件（S3 协议，MinIO / OSS / COS 都兼容）。"""

    model_config = ConfigDict(extra="forbid")

    endpoint_url: str = ""
    region: str = ""
    bucket: str = ""
    key: str = ""
    access_key_id: str = ""

    secret_access_key: str = ""
    format: FileFormat = "csv"

    delimiter: str = ","
    encoding: str = "utf-8"

    items_path: str = "$"


class FileConfig(BaseModel):
    """解析一个文件：HTTP(S) 地址，或数据目录下的相对路径。

    对象存储的预签名 URL 也走这里——那是拿文件最省事的方式，
    不用在管道里长期存一份访问密钥。
    """

    model_config = ConfigDict(extra="forbid")

    url: str = ""
    path: str = ""
    format: FileFormat = "csv"
    delimiter: str = ","
    encoding: str = "utf-8"
    items_path: str = "$"

    sheet: str = ""
    max_rows: int = Field(default=1_000_000, ge=1, le=20_000_000)


class NotifyConfig(BaseModel):
    """把结果推给一个 webhook。

    定时跑的流程没人看屏幕，"跑完了/失败了"得主动送出去。
    模板里可以用 `{{}}`，也能用 Jinja 的 `rows` / `count`。
    """

    model_config = ConfigDict(extra="forbid")

    channel: Literal["custom", "wecom", "dingtalk", "feishu", "slack"] = "custom"
    url: str = ""
    headers: dict[str, str] = Field(default_factory=dict)

    template: str = ""


class WriteConfig(BaseModel):
    """把行写回一个数据源（数据库）。

    这是"操作数仓"那一半：从库里取数、算完、再写回去。
    目标连接必须显式标了可写——默认只读，写别人的库是要专门授权的事。
    """

    model_config = ConfigDict(extra="forbid")

    connection_id: str = ""
    table: str = ""
    schema_name: str = ""

    mode: Literal["append", "replace", "upsert"] = "append"
    primary_key: list[str] = Field(default_factory=list)


class LandConfig(BaseModel):
    """落地配置：初始化定义只在首次运行使用，绑定由服务端持久保存。"""

    model_config = ConfigDict(extra="forbid")
    dataset_id: str = ""
    new_table: DatasetSpec | None = None
    mode: Literal["full", "incremental"] = "full"

    column_mapping: dict[str, str] = Field(default_factory=dict)
    ignored_columns: list[str] = Field(default_factory=list)

    expected_columns: list[DatasetColumn] = Field(default_factory=list)
    expected_primary_key: list[str] = Field(default_factory=list)

    add_columns: list[DatasetColumn] = Field(default_factory=list)


class LandPreviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    node_id: str = Field(min_length=1)
    input_nodes: list[str] = Field(default_factory=list, max_length=100)
    config: LandConfig


class LandPreview(BaseModel):
    dataset_id: str = ""
    bound: bool = False
    target: DatasetSpec | None = None
    source_columns: list[DatasetColumn] = Field(default_factory=list)
    input_columns: list[str] = Field(default_factory=list)
    sample_rows: int = 0
    sample_at: datetime | None = None
    issues: list[str] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)


Repeatable = Literal["always", "never", "read_only_method"]


class NodeDescription(BaseModel):
    """面向编辑器的节点版本描述，不包含执行对象或凭证。"""

    model_config = ConfigDict(extra="forbid")

    kind: NodeKind
    version: str
    latest: bool
    config_schema: dict[str, Any]
    default_config: dict[str, Any]
    repeatable: Repeatable
    local_vars: tuple[str, ...]
    literal_fields: tuple[str, ...]


class NodeTraits(BaseModel):
    """一种节点的**声明**：它吃什么、产出什么、能不能重跑、碰不碰外面的世界。

    **为什么要有这个东西。** 这些属性原来散在五个文件里：配置模型在契约、
    执行函数在 nodes、检查器在 checks、"吃不吃上游行 / 是不是汇聚点 /
    哪些字段里的 {{}} 不算变量引用 / 自己有什么局部作用域"四张集合在 graph、
    "能不能重试"是 checks 里三条写死的元组。加一种节点要在九处登记。

    证据不是感觉：`tests/test_flow_engine.py` 和 `test_flow_checks.py` 里各有一条
    测试，它们唯一的工作就是断言这几张表的键集相等——**需要写测试来保证几张表同步，
    说明它们本来就是一张表**。而漏登记的失败方式一个比一个难看：漏 RUNNERS 是裸
    KeyError 穿过 except AppError 变成没有中文的 500；漏配置模型是**静默跳过全部
    配置校验**；漏 repeatable 是静默变成"不许重试"。

    这里保留内置 v1 的声明，供契约导出使用。运行时按
    `modules.flow.registry.NodeSpec` 解析固定版本，图校验、内容检查和执行
    读取同一份声明；新增业务版本不覆盖本表。
    """

    model_config = ConfigDict(extra="forbid", arbitrary_types_allowed=True, frozen=True)

    config_model: type[BaseModel]

    core: bool = False

    needs_input: bool = False

    merges: bool = False

    local_vars: tuple[str, ...] = ()

    literal_fields: tuple[str, ...] = ()

    repeatable: Repeatable = "never"

    outbound: bool = False

    writes_data_plane: bool = False


NODE_TRAITS: dict[str, NodeTraits] = {
    "start": NodeTraits(config_model=StartConfig, core=True),
    "end": NodeTraits(config_model=EndConfig, core=True, needs_input=True, merges=True),
    "condition": NodeTraits(config_model=ConditionConfig, core=True, repeatable="always"),
    "aggregate": NodeTraits(
        config_model=AggregateConfig,
        core=True,
        needs_input=True,
        merges=True,
        repeatable="always",
    ),
    "http": NodeTraits(config_model=HttpConfig, outbound=True, repeatable="read_only_method"),
    "poll": NodeTraits(config_model=PollConfig, outbound=True, repeatable="always"),
    "iterate": NodeTraits(
        config_model=IterateConfig,
        needs_input=True,
        local_vars=("item",),
        outbound=True,
        repeatable="read_only_method",
    ),
    "loop": NodeTraits(
        config_model=LoopConfig,
        local_vars=("loop",),
        outbound=True,
        repeatable="read_only_method",
    ),
    "database": NodeTraits(config_model=DatabaseConfig, outbound=True, repeatable="always"),
    "object": NodeTraits(config_model=ObjectConfig, outbound=True, repeatable="always"),
    "file": NodeTraits(config_model=FileConfig, outbound=True, repeatable="always"),
    "transform": NodeTraits(config_model=TransformConfig, needs_input=True, repeatable="always"),
    "rename": NodeTraits(config_model=RenameConfig, needs_input=True, repeatable="always"),
    "script": NodeTraits(config_model=ScriptConfig, needs_input=True, repeatable="always"),
    "tool": NodeTraits(config_model=ToolConfig, outbound=True, repeatable="never"),
    "template": NodeTraits(
        config_model=TemplateConfig,
        needs_input=True,
        literal_fields=("template",),
        repeatable="always",
    ),
    "notify": NodeTraits(
        config_model=NotifyConfig,
        needs_input=True,
        literal_fields=("template",),
        outbound=True,
        repeatable="read_only_method",
    ),
    "write": NodeTraits(
        config_model=WriteConfig, needs_input=True, outbound=True, repeatable="never"
    ),
    "land": NodeTraits(
        config_model=LandConfig, needs_input=True, writes_data_plane=True, repeatable="never"
    ),
}


NODE_CONFIG_MODELS: dict[str, type[BaseModel]] = {
    kind: traits.config_model for kind, traits in NODE_TRAITS.items()
}


class NodePosition(BaseModel):
    """节点在画布上的坐标。

    单独一个字段，**不塞进 config**：config 会被逐类型用 `extra="forbid"` 的
    模型校验，混进一个坐标键，整个工作流就跑不起来了，报错还是
    "Extra inputs are not permitted"——从这句话看不出问题出在画布上。
    """

    model_config = ConfigDict(extra="forbid")

    x: float = 0
    y: float = 0


class NodeRetry(BaseModel):
    """节点失败后的重试。

    只对**瞬时故障**有意义：上游 5xx、连接被拒、超时。配置错误（SQL 写错、
    引用了不存在的字段）重试多少次都是同样的错，重试只会把一次失败拖成三次。
    所以引擎按错误类型区分，见 `modules/flow/engine.py` 的 `_RETRYABLE`。
    """

    model_config = ConfigDict(extra="forbid")

    attempts: int = Field(default=0, ge=0, le=5)
    interval_seconds: float = Field(default=2.0, ge=0.1, le=60)


class FlowNode(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    kind: NodeKind

    label: str

    version: str = ""
    config: dict[str, Any] = Field(default_factory=dict)

    position: NodePosition | None = None

    retry: NodeRetry | None = None

    request_timeout_seconds: float = Field(default=60.0, ge=0, le=3600)


class FlowEdge(BaseModel):
    model_config = ConfigDict(extra="forbid")

    source: str
    target: str

    handle: Literal["true", "false"] | None = None


class FlowSpec(BaseModel):
    model_config = ConfigDict(extra="forbid")

    nodes: list[FlowNode] = Field(default_factory=list)
    edges: list[FlowEdge] = Field(default_factory=list)

    variables: list[str] = Field(default_factory=list, max_length=200)


class StepResult(BaseModel):
    """一个节点的执行结果。画布上按 node_id 回填运行态。"""

    model_config = ConfigDict(extra="forbid")

    node_id: str
    label: str
    kind: NodeKind

    status: Literal["success", "failed", "skipped", "cancelled", "waiting"]

    row_count: int | None = None
    duration_ms: int = 0
    error: str | None = None

    note: str = ""

    sample: list[dict[str, Any]] = Field(default_factory=list)


class RunInputs(BaseModel):
    """这次执行实际取到的外部输入（16-取数工作流.md §10.4）。

    **为什么必须钉住。** 变量的值会被改，而改一次，所有引用它的流程下次跑出来的数
    就变了、还不报错。只有变量的变更历史不够：一次运行跨几十分钟，中间正好有人改了值，
    靠时间戳去对是对不准的。不钉住的话，"上个月那次跑的是哪个场景"答不出来，
    而回溯重跑更会拿着今天的值去重放历史。

    **秘密只记名字和指纹，不记值。** 指纹不可逆，但够回答"那次跑的是不是现在这把"——
    日常排查多半只要这个答案，不需要真把明文取出来（§10.5）。
    """

    model_config = ConfigDict(extra="forbid")

    variables: dict[str, str] = Field(default_factory=dict)

    secrets: dict[str, str] = Field(default_factory=dict)


class FlowRunResult(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: Literal["success", "failed", "cancelled", "waiting"]
    steps: list[StepResult] = Field(default_factory=list)
    resume_at: datetime | None = None

    version_id: str | None = None
    rows_written: int = 0
    error: str | None = None
    inputs: RunInputs = Field(default_factory=RunInputs)


class ErrorHandler(BaseModel):
    """整条工作流的全局异常处理：跑失败了往哪儿推一条（16-取数工作流.md §10.7）。

    **和通知节点是两件事。** 通知节点挂在图上，一个节点失败整条流程就停在那里、
    下游标记 skipped——所以它恰恰在"出异常"的时候不会被执行（§9）。
    这里的处理器由**调度层**在一次运行被标记成 failed 时触发，不在图上，
    也就不受"跑到哪一步"的影响。

    地址里的密钥写 `{{secret.名字}}`，凭证里选「消息通知」那一类。
    """

    model_config = ConfigDict(extra="forbid")

    channel: Literal["dingtalk", "feishu", "wecom", "custom", "email"] = "feishu"

    name: str = Field(default="", max_length=200)

    url: str = Field(default="", max_length=2000)

    recipients: list[str] = Field(default_factory=list, max_length=50)

    notify_publisher: bool = False


class WorkflowSummary(BaseModel):
    """列表页要的东西：身份 + 最近一次跑得怎么样。"""

    model_config = ConfigDict(extra="forbid")

    id: str
    name: str
    description: str = ""
    enabled: bool = True
    schedule: str | None = None
    published_version: int | None = None
    node_count: int = 0
    last_run_status: str | None = None
    last_run_at: datetime | None = None
    updated_at: datetime

    space_id: str | None = None
    folder_id: str | None = None

    error_handlers: list[ErrorHandler] = Field(default_factory=list)
    lane: str = ""
    timeout_seconds: int = 0

    code_managed: bool = False


class WorkflowDefinition(BaseModel):
    """仓库里一条工作流解码后的样子（代码管理阶段 3c）。

    文件是 `workflow.yaml`（这里的字段，节点和连线在 `spec`）+ 节点代码旁文件（SQL、模板）+
    `layout.json`（节点坐标）。归属空间由仓库决定；"暂停"是运维动作，不在定义里
    （`PUT /flows/{id}/enabled`），部署不覆盖。
    """

    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=200)
    description: str = ""

    schedule: str | None = None
    error_handlers: list[ErrorHandler] = Field(default_factory=list, max_length=20)

    lane: str = Field(default="", max_length=64)

    timeout_seconds: int = Field(default=0, ge=0, le=7 * 24 * 3600)
    spec: FlowSpec = Field(default_factory=FlowSpec)


class WorkflowEnabled(BaseModel):
    """暂停 / 恢复一条已上线工作流的调度。运维动作，不改定义、不进仓库。"""

    model_config = ConfigDict(extra="forbid")

    enabled: bool


class WorkflowVersionNodeSummary(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: NodeKind
    label: str


class WorkflowVersionSummary(BaseModel):
    model_config = ConfigDict(extra="forbid")

    version: int
    note: str = ""
    actor_id: str = ""
    node_count: int = 0

    nodes: list[WorkflowVersionNodeSummary] = Field(default_factory=list)
    created_at: datetime


class RunRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    draft: bool = True

    until: str | None = None

    params: dict[str, str] = Field(default_factory=dict)


class DebugRequest(BaseModel):
    """只跑一个节点，输入取上一次的运行结果。

    改一句 SQL 就要把上游的取数重跑一遍，是调试里最贵的一步——
    APM 那条链光提交加轮询就是一秒多，而且每跑一次都在上游真建一个任务。
    """

    model_config = ConfigDict(extra="forbid")

    node_id: str
    draft: bool = True
    params: dict[str, str] = Field(default_factory=dict)


class DebugColumn(BaseModel):
    """产出里的一列。类型是从整列的值推出来的，不是声明的。"""

    model_config = ConfigDict(extra="forbid")

    name: str
    type: ColumnType


class ShapeEntry(BaseModel):
    """上游响应结构里的一个位置。

    **为什么要专门存这个。** `items_path` / `pluck` / `ready_path` 填的都是
    "响应里的哪个位置"，而节点跑完之后，缓存里剩下的恰恰是**这些路径裁过之后**
    的东西——想改路径的人，看不到自己正在路径之外的那部分。这是个死结：
    路径写错时，能看的东西最少。

    所以把原始响应的**形状**（不是数据）单独记一份：有哪些键、是对象还是数组、
    数组多长、值大概长什么样。够拿来挑一个路径，又不会把几十兆的响应搬进库里。

    存成一维列表而不是树：前端那个选择器就是一个可搜索的列表（和变量选择器
    同一个形状），`depth` 负责缩进。树形还要在生成的 TS 里处理递归类型，
    换来的只是同一份东西的另一种写法。
    """

    model_config = ConfigDict(extra="forbid")

    path: str

    name: str

    depth: int = 0
    kind: Literal["object", "array", "string", "number", "boolean", "null"]

    count: int | None = None

    sample: str = ""

    truncated: bool = False


class DebugPage(BaseModel):
    """某个节点产出的一页数据。"""

    model_config = ConfigDict(extra="forbid")

    node_id: str
    label: str = ""
    columns: list[DebugColumn] = Field(default_factory=list)
    rows: list[dict[str, Any]] = Field(default_factory=list)
    total: int = 0
    offset: int = 0

    value: str | int | float | bool | dict[str, Any] | list[Any] | None = None

    oversized: bool = False

    expired: bool = False

    shape: list[ShapeEntry] = Field(default_factory=list)


class DebugTopValue(BaseModel):
    model_config = ConfigDict(extra="forbid")

    value: str
    count: int

    share: str


class DebugColumnStats(BaseModel):
    """一列的统计。

    **数值一律用字符串。** 金额在缓存里就是字符串，前端拿到之后只负责显示；
    走一趟 JSON number 就等于走一趟 float，精度回不来。
    """

    model_config = ConfigDict(extra="forbid")

    name: str
    type: ColumnType
    nulls: int = 0
    distinct: int = 0

    minimum: str | None = None
    maximum: str | None = None
    mean: str | None = None
    median: str | None = None
    total: str | None = None
    stddev: str | None = None

    top: list[DebugTopValue] = Field(default_factory=list)


class DebugStats(BaseModel):
    model_config = ConfigDict(extra="forbid")

    node_id: str
    rows: int = 0
    columns: list[DebugColumnStats] = Field(default_factory=list)
    oversized: bool = False
    expired: bool = False


class RunEvent(BaseModel):
    """执行过程中推给前端的一条事件（NDJSON 流）。

    整条流程跑完才一次性返回结果，画布上只能把所有节点一起标成"运行中"——
    真实的取数动辄几十秒，那期间人是瞎的，不知道卡在哪一步。
    """

    model_config = ConfigDict(extra="forbid")

    type: Literal["node_started", "node_finished", "done"]
    node_id: str | None = None
    label: str | None = None
    step: StepResult | None = None
    result: FlowRunResult | None = None


class NodeRunRecord(BaseModel):
    model_config = ConfigDict(extra="forbid")

    node_id: str
    label: str
    kind: str
    status: str
    row_count: int | None = None
    duration_ms: int = 0
    note: str = ""
    error: str | None = None
    sample: list[dict[str, Any]] = Field(default_factory=list)


class RunRecord(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    workflow_id: str
    version: int
    trigger_type: str
    status: str
    actor_id: str = ""
    actor_name: str = ""
    request_ip: str | None = None
    request_user_agent: str | None = None
    started_at: datetime
    finished_at: datetime | None = None
    rows_written: int = 0
    version_id: str | None = None
    error: str | None = None
    until_node: str | None = None

    lane: str = ""
    cancel_requested: bool = False
    worker_id: str | None = None
    claimed_at: datetime | None = None
    heartbeat_at: datetime | None = None
    deadline_at: datetime | None = None

    next_check_at: datetime | None = None

    inputs: RunInputs = Field(default_factory=RunInputs)

    nodes: list[NodeRunRecord] = Field(default_factory=list)


__all__ = [
    "FlowEdge",
    "FlowNode",
    "FlowRunResult",
    "FlowSpec",
    "HttpConfig",
    "LandConfig",
    "NodeKind",
    "NODE_CONFIG_MODELS",
    "NodeIssue",
    "FlowCheck",
    "NodePosition",
    "NodeRetry",
    "Condition",
    "ConditionConfig",
    "ConditionOperator",
    "IterateConfig",
    "PollConfig",
    "RenameConfig",
    "RenameRule",
    "NodeRunRecord",
    "RunRecord",
    "RunRequest",
    "StepResult",
    "StartConfig",
    "EndConfig",
    "DebugRequest",
    "DebugColumn",
    "DebugColumnStats",
    "DebugPage",
    "DebugStats",
    "DebugTopValue",
    "RunEvent",
    "AggregateConfig",
    "ColumnMode",
    "DatabaseConfig",
    "SortColumn",
    "SortDirection",
    "FileConfig",
    "FileFormat",
    "LoopConfig",
    "NotifyConfig",
    "ObjectConfig",
    "TemplateConfig",
    "WriteConfig",
    "TransformConfig",
    "WorkflowSummary",
    "WorkflowDefinition",
    "WorkflowEnabled",
    "WorkflowVersionSummary",
]
