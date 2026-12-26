from __future__ import annotations

import json
from collections.abc import Iterator
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from contracts.connection import ConnectionCheck
from contracts.errors import InvalidRequestError
from contracts.user import UserTokenCreate
from core import mail
from core.settings import get_settings
from db.models import AppUser, CubeModelArtifact, MetricDomain, SemanticModel, SemanticModelRelease
from db.session import session_scope
from modules.governance import metric_search, signup, users
from modules.governance.tokens import Principal, issue_token
from modules.tasks import alerts

pytestmark = pytest.mark.integration

SECRET = "sql-port-secret-at-least-32-bytes-long-xxxxx"


def _admin() -> dict[str, str]:

    return {
        "Authorization": f"Bearer {issue_token(actor_type='user', actor_id='boss', role='admin')}"
    }


@pytest.fixture
def w(monkeypatch: pytest.MonkeyPatch) -> Iterator[SimpleNamespace]:
    from apps.api.main import create_app
    from apps.api.routers import connections

    monkeypatch.setenv("CUBEJS_API_SECRET", SECRET)
    get_settings.cache_clear()
    sent: list[dict] = []
    monkeypatch.setattr(mail, "send", lambda settings, **kw: sent.append(kw) or 1)
    monkeypatch.setattr(alerts, "email_status", lambda settings: (True, None))

    monkeypatch.setattr(
        connections.engine, "check", lambda *a, **kw: ConnectionCheck(ok=False, message="stub")
    )
    tag = uuid4().hex[:8]
    with session_scope() as s:
        people = {
            name: AppUser(
                code=f"{name[0]}{tag}",
                email=f"{name}{tag}@example.com",
                email_verified=True,
                role="viewer",
                enabled=True,
                self_signup=name == "signup",
            )
            for name in ("signup", "normal")
        }
        s.add_all(people.values())
        s.flush()
        ids = {name: u.id for name, u in people.items()}
    created: list[str] = []

    with TestClient(create_app(), raise_server_exceptions=False) as client:
        h = SimpleNamespace(client=client, tag=tag, ids=ids, sent=sent, channels=created)
        h.auth = {
            name: {
                "Authorization": f"Bearer {issue_token(actor_type='user', actor_id=uid, role='viewer')}"
            }
            for name, uid in ids.items()
        }
        h.space = {name: _personal(client, h.auth[name]) for name in ids}
        h.email = {name: f"{name}{tag}@example.com" for name in ids}
        yield h
    with session_scope() as s:
        i = list(ids.values())
        for cid in created:
            s.execute(text("DELETE FROM alert_channel WHERE id = :c"), {"c": cid})
        s.execute(text("DELETE FROM alert_channel WHERE created_by = ANY(:i)"), {"i": i})
        s.execute(text("DELETE FROM metric_domain WHERE name LIKE :t"), {"t": f"%{tag}%"})
        s.execute(text("DELETE FROM export_job WHERE requested_by = ANY(:i)"), {"i": i})
        s.execute(text("DELETE FROM user_token WHERE user_id = ANY(:i)"), {"i": i})
        s.execute(text("DELETE FROM workspace WHERE owner_id = ANY(:i)"), {"i": i})
        s.execute(text("DELETE FROM workspace_person WHERE user_id = ANY(:i)"), {"i": i})
        s.execute(text("DELETE FROM app_user WHERE id = ANY(:i)"), {"i": i})
    get_settings.cache_clear()


def _personal(client: TestClient, headers: dict[str, str]) -> str:
    spaces = client.get("/api/v1/spaces", headers=headers)
    assert spaces.status_code == 200, spaces.text
    return next(s["id"] for s in spaces.json() if s["kind"] == "personal")


def _reason(response) -> str:  # noqa: ANN001
    assert response.status_code in (403, 429), response.text
    return response.json()["error"]["params"]["reason"]


def _spec(space_id: str | None, tag: str) -> dict:
    return {
        "id": f"c{tag}",
        "name": "probe",
        "kind": "postgresql",
        "dsn": "postgresql://db.example.com/x",
        "space_id": space_id,
    }


