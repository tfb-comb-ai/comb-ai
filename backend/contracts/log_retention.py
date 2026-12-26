from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field

MIN_LOG_DAYS = 180


class LogRetentionSave(BaseModel):
    model_config = ConfigDict(extra="forbid")

    query_log_days: int = Field(default=365, ge=MIN_LOG_DAYS, le=3650)
    cube_log_days: int = Field(default=MIN_LOG_DAYS, ge=MIN_LOG_DAYS, le=3650)

    perf_record_days: int = Field(default=MIN_LOG_DAYS, ge=MIN_LOG_DAYS, le=3650)

    task_run_days: int = Field(default=MIN_LOG_DAYS, ge=MIN_LOG_DAYS, le=3650)

    mcp_log_days: int = Field(default=MIN_LOG_DAYS, ge=MIN_LOG_DAYS, le=3650)
    cleanup_hour: int = Field(default=3, ge=0, le=23)


class LogRetentionOut(LogRetentionSave):
    last_cleanup_at: datetime | None = None
    updated_by: str = ""
    updated_at: datetime | None = None
