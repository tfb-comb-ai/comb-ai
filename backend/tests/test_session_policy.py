from __future__ import annotations

import time
import uuid
from collections.abc import Iterator
from typing import Any

import jwt
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, text

from core.settings import get_settings
from db.models import AuditLog, SystemSessionPolicy
from db.session import session_scope
from modules.governance.tokens import ALGORITHM, ISSUER, issue_token

pytestmark = pytest.mark.integration

DAY = 86_400
URL = "/api/v1/admin/session-policy"


def _headers(role: str = "admin", user_id: str = "boss") -> dict[str, str]:
    token = issue_token(actor_type="user", actor_id=user_id, role=role)
    return {"Authorization": f"Bearer {token}"}


def _set_policy(idle: int = 30, max_days: int | None = None) -> None:
    with session_scope() as session:
        row = session.get(SystemSessionPolicy, 1)
        if row is None:
            row = SystemSessionPolicy(id=1)
            session.add(row)
        row.session_idle_days, row.session_max_days = idle, max_days


@pytest.fixture
def api() -> Iterator[tuple[TestClient, str]]:
    from apps.api.main import create_app

    _set_policy()
    tag = uuid.uuid4().hex[:8]
    with TestClient(create_app()) as client:
        yield client, tag
    _set_policy()
    with session_scope() as session:
        session.execute(text("DELETE FROM app_user WHERE code LIKE :p"), {"p": f"%{tag}%"})


def _login(client: TestClient, tag: str) -> dict[str, Any]:
    code = f"keep{tag}"
    created = client.post(
        "/api/v1/users",
        json={"code": code, "display_name": "保持", "password": "hunter2hunter2"},
        headers=_headers(),
    )
    assert created.status_code == 201, created.text
    login = client.post(
        "/api/v1/auth/password", data={"username": code, "password": "hunter2hunter2"}
    )
    assert login.status_code == 200, login.text
    return {**login.json(), "user_id": created.json()["id"]}


def _claims(token: str) -> dict[str, Any]:
    return jwt.decode(token, options={"verify_signature": False})


def _refresh_token(user_id: str, *, iat: int, sat: int | None, exp: int) -> str:

    payload: dict[str, Any] = {
        "tenant_id": "default",
        "iss": ISSUER,
        "sub": user_id,
        "typ": "refresh",
        "act": "user",
        "role": "viewer",
        "name": "",
        "scopes": [],
        "av": 0,
        "iat": iat,
        "exp": exp,
        "jti": str(uuid.uuid4()),
    }
    if sat is not None:
        payload["sat"] = sat
    return jwt.encode(payload, get_settings().signing_keys[0], algorithm=ALGORITHM)


def _refresh(client: TestClient, token: str) -> Any:
    return client.post("/api/v1/auth/refresh", data={"refresh_token": token})


def test_policy_defaults_ranges_admin_only_and_audit(api) -> None:
    client, _ = api
    got = client.get(URL, headers=_headers())
    assert got.status_code == 200
    assert got.json()["session_idle_days"] == 30 and got.json()["session_max_days"] is None

    for body in (
        {"session_idle_days": 0},
        {"session_idle_days": 181},
        {"session_idle_days": 30, "session_max_days": 20},
        {"session_idle_days": 30, "session_max_days": 366},
        {"session_idle_days": 30, "extra": 1},
    ):
        assert client.put(URL, json=body, headers=_headers()).status_code == 422, body

    viewer = _headers(role="viewer", user_id="nobody")
    assert client.get(URL, headers=viewer).status_code == 403
    assert client.put(URL, json={"session_idle_days": 7}, headers=viewer).status_code == 403

    saved = client.put(
        URL, json={"session_idle_days": 14, "session_max_days": 90}, headers=_headers()
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["session_idle_days"] == 14 and saved.json()["session_max_days"] == 90
    assert saved.json()["updated_by"] == "boss"
    with session_scope() as session:
        audit = session.scalars(
            select(AuditLog)
            .where(AuditLog.action == "session_policy.update")
            .order_by(AuditLog.id.desc())
            .limit(1)
        ).one()
        assert audit.detail == {
            "before": {"session_idle_days": 30, "session_max_days": None},
            "after": {"session_idle_days": 14, "session_max_days": 90},
        }


def test_login_and_refresh_slide_the_refresh_token(api) -> None:
    client, tag = api
    login = _login(client, tag)
    first = _claims(login["refresh_token"])
    now = int(time.time())
    assert abs(first["exp"] - (now + 30 * DAY)) < 60
    assert first["sat"] == first["iat"] and first["sid"]

    renewed = _refresh(client, login["refresh_token"])
    assert renewed.status_code == 200, renewed.text
    second = _claims(renewed.json()["refresh_token"])

    assert second["sat"] == first["sat"] and second["sid"] == first["sid"]
    assert second["jti"] != first["jti"] and second["exp"] >= first["exp"]

    assert _refresh(client, login["refresh_token"]).status_code == 200


def test_absolute_cap_rejects_and_limits_exp(api) -> None:
    client, tag = api
    user_id = _login(client, tag)["user_id"]
    now = int(time.time())
    _set_policy(idle=30, max_days=31)

    over = _refresh_token(user_id, iat=now - 3600, sat=now - 32 * DAY, exp=now + 29 * DAY)
    assert _refresh(client, over).status_code == 401

    near = _refresh_token(user_id, iat=now - 3600, sat=now - 30 * DAY, exp=now + 29 * DAY)
    renewed = _refresh(client, near)
    assert renewed.status_code == 200, renewed.text
    exp = _claims(renewed.json()["refresh_token"])["exp"]
    assert abs(exp - (now - 30 * DAY + 31 * DAY)) < 60


def test_shorter_idle_takes_effect_on_next_refresh(api) -> None:
    client, tag = api
    user_id = _login(client, tag)["user_id"]
    now = int(time.time())

    token = _refresh_token(user_id, iat=now - 3 * DAY, sat=now - 3 * DAY, exp=now + 27 * DAY)
    _set_policy(idle=2)
    assert _refresh(client, token).status_code == 401
    _set_policy(idle=30)
    assert _refresh(client, token).status_code == 200


def test_old_token_without_sat_is_accepted_and_upgraded(api) -> None:
    client, tag = api
    user_id = _login(client, tag)["user_id"]
    now = int(time.time())
    old = _refresh_token(user_id, iat=now - DAY, sat=None, exp=now + 6 * DAY)
    renewed = _refresh(client, old)
    assert renewed.status_code == 200, renewed.text
    claims = _claims(renewed.json()["refresh_token"])

    assert claims["sat"] == now - DAY and claims["sid"]


def test_logout_revokes_every_token_of_the_login(api) -> None:
    client, tag = api
    login = _login(client, tag)
    renewed = _refresh(client, login["refresh_token"]).json()["refresh_token"]
    assert client.post("/api/v1/auth/logout", data={"refresh_token": renewed}).status_code == 204

    assert _refresh(client, login["refresh_token"]).status_code == 401
    assert _refresh(client, renewed).status_code == 401
