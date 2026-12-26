from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

VariableType = Literal["text", "number", "decimal", "boolean", "date", "datetime", "enum"]


VariableScope = Literal["system", "personal", "space"]

NAME = r"^[a-zA-Z][a-zA-Z0-9_]{0,63}$"


class VariableInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class VariableGroupSave(VariableInput):
    name: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=2000)
    scope: VariableScope = "personal"

    space_id: str | None = Field(default=None, max_length=36)


class VariableGroupOut(VariableInput):
    id: str
    scope: VariableScope
    owner_id: str

    space_id: str | None = None
    name: str
    description: str
    updated_at: datetime

    editable: bool


class VariableSave(VariableInput):
    name: str = Field(pattern=NAME)
    label_zh: str = Field(default="", max_length=200)
    label_en: str = Field(default="", max_length=200)
    description: str = Field(default="", max_length=2000)
    type: VariableType = "text"
    value: str = Field(default="", max_length=4000)

    max_length: int | None = Field(default=None, ge=1, le=4000)

    choices: list[str] = Field(default_factory=list, max_length=200)

    @field_validator("choices")
    @classmethod
    def _distinct(cls, value: list[str]) -> list[str]:
        if len(set(value)) != len(value):
            raise ValueError("候选值不能重复")
        return value


class VariableOut(VariableInput):
    id: str
    group_id: str
    group_name: str
    scope: VariableScope

    space_id: str | None = None
    name: str
    label_zh: str
    label_en: str
    description: str
    type: VariableType

    value: str
    max_length: int | None
    choices: list[str]
    updated_at: datetime
