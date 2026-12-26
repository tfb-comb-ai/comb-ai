from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, model_validator

DEFAULT_IDLE_DAYS = 30


class SessionPolicySave(BaseModel):
    model_config = ConfigDict(extra="forbid")

    session_idle_days: int = Field(default=DEFAULT_IDLE_DAYS, ge=1, le=180)
    session_max_days: int | None = Field(default=None, ge=1, le=365)

    @model_validator(mode="after")
    def _max_not_shorter(self) -> SessionPolicySave:

        if self.session_max_days is not None and self.session_max_days < self.session_idle_days:
            raise ValueError("绝对上限不能短于登录保持天数")
        return self


class SessionPolicyOut(SessionPolicySave):
    updated_by: str = ""
    updated_at: datetime | None = None