def test_signup_cannot_create_edit_or_test_connections(w: SimpleNamespace) -> None:
    c = w.client
    mine = _spec(w.space["signup"], w.tag)
    assert _reason(c.post("/api/v1/connections/check", json=mine, headers=w.auth["signup"])) == (
        "signup_connections"
    )
    saved = c.put(f"/api/v1/connections/c{w.tag}?create=true", json=mine, headers=w.auth["signup"])
    assert _reason(saved) == "signup_connections"

    made = c.put(f"/api/v1/connections/c{w.tag}?create=true", json=mine, headers=_admin())
    assert made.status_code == 200, made.text
    cid = made.json()["id"]
    try:
        probe = c.post(f"/api/v1/connections/{cid}/check", headers=w.auth["signup"])
        assert _reason(probe) == "signup_connections"
        edit = c.put(f"/api/v1/connections/{cid}", json=mine, headers=w.auth["signup"])
        assert _reason(edit) == "signup_connections"
        assert c.get("/api/v1/connections", headers=w.auth["signup"]).status_code == 200

        assert c.post(f"/api/v1/connections/{cid}/check", headers=_admin()).status_code == 200
    finally:
        gone = c.delete(
            f"/api/v1/connections/{cid}",
            params={"recycle": "false", "confirmation": "确认删除"},
            headers=_admin(),
        )
        assert gone.status_code == 204, gone.text


def test_connections_unchanged_for_normal_accounts_and_admins(w: SimpleNamespace) -> None:
    c = w.client
    own = _spec(w.space["normal"], w.tag)
    assert (
        c.post("/api/v1/connections/check", json=own, headers=w.auth["normal"]).status_code == 200
    )
    platform = _spec(None, w.tag)
    assert c.post("/api/v1/connections/check", json=platform, headers=_admin()).status_code == 200


def _email_channel(recipients: list[str]) -> dict:
    return {"kind": "email", "name": "mail", "recipients": recipients}


def test_signup_email_channel_only_to_own_verified_email(w: SimpleNamespace) -> None:
    c = w.client
    url = f"/api/v1/spaces/{w.space['signup']}/tasks/channels"
    other = c.post(url, json=_email_channel(["victim@example.com"]), headers=w.auth["signup"])
    assert _reason(other) == "signup_recipients"
    both = _email_channel([w.email["signup"], "victim@example.com"])
    assert _reason(c.post(url, json=both, headers=w.auth["signup"])) == "signup_recipients"
    own = c.post(url, json=_email_channel([w.email["signup"]]), headers=w.auth["signup"])
    assert own.status_code == 201, own.text
    cid = own.json()["id"]
    changed = c.put(
        f"{url}/{cid}", json=_email_channel(["victim@example.com"]), headers=w.auth["signup"]
    )
    assert _reason(changed) == "signup_recipients"

    for _ in range(5):
        assert c.post(f"{url}/{cid}/test", headers=w.auth["signup"]).status_code == 200
    assert _reason(c.post(f"{url}/{cid}/test", headers=w.auth["signup"])) == "alert_test"


def test_email_channels_unchanged_for_normal_accounts(w: SimpleNamespace) -> None:
    c = w.client
    url = f"/api/v1/spaces/{w.space['normal']}/tasks/channels"
    made = c.post(url, json=_email_channel(["team@example.com"]), headers=w.auth["normal"])
    assert made.status_code == 201, made.text
    for _ in range(6):
        sent = c.post(f"{url}/{made.json()['id']}/test", headers=w.auth["normal"])
        assert sent.status_code == 200


def test_global_channels_hidden_and_unselectable_for_signup(w: SimpleNamespace) -> None:
    c = w.client
    made = c.post(
        "/api/v1/system/alert-channels",
        json=_email_channel(["ops@example.com"]) | {"name": f"g{w.tag}"},
        headers=_admin(),
    )
    assert made.status_code == 201, made.text
    gid = made.json()["id"]
    w.channels.append(gid)

    def listed(who: str) -> set[str]:
        got = c.get(f"/api/v1/spaces/{w.space[who]}/tasks/channels", headers=w.auth[who])
        assert got.status_code == 200, got.text
        return {item["id"] for item in got.json()["items"]}

    assert gid not in listed("signup")
    assert gid in listed("normal")
    with session_scope() as s:
        for who, allowed in (("signup", False), ("normal", True)):
            choose = {
                "tenant_id": "default",
                "space_id": w.space[who],
                "ids": [gid],
                "actor_id": w.ids[who],
            }
            if allowed:
                alerts.validate_choice(s, **choose)
            else:
                with pytest.raises(InvalidRequestError):
                    alerts.validate_choice(s, **choose)

        alerts.validate_choice(s, tenant_id="default", space_id=w.space["signup"], ids=[gid])


