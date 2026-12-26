from __future__ import annotations

import importlib
from collections.abc import Callable

from sqlalchemy.orm import Session

from contracts.errors import LicenseRequiredError
from contracts.license import LicenseStatus

StatusProvider = Callable[[Session], LicenseStatus]

_provider: StatusProvider | None = None


def set_provider(provider: StatusProvider) -> None:
    global _provider
    _provider = provider


def community_build() -> bool:

    return getattr(importlib.import_module("ee"), "register", None) is None


def status(session: Session) -> LicenseStatus:
    if _provider is None:
        return LicenseStatus(edition="community", state="community")
    return _provider(session)


_WRITABLE = frozenset({"valid", "expiring", "grace"})

_IN_FORCE = _WRITABLE | {"frozen"}


def has(session: Session, feature: str) -> bool:
    st = status(session)
    return st.state in _WRITABLE and feature in st.features


def require(session: Session, feature: str) -> None:

    if not has(session, feature):
        raise LicenseRequiredError("这是商业版功能，需要有效的激活码", params={"feature": feature})


def limit(session: Session, name: str) -> int | None:

    st = status(session)
    if st.state not in _IN_FORCE:
        return None
    value: int | None = getattr(st, name)
    return value
