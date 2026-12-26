from __future__ import annotations

from collections.abc import Iterator
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from contracts.license import LicenseStatus
from core import edition
from db.models import AppUser, McpCallLog, SemanticModel
from db.session import session_scope
from db.space_models import Space, SpaceMember
from modules.cube_gateway import cluster
from modules.governance.tokens import issue_token

pytestmark = pytest.mark.integration


def _bearer(uid: str, role: str = "viewer") -> dict[str, str]:
    return {"Authorization": f"Bearer {issue_token(actor_type='user', actor_id=uid, role=role)}"}


@pytest.fixture
def w() -> Iterator[SimpleNamespace]:
    from apps.api.main import create_app

    tag = uuid4().hex[:8]
    with session_scope() as s:
        people = {
            name: AppUser(
                code=f"{name}{tag}",
                email=f"{name}{tag}@example.com",
                display_name=f"{name}-{tag}",
                email_verified=True,
                role="viewer",
                enabled=True,
                self_signup=name.startswith("signup"),
            )
            for name in ("signup", "signup2", "normal", "insider")
        }
        s.add_all(people.values())
        s.flush()
        ids = {name: u.id for name, u in people.items()}

        team = Space(
            id=str(uuid4()),
            tenant_id="default",
            name=f"t{tag}",
            kind="team",
            owner_id=ids["insider"],
        )
        s.add(team)
        s.flush()
        s.add(SpaceMember(space_id=team.id, user_id=ids["signup2"], actions=[]))
        model = f"m{tag}"
        s.add(
            SemanticModel(id=model, space_id=team.id, draft={"name": f"secret-{tag}"}, revision=1)
        )
        s.add(SemanticModel(id=f"p{tag}", space_id=None, draft={"name": f"p-{tag}"}, revision=1))
    with TestClient(create_app(), raise_server_exceptions=False) as client:
        auth = {name: _bearer(uid) for name, uid in ids.items()}
        auth["admin"] = _bearer("boss", "admin")
        yield SimpleNamespace(client=client, tag=tag, ids=ids, auth=auth, team=team.id, model=model)
    with session_scope() as s:
        i = list(ids.values())
        s.execute(text("DELETE FROM mcp_call_log WHERE actor_id = ANY(:i)"), {"i": i})
        s.execute(
            text("DELETE FROM semantic_model WHERE id IN (:m, :p)"), {"m": model, "p": f"p{tag}"}
        )
        s.execute(text("DELETE FROM workspace WHERE owner_id = ANY(:i)"), {"i": i})
        s.execute(text("DELETE FROM workspace_person WHERE user_id = ANY(:i)"), {"i": i})
        s.execute(text("DELETE FROM app_user WHERE id = ANY(:i)"), {"i": i})


def _lookup(w: SimpleNamespace, who: str, *names: str) -> dict[str, dict]:
    ids = [w.ids[n] for n in names]
    r = w.client.post("/api/v1/users/lookup", json={"ids": ids}, headers=w.auth[who])
    assert r.status_code == 200, r.text
    return {n: item for n, item in zip(names, r.json(), strict=True)}


def test_lookup_signup_sees_only_self_and_space_mates(w: SimpleNamespace) -> None:
    got = _lookup(w, "signup", "signup", "insider", "normal")
    assert got["signup"]["display_name"] == f"signup-{w.tag}"
    assert got["insider"]["kind"] == "unknown" and not got["insider"]["display_name"]
    assert got["normal"]["kind"] == "unknown"

    mates = _lookup(w, "signup2", "insider", "normal")
    assert mates["insider"]["display_name"] == f"insider-{w.tag}"
    assert mates["normal"]["kind"] == "unknown"

    plain = _lookup(w, "normal", "insider", "signup")
    assert plain["insider"]["display_name"] == f"insider-{w.tag}"
    assert plain["signup"]["display_name"] == f"signup-{w.tag}"


def test_lookup_signup_sees_members_of_own_space(w: SimpleNamespace) -> None:

    with session_scope() as s:
        own = Space(
            id=str(uuid4()),
            tenant_id="default",
            name=f"o{w.tag}",
            kind="team",
            owner_id=w.ids["signup"],
        )
        s.add(own)
        s.flush()
        s.add(SpaceMember(space_id=own.id, user_id=w.ids["normal"], actions=[]))
    got = _lookup(w, "signup", "normal", "insider")
    assert got["normal"]["display_name"] == f"normal-{w.tag}"
    assert got["insider"]["kind"] == "unknown"


