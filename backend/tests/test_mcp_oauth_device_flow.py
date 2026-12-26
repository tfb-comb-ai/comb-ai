from __future__ import annotations

from datetime import timedelta

import pytest
from sqlalchemy import select, update

from db.models import AppUser, AuditLog
from db.oauth_models import OAuthClient, OAuthConsent, OAuthDeviceCode, OAuthGrant
from modules.governance import mcp_oauth
from tests.test_mcp_oauth import (
    BASE,
    MCP_URL,
    World,
    _authorize,
    _burst,
    _connect,
    _mcp,
    _pkce,
    _query,
    _register,
    _token,
    world,  # noqa: F401
)
from tests.test_mcp_oauth_policy import Tenants, _cimd, _drop, tenants  # noqa: F401

pytestmark = pytest.mark.integration

GRANT = "urn:ietf:params:oauth:grant-type:device_code"


@pytest.fixture(autouse=True)
def _fresh_budgets() -> None:
    mcp_oauth._device_budget.clear()
    mcp_oauth._user_code_budget.clear()


def _device_client(w: World, **body) -> dict:

    return _register(w, **({"grant_types": [GRANT], "redirect_uris": []} | body))


def _start(w: World, client_id: str, **form):
    data = {"client_id": client_id, "scope": "mcp:read", "resource": MCP_URL} | form
    return w.client.post("/api/v1/oauth/device_authorization", data=data)


def _begin(w: World, client_id: str, **form) -> dict:
    response = _start(w, client_id, **form)
    assert response.status_code == 200, response.text
    return response.json()


def _lookup(w: World, who: AppUser, user_code: str):
    return w.client.post(
        "/api/v1/oauth/device/lookup", json={"user_code": user_code}, headers=w.bearer(who)
    )


def _decide(w: World, who: AppUser, user_code: str, approve: bool = True, **body):
    return w.client.post(
        "/api/v1/oauth/device/decide",
        json={"user_code": user_code, "approve": approve} | body,
        headers=w.bearer(who),
    )


def _poll(w: World, client_id: str, device_code: str, **form):
    return _token(
        w, {"grant_type": GRANT, "device_code": device_code, "client_id": client_id} | form
    )


def _error(response) -> str:
    assert response.status_code in (400, 401, 403), response.text
    return response.json()["error"]


def _set(w: World, device_code: str, **values) -> None:
    with w.factory.begin() as s:
        s.execute(
            update(OAuthDeviceCode)
            .where(OAuthDeviceCode.device_hash == mcp_oauth._digest(device_code))
            .values(**values)
        )


def _row(w: World, device_code: str) -> OAuthDeviceCode:
    with w.factory() as s:
        row = s.get(OAuthDeviceCode, mcp_oauth._digest(device_code))
        assert row is not None
        return row


def test_discovery_and_registration(world: World) -> None:  # noqa: F811
    w = world
    meta = w.client.get("/.well-known/oauth-authorization-server").json()
    assert meta["device_authorization_endpoint"] == f"{BASE}/api/v1/oauth/device_authorization"
    assert GRANT in meta["grant_types_supported"]
    only = _device_client(w)
    assert only["grant_types"] == ["refresh_token", GRANT]
    assert only["redirect_uris"] == [] and only["response_types"] == []
    both = _register(w, grant_types=["authorization_code", GRANT])
    assert both["grant_types"] == ["authorization_code", "refresh_token", GRANT]

    bad = w.client.post("/api/v1/oauth/register", json={"client_name": w.tag, "redirect_uris": []})
    assert bad.json()["error"] == "invalid_redirect_uri"

    _, challenge = _pkce()
    location = _authorize(w, only["client_id"], challenge)
    assert _query(location)["error"] == "invalid_redirect_uri"


