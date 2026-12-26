from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

CodeKind = Literal[
    "table",
    "dataset",
    "model",
    "workflow",
    "connection",
    "credential",
    "chart",
    "dashboard",
    "dataapp",
    "graphic",
    "perspective",
]


class NewCodesRequest(BaseModel):
    """一次可以要几个（一份 Excel 转成几张表）。只是起名字、不占位：拿到后照常走各自的新建接口，
    同一次新建的重试要沿用同一个编码，重新要一个就成了另一份。"""

    model_config = ConfigDict(extra="forbid")

    kind: CodeKind
    names: list[Annotated[str, Field(max_length=500)]] = Field(min_length=1, max_length=100)

    space_id: str | None = None


class NewCodes(BaseModel):
    codes: list[str]
