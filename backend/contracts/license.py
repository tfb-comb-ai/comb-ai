from __future__ import annotations

from datetime import date
from typing import Literal

from pydantic import BaseModel, Field

LicenseState = Literal["community", "missing", "invalid", "valid", "expiring", "grace", "frozen"]


class LicenseStatus(BaseModel):
    edition: Literal["community", "enterprise"]

    state: LicenseState
    licensee: str | None = None
    features: list[str] = Field(default_factory=list)

    max_users: int | None = None
    max_tenants: int | None = None
    expires_at: date | None = None

    source: Literal["env", "db"] | None = None
    reason: str | None = None


class LicenseSave(BaseModel):
    token: str = Field(min_length=1, max_length=8192)
