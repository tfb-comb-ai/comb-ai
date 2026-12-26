from __future__ import annotations

from datetime import datetime
from zoneinfo import available_timezones

from pydantic import BaseModel, field_validator

DEFAULT_TIMEZONE = "Asia/Shanghai"


_VALID_TIMEZONES = available_timezones()


def validate_iana_timezone(value: str) -> str:

    name = value.strip()
    if name not in _VALID_TIMEZONES:
        raise ValueError(f"不是有效的 IANA 时区名：{value}")
    return name


class SystemTimezoneRules(BaseModel):
    timezone: str = DEFAULT_TIMEZONE

    @field_validator("timezone")
    @classmethod
    def check_timezone(cls, value: str) -> str:
        return validate_iana_timezone(value)


class SystemTimezoneSave(SystemTimezoneRules):
    pass


class SystemTimezoneOut(SystemTimezoneRules):
    updated_by: str = ""
    updated_at: datetime | None = None