def test_platform_metric_domains_hidden_from_signup(w: SimpleNamespace) -> None:
    name = f"主题{w.tag}"
    with session_scope() as s:
        s.add(MetricDomain(tenant_id="default", name=name, space_id=None))

    def names(who: str) -> set[str]:
        got = w.client.get("/api/v1/metric-domains", headers=w.auth[who])
        assert got.status_code == 200, got.text
        return {d["name"] for d in got.json()}

    assert name not in names("signup")
    assert name in names("normal")
    with session_scope() as s:
        signup_p = Principal(actor_type="user", actor_id=w.ids["signup"], role="viewer")
        normal_p = Principal(actor_type="user", actor_id=w.ids["normal"], role="viewer")
        with pytest.raises(InvalidRequestError):
            metric_search.call(s, signup_p, {"subject": name}, space_id=None)
        metric_search.call(s, normal_p, {"subject": name}, space_id=None)


def test_whoami_carries_pending_reconsent(w: SimpleNamespace, monkeypatch) -> None:  # noqa: ANN001
    monkeypatch.setattr(signup, "reconsent_required", lambda s, uid: uid == w.ids["signup"])
    me = w.client.get("/api/v1/auth/me", headers=w.auth["signup"])
    assert me.status_code == 200 and me.json()["legal_reconsent"] is True
    assert (
        w.client.get("/api/v1/auth/me", headers=w.auth["normal"]).json()["legal_reconsent"] is False
    )


MEASURE = {"name": "m", "type": "count"}


@pytest.fixture
def platform_model(w: SimpleNamespace) -> Iterator[str]:

    mid, rel, art = f"pm_{w.tag}", f"rel{w.tag}", f"art{w.tag}"
    with session_scope() as s:
        s.add(SemanticModel(id=mid, space_id=None, draft={"name": "p"}, revision=1))
        s.flush()
        s.add(
            CubeModelArtifact(
                id=art,
                model_key="k" * 64,
                semantic_revision="r",
                source_id="s",
                version_id="v",
                definition={},
                model={
                    "cubes": [{"name": "c", "sql_table": "t", "measures": [MEASURE]}],
                    "views": [{"name": "v", "cubes": [{"join_path": "c", "includes": ["m"]}]}],
                },
            )
        )
        s.flush()
        s.add(
            SemanticModelRelease(
                id=rel, model_id=mid, artifact_id=art, semantic_revision="r", cube_metadata={}
            )
        )
        s.flush()
        s.get(SemanticModel, mid).published_release_id = rel
    try:
        yield mid
    finally:
        with session_scope() as s:
            s.execute(
                text("UPDATE semantic_model SET published_release_id = NULL WHERE id = :m"),
                {"m": mid},
            )
            s.execute(text("DELETE FROM semantic_model_release WHERE id = :r"), {"r": rel})
            s.execute(text("DELETE FROM cube_model_artifact WHERE id = :a"), {"a": art})
            s.execute(text("DELETE FROM semantic_model WHERE id = :m"), {"m": mid})


def _code(name: str, response) -> str:  # noqa: ANN001

    if name != "mcp":
        return str(response.status_code)
    assert response.status_code == 200, response.text
    body = response.json()
    if "error" in body:
        return str(body["error"].get("code"))
    if not body["result"].get("isError"):
        return "ok"
    for block in body["result"]["content"]:
        try:
            return json.loads(block["text"])["error"]["code"]
        except (ValueError, KeyError, TypeError):
            continue
    return "error"


def test_platform_model_refused_through_real_entries(w: SimpleNamespace, platform_model: str):
    c, mid = w.client, platform_model
    query = {"model_id": mid, "view": "v", "query": {"measures": ["v.m"]}}

    def entries(who: str) -> dict[str, object]:
        h = w.auth[who]
        with session_scope() as s:
            token, _ = users.create_token(s, s.get(AppUser, w.ids[who]), UserTokenCreate(name="bi"))
        mcp = c.post(
            "/api/v1/mcp",
            json={
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/call",
                "params": {"name": "cube_get_metadata", "arguments": {"model_id": mid}},
            },
            headers=h,
        )
        return {
            "schema": c.get("/api/v1/schema", params={"model_id": mid}, headers=h),
            "query": c.post("/api/v1/query", json=query, headers=h),
            "export": c.post("/api/v1/query/export", json={"query": query}, headers=h),
            "pg": c.post(
                "/api/v1/internal/cube/sql-auth",
                json={"user": mid, "password": token},
                headers={"X-Cube-Model-Secret": SECRET},
            ),
            "mcp": mcp,
        }

    refused = {name: _code(name, r) for name, r in entries("signup").items()}
    passed = {name: _code(name, r) for name, r in entries("normal").items()}
    for name, code in refused.items():
        assert code in ("403", "FORBIDDEN", "NOT_FOUND"), (name, code)

        assert passed[name] != code, (name, passed[name])
    listed = c.get("/api/v1/semantic-models/published", headers=w.auth["signup"])
    assert listed.status_code == 200, listed.text
    assert mid not in {m["id"] for m in listed.json()}
