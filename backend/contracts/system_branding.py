from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel

BrandLogoId = Literal["comb", "seal", "shuzi", "custom"]
DEFAULT_LOGO: BrandLogoId = "comb"


CUSTOM_LOGO_MAX_BYTES = 256 * 1024


class SystemBrandingSave(BaseModel):
    logo: BrandLogoId = DEFAULT_LOGO


class SystemBrandingOut(BaseModel):
    """登录页就要用，所以这个读接口**不需要登录**——只含展示信息，不含操作人。"""

    logo: BrandLogoId = DEFAULT_LOGO

    custom_version: str | None = None
    updated_at: datetime | None = None
