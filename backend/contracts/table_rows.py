from pydantic import BaseModel, ConfigDict, Field

from contracts.query import DEFAULT_LIMIT, MAX_LIMIT


class TableRowsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    dataset_id: str = Field(min_length=1, max_length=64)

    version: str | None = Field(default=None, max_length=64)
    limit: int = Field(default=DEFAULT_LIMIT, ge=1, le=MAX_LIMIT)

    cursor: str | None = Field(default=None, max_length=32)

    report_id: str | None = Field(default=None, max_length=36)


ProfileValue = str | bool | None


class TableProfileColumn(BaseModel):
    """一列的画像 + 表主人写的说明（和给 AI 的 `table_describe` 同一份）。数字一律十进制字符串。"""

    model_config = ConfigDict(extra="ignore")

    name: str
    label: str

    type: str

    physical_type: str = ""
    description: str = ""
    values: dict[str, str] = Field(default_factory=dict)
    examples: list[ProfileValue] = Field(default_factory=list)
    nulls: int
    distinct: int

    min: ProfileValue = None
    max: ProfileValue = None
    unique: bool


class TableProfile(BaseModel):
    """`GET /table-data/{表}/profile`：工作台「我的数据表」详情页的表特征。"""

    model_config = ConfigDict(extra="ignore")

    table: str
    name: str
    version: str
    rows: int
    description: str = ""
    knowledge: str = ""
    columns: list[TableProfileColumn]
    key_candidates: list[str] = Field(default_factory=list)