def test_full_flow(world: World) -> None:  # noqa: F811
    w = world
    client_id = _device_client(w)["client_id"]
    started = w.client.post(
        "/api/v1/oauth/device_authorization",
        data={"client_id": client_id, "scope": "mcp:read mcp:write", "resource": MCP_URL},
        headers={"x-real-ip": "203.0.113.9"},
    )
    assert started.headers["cache-control"] == "no-store"
    begun = started.json()
    assert begun["verification_uri"] == f"{BASE}/oauth/device"
    assert begun["verification_uri_complete"].endswith(f"?user_code={begun['user_code']}")
    assert begun["expires_in"] == 600 and begun["interval"] == 5
    letters = begun["user_code"].replace("-", "")
    assert len(letters) == 8 and set(letters) <= set("BCDFGHJKLMNPQRSTVWXZ")

    row = _row(w, begun["device_code"])
    assert begun["device_code"] not in row.device_hash
    assert row.user_code_hash not in {mcp_oauth._digest(letters), mcp_oauth._digest(letters[:4])}

    assert _error(_poll(w, client_id, begun["device_code"])) == "authorization_pending"

    assert (
        w.client.post(
            "/api/v1/oauth/device/lookup", json={"user_code": begun["user_code"]}
        ).status_code
        == 401
    )
    info = _lookup(w, w.user, begun["user_code"].lower().replace("-", " "))
    assert info.status_code == 200, info.text
    assert w.tag in info.json()["client_name"] and info.json()["can_approve"] is True
    assert "mcp:write" in info.json()["groups"]
    assert _decide(w, w.user, begun["user_code"], scopes=["mcp:query"]).status_code == 204

    tokens = _poll(w, client_id, begun["device_code"], resource=MCP_URL).json()
    assert tokens["scope"] == "mcp:query" and tokens["token_type"] == "Bearer"
    assert _mcp(w, tokens["access_token"]).status_code == 200

    bearer = {"Authorization": f"Bearer {tokens['access_token']}"}
    assert w.client.get("/api/v1/users/me", headers=bearer).status_code == 401
    refreshed = _token(
        w,
        {
            "grant_type": "refresh_token",
            "refresh_token": tokens["refresh_token"],
            "client_id": client_id,
        },
    )
    assert refreshed.status_code == 200
    mine = w.client.get("/api/v1/oauth/grants", headers=w.bearer(w.user)).json()
    assert [g["client_id"] for g in mine] == [client_id]
    with w.factory() as s:
        audit = s.scalars(
            select(AuditLog).where(
                AuditLog.actor_id == w.user.id, AuditLog.action == "oauth.authorize"
            )
        ).one()
        assert audit.detail["flow"] == "device" and audit.detail["granted"] == ["mcp:query"]
        assert audit.detail["requested_ip"] == "203.0.113.9"
        assert begun["user_code"] not in str(audit.detail)
    w.client.post(
        "/api/v1/oauth/grants/revoke", json={"client_id": client_id}, headers=w.bearer(w.user)
    )
    assert _mcp(w, refreshed.json()["access_token"]).status_code == 401


def test_slow_down_raises_the_interval_for_good(world: World) -> None:  # noqa: F811
    w = world
    client_id = _device_client(w)["client_id"]
    code = _begin(w, client_id)["device_code"]
    assert _error(_poll(w, client_id, code)) == "authorization_pending"
    assert _error(_poll(w, client_id, code)) == "slow_down"
    assert _row(w, code).interval_seconds == 10

    _set(w, code, polled_at=mcp_oauth._now() - timedelta(seconds=6))
    assert _error(_poll(w, client_id, code)) == "slow_down"
    _set(w, code, polled_at=mcp_oauth._now() - timedelta(seconds=15))
    assert _error(_poll(w, client_id, code)) == "authorization_pending"


def test_denied(world: World) -> None:  # noqa: F811
    w = world
    client_id = _device_client(w)["client_id"]
    begun = _begin(w, client_id)
    assert _decide(w, w.user, begun["user_code"], approve=False).status_code == 204
    assert _error(_poll(w, client_id, begun["device_code"])) == "access_denied"

    assert _decide(w, w.user, begun["user_code"]).status_code == 404
    assert _error(_poll(w, client_id, begun["device_code"])) == "access_denied"


