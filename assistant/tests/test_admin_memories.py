from __future__ import annotations

import pytest
from sqlalchemy import select

from shuzi_assistant.models import AdminAccessLogRow, ConfigAuditRow
from tests.support.scripted_model import Script
from tests.support.servers import serve
from tests.support.stub_mcp import make_app
from tests.test_chat import build_app, run_db

pytestmark = pytest.mark.integration
ADMIN = "/api/v1/assistant/admin/memories"
MINE = "/api/v1/assistant/memories"
NOTE = {"title": "销售口径", "description": "讲销售口径", "body": "销售额含税"}


def auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def client(clean_database):
    with serve(make_app([])) as url, build_app(Script(("text", "x")), url) as app_client:
        yield app_client


def access_rows():
    async def go(s):
        return list(await s.scalars(select(AdminAccessLogRow)))

    return run_db(go)


def test_admin_lists_members_without_bodies_and_reading_one_is_logged(client):
    client.post(MINE, json=NOTE, headers=auth("tok-ok"))
    client.put(f"{MINE}/general", json={"body": "叫我老师"}, headers=auth("tok-ok"))
    listed = client.get(ADMIN, headers=auth("tok-admin"))
    assert listed.status_code == 200, listed.text
    [member] = listed.json()
    assert member["owner_id"] == "u1" and member["work_count"] == 1
    assert member["general_version"] == 1
    assert "销售额含税" not in listed.text and "叫我老师" not in listed.text
    assert access_rows() == [], "列表不写访问记录"
    opened = client.get(f"{ADMIN}/u1", headers=auth("tok-admin")).json()
    assert opened["work"][0]["body"] == "销售额含税" and opened["general"]["body"] == "叫我老师"
    [row] = access_rows()
    assert (row.action, row.owner_id, row.admin_id, row.session_id) == (
        "memory_view",
        "u1",
        "admin1",
        None,
    )
    log = client.get("/api/v1/assistant/admin/access-log", headers=auth("tok-admin")).json()
    assert log[0]["action"] == "memory_view" and log[0]["session_id"] is None


def test_admin_edit_is_marked_in_history_and_notifies_the_member_once(client):
    note = client.post(MINE, json=NOTE, headers=auth("tok-ok")).json()
    assert client.get(MINE, headers=auth("tok-ok")).json()["notice"] is None
    edited = client.put(
        f"{ADMIN}/u1/{note['id']}", json={**NOTE, "body": "销售额不含税"}, headers=auth("tok-admin")
    )
    assert edited.status_code == 200, edited.text
    assert edited.json()["source"] == {
        **edited.json()["source"],
        "via": "admin",
        "actor_id": "admin1",
    }
    general = client.put(
        f"{ADMIN}/u1/general", json={"body": "回答简短"}, headers=auth("tok-admin")
    )
    assert general.status_code == 200 and general.json()["body"] == "回答简短"
    mine = client.get(MINE, headers=auth("tok-ok")).json()
    assert mine["notice"]["admin_id"] == "admin1"
    versions = client.get(f"{MINE}/{note['id']}/versions", headers=auth("tok-ok")).json()
    assert versions[0]["source"]["via"] == "admin" and versions[0]["created_by"] == "admin1"
    assert client.post(f"{MINE}/notice/dismiss", headers=auth("tok-ok")).status_code == 204
    assert client.get(MINE, headers=auth("tok-ok")).json()["notice"] is None

    async def audits(s):
        return [
            r.actor_id for r in await s.scalars(select(ConfigAuditRow)) if r.action == "memory.save"
        ]

    assert "admin1" in run_db(audits)


def test_admin_can_disable_and_delete_a_members_note(client):
    note = client.post(MINE, json=NOTE, headers=auth("tok-ok")).json()
    off = client.put(
        f"{ADMIN}/u1/{note['id']}/enabled", json={"enabled": False}, headers=auth("tok-admin")
    )
    assert off.status_code == 200 and off.json()["enabled"] is False
    assert client.delete(f"{ADMIN}/u1/{note['id']}", headers=auth("tok-admin")).status_code == 204
    assert client.get(MINE, headers=auth("tok-ok")).json()["work"] == []
    assert client.get(MINE, headers=auth("tok-ok")).json()["notice"]["admin_id"] == "admin1"


def test_non_admins_cannot_use_admin_memory_routes(client):
    note = client.post(MINE, json=NOTE, headers=auth("tok-ok")).json()
    for method, path, body in [
        ("get", "", None),
        ("get", "/u1", None),
        ("put", "/u1/general", {"body": "x"}),
        ("put", f"/u1/{note['id']}", NOTE),
        ("put", f"/u1/{note['id']}/enabled", {"enabled": False}),
        ("delete", f"/u1/{note['id']}", None),
    ]:
        response = getattr(client, method)(
            f"{ADMIN}{path}", **({"json": body} if body else {}), headers=auth("tok-other")
        )
        assert response.status_code == 403, path
