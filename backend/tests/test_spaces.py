import uuid

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker

from apps.api.deps import get_session
from apps.api.main import create_app
from core.settings import get_settings
from modules.governance.tokens import issue_token


@pytest.fixture
def spaces_api(monkeypatch):
    monkeypatch.setenv("DEV_SKIP_AUTH", "false")
    get_settings.cache_clear()
    engine = create_engine(get_settings().database_url)
    factory = sessionmaker(engine, expire_on_commit=False)
    app = create_app()
    tenant = "spaces_" + uuid.uuid4().hex[:12]

    def session_dependency():
        with factory.begin() as session:
            yield session

    app.dependency_overrides[get_session] = session_dependency

    def auth(user="owner", *, other_tenant=False, admin=False, scopes=(), actor_type="user"):
        return {
            "Authorization": "Bearer "
            + issue_token(
                actor_type=actor_type,
                actor_id=user,
                role="admin" if admin else "viewer",
                tenant_id=tenant + ("_other" if other_tenant else ""),
                scopes=scopes,
            )
        }

    with TestClient(app) as client:
        yield client, auth
    with engine.begin() as conn:
        if conn.execute(text("SELECT to_regclass('workspace')")).scalar():
            conn.execute(
                text("DELETE FROM workspace WHERE tenant_id IN (:a, :b)"),
                {"a": tenant, "b": tenant + "_other"},
            )
            conn.execute(
                text("DELETE FROM workspace_person WHERE tenant_id IN (:a, :b)"),
                {"a": tenant, "b": tenant + "_other"},
            )
    engine.dispose()
    get_settings.cache_clear()


def team(client, auth, name="资产运营"):
    result = client.post(
        "/api/v1/spaces",
        json={"kind": "team", "name": name},
        headers=auth(scopes=("spaces.create",)),
    )
    assert result.status_code == 201, result.text
    return result.json()


@pytest.mark.integration
def test_personal_space_is_idempotent_private_and_tenant_scoped(spaces_api):
    client, auth = spaces_api
    first = client.get("/api/v1/spaces", headers=auth())
    assert first.status_code == 200, first.text
    own = first.json()
    assert len(own) == 1 and own[0]["kind"] == "personal"
    assert client.get("/api/v1/spaces", headers=auth()).json() == own

    assert own[0]["id"] not in [
        s["id"] for s in client.get("/api/v1/spaces", headers=auth("stranger")).json()
    ]
    assert own[0]["id"] in [
        s["id"] for s in client.get("/api/v1/spaces", headers=auth("stranger", admin=True)).json()
    ]
    assert own[0]["id"] not in [
        s["id"]
        for s in client.get(
            "/api/v1/spaces", headers=auth("stranger", admin=True, other_tenant=True)
        ).json()
    ]
    assert (
        client.get(
            f"/api/v1/spaces/{own[0]['id']}/members", headers=auth(other_tenant=True)
        ).status_code
        == 404
    )
    assert (
        client.get(f"/api/v1/spaces/{own[0]['id']}/members", headers=auth("stranger")).status_code
        == 404
    )
    assert (
        client.get(
            f"/api/v1/spaces/{own[0]['id']}/members", headers=auth("stranger", admin=True)
        ).status_code
        == 200
    )
    assert client.get("/api/v1/spaces", headers=auth(actor_type="client")).status_code == 403


@pytest.mark.integration
def test_team_creation_requires_explicit_capability(spaces_api):
    client, auth = spaces_api
    assert client.get("/api/v1/spaces/capabilities", headers=auth()).json() == {
        "can_create_team": False
    }
    assert (
        client.post(
            "/api/v1/spaces", json={"kind": "team", "name": "A"}, headers=auth()
        ).status_code
        == 403
    )
    created = team(client, auth)
    assert created["owner_id"] == "owner"
    assert "members.manage" in created["permissions"]
    assert "publish" not in created["permissions"]


