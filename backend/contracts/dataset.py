from __future__ import annotations

import re as _re
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from contracts.common import Identifier, Localizations

KNOWLEDGE_MAX = 4000
VALUE_LABELS_PER_COLUMN = 200
VALUE_LABEL_CHARS = 200

_IDENTIFIER = _re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")

ColumnType = Literal["string", "integer", "decimal", "boolean", "date", "timestamp"]


class DatasetColumn(BaseModel):
    """落地表的一列。

    没有 JSONPath 了：数据从工作流来，行本来就是列名到值的字典。
    上游列名和落地列名不一致时，用工作流的「字段命名」节点对齐——
    那是它存在的意义，不该在这里再做一次映射。

    金额类必须是 decimal 并指定精度：用 float 承载金额会引入不可逆的精度损失
    （见 12-API接口规范.md §5）。
    """

    model_config = ConfigDict(extra="forbid")

    column: Identifier

    label: str = ""
    localizations: Localizations = Field(default_factory=dict)
    description: str = Field(default="", max_length=500)
    type: ColumnType
    precision: int | None = Field(default=None, ge=1, le=38)
    scale: int | None = Field(default=None, ge=0, le=18)
    nullable: bool = True

    @model_validator(mode="after")
    def _check_decimal_spec(self) -> DatasetColumn:
        if self.type == "decimal":
            if self.precision is None or self.scale is None:
                raise ValueError("decimal 列必须显式指定 precision 与 scale")
            if self.scale > self.precision:
                raise ValueError("scale 不能大于 precision")
        elif self.precision is not None or self.scale is not None:
            raise ValueError("只有 decimal 列可以指定 precision/scale")
        return self


TableAssetOrigin = Literal["shared", "dataset_internal"]


class RetentionPolicy(BaseModel):
    """版本分级保留策略（见 02-数据平台与数据接入.md §5.3）。

    默认值对应文档里的建议：近 7 天留全部版本，7~90 天每天留最后一个，
    90 天以外每月留一个，保留 24 个月。
    """

    model_config = ConfigDict(extra="forbid")

    keep_all_days: int = Field(default=7, ge=0)
    keep_daily_days: int = Field(default=90, ge=0)
    keep_monthly_months: int = Field(default=24, ge=0)

    @model_validator(mode="after")
    def _check(self) -> RetentionPolicy:
        if self.keep_daily_days < self.keep_all_days:
            raise ValueError("keep_daily_days 不能小于 keep_all_days")
        return self


class DatasetSpec(BaseModel):
    """一张物理表资产的定义，不承载分析语义。"""

    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1, max_length=64)
    name: str = Field(min_length=1, max_length=200)
    description: str = ""

    knowledge: str = Field(default="", max_length=KNOWLEDGE_MAX, exclude_if=lambda v: not v)

    value_labels: dict[str, dict[str, str]] = Field(
        default_factory=dict, exclude_if=lambda v: not v
    )
    localizations: Localizations = Field(default_factory=dict)
    folder_id: str | None = Field(default=None, max_length=64)
    tags: list[str] = Field(default_factory=list, max_length=20)
    owner_id: str | None = Field(default=None, max_length=64)

    space_id: str | None = Field(default=None, max_length=36)

    table: str = Field(default="", max_length=64)

    primary_key: list[Identifier] = Field(default_factory=list)
    columns: list[DatasetColumn] = Field(min_length=1)
    retention: RetentionPolicy = Field(default_factory=RetentionPolicy)

    uploads: bool = False
    enabled: bool = True

    origin: TableAssetOrigin = "shared"
    owner_dataset_id: str | None = Field(default=None, max_length=128)

    @model_validator(mode="before")
    @classmethod
    def _drop_domain(cls, data: object) -> object:

        if isinstance(data, dict) and "domain_id" in data:
            return {k: v for k, v in data.items() if k != "domain_id"}
        return data

    @model_validator(mode="after")
    def _check(self) -> DatasetSpec:
        if self.id in {".", ".."} or any(c in self.id for c in ("/", "\\", "\x00")):
            raise ValueError("表资产编码必须是单层目录名称，不能包含路径分隔符")
        self.tags = list(dict.fromkeys(tag.strip() for tag in self.tags if tag.strip()))
        if any(len(tag) > 64 for tag in self.tags):
            raise ValueError("标签不能超过 64 个字符")
        if not self.table:
            self.__dict__["table"] = self.id
        if not _IDENTIFIER.match(self.table):
            raise ValueError(f"落地表名不合法: {self.table}。只允许字母开头的字母数字下划线")
        names = [c.column for c in self.columns]
        if len(set(names)) != len(names):
            raise ValueError("columns 存在重复的列名")
        stray = sorted(set(self.value_labels) - set(names))
        if stray:
            raise ValueError(f"value_labels 里的列不在 columns 里: {stray}")
        for column, labels in self.value_labels.items():
            if len(labels) > VALUE_LABELS_PER_COLUMN:
                raise ValueError(f"列 {column} 的字段值别名不能超过 {VALUE_LABELS_PER_COLUMN} 条")
            if any(
                not value or len(value) > VALUE_LABEL_CHARS or len(label) > VALUE_LABEL_CHARS
                for value, label in labels.items()
            ):
                raise ValueError(
                    f"列 {column} 的字段值别名：值不能为空，"
                    f"值和别名都不能超过 {VALUE_LABEL_CHARS} 个字符"
                )

        self.__dict__["value_labels"] = {c: v for c, v in self.value_labels.items() if v}
        missing = set(self.primary_key) - set(names)
        if missing:
            raise ValueError(f"主键列不在 columns 里: {sorted(missing)}")

        nullable_keys = sorted(
            c.column for c in self.columns if c.column in self.primary_key and c.nullable
        )
        if nullable_keys:
            raise ValueError(f"主键列不能可空: {nullable_keys}")
        return self


__all__ = [
    "ColumnType",
    "DatasetColumn",
    "DatasetSpec",
    "RetentionPolicy",
    "TableAssetOrigin",
]
