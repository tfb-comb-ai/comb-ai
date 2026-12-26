from __future__ import annotations

from collections.abc import Collection
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from contracts.common import ColumnCondition
from contracts.flow import ColumnMode, SortColumn

ConnectionKind = Literal[
    "postgresql",
    "mysql",
    "oracle",
    "sqlserver",
    "kingbase",
    "tidb",
    "clickhouse",
    "doris",
    "starrocks",
    "duckdb",
    "hive",
    "spark",
    "impala",
]


WAREHOUSE_KINDS: frozenset[str] = frozenset(
    {
        "postgresql",
        "mysql",
        "oracle",
        "sqlserver",
        "clickhouse",
        "doris",
        "hive",
        "spark",
        "impala",
    }
)


OPEN_DIRECT_KINDS: frozenset[str] = WAREHOUSE_KINDS - {"impala", "doris"}


DSN_EXAMPLES: dict[str, str] = {
    "postgresql": "postgresql+psycopg://用户:{{secret.名字}}@主机:5432/库名",
    "mysql": "mysql+pymysql://用户:{{secret.名字}}@主机:3306/库名",
    "oracle": "oracle+oracledb://用户:{{secret.名字}}@主机:1521/?service_name=ORCL",
    "sqlserver": "mssql+pymssql://用户:{{secret.名字}}@主机:1433/库名",
    "kingbase": "postgresql+psycopg://用户:{{secret.名字}}@主机:54321/库名",
    "tidb": "mysql+pymysql://用户:{{secret.名字}}@主机:4000/库名",
    "clickhouse": "clickhouse+http://用户:{{secret.名字}}@主机:8123/库名",
    "doris": "mysql+pymysql://用户:{{secret.名字}}@主机:9030/库名",
    "starrocks": "mysql+pymysql://用户:{{secret.名字}}@主机:9030/库名",
    "duckdb": "duckdb:///相对数据目录的路径.duckdb",
    "hive": "impala://用户:{{secret.名字}}@主机:10000/库名?auth_mechanism=PLAIN",
    "spark": "impala://用户:{{secret.名字}}@主机:10000/库名?auth_mechanism=PLAIN",
    "impala": "impala://主机:21050/库名?auth_mechanism=NOSASL",
}

KIND_LABELS: dict[str, str] = {
    "postgresql": "PostgreSQL",
    "mysql": "MySQL / MariaDB",
    "oracle": "Oracle",
    "sqlserver": "SQL Server",
    "kingbase": "人大金仓 KingBase",
    "tidb": "TiDB",
    "clickhouse": "ClickHouse",
    "doris": "Apache Doris",
    "starrocks": "StarRocks",
    "duckdb": "DuckDB 文件",
    "hive": "Apache Hive",
    "spark": "Spark SQL（Thrift Server）",
    "impala": "Apache Impala",
}


def kind_labels(kinds: Collection[str]) -> str:

    return "、".join(label for kind, label in KIND_LABELS.items() if kind in kinds)


DRIVERS: dict[str, str] = {
    "postgresql": "postgresql+psycopg",
    "mysql": "mysql+pymysql",
    "oracle": "oracle+oracledb",
    "sqlserver": "mssql+pymssql",
    "kingbase": "postgresql+psycopg",
    "tidb": "mysql+pymysql",
    "clickhouse": "clickhouse+http",
    "doris": "mysql+pymysql",
    "starrocks": "mysql+pymysql",
    "duckdb": "duckdb",
    "hive": "impala",
    "spark": "impala",
    "impala": "impala",
}

DEFAULT_PORTS: dict[str, int | None] = {
    "postgresql": 5432,
    "mysql": 3306,
    "oracle": 1521,
    "sqlserver": 1433,
    "kingbase": 54321,
    "tidb": 4000,
    "clickhouse": 8123,
    "doris": 9030,
    "starrocks": 9030,
    "duckdb": None,
    "hive": 10000,
    "spark": 10000,
    "impala": 21050,
}


DATABASE_FIELDS: dict[str, tuple[str, str]] = {
    "oracle": ("服务名", "service_name"),
    "duckdb": ("文件", ""),
}
DEFAULT_DATABASE_FIELD = ("数据库", "")


DIALECTS: dict[str, str] = {kind: driver.split("+", 1)[0] for kind, driver in DRIVERS.items()}


CATEGORIES: dict[str, str] = {
    "postgresql": "OLTP",
    "mysql": "OLTP",
    "oracle": "OLTP",
    "sqlserver": "OLTP",
    "kingbase": "OLTP",
    "tidb": "OLTP",
    "clickhouse": "OLAP",
    "doris": "OLAP",
    "starrocks": "OLAP",
    "duckdb": "FILE",
    "hive": "OLAP",
    "spark": "OLAP",
    "impala": "OLAP",
}
CATEGORY_LABELS: dict[str, str] = {
    "OLTP": "关系型数据库",
    "OLAP": "分析型数据库",
    "FILE": "文件",
}


