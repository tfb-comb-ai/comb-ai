from __future__ import annotations

from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, delete, select
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import NullPool

from apps.api.deps import get_principal, get_session
from apps.api.main import create_app
from core.settings import get_settings
from db.models import AuditLog, CubeNode, SystemSemanticServer
from modules.governance.tokens import Principal

ADMIN = Principal(actor_type="user", actor_id="admin", role="admin", display_name="管理员")
VIEWER = Principal(actor_type="user", actor_id="viewer", role="viewer", display_name="查看者")
SECRET = "semantic-server-secret-at-least-32-bytes"
BASE = "/api/v1/admin/semantic-server"
pytestmark = pytest.mark.integration


def _clear(engine: Engine) -> None:
    with Session(engine) as s:
        s.execute(delete(SystemSemanticServer))
        s.execute(delete(CubeNode).where(CubeNode.id == "local"))
        s.execute(delete(AuditLog).where(AuditLog.action.like("semantic_server.%")))
        s.commit()


@pytest.fixture
def engine(monkeypatch: pytest.MonkeyPatch) -> Iterator[Engine]:
    monkeypatch.setenv("CUBEJS_API_SECRET", SECRET)
    get_settings.cache_clear()
    eng = create_engine(get_settings().database_url, poolclass=NullPool)
    _clear(eng)
    yield eng
    _clear(eng)
    eng.dispose()
    get_settings.cache_clear()


def client_for(engine: Engine, principal: Principal | None) -> TestClient:
    app = create_app()

    def dep():  # noqa: ANN202
        with Session(engine, expire_on_commit=False) as session:
            yield session
            session.commit()

    app.dependency_overrides[get_session] = dep
    if principal is not None:
        app.dependency_overrides[get_principal] = lambda: principal
    return TestClient(app, raise_server_exceptions=False)


def test_非管理员一律拒绝(engine: Engine) -> None:
    viewer = client_for(engine, VIEWER)
    assert viewer.get(f"{BASE}/settings").status_code == 403
    assert (
        viewer.put(f"{BASE}/settings", json={"values": {}, "expected_revision": 0}).status_code
        == 403
    )
    assert viewer.post(f"{BASE}/restart", json={"services": ["cube"]}).status_code == 403
    assert viewer.get(f"{BASE}/status").status_code == 403


def test_保存_读回_冲突_审计(engine: Engine) -> None:
    admin = client_for(engine, ADMIN)
    first = admin.get(f"{BASE}/settings").json()
    assert first["revision"] == 0 and first["values"] == {}
    assert any(p["key"] == "CUBEJS_CONCURRENCY" for p in first["catalog"])
    body = {"values": {"cube": {"CUBEJS_CONCURRENCY": "6"}}, "expected_revision": 0}
    saved = admin.put(f"{BASE}/settings", json=body)
    assert saved.status_code == 200, saved.text
    assert saved.json()["revision"] == 1
    assert admin.get(f"{BASE}/settings").json()["values"] == {"cube": {"CUBEJS_CONCURRENCY": "6"}}
    assert admin.put(f"{BASE}/settings", json=body).status_code == 409
    bad = {"values": {"cube": {"CUBEJS_API_SECRET": "x" * 40}}, "expected_revision": 1}

    assert admin.put(f"{BASE}/settings", json=bad).status_code == 400
    with Session(engine) as s:
        actions = set(s.scalars(select(AuditLog.action).where(AuditLog.actor_id == "admin")))
    assert "semantic_server.update" in actions


def test_重启递增并记审计(engine: Engine) -> None:
    admin = client_for(engine, ADMIN)

    services = {s: {} for s in ("cube", "cube-refresh-worker", "cubestore")}
    report = client_for(engine, None).post(
        "/api/v1/internal/cube/runtime-status",
        json={"services": services},
        headers={"X-Cube-Model-Secret": SECRET},
    )
    assert report.status_code == 204, report.text
    assert admin.post(f"{BASE}/restart", json={"services": ["cube"]}).json() == {
        "generations": {"cube": 1}
    }
    again = admin.post(f"{BASE}/restart", json={"services": ["cube", "cubestore"]})
    assert again.json() == {"generations": {"cube": 2, "cubestore": 1}}
    assert admin.post(f"{BASE}/restart", json={"services": ["cube-agent"]}).status_code == 422
    with Session(engine) as s:
        assert s.scalar(
            select(AuditLog.id).where(AuditLog.action == "semantic_server.restart").limit(1)
        )


def test_配置代理_要内部密钥_回报后在线(engine: Engine, monkeypatch: pytest.MonkeyPatch) -> None:

    monkeypatch.setattr("modules.cube_gateway.status.all_ready", lambda urls, secret: True)
    agent = client_for(engine, None)
    url = "/api/v1/internal/cube/runtime-config"
    assert agent.get(url).status_code == 401
    assert agent.get(url, headers={"X-Cube-Model-Secret": "wrong" * 10}).status_code == 401
    config = agent.get(url, headers={"X-Cube-Model-Secret": SECRET})
    assert config.status_code == 200, config.text
    services = config.json()["services"]
    assert set(services) == {"cube", "cube-refresh-worker", "cubestore"}
    report = {
        "services": {
            "cube": {"generation": 0, "env_hash": services["cube"]["env_hash"]},
        }
    }
    status_url = "/api/v1/internal/cube/runtime-status"
    assert agent.post(status_url, json=report).status_code == 401
    posted = agent.post(status_url, json=report, headers={"X-Cube-Model-Secret": SECRET})
    assert posted.status_code == 204, posted.text
    status = client_for(engine, ADMIN).get(f"{BASE}/status").json()["services"]
    by_name = {s["service"]: s for s in status}
    assert by_name["cube"]["online"] and not by_name["cube"]["pending_restart"]
    assert by_name["cube-agent"]["online"]
    assert not by_name["cubestore"]["online"]
    monkeypatch.setattr("modules.cube_gateway.status.all_ready", lambda urls, secret: False)
    status = client_for(engine, ADMIN).get(f"{BASE}/status").json()["services"]
    assert not {s["service"]: s for s in status}["cube"]["online"]
