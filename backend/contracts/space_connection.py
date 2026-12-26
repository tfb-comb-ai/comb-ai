from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from contracts.connection import ConnectionKind
from contracts.dataset import DatasetColumn
from contracts.sql import SqlResult


class ConnectionTableRef(BaseModel):
    """一张库表。"""

    model_config = ConfigDict(extra="forbid")

    schema_name: str = Field(default="", max_length=128)
    name: str = Field(min_length=1, max_length=128)

    @field_validator("schema_name", "name")
    @classmethod
    def valid_identifier(cls, value: str) -> str:
        if any(ord(char) < 32 or ord(char) == 127 for char in value):
            raise ValueError("库表名不能包含控制字符")
        return value


class ConnectionTableScope(ConnectionTableRef):
    preview: bool = False


class ConnectionScope(BaseModel):
    """一个空间能用这条连接的哪些表（整表加进模型、预览原始行、数仓 SQL 表读的表都按它核对）。

    两种写法：
    - **和账号权限一致**（`all_tables`，新登记的默认）：连接账号读得到的表都在范围里，
      `excluded` 里的除外，数仓里新建的表自动进来；`preview` 管能不能看原始行。
    - **只用选中的表**（`tables`，原来的写法）：每张表单独标能不能预览。
    """

    model_config = ConfigDict(extra="forbid")

    all_tables: bool | None = None
    tables: list[ConnectionTableScope] = Field(default_factory=list, max_length=500)
    excluded: list[ConnectionTableRef] = Field(default_factory=list, max_length=5000)
    preview: bool = True

    @model_validator(mode="after")
    def _check(self) -> "ConnectionScope":
        if self.all_tables is None:
            self.all_tables = not self.tables
        if self.all_tables and self.tables:
            raise ValueError("范围和账号权限一致时不列表：要去掉的表写进 excluded")
        if not self.all_tables and self.excluded:
            raise ValueError("只用选中的表时不写 excluded")
        if not self.all_tables and not self.tables:
            raise ValueError("只用选中的表时至少选一张")
        for items in (self.tables, self.excluded):
            keys = {(item.schema_name, item.name) for item in items}
            if len(keys) != len(items):
                raise ValueError("同一张表不能重复写")
        return self


class WarehouseSql(BaseModel):
    """数仓 SQL 表：在数仓上跑一遍这段 SQL（2026-10-23 spec）。"""

    model_config = ConfigDict(extra="forbid")

    sql: str = Field(min_length=1, max_length=20_000)

    limit: int = Field(default=100, ge=0, le=500)


class WarehouseSqlRun(BaseModel):
    """跑一遍数仓 SQL 的结果：能建模的列，加上前若干行（有权限看原始行时）。"""

    model_config = ConfigDict(extra="forbid")

    columns: list[DatasetColumn]
    skipped: list[str] = Field(default_factory=list)
    result: SqlResult | None = None

    hidden: str = ""


class SpaceConnectionSummary(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    connection_id: str
    name: str
    kind: ConnectionKind
    source_space_id: str
    shared: bool

    all_tables: bool = False
    tables: list[ConnectionTableScope]
    excluded: list[ConnectionTableRef] = Field(default_factory=list)
    preview_all: bool = False

    direct_query: bool = False


class WarehouseColumns(BaseModel):
    """直连表的列（已换成平台类型）。"""

    model_config = ConfigDict(extra="forbid")

    columns: list[DatasetColumn]

    skipped: list[str] = Field(default_factory=list)