@pytest.mark.integration
def test_member_actions_are_explicit_and_revocation_is_immediate(spaces_api):
    client, auth = spaces_api
    sid = team(client, auth)["id"]
    base = f"/api/v1/spaces/{sid}"
    client.get("/api/v1/spaces", headers=auth("analyst"))
    assert (
        client.put(
            base + "/members/analyst", json={"actions": ["connections.use"]}, headers=auth()
        ).status_code
        == 200
    )
    shared = next(
        s for s in client.get("/api/v1/spaces", headers=auth("analyst")).json() if s["id"] == sid
    )
    assert shared["permissions"] == ["connections.use"]
    assert client.get(base + "/members", headers=auth("analyst")).status_code == 403
    assert (
        client.put(
            base + "/members/analyst", json={"actions": ["members.manage"]}, headers=auth("analyst")
        ).status_code
        == 403
    )
    assert client.delete(base + "/members/owner", headers=auth()).status_code == 409
    assert client.delete(base + "/members/analyst", headers=auth()).status_code == 204
    assert sid not in [
        s["id"] for s in client.get("/api/v1/spaces", headers=auth("analyst")).json()
    ]


@pytest.mark.integration
def test_members_cannot_grant_rights_they_do_not_have(spaces_api):
    client, auth = spaces_api
    sid = team(client, auth)["id"]
    base = f"/api/v1/spaces/{sid}"
    for user in ("delegate", "reader"):
        client.get("/api/v1/spaces", headers=auth(user))
    assert (
        client.put(
            base + "/members/delegate", json={"actions": ["members.manage"]}, headers=auth()
        ).status_code
        == 200
    )
    assert (
        client.put(
            base + "/members/reader",
            json={"actions": ["connections.share"]},
            headers=auth("delegate"),
        ).status_code
        == 403
    )
    assert (
        client.put(base + "/members/unknown", json={"actions": []}, headers=auth()).status_code
        == 400
    )
    assert (
        client.put(
            base + "/members/reader", json={"actions": ["space.manage"]}, headers=auth()
        ).status_code
        == 422
    )


@pytest.mark.integration
def test_revision_check_and_archival_blocks_writes(spaces_api):
    client, auth = spaces_api
    first = team(client, auth)
    base = f"/api/v1/spaces/{first['id']}"
    assert client.get("/api/v1/spaces", headers=auth("next")).status_code == 200
    assert (
        client.put(base + "/members/next", json={"actions": []}, headers=auth()).status_code == 200
    )
    assert (
        client.patch(
            base, json={"name": "资产团队", "expected_revision": 0}, headers=auth()
        ).status_code
        == 409
    )
    updated = client.patch(base, json={"name": "资产团队", "expected_revision": 1}, headers=auth())
    assert updated.status_code == 200 and updated.json()["revision"] == 2
    assert (
        client.patch(
            base, json={"archived": True, "expected_revision": 2}, headers=auth()
        ).status_code
        == 200
    )

    assert (
        client.put(
            base + "/members/next", json={"actions": ["reports.edit"]}, headers=auth()
        ).status_code
        == 409
    )
    members = client.get(base + "/members", headers=auth()).json()
    assert [m["actions"] for m in members if m["user_id"] == "next"] == [[]]
    assert (
        client.patch(
            base, json={"archived": False, "expected_revision": 3}, headers=auth()
        ).status_code
        == 200
    )


@pytest.mark.integration
@pytest.mark.parametrize(
    "body", [{"kind": "team", "name": "  "}, {"kind": "team", "name": "A", "tenant_id": "default"}]
)
def test_space_input_validation(spaces_api, body):
    client, auth = spaces_api
    assert (
        client.post(
            "/api/v1/spaces", json=body, headers=auth(scopes=("spaces.create",))
        ).status_code
        == 422
    )


@pytest.mark.integration
def test_identity_includes_tenant_for_frontend_cache(spaces_api):
    client, auth = spaces_api
    first = client.get("/api/v1/auth/me", headers=auth())
    second = client.get("/api/v1/auth/me", headers=auth(other_tenant=True))
    assert first.status_code == second.status_code == 200
    assert first.json().get("tenant_id")
    assert first.json()["tenant_id"] != second.json()["tenant_id"]


