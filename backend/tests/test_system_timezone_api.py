from __future__ import annotations

from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, create_engine, delete, select, text
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import NullPool

from apps.api.deps import get_principal, get_session
from apps.api.main import create_app
from core.settings import get_settings
from db.models import AuditLog, SystemTimezone
from modules.governance.tokens import Principal

pytestmark = pytest.mark.integration

ADMIN = Principal(actor_type="user", actor_id="admin", role="admin", display_name="管理员")
VIEWER = Principal(actor_type="user", actor_id="viewer", role="viewer", display_name="查看者")


@pytest.fixture(scope="module")
def engine() -> Iterator[Engine]:
    eng = create_engine(get_settings().database_url, poolclass=NullPool)
    try:
        with eng.connect() as conn:
            conn.execute(text("SELECT 1 FROM system_timezone LIMIT 0"))
    except Exception as exc:
        pytest.skip(f"无可用 PostgreSQL：{exc}")
    yield eng
    eng.dispose()


@pytest.fixture(autouse=True)
def clean_setting(engine: Engine) -> Iterator[None]:
    with Session(engine) as session:
        session.execute(delete(AuditLog).where(AuditLog.action == "system_timezone.update"))
        session.execute(delete(SystemTimezone))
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


def test_missing_singleton_reads_default_shanghai(engine: Engine) -> None:
    response = client_for(engine, VIEWER).get("/api/v1/system-timezone")
    assert response.status_code == 200
    assert response.json()["timezone"] == "Asia/Shanghai"


def test_any_authenticated_user_can_read_but_only_admin_can_write(engine: Engine) -> None:

    assert client_for(engine, VIEWER).get("/api/v1/system-timezone").status_code == 200
    denied = client_for(engine, VIEWER).put("/api/v1/system-timezone", json={"timezone": "UTC"})
    assert denied.status_code == 403


def test_admin_can_change_it_and_it_is_audited(engine: Engine) -> None:
    client = client_for(engine, ADMIN)
    saved = client.put("/api/v1/system-timezone", json={"timezone": "America/New_York"})
    assert saved.status_code == 200
    assert saved.json()["timezone"] == "America/New_York"
    assert saved.json()["updated_by"] == "admin"

    again = client.get("/api/v1/system-timezone")
    assert again.json()["timezone"] == "America/New_York"

    with Session(engine) as session:
        assert session.scalar(select(AuditLog).where(AuditLog.action == "system_timezone.update"))


def test_invalid_timezone_name_returns_422(engine: Engine) -> None:
    response = client_for(engine, ADMIN).put(
        "/api/v1/system-timezone", json={"timezone": "Mars/Nope"}
    )
    assert response.status_code == 422