@pytest.mark.parametrize("approved", [False, True])
def test_expired(world: World, approved: bool) -> None:  # noqa: F811
    w = world
    client_id = _device_client(w)["client_id"]
    begun = _begin(w, client_id)
    if approved:
        assert _decide(w, w.user, begun["user_code"]).status_code == 204
    _set(w, begun["device_code"], expires_at=mcp_oauth._now() - timedelta(seconds=1))
    assert _error(_poll(w, client_id, begun["device_code"])) == "expired_token"
    assert _lookup(w, w.user, begun["user_code"]).status_code == 404
    assert _decide(w, w.user, begun["user_code"]).status_code == 404


def test_replay_revokes_what_it_issued(world: World) -> None:  # noqa: F811
    w = world
    client_id = _device_client(w)["client_id"]
    begun = _begin(w, client_id)
    assert _decide(w, w.user, begun["user_code"]).status_code == 204
    tokens = _poll(w, client_id, begun["device_code"]).json()
    assert _mcp(w, tokens["access_token"]).status_code == 200
    assert _error(_poll(w, client_id, begun["device_code"])) == "invalid_grant"
    assert _mcp(w, tokens["access_token"]).status_code == 401


def test_concurrent_exchange_succeeds_once(world: World) -> None:  # noqa: F811
    w = world
    client_id = _device_client(w)["client_id"]
    begun = _begin(w, client_id)
    assert _decide(w, w.user, begun["user_code"]).status_code == 204
    form = {"grant_type": GRANT, "device_code": begun["device_code"], "client_id": client_id}
    assert _burst(w, "token", form) == [200, 400, 400, 400, 400, 400]
    with w.factory() as s:
        grants = s.scalars(select(OAuthGrant).where(OAuthGrant.user_id == w.user.id)).all()
    assert len(grants) == 1


def test_code_is_bound_to_its_client(world: World) -> None:  # noqa: F811
    w = world
    mine, other = _device_client(w)["client_id"], _device_client(w)["client_id"]
    begun = _begin(w, mine)
    assert _decide(w, w.user, begun["user_code"]).status_code == 204
    assert _error(_poll(w, other, begun["device_code"])) == "invalid_grant"

    assert _poll(w, mine, begun["device_code"]).status_code == 200

    assert _error(_poll(w, other, begun["device_code"])) == "invalid_grant"
    with w.factory() as s:
        assert s.scalars(
            select(OAuthGrant.revoked_at).where(OAuthGrant.client_id == mine)
        ).all() == [None]


def test_password_change_between_approval_and_exchange(world: World) -> None:  # noqa: F811
    w = world
    client_id = _device_client(w)["client_id"]
    begun = _begin(w, client_id)
    assert _decide(w, w.user, begun["user_code"]).status_code == 204
    with w.factory.begin() as s:
        s.execute(update(AppUser).where(AppUser.id == w.user.id).values(auth_version=2))
    assert _error(_poll(w, client_id, begun["device_code"])) == "invalid_grant"


def test_client_must_have_registered_the_grant(world: World) -> None:  # noqa: F811
    w = world
    assert _error(_start(w, _register(w)["client_id"])) == "unauthorized_client"
    assert _error(_start(w, "dcr_nope")) == "invalid_client"


def test_confidential_client_must_authenticate(world: World) -> None:  # noqa: F811
    w = world
    client = _device_client(w, token_endpoint_auth_method="client_secret_post")
    assert _error(_start(w, client["client_id"])) == "invalid_client"
    begun = _begin(w, client["client_id"], client_secret=client["client_secret"])
    assert _decide(w, w.user, begun["user_code"]).status_code == 204
    assert _error(_poll(w, client["client_id"], begun["device_code"])) == "invalid_client"
    done = _poll(
        w, client["client_id"], begun["device_code"], client_secret=client["client_secret"]
    )
    assert done.status_code == 200


