from __future__ import annotations

from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, delete
from sqlalchemy.orm import Session
from sqlalchemy.pool import NullPool

from contracts.errors import ForbiddenError
from contracts.user import UserTokenCreate
from core.settings import get_settings
from db.models import AppUser
from modules.governance import signup, users
from modules.governance.tokens import Principal, issue_token

pytestmark = [pytest.mark.integration, pytest.mark.real_accounts]


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setenv("DEV_SKIP_AUTH", "false")
    get_settings.cache_clear()
    from apps.api.main import create_app

    yield TestClient(create_app())
    get_settings.cache_clear()


def _bearer(user_id: str) -> dict[str, str]:
    token = issue_token(actor_type="user", actor_id=user_id, role="viewer")
    return {"Authorization": f"Bearer {token}"}


def test_token_of_deleted_account_is_refused(client):
    engine = create_engine(get_settings().database_url, poolclass=NullPool)
    with Session(engine) as s:
        user = AppUser(code="gone-" + uuid4().hex[:12], role="viewer", enabled=True)
        s.add(user)
        s.commit()
        uid = user.id
        headers = _bearer(uid)
        refresh = issue_token(actor_type="user", actor_id=uid, role="viewer", kind="refresh")
        pat, _ = users.create_token(s, user, UserTokenCreate(name="t"))
        s.commit()
        assert (
            client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {pat}"}).status_code
            == 200
        )
        assert client.get("/api/v1/auth/me", headers=headers).status_code == 200
        renewed = client.post("/api/v1/auth/refresh", data={"refresh_token": refresh})
        assert renewed.status_code == 200, renewed.text
        s.execute(delete(AppUser).where(AppUser.id == uid))
        s.commit()
    engine.dispose()
    assert client.get("/api/v1/auth/me", headers=headers).status_code == 401
    assert client.post("/api/v1/auth/refresh", data={"refresh_token": refresh}).status_code == 401
    assert (
        client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {pat}"}).status_code == 401
    )


def test_token_of_unknown_account_is_refused(client):
    assert (
        client.get("/api/v1/auth/me", headers=_bearer("no-such-" + uuid4().hex)).status_code == 401
    )


def test_dev_identity_still_works(monkeypatch):
    monkeypatch.setenv("DEV_SKIP_AUTH", "true")
    get_settings.cache_clear()
    from apps.api.main import create_app

    assert TestClient(create_app()).get("/api/v1/auth/me").status_code == 200
    get_settings.cache_clear()


def test_llm_limit_refuses_unknown_account():
    engine = create_engine(get_settings().database_url, poolclass=NullPool)
    principal = Principal(actor_type="user", actor_id="no-such-" + uuid4().hex, role="viewer")
    with Session(engine) as s, pytest.raises(ForbiddenError):
        signup.llm_limit(s, principal)
    engine.dispose()