@pytest.mark.integration
@pytest.mark.parametrize("entry", ["access", "refresh", "login"])
def test_disabled_local_user_cannot_reuse_existing_token(spaces_api, entry):
    from contextlib import contextmanager

    from sqlalchemy import delete

    from db.models import AppUser, UserIdentity

    client, auth = spaces_api
    user_id = str(uuid.uuid4())
    headers = auth(user_id)
    assert client.get("/api/v1/spaces", headers=headers).status_code == 200
    session_context = contextmanager(client.app.dependency_overrides[get_session])
    with session_context() as session:
        session.add(AppUser(id=user_id, code=f"space-{user_id[:8]}", enabled=False))

        session.add(
            UserIdentity(
                user_id=user_id, provider_id="space-test", issuer="space-test", subject=user_id
            )
        )
    try:
        if entry == "access":
            for path in ("/api/v1/spaces", "/api/v1/auth/me"):
                assert client.get(path, headers=headers).status_code == 403
        elif entry == "refresh":
            token = issue_token(actor_type="user", actor_id=user_id, role="viewer", kind="refresh")
            assert (
                client.post("/api/v1/auth/refresh", data={"refresh_token": token}).status_code
                == 403
            )
        else:
            from contracts.errors import ForbiddenError
            from modules.governance.users import upsert_from_claims

            with session_context() as session, pytest.raises(ForbiddenError):
                upsert_from_claims(
                    session,
                    issuer="space-test",
                    subject=user_id,
                    email=None,
                    email_verified=False,
                    display_name="Disabled",
                )
    finally:
        with session_context() as session:
            session.execute(delete(UserIdentity).where(UserIdentity.user_id == user_id))
            session.execute(delete(AppUser).where(AppUser.id == user_id))


@pytest.mark.integration
def test_team_transfer_revokes_old_owner_and_preserves_space(spaces_api):
    client, auth = spaces_api
    space = team(client, auth)
    base = f"/api/v1/spaces/{space['id']}"
    assert client.get("/api/v1/spaces", headers=auth("next")).status_code == 200
    assert (
        client.put(base + "/members/next", json={"actions": []}, headers=auth()).status_code == 200
    )
    payload = {
        "new_owner_id": "next",
        "expected_revision": space["revision"],
        "reason": "负责人交接",
    }
    moved = client.post(base + "/transfer", json=payload, headers=auth())
    assert moved.status_code == 200, moved.text
    assert moved.json()["id"] == space["id"]
    assert moved.json()["owner_id"] == "next"
    assert moved.json()["permissions"] == []
    assert (
        client.patch(
            base,
            json={"name": "越权", "expected_revision": moved.json()["revision"]},
            headers=auth(),
        ).status_code
        == 403
    )
    members = client.get(base + "/members", headers=auth("next")).json()
    assert len([m for m in members if m["user_id"] == "next"]) == 1
    assert (
        client.post(
            base + "/transfer", json={**payload, "new_owner_id": "owner"}, headers=auth("next")
        ).status_code
        == 409
    )
    assert (
        client.post(
            base + "/transfer",
            json={**payload, "expected_revision": moved.json()["revision"]},
            headers=auth(),
        ).status_code
        == 403
    )


@pytest.mark.integration
def test_team_transfer_recovery_requires_dedicated_scope(spaces_api):
    client, auth = spaces_api
    space = team(client, auth)
    base = f"/api/v1/spaces/{space['id']}"
    client.get("/api/v1/spaces", headers=auth("next"))
    client.put(base + "/members/next", json={"actions": []}, headers=auth())
    archived = client.patch(
        base, json={"archived": True, "expected_revision": space["revision"]}, headers=auth()
    ).json()
    payload = {
        "new_owner_id": "next",
        "expected_revision": archived["revision"],
        "reason": "原负责人离职恢复",
    }
    assert (
        client.post(base + "/transfer", json=payload, headers=auth("admin", admin=True)).status_code
        == 403
    )
    assert (
        client.post(
            base + "/transfer", json=payload, headers=auth("admin", scopes=("spaces.transfer",))
        ).status_code
        == 403
    )
    assert (
        client.post(
            base + "/transfer",
            json=payload,
            headers=auth("admin", admin=True, scopes=("spaces.transfer",), other_tenant=True),
        ).status_code
        == 404
    )
    result = client.post(
        base + "/transfer",
        json=payload,
        headers=auth("admin", admin=True, scopes=("spaces.transfer",)),
    )
    assert result.status_code == 200, result.text
    assert result.json()["archived"] is True
    assert (
        client.patch(
            base,
            json={"archived": False, "expected_revision": result.json()["revision"]},
            headers=auth("next"),
        ).status_code
        == 200
    )


