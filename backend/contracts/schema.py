from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field

from contracts.common import Identifier, Localizations
from contracts.dataset import ColumnType


class ColumnSpec(BaseModel):
    localizations: Localizations = Field(default_factory=dict)
    model_config = ConfigDict(extra="forbid")

    name: Identifier

    label: str = ""
    description: str = ""
    type: ColumnType
    nullable: bool = True
    precision: int | None = None
    scale: int | None = None


class DatasetSchema(BaseModel):
    """SQL 控制台中一张物理表的结构。

    **`table` 是物理表名，`source_id` 是数据集编码。** 这两个字段以前一个叫
    `dataset_id`、装的却是表名——指标契约里那个同名字段至今还是表名。
    名字说谎比多一个字段更贵：查 bug 的人会照着名字去理解，然后在错的地方找。
    """

    model_config = ConfigDict(extra="forbid")

    table: Identifier
    source_id: str

    name: str = ""
    localizations: Localizations = Field(default_factory=dict)
    columns: list[ColumnSpec] = Field(min_length=1)

    primary_key: list[Identifier] = Field(default_factory=list)

    def column(self, name: str) -> ColumnSpec | None:
        for col in self.columns:
            if col.name == name:
                return col
        return None


class DimensionDescription(BaseModel):
    """一个可用于 GROUP BY / 过滤的维度。"""

    model_config = ConfigDict(extra="forbid")

    name: Identifier
    label: str = ""
    type: ColumnType

    dataset_id: Identifier

    hierarchical: bool = False


class ColumnDescription(BaseModel):
    """事实表上的一列，**不区分度量还是维度**。

    定义指标时要选"聚合哪一列"，而聚合的对象恰恰是被排除在 `dimensions`
    之外的那些度量列——只给维度清单的话，编辑器里选不到 `amount`。
    """

    model_config = ConfigDict(extra="forbid")

    name: Identifier
    label: str = ""
    type: ColumnType

    is_measure: bool = False


class FactDescription(BaseModel):
    """一张事实表能查什么。

    `dataset_id` 这个名字保留是为了不动前端契约，但它装的是**物理表名**——
    指标的 `dataset_id` 也是同一个值。给人看的时候用 `name`，
    别让人在下拉里认 `fact_apm_valuation` 这种东西。
    """

    model_config = ConfigDict(extra="forbid")

    dataset_id: Identifier
    source_id: str

    name: str = ""

    metrics: list[str] = Field(default_factory=list)

    dimensions: list[DimensionDescription] = Field(default_factory=list)

    columns: list[ColumnDescription] = Field(default_factory=list)


class SemanticDescription(BaseModel):
    """整个语义层的自描述。`GET /api/v1/schema` 返回它。"""

    model_config = ConfigDict(extra="forbid")

    facts: list[FactDescription] = Field(default_factory=list)


__all__ = [
    "ColumnSpec",
    "DatasetSchema",
    "ColumnDescription",
    "DimensionDescription",
    "FactDescription",
    "SemanticDescription",
]