DEFAULT_PARAMS: dict[str, str] = {
    "mysql": "charset=utf8mb4",
    "tidb": "charset=utf8mb4",
    "doris": "charset=utf8mb4",
    "starrocks": "charset=utf8mb4",
    "postgresql": "",
    "kingbase": "",
    "oracle": "",
    "sqlserver": "charset=UTF-8",
    "clickhouse": "",
    "duckdb": "",
    "hive": "auth_mechanism=PLAIN",
    "spark": "auth_mechanism=PLAIN",
    "impala": "auth_mechanism=NOSASL",
}


HAS_SCHEMA: frozenset[str] = frozenset({"postgresql", "kingbase", "oracle", "sqlserver"})


SCHEMA_HINTS: dict[str, str] = {
    "postgresql": "public",
    "mysql": "留空即可，库名在连接串里",
    "oracle": "用户名（通常要大写）",
    "sqlserver": "dbo",
    "kingbase": "public",
    "tidb": "留空即可，库名在连接串里",
    "clickhouse": "default",
    "doris": "留空即可，库名在连接串里",
    "starrocks": "留空即可，库名在连接串里",
    "duckdb": "main",
    "hive": "留空即可，库名在连接串里",
    "spark": "留空即可，库名在连接串里",
    "impala": "留空即可，库名在连接串里",
}


class ConnectionKindInfo(BaseModel):
    """一种库在**这套部署**上能不能用。

    枚举里列着不等于连得上：方言由驱动包提供，少装一个的表现是那个选项
    一直可选、也存得下，直到有人点「浏览库表」才报 `Can't load plugin`。
    与其让人这样发现，不如配置页上直接说清楚。
    """

    model_config = ConfigDict(extra="forbid")

    kind: ConnectionKind
    label: str
    dsn_example: str

    driver: str = ""
    default_port: int | None = None

    database_label: str = "数据库"
    database_param: str = ""

    category: str = ""
    category_label: str = ""

    default_params: str = ""

    has_schema: bool = False

    connection_modes: list[str] = Field(default_factory=list)

    supports_ssh: bool = True

    supports_tls: bool = False

    supports_direct_query: bool = False

    direct_query_feature: str = ""

    schema_hint: str = ""

    available: bool = True
    unavailable_reason: str = ""


class SshTunnel(BaseModel):
    """通过跳板机连库。

    生产库通常不对办公网直接开放，只有一台堡垒机能进。没有这个的话，
    唯一的办法是把 BI 部署进内网——而它还要连别的东西。

    口令和私钥都走 `{{secret.名字}}`，和数据库口令同一条规矩：明文不进配置。
    """

    model_config = ConfigDict(extra="forbid")

    enabled: bool = False
    host: str = ""
    port: int = Field(default=22, ge=1, le=65535)
    username: str = ""

    auth: Literal["password", "key"] = "password"

    secret: str = ""

    key_passphrase: str = ""

    @model_validator(mode="after")
    def _check(self) -> SshTunnel:
        if self.enabled and not (self.host and self.username):
            raise ValueError("开了 SSH 隧道就要填跳板机地址和用户名")
        return self


class TlsFiles(BaseModel):
    """客户端 TLS 证书。ClickHouse 这类要求双向认证的库用得上。

    CA 和证书是公开的，直接存；**私钥走 `{{secret.名字}}`**——
    它和口令是一回事，明文存进配置就等于把库的钥匙留在配置表里。
    """

    model_config = ConfigDict(extra="forbid")

    ca: str = ""
    cert: str = ""
    key_secret: str = ""


class ConnectionSpec(BaseModel):
    """一个数据库连接。"""

    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1, max_length=64)

    code: str = Field(default="", max_length=64)
    name: str = Field(min_length=1, max_length=200)
    description: str = ""
    kind: ConnectionKind

    dsn: str = Field(min_length=1)

    default_schema: str = ""

    read_only: bool = True

    direct_query: bool = False
    enabled: bool = True

    space_id: str | None = Field(default=None, max_length=36)

    query_timeout: int = Field(default=30, ge=1, le=3600)
    ssh: SshTunnel | None = None
    tls: TlsFiles | None = None

    @model_validator(mode="after")
    def _check(self) -> ConnectionSpec:
        if "://" not in self.dsn:
            raise ValueError("连接串要写成 SQLAlchemy 的形式，例如 postgresql+psycopg://…")

        expected = DIALECTS.get(self.kind, "")
        actual = self.dsn.split("://", 1)[0].split("+", 1)[0]
        if expected and actual != expected:
            raise ValueError(
                f"类型选的是 {KIND_LABELS.get(self.kind, self.kind)}，"
                f"连接串却是 {actual} 的。改类型或改连接串——"
                f"两边不一致时真正生效的是连接串。"
            )
        if self.direct_query and self.kind not in WAREHOUSE_KINDS:
            raise ValueError(
                f"{KIND_LABELS.get(self.kind, self.kind)} 不支持语义模型直连；"
                f"目前支持 {kind_labels(WAREHOUSE_KINDS)}"
            )
        if self.direct_query and self.ssh and self.ssh.enabled:
            raise ValueError(
                "直连由 Cube 直接连库，走不了 SSH 跳板："
                "要么关掉直连，要么让 Cube 所在网络能直达这个库"
            )
        return self


