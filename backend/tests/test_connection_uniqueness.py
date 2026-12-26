from __future__ import annotations

import uuid
from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient

from apps.api.main import create_app

pytestmark = pytest.mark.integration


@pytest.fixture
def client() -> Iterator[TestClient]:
    from modules.governance.tokens import issue_token

    with TestClient(create_app()) as c:
        c.headers["Authorization"] = (
            f"Bearer {issue_token(actor_type='user', actor_id='tester', role='admin')}"
        )
        yield c


def _spec(cid: str, name: str) -> dict:
    return {
        "id": cid,
        "name": name,
        "description": "",
        "kind": "postgresql",
        "dsn": "postgresql+psycopg://u:p@127.0.0.1:5432/db",
        "default_schema": "public",
        "read_only": True,
        "enabled": True,
    }


def _drop(client: TestClient, connection_id: str) -> None:

    dropped = client.delete(
        f"/api/v1/connections/{connection_id}",
        params={"recycle": "false", "confirmation": "确认删除"},
    )
    assert dropped.status_code == 204, dropped.text


def test_creating_with_a_taken_code_is_refused(client: TestClient) -> None:
    client.put("/api/v1/connections/uniq_probe", json=_spec("uniq_probe", "原来的"))
    try:
        again = client.put(
            "/api/v1/connections/uniq_probe?create=true", json=_spec("uniq_probe", "新来的")
        )
        assert again.status_code == 409

        current = client.get("/api/v1/connections").json()
        row = next(r for r in current if r["spec"]["id"] == "uniq_probe")
        assert row["spec"]["name"] == "原来的"
    finally:
        _drop(client, "uniq_probe")


def test_editing_an_existing_one_still_works(client: TestClient) -> None:

    client.put("/api/v1/connections/uniq_probe2", json=_spec("uniq_probe2", "原名"))
    try:
        again = client.put("/api/v1/connections/uniq_probe2", json=_spec("uniq_probe2", "改过"))
        assert again.status_code == 200
        assert again.json()["name"] == "改过"
    finally:
        _drop(client, "uniq_probe2")


def test_same_code_in_two_spaces_both_create(client: TestClient) -> None:

    from sqlalchemy import create_engine, text
    from sqlalchemy.orm import Session

    from core.settings import get_settings
    from modules.codebase import instances

    code = "iso_" + uuid.uuid4().hex[:8]
    spaces = [str(uuid.uuid4()), str(uuid.uuid4())]
    engine = create_engine(get_settings().database_url)
    with engine.begin() as conn:
        for sid in spaces:
            conn.execute(
                text(
                    "INSERT INTO workspace (id, tenant_id, name, kind, owner_id) "
                    "VALUES (:id, 'default', :id, 'team', 'someone')"
                ),
                {"id": sid},
            )
    ids: list[str] = []
    try:
        for sid, name in zip(spaces, ("甲", "乙"), strict=True):
            body = _spec(code, name) | {"space_id": sid}
            made = client.put(f"/api/v1/connections/{code}?create=true", json=body)
            assert made.status_code == 200, made.text
            assert made.json()["code"] == code
            ids.append(made.json()["id"])
        assert ids[0] == code and ids[1].startswith(code + "__") and ids[1] != code
        again = client.put(
            f"/api/v1/connections/{code}?create=true",
            json=_spec(code, "丙") | {"space_id": spaces[1]},
        )
        assert again.status_code == 409
        names = {
            r["spec"]["id"]: r["spec"]["name"] for r in client.get("/api/v1/connections").json()
        }
        assert names.get(ids[0]) == "甲" and names.get(ids[1]) == "乙"
        with Session(engine) as session:
            for sid, cid in zip(spaces, ids, strict=True):
                to_id, to_name = instances.connections(session, "default", sid, {})
                assert to_id(code) == cid and to_name(cid) == code
    finally:
        for cid in ids:
            _drop(client, cid)
        with engine.begin() as conn:
            for sid in spaces:
                conn.execute(text("DELETE FROM workspace WHERE id = :id"), {"id": sid})
        engine.dispose()


def test_space_cannot_shadow_a_platform_connection(client: TestClient) -> None:

    from sqlalchemy import create_engine, text
    from sqlalchemy.orm import Session

    from core.settings import get_settings
    from modules.codebase import instances

    code = "shadow_" + uuid.uuid4().hex[:8]
    sid = str(uuid.uuid4())
    engine = create_engine(get_settings().database_url)
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO workspace (id, tenant_id, name, kind, owner_id) "
                "VALUES (:id, 'default', :id, 'team', 'someone')"
            ),
            {"id": sid},
        )
    ids: list[str] = []
    try:
        made = client.put(
            f"/api/v1/connections/{code}?create=true", json=_spec(code, "空间") | {"space_id": sid}
        )
        assert made.status_code == 200, made.text
        ids.append(made.json()["id"])
        plat = client.put(f"/api/v1/connections/{code}?create=true", json=_spec(code, "平台"))
        assert plat.status_code == 200, plat.text
        ids.append(plat.json()["id"])
        with engine.begin() as conn:
            conn.execute(
                text("UPDATE data_connection SET deleted_at = now() WHERE id = :id"), {"id": ids[0]}
            )
        with Session(engine) as session:
            to_id, _ = instances.connections(session, "default", sid, {})
            assert to_id(code) == ids[1]
        with engine.begin() as conn:
            conn.execute(text("DELETE FROM data_connection WHERE id = :id"), {"id": ids.pop(0)})

        again = client.put(
            f"/api/v1/connections/{code}?create=true",
            json=_spec(code, "又一条") | {"space_id": sid},
        )
        assert again.status_code == 409, again.text
        with Session(engine) as session:
            to_id, _ = instances.connections(session, "default", sid, {})
            assert to_id(code) == ids[0]
    finally:
        for cid in ids:
            _drop(client, cid)
        with engine.begin() as conn:
            conn.execute(text("DELETE FROM workspace WHERE id = :id"), {"id": sid})
        engine.dispose()


def test_concurrent_create_collision_is_a_conflict_not_500(client: TestClient) -> None:

    from sqlalchemy import create_engine
    from sqlalchemy.orm import Session

    from core.settings import get_settings
    from db.models import DataConnection
    from modules.data_platform import repository

    code = "race_" + uuid.uuid4().hex[:8]
    other = code + "__0a1b2c3d"
    engine = create_engine(get_settings().database_url)
    real = repository.save_connection

    def racing(session, spec):  # noqa: ANN001, ANN202
        with Session(engine) as rival, rival.begin():
            rival.add(
                DataConnection(
                    id=other,
                    code=code,
                    tenant_id="default",
                    name="抢先",
                    description="",
                    kind="postgresql",
                    dsn="postgresql://x/db",
                    read_only=True,
                    enabled=True,
                )
            )
        return real(session, spec)

    repository.save_connection = racing
    try:
        made = client.put(f"/api/v1/connections/{code}?create=true", json=_spec(code, "后到"))
        assert made.status_code == 409, made.text
    finally:
        repository.save_connection = real
        with Session(engine) as rival, rival.begin():
            for cid in (code, other):
                row = rival.get(DataConnection, cid)
                if row is not None:
                    rival.delete(row)
        engine.dispose()
