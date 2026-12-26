from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from contracts.common import Identifier

MemberKind = Literal["metric", "dimension"]


class ViewMember(BaseModel):
    """视图里露出来的一个成员。

    `label` 覆盖底层的显示名——同一个 `amount` 在财务视角叫「账面价值」、
    在运营视角叫「资产额」是常事，而底层只能有一个名字。
    """

    model_config = ConfigDict(extra="forbid")

    kind: MemberKind

    name: Identifier
    label: str = ""

    folder: str = ""


class ViewSpec(BaseModel):
    """一个业务视角。

    以一张事实表为主：成员只能来自它自己，或它能关联到的维度表。
    跨事实表的视图需要处理两侧度量互相放大，本期不做。
    """

    model_config = ConfigDict(extra="forbid")

    id: Identifier
    name: str = Field(min_length=1, max_length=200)
    description: str = ""

    fact: Identifier
    members: list[ViewMember] = Field(default_factory=list)
    enabled: bool = True

    @model_validator(mode="after")
    def _check(self) -> ViewSpec:
        seen = {(m.kind, m.name) for m in self.members}
        if len(seen) != len(self.members):
            raise ValueError("视图里有重复的成员")
        return self

    @property
    def metrics(self) -> list[str]:
        return [m.name for m in self.members if m.kind == "metric"]

    @property
    def dimensions(self) -> list[str]:
        return [m.name for m in self.members if m.kind == "dimension"]


class ViewDescription(BaseModel):
    """对外的视图自描述。取数界面按它渲染。"""

    model_config = ConfigDict(extra="forbid")

    id: Identifier
    name: str
    description: str = ""
    fact: Identifier
    members: list[ViewMember] = Field(default_factory=list)

    folders: list[str] = Field(default_factory=list)


__all__ = ["MemberKind", "ViewDescription", "ViewMember", "ViewSpec"]
