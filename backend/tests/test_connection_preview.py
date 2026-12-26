from __future__ import annotations

import uuid
from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient

pytestmark = pytest.mark.integration


@pytest.fixture
def probe() -> Iterator[tuple[TestClient, str, str]]:
    from sqlalchemy import create_engine, text

    from apps.api.main import create_app
    from core.settings import get_settings
    from modules.governance.tokens import issue_token

    database = get_settings().database_url
    table = "preview_probe_" + uuid.uuid4().hex[:10]

    engine = create_engine(database, isolation_level="AUTOCOMMIT")
    with engine.connect() as conn:
        conn.execute(text(f'CREATE TABLE "{table}" (id int, name text)'))
        conn.execute(text(f"INSERT INTO \"{table}\" VALUES (1,'a'),(2,'b'),(3,'c')"))
    cid = "preview_conn_" + uuid.uuid4().hex[:8]
    with TestClient(create_app()) as client:
        client.headers["Authorization"] = (
            f"Bearer {issue_token(actor_type='user', actor_id='tester', role='admin')}"
        )
        client.put(
            f"/api/v1/connections/{cid}",
            json={
                "id": cid,
                "name": "预览探针",
                "description": "",
                "kind": "postgresql",
                "dsn": database,
                "default_schema": "public",
                "read_only": True,
                "enabled": True,
            },
        )
        try:
            yield client, cid, table
        finally:
            client.delete(f"/api/v1/connections/{cid}")
    with engine.connect() as conn:
        conn.execute(text(f'DROP TABLE "{table}"'))
    engine.dispose()


def test_truncation_is_measured_not_guessed(probe) -> None:
    client, cid, table = probe
    body = client.post(
        f"/api/v1/connections/{cid}/preview", json={"table": table, "limit": 2}
    ).json()
    assert len(body["rows"]) == 2
    assert body["truncated"] is True

    assert "LIMIT 2" in body["sql"] and "LIMIT 3" not in body["sql"]

    whole = client.post(
        f"/api/v1/connections/{cid}/preview", json={"table": table, "limit": 9999}
    ).json()
    assert len(whole["rows"]) == 3
    assert whole["truncated"] is False

    assert "LIMIT 200" in whole["sql"]


def test_filter_and_sort_are_compiled_not_ignored(probe) -> None:
    client, cid, table = probe
    body = client.post(
        f"/api/v1/connections/{cid}/preview",
        json={
            "table": table,
            "filters": [{"column": "id", "operator": "gte", "values": ["2"]}],
            "order_by": [{"column": "id", "direction": "desc"}],
        },
    ).json()
    assert [row["name"] for row in body["rows"]] == ["c", "b"]
    assert "WHERE" in body["sql"] and "DESC" in body["sql"]