def _log(w: SimpleNamespace, who: str) -> None:
    with session_scope() as s:
        s.add(
            McpCallLog(
                request_id=str(uuid4()),
                tenant_id="default",
                actor_type="user",
                actor_id=w.ids[who],
                via="login",
                tool="cube_query",
                model_id=w.model,
                space_id=None,
                status="error",
                duration_ms=1,
                args_summary={},
            )
        )


def _model_names(w: SimpleNamespace, who: str) -> list[str]:
    r = w.client.get("/api/v1/admin/mcp-calls", params={"model": w.model}, headers=w.auth[who])
    assert r.status_code == 200, r.text
    items = r.json()["items"]
    assert items
    detail = w.client.get(f"/api/v1/admin/mcp-calls/{items[0]['id']}", headers=w.auth[who])
    assert detail.status_code == 200, detail.text
    summary = w.client.get(
        "/api/v1/admin/mcp-calls/summary", params={"group_by": "model"}, headers=w.auth[who]
    )
    assert summary.status_code == 200, summary.text
    labels = [row["label"] for row in summary.json()["rows"] if row["key"] == w.model]
    return [i["model_name"] for i in items] + [detail.json()["model_name"], *labels]


def test_mcp_call_model_name_needs_model_view(w: SimpleNamespace) -> None:
    for who in ("signup", "normal", "insider"):
        _log(w, who)
    secret = f"secret-{w.tag}"

    assert secret not in _model_names(w, "signup")
    assert secret not in _model_names(w, "normal")

    assert secret in _model_names(w, "insider")
    assert secret in _model_names(w, "admin")


def test_sql_hosts_empty_for_signup(w: SimpleNamespace, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(cluster, "sql_hosts", lambda session, now: ["cube-a.internal:15432"])
    get = w.client.get
    assert get("/api/v1/semantic-models/sql-hosts", headers=w.auth["signup"]).json() == []
    plain = get("/api/v1/semantic-models/sql-hosts", headers=w.auth["normal"]).json()
    assert plain == ["cube-a.internal:15432"]


def test_license_details_only_for_admin(
    w: SimpleNamespace, monkeypatch: pytest.MonkeyPatch
) -> None:
    full = LicenseStatus(
        edition="enterprise",
        state="valid",
        licensee=f"L{w.tag}",
        features=["perf"],
        max_users=10,
        max_tenants=2,
        source="db",
    )
    monkeypatch.setattr(edition, "status", lambda session: full)
    for who in ("signup", "normal"):
        body = w.client.get("/api/v1/license", headers=w.auth[who]).json()
        assert body["edition"] == "enterprise" and body["state"] == "valid"
        assert body["features"] == ["perf"]
        assert body["licensee"] is None and body["max_users"] is None
        assert body["max_tenants"] is None and body["source"] is None
    admin = w.client.get("/api/v1/license", headers=w.auth["admin"]).json()
    assert admin["licensee"] == f"L{w.tag}" and admin["max_users"] == 10


@pytest.mark.parametrize("suffix", ["", "/freshness", "/publications", "/notes", "/my-access"])
def test_missing_and_forbidden_model_look_the_same(w: SimpleNamespace, suffix: str) -> None:
    for who in ("signup", "normal"):
        hidden = w.client.get(f"/api/v1/semantic-models/{w.model}{suffix}", headers=w.auth[who])
        missing = w.client.get(f"/api/v1/semantic-models/nope{w.tag}{suffix}", headers=w.auth[who])
        assert hidden.status_code == missing.status_code == 404, (hidden.text, missing.text)
        assert hidden.json()["error"]["message"] == missing.json()["error"]["message"]
        assert hidden.json()["error"]["code"] == missing.json()["error"]["code"]


def test_platform_model_looks_missing_to_signup(w: SimpleNamespace) -> None:
    get = w.client.get
    platform = get(f"/api/v1/semantic-models/p{w.tag}", headers=w.auth["signup"])
    missing = get(f"/api/v1/semantic-models/nope{w.tag}", headers=w.auth["signup"])
    assert platform.status_code == missing.status_code == 404, (platform.text, missing.text)
    for key in ("message", "code"):
        assert platform.json()["error"][key] == missing.json()["error"][key]

    assert get(f"/api/v1/semantic-models/p{w.tag}", headers=w.auth["normal"]).status_code != 404
