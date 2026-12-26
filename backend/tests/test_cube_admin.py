from __future__ import annotations

from collections.abc import Iterator
from datetime import datetime, timezone
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import NullPool

from apps.api.deps import get_principal, get_session
from apps.api.main import create_app
from core.settings import get_settings
from db.models import CubeLog, QueryLog
from modules.cube_gateway import status as cube_status
from modules.governance.tokens import Principal

pytestmark = pytest.mark.integration


def principal(role: str, tenant: str) -> Principal:
    return Principal(
        actor_type="user", actor_id=role, role=role, tenant_id=tenant, display_name=role
    )


@pytest.fixture
def env(monkeypatch) -> Iterator[tuple]:
    monkeypatch.setenv("CUBE_URLS", "http://cube-a:4000,http://cube-b:4000")
    monkeypatch.setenv("CUBEJS_API_SECRET", "s" * 40)
    get_settings.cache_clear()
    engine = create_engine(get_settings().database_url, poolclass=NullPool)
    tenant, other = "ta_" + uuid4().hex[:8], "tb_" + uuid4().hex[:8]
    now = datetime.now(timezone.utc)
    with Session(engine) as s:
        for i in range(5):
            s.add(
                QueryLog(
                    request_id=f"r{i}",
                    actor_type="user",
                    tenant_id=tenant,
                    model_id="valuation",
                    instance="http://cube-a:4000",
                    kind="query",
                    status="ok" if i else "error",
                    duration_ms=100 * (i + 1),
                    occurred_at=now,
                )
            )
        s.add(QueryLog(request_id="x", actor_type="user", tenant_id=other, occurred_at=now))
        s.add(CubeLog(occurred_at=now, instance="i", level="info", message="m", tenant_id=tenant))
        s.add(CubeLog(occurred_at=now, instance="i", level="info", message="m", tenant_id=other))
        s.add(CubeLog(occurred_at=now, instance="i", level="warn", message="无租户"))
        s.commit()

    def client(p: Principal) -> TestClient:
        app = create_app()

        def dep():  # noqa: ANN202
            with Session(engine, expire_on_commit=False) as session:
                yield session
                session.commit()

        app.dependency_overrides[get_session] = dep
        app.dependency_overrides[get_principal] = lambda: p
        return TestClient(app, raise_server_exceptions=False)

    yield client, tenant, other
    get_settings.cache_clear()
    engine.dispose()


def test_非管理员_403(env) -> None:
    client, tenant, _ = env
    viewer = client(principal("viewer", tenant))
    for path in ("instances", "usage", "query-log", "engine-log"):
        assert viewer.get(f"/api/v1/admin/cube/{path}").status_code == 403
    assert viewer.post("/api/v1/admin/cube/inspect", json={}).status_code in (403, 422)


def test_日志只见本租户_翻页(env) -> None:
    client, tenant, _ = env
    admin = client(principal("admin", tenant))
    first = admin.get("/api/v1/admin/cube/query-log?limit=3").json()
    assert len(first["items"]) == 3 and first["next_before_id"]
    rest = admin.get(f"/api/v1/admin/cube/query-log?limit=3&before_id={first['next_before_id']}")
    assert len(rest.json()["items"]) == 2 and rest.json()["next_before_id"] is None
    errors = admin.get("/api/v1/admin/cube/query-log?status=error").json()["items"]
    assert len(errors) == 1
    engine = admin.get("/api/v1/admin/cube/engine-log").json()["items"]
    assert [e["message"] for e in engine] == ["m"]


def test_使用统计(env) -> None:
    client, tenant, _ = env
    usage = client(principal("admin", tenant)).get("/api/v1/admin/cube/usage?days=7").json()
    assert sum(d["calls"] for d in usage["daily"]) == 5
    [model] = usage["models"]
    assert (model["model_id"], model["calls"], model["errors"], model["p50_ms"]) == (
        "valuation",
        5,
        1,
        300,
    )
    assert client(principal("admin", tenant)).get(
        "/api/v1/admin/cube/usage?days=3"
    ).status_code in (400, 422)


def test_实例探测与统计(env, monkeypatch) -> None:
    client, tenant, _ = env

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200 if request.url.host == "cube-a" else 503)

    real = cube_status.CubeClient
    monkeypatch.setattr(
        cube_status,
        "CubeClient",
        lambda urls, secret, timeout: real(
            urls, secret, timeout=timeout, transport=httpx.MockTransport(handler)
        ),
    )
    out = client(principal("admin", tenant)).get("/api/v1/admin/cube/instances").json()
    a, b = out
    assert (a["instance"], a["ready"], a["calls_24h"], a["errors_24h"]) == (
        "http://cube-a:4000",
        True,
        5,
        1,
    )
    assert (b["ready"], b["latency_ms"], b["calls_24h"]) == (False, None, 0)


def test_检查台_钉不在配置里的实例被拒(env) -> None:
    client, tenant, _ = env
    body = {
        "request": {
            "model_id": "valuation",
            "view": "report",
            "query": {"measures": ["report.revenue"], "limit": 1},
        },
        "instance": "http://169.254.169.254:80",
    }
    res = client(principal("admin", tenant)).post("/api/v1/admin/cube/inspect", json=body)
    assert res.status_code in (400, 422)
    assert "在线的查询实例" in res.text


def test_非管理员_inspect_是_403(env) -> None:
    client, tenant, _ = env
    body = {"request": {"model_id": "v", "view": "r", "query": {"measures": ["r.a"], "limit": 1}}}
    res = client(principal("viewer", tenant)).post("/api/v1/admin/cube/inspect", json=body)
    assert res.status_code == 403


def test_inspect_钉实例_compile_only_不取数(env, monkeypatch) -> None:
    from contracts.query import CompiledQuery
    from modules.cube_gateway import execution

    client, tenant, _ = env
    calls = []

    def fake_inspect(service, session, request, *, pin=None):
        calls.append(("inspect", pin))
        return CompiledQuery(sql="SELECT 1", params=[]), {"measures": ["r.a"]}, pin

    monkeypatch.setattr(execution, "inspect", fake_inspect)
    monkeypatch.setattr(execution, "run", lambda *a, **k: calls.append(("run",)))
    body = {
        "request": {"model_id": "v", "view": "r", "query": {"measures": ["r.a"], "limit": 1}},
        "instance": "http://cube-b:4000",
        "compile_only": True,
    }
    res = client(principal("admin", tenant)).post("/api/v1/admin/cube/inspect", json=body)
    assert res.status_code == 200, res.text
    out = res.json()
    assert (out["sql"], out["instance"], out["result"]) == ("SELECT 1", "http://cube-b:4000", None)
    assert calls == [("inspect", "http://cube-b:4000")]
