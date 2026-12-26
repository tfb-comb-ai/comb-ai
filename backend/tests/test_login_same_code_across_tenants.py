from __future__ import annotations

from types import SimpleNamespace

import pytest

from contracts.errors import UnauthenticatedError
from core.crypto import hash_password
from db.models import AppUser
from modules.governance import users


def _session(*rows: AppUser) -> object:
    return SimpleNamespace(scalars=lambda _stmt: SimpleNamespace(all=lambda: list(rows)))


def _user(tenant: str, password: str | None) -> AppUser:
    return AppUser(
        id=f"u_{tenant}",
        tenant_id=tenant,
        code="alice",
        enabled=True,
        password_hash=hash_password(password) if password else None,
    )


def test_同名登录码_按口令认出各自的账号() -> None:
    mine, theirs = _user("default", "mine-password"), _user("t_other", "their-password")

    session = _session(theirs, mine)
    assert users.authenticate(session, username="alice", password="mine-password") is mine  # type: ignore[arg-type]
    assert users.authenticate(session, username="Alice", password="their-password") is theirs  # type: ignore[arg-type]
    with pytest.raises(UnauthenticatedError):
        users.authenticate(session, username="alice", password="wrong")  # type: ignore[arg-type]


def test_两个账号口令也一样_认不出是谁就不放行() -> None:
    session = _session(_user("default", "same-password"), _user("t_other", "same-password"))
    with pytest.raises(UnauthenticatedError):
        users.authenticate(session, username="alice", password="same-password")  # type: ignore[arg-type]


def test_没有设口令的同名账号不算() -> None:
    mine = _user("default", "mine-password")
    session = _session(_user("t_other", None), mine)
    assert users.authenticate(session, username="alice", password="mine-password") is mine  # type: ignore[arg-type]
    with pytest.raises(UnauthenticatedError):
        users.authenticate(_session(), username="nobody", password="x")  # type: ignore[arg-type]