class ConnectionSummary(BaseModel):
    """列表页要的东西。明文口令任何时候都不出后端。"""

    model_config = ConfigDict(extra="forbid")

    spec: ConnectionSpec

    last_checked_at: str | None = None
    last_check_ok: bool | None = None
    last_check_error: str | None = None


class SchemaRef(BaseModel):
    """连接下的一个库（Hive / MySQL / Doris 是 database，PostgreSQL / SQL Server 是 schema）。"""

    model_config = ConfigDict(extra="forbid")

    name: str

    is_default: bool = False


class TableRef(BaseModel):
    model_config = ConfigDict(extra="forbid")

    schema_name: str = ""
    name: str
    kind: Literal["table", "view"] = "table"
    comment: str = ""

    size_bytes: int | None = None

    row_estimate: int | None = None


class ColumnRef(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str
    type: str
    nullable: bool = True
    comment: str = ""


class TableDetail(BaseModel):
    model_config = ConfigDict(extra="forbid")

    table: TableRef
    columns: list[ColumnRef] = Field(default_factory=list)

    sample: list[dict] = Field(default_factory=list)

    sample_error: str = ""

    total_rows: int = 0

    truncated: bool = False


class TablePreview(BaseModel):
    """按 UI 上配的筛选/排序取一段数据。

    **这里不接受用户直接写 SQL。** 条件和排序在界面上配，由服务端翻译成本方言的
    SQL 再执行——能写 SQL 的地方是 SQL 控制台，它有自己的沙箱和授权
    （见 15 号文）。预览这个入口只做"看看这张表长什么样"。
    """

    model_config = ConfigDict(extra="forbid")

    columns: list[ColumnRef] = Field(default_factory=list)
    rows: list[dict] = Field(default_factory=list)

    sql: str = ""

    truncated: bool = False


class SelectPlan(BaseModel):
    """UI 模式的一次查询：选表、选列、加条件、排序、跳过前几行。

    单独一个契约而不是复用 `DatabaseConfig`：那个还带着 SQL 模式的字段和
    连接 id，而这里只回答"编译成什么 SQL"。
    """

    model_config = ConfigDict(extra="forbid")

    schema_name: str = ""
    table: str = Field(min_length=1)
    column_mode: ColumnMode = "all"
    columns: list[str] = Field(default_factory=list)

    known_columns: list[str] = Field(default_factory=list)
    filters: list[ColumnCondition] = Field(default_factory=list)
    order_by: list[SortColumn] = Field(default_factory=list)
    offset: int = Field(default=0, ge=0)
    limit: int | None = Field(default=None, ge=1)


class CompiledSelect(BaseModel):
    """编译出来的 SQL。

    **UI 模式必须能看到它。** 看不到的话，"这个条件到底生成了什么"只能靠猜，
    而配错的表现是行数不对，不是报错。也是从 UI 切到 SQL 模式时的起点。
    """

    model_config = ConfigDict(extra="forbid")

    sql: str


class CheckStep(BaseModel):
    """测试连接的一步（驱动管理设计 §5，参考 OpenMetadata 的 testConnection）。

    必需的一步失败就停、后面记 skipped；可选的失败只记 warning。文案由前端按 key 翻译。
    """

    key: Literal["driver", "connect", "databases", "tables", "direct_driver"]
    status: Literal["ok", "failed", "warning", "skipped"]
    mandatory: bool
    message: str = ""

    link: str = ""


class ConnectionCheck(BaseModel):
    model_config = ConfigDict(extra="forbid")

    ok: bool

    message: str = ""

    server_version: str = ""
    elapsed_ms: int = 0

    databases: list[str] = Field(default_factory=list)
    steps: list[CheckStep] = Field(default_factory=list)


WriteMode = Literal["append", "replace", "upsert"]


__all__ = [
    "CompiledSelect",
    "SelectPlan",
    "DSN_EXAMPLES",
    "KIND_LABELS",
    "kind_labels",
    "SCHEMA_HINTS",
    "CATEGORIES",
    "CATEGORY_LABELS",
    "DEFAULT_PARAMS",
    "HAS_SCHEMA",
    "DRIVERS",
    "DIALECTS",
    "DEFAULT_PORTS",
    "DATABASE_FIELDS",
    "DEFAULT_DATABASE_FIELD",
    "WAREHOUSE_KINDS",
    "OPEN_DIRECT_KINDS",
    "ConnectionKindInfo",
    "ColumnRef",
    "ConnectionCheck",
    "ConnectionKind",
    "ConnectionSpec",
    "ConnectionSummary",
    "SshTunnel",
    "TlsFiles",
    "SchemaRef",
    "TableDetail",
    "TableRef",
    "WriteMode",
]
