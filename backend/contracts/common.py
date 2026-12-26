from __future__ import annotations

from decimal import Decimal
from typing import Annotated, Literal

from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    Field,
    PlainSerializer,
    StringConstraints,
)

Identifier = Annotated[
    str,
    StringConstraints(pattern=r"^[A-Za-z_][A-Za-z0-9_]*$", max_length=128),
]


def _quotable(value: str) -> str:

    if not value.isidentifier():
        raise ValueError("只能是字母、数字、下划线（可以是中文），且不能以数字开头")
    return value


QuotedIdentifier = Annotated[
    str,
    StringConstraints(max_length=128),
    AfterValidator(_quotable),
]


QualifiedName = Annotated[
    str,
    StringConstraints(
        pattern=r"^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$", max_length=256
    ),
]


DecimalStr = Annotated[
    Decimal,
    PlainSerializer(lambda v: format(v, "f"), return_type=str, when_used="json"),
]


Locale = Literal["zh-CN", "en", "ja", "ko", "fr", "de", "es", "pt-BR"]


class LocalizedText(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, max_length=200)
    label: str | None = Field(default=None, max_length=200)
    title: str | None = Field(default=None, max_length=200)
    description: str | None = Field(default=None, max_length=4000)


Localizations = dict[Locale, LocalizedText]

__all__ = [
    "DecimalStr",
    "Identifier",
    "QualifiedName",
    "QuotedIdentifier",
    "Locale",
    "LocalizedText",
    "Localizations",
]


FilterOp = Literal[
    "eq", "ne", "in", "not_in", "gt", "gte", "lt", "lte", "between", "like", "is_null", "not_null"
]


class ColumnCondition(BaseModel):
    """一列上的一个条件。

    指标的条件聚合（"仅已完成的金额"）和数据集的命名过滤（segment）
    用的是同一个形状——都是"某列 满足 某条件"。**共用一个定义**，
    否则两边会各自演化出不一样的操作符集合，而人分不清哪个能用哪个不能。

    值写成字符串列表：这是**配置**不是请求参数，生成 SQL 时作为字面量拼进去
    （会转义），不走绑定参数——绑定参数在预聚合和缓存键上会带来别的麻烦。
    """

    model_config = ConfigDict(extra="forbid")

    column: Identifier
    operator: FilterOp = "eq"

    values: list[str] = Field(default_factory=list)
