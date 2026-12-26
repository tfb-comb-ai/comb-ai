from typing import Any

from pydantic import BaseModel, ConfigDict, Field, model_validator

from contracts.common import Identifier, QualifiedName
from contracts.query import CubeFilter


class McpRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    jsonrpc: str = Field(pattern=r"^2\.0$")
    id: str | int | None = None
    method: str
    params: dict[str, Any] = Field(default_factory=dict)


class McpMetadataArguments(BaseModel):
    model_config = ConfigDict(extra="forbid")

    model_id: Identifier
    release_id: str | None = None
    snapshot_set_id: str | None = Field(default=None, pattern=r"^[a-f0-9]{64}$")
    view: Identifier | None = None

    search: str | None = Field(default=None, min_length=1, max_length=100)

    include_sql: bool = False

    outline: bool = False

    guide: bool = Field(
        default=False,
        description="Also return the query-writing guide (time granularity, and/or filters, order, "
        "paging); read it once when unsure how to write a query",
    )


class McpListModelsArguments(BaseModel):
    model_config = ConfigDict(extra="forbid")

    search: str | None = Field(default=None, min_length=1, max_length=100)


class McpValuesArguments(BaseModel):
    model_config = ConfigDict(extra="forbid")

    model_id: Identifier
    view: Identifier
    dimension: QualifiedName = Field(description="view.member")
    search: str | None = Field(default=None, min_length=1, max_length=100)
    filters: list[CubeFilter] = Field(
        default_factory=list, max_length=20, description="Narrow the values, as in cube_query"
    )
    limit: int = Field(default=20, ge=1, le=100)


class McpProfileTarget(BaseModel):
    model_config = ConfigDict(extra="forbid")

    model_id: Identifier
    view: Identifier | None = Field(default=None, description="Default: every view of the model")


class McpProfileArguments(BaseModel):
    model_config = ConfigDict(extra="forbid")

    model_id: Identifier | None = None
    view: Identifier | None = Field(default=None, description="Default: every view of the model")
    time_dimension: QualifiedName | None = Field(
        default=None, description="Only this time dimension (view.member); needs view"
    )
    targets: list[McpProfileTarget] | None = Field(
        default=None,
        min_length=1,
        max_length=10,
        description="Several models / views in one call, instead of model_id",
    )

    @model_validator(mode="after")
    def _one_way(self) -> "McpProfileArguments":
        if (self.model_id is None) == (self.targets is None):
            raise ValueError("give either model_id or targets")
        if self.time_dimension and (self.targets or not self.view):
            raise ValueError("time_dimension needs model_id and view")
        return self


class McpPreAggregationsArguments(BaseModel):
    model_config = ConfigDict(extra="forbid")

    model_id: Identifier


class McpSqlQueryArguments(BaseModel):
    model_config = ConfigDict(extra="forbid")

    model_id: Identifier
    sql: str = Field(min_length=1, max_length=20_000)

    limit: int = Field(default=500, ge=1, le=5_000, description="Max rows returned")
    offset: int = Field(
        default=0, ge=0, le=100_000, description="Row to continue from (next_offset)"
    )
