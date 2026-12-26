from __future__ import annotations

import uuid
from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from apps.api.main import create_app
from core.settings import get_settings
from db.models import SqlQueryHistory
from modules.governance.tokens import issue_token

pytestmark = pytest.mark.integration
TENANT = "default"


def _headers(actor: str) -> dict[str, str]:
    token = issue_token(actor_type="user", actor_id=actor, role="admin", tenant_id=TENANT)
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch) -> TestClient:
    monkeypatch.setenv("DEV_SKIP_AUTH", "false")
    get_settings.cache_clear()
    return TestClient(create_app())


def test_平台查询的历史记着来源_旧记录来源为空(client: TestClient) -> None:
    actor = f"sqlsrc_{uuid.uuid4().hex[:8]}"
    legacy_id = str(uuid.uuid4())
    engine = create_engine(get_settings().database_url)
    with Session(engine, info={"tenant_id": TENANT, "actor_id": "setup"}) as session:
        session.add(
            SqlQueryHistory(
                id=legacy_id,
                actor_type="user",
                actor_id=actor,
                sql="SELECT 0",
                status="success",
                executed_at=datetime(2026, 1, 1, tzinfo=timezone.utc),
            )
        )
        session.commit()

    run = client.post("/api/v1/sql", json={"sql": "SELECT 1"}, headers=_headers(actor))
    assert run.status_code == 200, run.text

    entries = client.get("/api/v1/sql/history", headers=_headers(actor)).json()
    by_sql = {e["sql"]: e for e in entries}
    assert by_sql["SELECT 1"]["source_kind"] == "platform"
    assert by_sql["SELECT 1"]["connection_id"] is None
    assert by_sql["SELECT 0"]["source_kind"] is None
    assert by_sql["SELECT 0"]["connection_id"] is None

    with Session(engine, info={"tenant_id": TENANT, "actor_id": "setup"}) as session:
        session.query(SqlQueryHistory).filter(SqlQueryHistory.actor_id == actor).delete()
        session.commit()


def test_连接查询选了库时裸表补成那个库(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:

    from types import SimpleNamespace

    from apps.api.routers import sql as router
    from contracts.errors import InvalidRequestError

    actor = f"sqlsrc_{uuid.uuid4().hex[:8]}"
    sent: list[str] = []

    def resolve(session, sources, **kwargs):
        sent.extend(item.sql for item in sources)
        raise InvalidRequestError("测试到此为止")

    monkeypatch.setattr(router, "require_resource", lambda *args, **kwargs: None)
    monkeypatch.setattr(
        router.repository, "get_connection", lambda session, cid: SimpleNamespace(kind="hive")
    )
    monkeypatch.setattr(router.external, "resolve", resolve)
    run = client.post(
        "/api/v1/sql",
        json={"sql": "SELECT * FROM leases", "connection_id": "hive", "schema_name": "archive"},
        headers=_headers(actor),
    )
    assert run.status_code == 400, run.text
    assert sent == ["SELECT * FROM `archive`.leases"]

    engine = create_engine(get_settings().database_url)
    with Session(engine, info={"tenant_id": TENANT, "actor_id": "setup"}) as session:
        history = session.query(SqlQueryHistory).filter(SqlQueryHistory.actor_id == actor)
        assert [h.sql for h in history] == ["SELECT * FROM leases"]
        history.delete()
        session.commit()


def test_总行数接口_平台本地数_数仓发COUNT且不记历史(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:

    from types import SimpleNamespace

    import pyarrow as pa

    from apps.api.routers import sql as router
    from modules.data_platform.external_sql import ExternalTable

    actor = f"sqlsrc_{uuid.uuid4().hex[:8]}"
    platform = client.post(
        "/api/v1/sql/count",
        json={"sql": "SELECT 1 AS x UNION ALL SELECT 2 UNION ALL SELECT 3"},
        headers=_headers(actor),
    )
    assert platform.status_code == 200, platform.text
    assert platform.json() == {"total": 3}

    sent: list[str] = []

    def resolve(session, sources, **kwargs):
        sent.extend(item.sql for item in sources)
        return [ExternalTable("__sql_count__", "hive", pa.table({"c": [12345]}), 1)]

    monkeypatch.setattr(router, "require_resource", lambda *args, **kwargs: None)
    monkeypatch.setattr(
        router.repository, "get_connection", lambda session, cid: SimpleNamespace(kind="hive")
    )
    monkeypatch.setattr(router.external, "resolve", resolve)
    warehouse = client.post(
        "/api/v1/sql/count",
        json={
            "sql": "WITH t AS (SELECT * FROM leases) SELECT * FROM t ORDER BY id",
            "connection_id": "hive",
            "schema_name": "archive",
        },
        headers=_headers(actor),
    )
    assert warehouse.status_code == 200, warehouse.text
    assert warehouse.json() == {"total": 12345}
    [count_sql] = sent
    assert count_sql.startswith("WITH t AS (SELECT * FROM `archive`.leases)")
    assert "COUNT(*)" in count_sql and "ORDER BY" not in count_sql

    engine = create_engine(get_settings().database_url)
    with Session(engine, info={"tenant_id": TENANT, "actor_id": "setup"}) as session:
        assert session.query(SqlQueryHistory).filter(SqlQueryHistory.actor_id == actor).count() == 0