def test_bad_scope_and_resource(world: World) -> None:  # noqa: F811
    w = world
    client_id = _device_client(w)["client_id"]
    assert _error(_start(w, client_id, scope="mcp:read admin")) == "invalid_scope"
    assert _error(_start(w, client_id, resource="https://evil.test/mcp")) == "invalid_target"
    with w.factory.begin() as s:
        s.get(OAuthClient, client_id).max_scopes = ["mcp:query"]
    assert _error(_start(w, client_id, scope="mcp:write")) == "invalid_scope"

    begun = _begin(w, client_id, scope="mcp:query")
    assert _decide(w, w.user, begun["user_code"], scopes=["mcp:write"]).status_code == 400
    assert _decide(w, w.user, begun["user_code"]).status_code == 204
    office = f"{BASE}/api/v1/assistant/mcp"
    assert _error(_poll(w, client_id, begun["device_code"], resource=office)) == "invalid_target"


def test_start_is_rate_limited(world: World, monkeypatch) -> None:  # noqa: F811
    w = world
    monkeypatch.setattr(mcp_oauth, "DEVICE_PER_HOUR", 2)
    client_id = _device_client(w)["client_id"]
    assert [_start(w, client_id).status_code for _ in range(3)] == [200, 200, 429]


def test_user_code_guessing_is_rate_limited(world: World, monkeypatch) -> None:  # noqa: F811
    w = world
    monkeypatch.setattr(mcp_oauth, "USER_CODE_TRIES", 3)
    begun = _begin(w, _device_client(w)["client_id"])
    tries = [_lookup(w, w.user, code).status_code for code in ("BBBB-BBBB", "x", "CCCC-CCCC")]
    assert tries == [404, 404, 404]

    assert _lookup(w, w.user, begun["user_code"]).status_code == 429
    assert _decide(w, w.user, begun["user_code"]).status_code == 429
    assert _lookup(w, w.admin, begun["user_code"]).status_code == 200


def test_switch_off(world: World) -> None:  # noqa: F811
    w = world
    client_id = _device_client(w)["client_id"]
    begun = _begin(w, client_id)
    w.set_enabled(False)
    assert _error(_start(w, client_id)) == "access_denied"
    assert _lookup(w, w.user, begun["user_code"]).status_code == 403
    assert _decide(w, w.user, begun["user_code"]).status_code == 403
    assert _poll(w, client_id, begun["device_code"]).status_code == 403


def test_member_policy_applies(tenants: Tenants) -> None:  # noqa: F811
    t, w = tenants, tenants.w
    client_id = _device_client(w)["client_id"]
    assert t.policy(t.admin, member_consent=False).status_code == 200
    begun = _begin(w, client_id)
    info = _lookup(w, t.member, begun["user_code"]).json()
    assert info["can_approve"] is False and info["limits"][0]["rule"] == "member_consent_off"
    assert _decide(w, t.member, begun["user_code"]).status_code == 403
    assert _error(_poll(w, client_id, begun["device_code"])) == "authorization_pending"

    assert _decide(w, t.admin, begun["user_code"]).status_code == 204
    assert _poll(w, client_id, begun["device_code"]).status_code == 200

    t.policy(t.admin, member_consent=True, member_scopes=["mcp:query"])
    begun = _begin(w, client_id, scope="mcp:read mcp:write")
    assert _lookup(w, t.member, begun["user_code"]).json()["groups"] == ["mcp:query"]
    assert _decide(w, t.member, begun["user_code"], scopes=["mcp:write"]).status_code == 400
    assert _decide(w, t.member, begun["user_code"]).status_code == 204
    assert _poll(w, client_id, begun["device_code"]).json()["scope"] == "mcp:query"