@pytest.mark.integration
@pytest.mark.parametrize("target", ["owner", "outsider"])
def test_team_transfer_rejects_invalid_target(spaces_api, target):
    client, auth = spaces_api
    space = team(client, auth)
    client.get("/api/v1/spaces", headers=auth("outsider"))
    response = client.post(
        f"/api/v1/spaces/{space['id']}/transfer",
        json={"new_owner_id": target, "expected_revision": space["revision"], "reason": "交接"},
        headers=auth(),
    )
    assert response.status_code == 400


@pytest.mark.integration
def test_personal_space_cannot_be_transferred(spaces_api):
    client, auth = spaces_api
    space = client.get("/api/v1/spaces", headers=auth()).json()[0]
    response = client.post(
        f"/api/v1/spaces/{space['id']}/transfer",
        json={"new_owner_id": "next", "expected_revision": space["revision"], "reason": "交接"},
        headers=auth(),
    )
    assert response.status_code == 400


@pytest.mark.integration
def test_transfer_refuses_disabled_member_and_records_audit(spaces_api):
    from contextlib import contextmanager

    from sqlalchemy import delete, select

    from db.models import AppUser, AuditLog

    client, auth = spaces_api
    target = str(uuid.uuid4())
    space = team(client, auth)
    base = f"/api/v1/spaces/{space['id']}"
    client.get("/api/v1/spaces", headers=auth(target))
    client.put(base + f"/members/{target}", json={"actions": []}, headers=auth())
    sessions = contextmanager(client.app.dependency_overrides[get_session])
    with sessions() as session:
        session.add(AppUser(id=target, code=f"transfer-{target[:8]}", enabled=False))
    payload = {
        "new_owner_id": target,
        "expected_revision": space["revision"],
        "reason": "负责人交接",
    }
    try:
        assert client.post(base + "/transfer", json=payload, headers=auth()).status_code == 403
        assert (
            client.post(
                base + "/transfer", json={**payload, "reason": " "}, headers=auth()
            ).status_code
            == 422
        )
        with sessions() as session:
            session.get(AppUser, target).enabled = True
        assert client.post(base + "/transfer", json=payload, headers=auth()).status_code == 200
        with sessions() as session:
            events = session.scalars(
                select(AuditLog).where(
                    AuditLog.action == "space.transfer", AuditLog.resource == space["id"]
                )
            ).all()
            assert len(events) == 1
            assert events[0].detail["new_owner_id"] == target
            assert events[0].detail["previous_owner_id"] == "owner"
            assert events[0].detail["reason"] == "负责人交接"
    finally:
        with sessions() as session:
            session.execute(delete(AppUser).where(AppUser.id == target))


@pytest.mark.integration
def test_recovery_can_restore_team_without_remaining_members(spaces_api):
    client, auth = spaces_api
    space = team(client, auth)
    client.get("/api/v1/spaces", headers=auth("replacement"))
    result = client.post(
        f"/api/v1/spaces/{space['id']}/transfer",
        json={
            "new_owner_id": "replacement",
            "expected_revision": space["revision"],
            "reason": "唯一负责人离职",
        },
        headers=auth("recovery", admin=True, scopes=("spaces.transfer",)),
    )
    assert result.status_code == 200, result.text
    assert result.json()["owner_id"] == "replacement"
    assert (
        client.get(f"/api/v1/spaces/{space['id']}/members", headers=auth("replacement")).status_code
        == 200
    )
