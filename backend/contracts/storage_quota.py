from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field


class StorageQuotaSave(BaseModel):
    model_config = ConfigDict(extra="forbid")

    personal_table_rows_max: int = Field(default=2_000_000, ge=1, le=1_000_000_000)

    personal_tables_max: int = Field(default=100, ge=1, le=10_000)


class StorageQuotaOut(StorageQuotaSave):
    pass
