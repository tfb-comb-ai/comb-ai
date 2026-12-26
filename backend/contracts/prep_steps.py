from __future__ import annotations

from typing import Annotated, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    TypeAdapter,
    ValidationInfo,
    field_validator,
)

from contracts.common import Identifier
from contracts.dataset import ColumnType

_UNSTABLE_FIELDS = frozenset({"_seq", "_rn", "rownum", "row_number", "rowid"})

Expression = Annotated[str, StringConstraints(min_length=1, max_length=2000)]


def _check_decimal_spec(type_name: ColumnType, precision: int | None, scale: int | None) -> None:

    if type_name == "decimal" and (precision is None or scale is None):
        raise ValueError("decimal 列必须显式指定 precision 与 scale")
    if type_name != "decimal" and (precision is not None or scale is not None):
        raise ValueError("只有 decimal 列可以指定 precision/scale")


class _Step(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: Identifier


class SelectColumns(_Step):
    """只保留这些列，顺序即输出顺序。"""

    kind: Literal["select_columns"] = "select_columns"
    columns: list[Identifier] = Field(min_length=1)

    @field_validator("columns")
    @classmethod
    def _unique(cls, value: list[str]) -> list[str]:
        if len(value) != len(set(value)):
            raise ValueError("选列里有重复列名")
        return value


class RenameColumn(_Step):
    """改列名。**只改这个入口的，不改源表**（规格 §7.2）。"""

    kind: Literal["rename_column"] = "rename_column"
    column: Identifier
    to: Identifier

    label: str = ""


class CastColumn(_Step):
    """类型转换。decimal 必须显式给 precision/scale——金额过一次 float 就回不来了。"""

    kind: Literal["cast_column"] = "cast_column"
    column: Identifier
    type: ColumnType
    precision: int | None = Field(default=None, ge=1, le=38)
    scale: int | None = Field(default=None, ge=0, le=18)

    @field_validator("scale")
    @classmethod
    def _scale_fits(cls, value: int | None, info: ValidationInfo) -> int | None:
        precision = info.data.get("precision")
        if value is not None and precision is not None and value > precision:
            raise ValueError("scale 不能大于 precision")
        return value

    def model_post_init(self, _context: object) -> None:
        _check_decimal_spec(self.type, self.precision, self.scale)


class CleanColumn(_Step):
    """清洗：去空白、空串归一成 NULL、按规则替换。

    `trim` 与 `empty_to_null` 是两件事：`"  "` 只 trim 会变成 `""`，
    在主键列上 `""` 和 NULL 的区别决定了它是合并成一行还是两行。
    """

    kind: Literal["clean_column"] = "clean_column"
    column: Identifier
    trim: bool = False
    empty_to_null: bool = False

    replacements: list[tuple[str, str]] = Field(default_factory=list, max_length=20)


class ComputedColumn(_Step):
    """行级表达式产出的计算列。

    `expression` 是在 DuckDB 里求值的标量表达式，只能引用**这个入口**当前
    已有的列。执行侧会校验它不含子查询、不调表函数（见 `modules/data_platform/prep.py`）。
    """

    kind: Literal["computed_column"] = "computed_column"
    column: Identifier
    type: ColumnType
    expression: Expression
    precision: int | None = Field(default=None, ge=1, le=38)
    scale: int | None = Field(default=None, ge=0, le=18)

    @field_validator("expression")
    @classmethod
    def _not_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("计算列的表达式不能是空白——那等于悄悄产出一列 NULL")
        return value

    @field_validator("scale")
    @classmethod
    def _scale_fits(cls, value: int | None, info: ValidationInfo) -> int | None:
        precision = info.data.get("precision")
        if value is not None and precision is not None and value > precision:
            raise ValueError("scale 不能大于 precision")
        return value

    def model_post_init(self, _context: object) -> None:

        _check_decimal_spec(self.type, self.precision, self.scale)


class CompositeKey(_Step):
    """把几列拼成一个稳定的组合键（规格 §7.2）。

    固定字段顺序、类型及空值编码。**不能用不稳定行号**：行号在重排、增量
    刷新、去重之后都会变，拿它当键等于每次刷新都换一套主键。

    **哈希不消除业务重复**：两行业务上就是重复的，拼出来的键也一样，
    该报的重复还得报，别指望组合键把它藏起来。
    """

    kind: Literal["composite_key"] = "composite_key"
    column: Identifier
    fields: list[Identifier] = Field(min_length=2)

    null_encoding: str = Field(default="\\N", max_length=8)
    separator: str = Field(default="\x1f", min_length=1, max_length=4)

    @field_validator("fields")
    @classmethod
    def _stable_and_unique(cls, value: list[str]) -> list[str]:
        if len(value) != len(set(value)):
            raise ValueError("组合键的字段有重复")
        unstable = [f for f in value if f.lower() in _UNSTABLE_FIELDS]
        if unstable:
            raise ValueError(f"组合键不能用不稳定行号: {unstable}")
        return value


PrepStep = Annotated[
    SelectColumns | RenameColumn | CastColumn | CleanColumn | ComputedColumn | CompositeKey,
    Field(discriminator="kind"),
]

PrepStepList = TypeAdapter(list[PrepStep])

__all__ = [
    "CastColumn",
    "CleanColumn",
    "CompositeKey",
    "ComputedColumn",
    "PrepStep",
    "PrepStepList",
    "RenameColumn",
    "SelectColumns",
]
