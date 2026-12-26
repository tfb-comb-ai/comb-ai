from __future__ import annotations

import pytest

from tests.support.scripted_model import Script
from tests.support.servers import serve
from tests.support.stub_mcp import make_app
from tests.test_chat import build_app

pytestmark = pytest.mark.integration
BASE = "/api/v1/assistant/memories"
NOTE = {"title": "销售口径", "description": "讲销售口径；问销售额时用", "body": "销售额含税"}
BINDING = {"space_id": "s1", "kind": "model", "code": "demo_sales"}


def auth(token: str = "tok-ok") -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def client(clean_database):
    with serve(make_app([])) as url, build_app(Script(("text", "x")), url) as app_client:
        yield app_client


def test_create_list_update_and_version_history(client):
    created = client.post(BASE, json={**NOTE, "bindings": [BINDING]}, headers=auth())
    assert created.status_code == 201, created.text
    note = created.json()
    assert note["version"] == 1 and note["bindings"] == [BINDING] and note["enabled"] is True
    assert note["source"]["via"] == "settings"
    changed = client.put(
        f"{BASE}/{note['id']}",
        json={**NOTE, "body": "销售额不含税", "note": "改口径"},
        headers=auth(),
    ).json()
    assert changed["version"] == 2 and changed["body"] == "销售额不含税"
    versions = client.get(f"{BASE}/{note['id']}/versions", headers=auth()).json()
    assert [v["version"] for v in versions] == [2, 1] and versions[0]["note"] == "改口径"
    back = client.post(f"{BASE}/{note['id']}/rollback", json={"version": 1}, headers=auth()).json()
    assert back["version"] == 3 and back["body"] == "销售额含税"
    assert back["source"] == {**back["source"], "via": "rollback", "from_version": 1}
    off = client.put(f"{BASE}/{note['id']}/enabled", json={"enabled": False}, headers=auth())
    assert off.json()["enabled"] is False
    listed = client.get(BASE, headers=auth()).json()
    assert [w["title"] for w in listed["work"]] == ["销售口径"] and listed["general"] is None
    assert listed["enabled"] is True
    assert client.delete(f"{BASE}/{note['id']}", headers=auth()).status_code == 204
    assert client.get(f"{BASE}/{note['id']}/versions", headers=auth()).status_code == 404


def test_old_personal_prompt_endpoint_reads_and_writes_the_general_note(client):
    saved = client.put(
        "/api/v1/assistant/config/prompts/user", json={"body": "以后都用万元"}, headers=auth()
    ).json()
    assert saved["version"] == 1 and saved["limit"] == 4000
    general = client.get(BASE, headers=auth()).json()["general"]
    assert general["body"] == "以后都用万元" and general["kind"] == "general"
    again = client.put(f"{BASE}/general", json={"body": "用万元，保留两位"}, headers=auth()).json()
    assert again["version"] == 2
    old = client.get("/api/v1/assistant/config/prompts/user", headers=auth()).json()
    assert old["body"] == "用万元，保留两位" and old["version"] == 2


def test_rejections_are_422_and_duplicate_titles_409(client):
    secret = client.post(BASE, json={**NOTE, "body": "key sk-" + "a1" * 12}, headers=auth())
    assert secret.status_code == 422 and "API 密钥" in secret.text and "sk-a1a1" not in secret.text
    assert client.post(BASE, json={**NOTE, "title": ""}, headers=auth()).status_code == 422
    assert client.post(BASE, json=NOTE, headers=auth()).status_code == 201
    assert client.post(BASE, json=NOTE, headers=auth()).status_code == 409
    long = client.put(f"{BASE}/general", json={"body": "字" * 4001}, headers=auth())
    assert long.status_code == 422


def test_memories_are_personal(client):
    note = client.post(BASE, json=NOTE, headers=auth()).json()
    for method, path, body in [
        ("put", f"/{note['id']}", NOTE),
        ("put", f"/{note['id']}/enabled", {"enabled": False}),
        ("get", f"/{note['id']}/versions", None),
        ("post", f"/{note['id']}/rollback", {"version": 1}),
        ("delete", f"/{note['id']}", None),
    ]:
        response = getattr(client, method)(
            f"{BASE}{path}", **({"json": body} if body else {}), headers=auth("tok-other")
        )
        assert response.status_code == 404, path
    assert client.get(BASE, headers=auth("tok-other")).json()["work"] == []
    assert client.get(BASE, headers=auth()).json()["work"][0]["body"] == "销售额含税"


def test_tenant_can_turn_memory_off_and_existing_notes_stay(client):
    client.post(BASE, json=NOTE, headers=auth())
    off = client.put(
        "/api/v1/assistant/config/settings",
        json={"memory_enabled": False},
        headers=auth("tok-admin"),
    )
    assert off.status_code == 200 and off.json()["memory_enabled"] is False
    listed = client.get(BASE, headers=auth()).json()
    assert listed["enabled"] is False and len(listed["work"]) == 1


def test_bindings_to_retired_or_missing_objects_are_flagged_with_the_viewers_token(clean_database):

    import json

    import httpx

    asked: list[tuple[str, str, list]] = []
    reply: dict[str, object] = {"status": 200}

    def platform(request: httpx.Request) -> httpx.Response | None:
        if not request.url.path.endswith("/code/objects/status"):
            return None
        objects = json.loads(request.content)["objects"]
        asked.append((request.url.path, request.headers.get("authorization", ""), objects))
        if reply["status"] != 200:
            return httpx.Response(int(reply["status"]), json=reply.get("body") or {})
        states = {"demo_sales": "retired", "old": "missing"}
        return httpx.Response(
            200, json=[{**o, "status": states.get(o["code"], "ok")} for o in objects]
        )

    bindings = [
        BINDING,
        {"space_id": "s1", "kind": "model", "code": "live"},
        {"space_id": "s2", "kind": "dataset", "code": "old"},
    ]
    with (
        serve(make_app([])) as url,
        build_app(Script(("text", "x")), url, platform_override=platform) as client,
    ):
        assert (
            client.post(BASE, json={**NOTE, "bindings": bindings}, headers=auth()).status_code
            == 201
        )
        [mine] = client.get(BASE, headers=auth()).json()["work"]
        assert mine["bindings"] == bindings
        assert mine["stale_bindings"] == [
            {**BINDING, "status": "retired"},
            {"space_id": "s2", "kind": "dataset", "code": "old", "status": "missing"},
        ]
        assert {p for p, _, _ in asked} == {
            "/api/v1/spaces/s1/code/objects/status",
            "/api/v1/spaces/s2/code/objects/status",
        }
        assert {a for _, a, _ in asked} == {"Bearer tok-ok"}
        asked.clear()
        [opened] = client.get(
            "/api/v1/assistant/admin/memories/u1", headers=auth("tok-admin")
        ).json()["work"]
        assert len(opened["stale_bindings"]) == 2
        assert {a for _, a, _ in asked} == {"Bearer tok-admin"}

        reply.update(status=404, body={"error": {"code": "NOT_FOUND", "message": "空间不存在"}})
        [mine] = client.get(BASE, headers=auth()).json()["work"]
        assert {b["status"] for b in mine["stale_bindings"]} == {"missing"}
        assert len(mine["stale_bindings"]) == 3

        for status, body in ((404, {"detail": "Not Found"}), (500, {})):
            reply.update(status=status, body=body)
            listed = client.get(BASE, headers=auth())
            assert listed.status_code == 200 and listed.json()["work"][0]["stale_bindings"] == []
