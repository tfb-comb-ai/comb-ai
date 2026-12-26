from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict


class DeleteOptions(BaseModel):
    model_config = ConfigDict(extra="forbid")
    recycle: bool = True
    confirmation: Literal["确认删除"] | None = None


class RecycledItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    kind: str
    resource_id: str
    name: str
    space_id: str | None
    deleted_at: datetime
    expires_at: datetime
    error: str = ""
