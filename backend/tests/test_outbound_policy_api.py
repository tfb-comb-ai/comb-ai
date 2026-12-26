from __future__ import annotations

import ipaddress
from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, create_engine, delete, select, text
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import NullPool

from apps.api.deps import get_principal, get_session
from apps.api.main import create_app
from contracts.errors import OutboundHostDeniedError
from core.settings import get_settings
from db.models import AuditLog, SystemOutboundPolicy
from modules.data_platform import guard, outbound_policy
from modules.governance.tokens import Principal

pytestmark = pytest.mark.integration

ADMIN = Principal(actor_type="user", actor_id="admin", role="admin", display_name="管理员")
VIEWER = Principal(actor_type="user", actor_id="viewer", role="viewer", display_name="查看者")


@pytest.fixture(scope="module")
def engine() -> Iterator[Engine]:
    eng = create_engine(get_settings().database_url, poolclass=NullPool)
    try:
        with eng.connect() as conn:
            conn.execute(text("SELECT 1 FROM system_outbound_policy LIMIT 0"))
    except Exception as exc:
        pytest.skip(f"无可用 PostgreSQL：{exc}")
    yield eng
    eng.dispose()


@pytest.fixture(autouse=True)
def clean_policy(engine: Engine) -> Iterator[None]:
    with Session(engine) as session:
        session.execute(delete(AuditLog).where(AuditLog.action == "outbound_policy.update"))
        session.execute(delete(SystemOutboundPolicy))
        session.commit()
    yield


def client_for(engine: Engine, principal: Principal) -> TestClient:
    factory = sessionmaker(bind=engine, expire_on_commit=False)
    app = create_app()

    def session_dependency():  # noqa: ANN202
        with factory() as session:
            try:
                yield session
                session.commit()
            except Exception:
                session.rollback()
                raise

    app.dependency_overrides[get_session] = session_dependency
    app.dependency_overrides[get_principal] = lambda: principal
    return TestClient(app, raise_server_exceptions=False)


def test_admin_can_replace_policy_and_change_is_live(
    engine: Engine, monkeypatch: pytest.MonkeyPatch
) -> None:
    client = client_for(engine, ADMIN)
    monkeypatch.setattr(guard, "_resolve", lambda host: [ipaddress.ip_address("8.8.8.8")])

    before = client.get("/api/v1/admin/outbound-policy")
    assert before.status_code == 200
    assert before.json()["site_rules"] == []
    with Session(engine) as session, pytest.raises(OutboundHostDeniedError):
        guard.check_outbound_url("https://api.example.com", outbound_policy.rules(session))

    saved = client.put(
        "/api/v1/admin/outbound-policy",
        json={"site_rules": ["api.example.com"], "ip_rules": []},
    )
    assert saved.status_code == 200
    with Session(engine) as session:
        guard.check_outbound_url("https://api.example.com", outbound_policy.rules(session))
        assert session.scalar(select(AuditLog).where(AuditLog.action == "outbound_policy.update"))


def test_viewer_cannot_read_or_write_policy(engine: Engine) -> None:
    client = client_for(engine, VIEWER)
    assert client.get("/api/v1/admin/outbound-policy").status_code == 403
    assert (
        client.put(
            "/api/v1/admin/outbound-policy", json={"site_rules": [], "ip_rules": []}
        ).status_code
        == 403
    )


def test_invalid_rule_returns_422(engine: Engine) -> None:
    response = client_for(engine, ADMIN).put(
        "/api/v1/admin/outbound-policy",
        json={"site_rules": ["https://example.com"], "ip_rules": []},
    )
    assert response.status_code == 422


def test_deleted_singleton_reads_empty_and_put_restores_it(engine: Engine) -> None:
    client = client_for(engine, ADMIN)
    assert client.get("/api/v1/admin/outbound-policy").json()["site_rules"] == []
    response = client.put(
        "/api/v1/admin/outbound-policy",
        json={"site_rules": ["example.com"], "ip_rules": []},
    )
    assert response.status_code == 200
    with Session(engine) as session:
        assert session.get(SystemOutboundPolicy, 1) is not None