def test_grant_belongs_to_the_approver_and_their_tenant(tenants: Tenants) -> None:  # noqa: F811
    t, w = tenants, tenants.w
    client_id = _device_client(w)["client_id"]

    t.policy(t.admin, member_consent=False)
    t.policy(t.other_admin, member_scopes=["mcp:reports"])
    begun = _begin(w, client_id)
    assert _decide(w, t.other_member, begun["user_code"]).status_code == 204

    assert _lookup(w, t.admin, begun["user_code"]).status_code == 404
    assert _decide(w, t.admin, begun["user_code"], approve=False).status_code == 404
    tokens = _poll(w, client_id, begun["device_code"]).json()
    assert tokens["scope"] == "mcp:reports"
    with w.factory() as s:
        grant = s.scalars(select(OAuthGrant).where(OAuthGrant.client_id == client_id)).one()
    assert (grant.user_id, grant.tenant_id) == (t.other_member.id, t.other_member.tenant_id)
    assert w.client.get("/api/v1/oauth/grants", headers=w.bearer(t.admin)).json() == []


def test_tenant_without_ai_cannot_approve(world: World) -> None:  # noqa: F811
    w = world
    client_id = _device_client(w)["client_id"]
    begun = _begin(w, client_id)
    assert _decide(w, w.other_user, begun["user_code"]).status_code == 403
    assert _error(_poll(w, client_id, begun["device_code"])) == "authorization_pending"


def test_never_skips_and_is_never_remembered(tenants: Tenants, monkeypatch) -> None:  # noqa: F811

    t, w = tenants, tenants.w
    both = _register(w, grant_types=["authorization_code", GRANT])
    _connect(w, both)
    begun = _begin(w, both["client_id"])
    assert _lookup(w, t.member, begun["user_code"]).status_code == 200
    assert _error(_poll(w, both["client_id"], begun["device_code"])) == "authorization_pending"

    fresh = _register(w, grant_types=["authorization_code", GRANT])["client_id"]
    begun = _begin(w, fresh)
    assert _decide(w, t.member, begun["user_code"]).status_code == 204
    assert _poll(w, fresh, begun["device_code"]).status_code == 200
    with w.factory() as s:
        assert s.get(OAuthConsent, (t.member.id, fresh)) is None
    _, challenge = _pkce()
    request_id = _query(_authorize(w, fresh, challenge))["request"]
    info = w.client.get(
        "/api/v1/oauth/consent", params={"request": request_id}, headers=w.bearer(t.member)
    ).json()
    assert info["skip"] is None

    trusted = _cimd(w, monkeypatch)
    try:
        t.policy(t.admin, trusted_hosts=["client.example"])

        assert _error(_start(w, trusted)) == "unauthorized_client"
        with w.factory.begin() as s:
            row = s.get(OAuthClient, trusted)
            row.meta = {**row.meta, "grant_types": ["authorization_code", GRANT]}
        begun = _begin(w, trusted)
        assert _lookup(w, t.member, begun["user_code"]).status_code == 200
        assert _error(_poll(w, trusted, begun["device_code"])) == "authorization_pending"
    finally:
        _drop(w, trusted)


def test_vs_code_document_can_start_without_a_prior_authorize(world: World) -> None:  # noqa: F811

    w = world
    vscode = "https://vscode.dev/oauth/client-metadata.json"
    begun = _begin(w, vscode)
    assert _lookup(w, w.user, begun["user_code"]).json()["client_name"] == "Visual Studio Code"
    codex = "https://chatgpt.com/oauth/codex/client.json"
    assert _error(_start(w, codex)) == "unauthorized_client"

    doc = {"client_id": "https://cli.example/c.json", "client_name": "x", "grant_types": [GRANT]}
    assert mcp_oauth._cimd_problem(doc["client_id"], doc) is None
    with_code = doc | {"grant_types": [GRANT, "authorization_code"]}
    assert "redirect_uris" in (mcp_oauth._cimd_problem(doc["client_id"], with_code) or "")
