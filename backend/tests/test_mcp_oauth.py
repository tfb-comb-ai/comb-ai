from __future__ import annotations

import base64
import hashlib
import ipaddress
import secrets
import uuid
from collections.abc import Iterator
from dataclasses import dataclass
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, delete, select
from sqlalchemy.orm import sessionmaker

from contracts.outbound_policy import OutboundPolicyRules
from core.settings import get_settings
from db.models import AiTenantPolicy, AppUser, AuditLog
from db.oauth_models import OAuthClient, OAuthGrant, SystemMcpOAuth
from modules.governance import mcp_oauth
from modules.governance.tokens import McpAccess, issue_mcp_token, issue_token
from tests.loop_burst import concurrently

pytestmark = pytest.mark.integration

BASE = "https://shuzi.test"
MCP_URL = f"{BASE}/api/v1/mcp"
REDIRECT = "https://client.example/callback"
TOOLS_LIST = {"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}}


@dataclass
class World:
    client: TestClient
    factory: sessionmaker
    tag: str
    user: AppUser
    other_user: AppUser
    admin: AppUser

    def bearer(self, user: AppUser) -> dict[str, str]:
        token = issue_token(
            actor_type="user",
            actor_id=user.id,
            role=user.role,
            tenant_id=user.tenant_id,
            auth_version=user.auth_version,
        )
        return {"Authorization": f"Bearer {token}"}

    def set_enabled(self, value: bool, provider: str | None = None) -> None:
        with self.factory.begin() as s:
            row = s.get(SystemMcpOAuth, 1) or SystemMcpOAuth(id=1)
            row.enabled, row.default_login_provider = value, provider
            s.merge(row)
        mcp_oauth._cache.clear()


def _user(tag: str, name: str, *, tenant: str = "default", role: str = "viewer") -> AppUser:
    return AppUser(
        id=str(uuid.uuid4()),
        tenant_id=tenant,
        code=f"oauth_{name}_{tag}",
        display_name=f"{name}{tag}",
        role=role,
        enabled=True,
        auth_version=1,
    )


@pytest.fixture
def world(monkeypatch: pytest.MonkeyPatch) -> Iterator[World]:
    from apps.api.main import create_app

    monkeypatch.setenv("CONSOLE_BASE_URL", BASE)
    get_settings.cache_clear()
    mcp_oauth._register_budget.clear()
    mcp_oauth._cimd_attempts.clear()
    mcp_oauth._cimd_budget.clear()
    engine = create_engine(get_settings().database_url)
    factory = sessionmaker(engine, expire_on_commit=False)
    tag = uuid.uuid4().hex[:8]
    users = [
        _user(tag, "u"),
        _user(tag, "o", tenant=f"oauth_t_{tag}"),
        _user(tag, "a", role="admin"),
    ]
    with factory.begin() as s:
        previous = s.get(SystemMcpOAuth, 1)
        before = (previous.enabled, previous.default_login_provider) if previous else None
        s.add_all(users)
    world = World(TestClient(create_app()), factory, tag, *users)
    world.set_enabled(True)
    try:
        with world.client:
            yield world
    finally:
        ids = [u.id for u in users]
        with factory.begin() as s:
            clients = s.scalars(
                select(OAuthGrant.client_id).where(OAuthGrant.user_id.in_(ids))
            ).all()
            s.execute(delete(OAuthClient).where(OAuthClient.id.in_(clients)))
            s.execute(delete(OAuthClient).where(OAuthClient.client_name.like(f"%{tag}%")))
            s.execute(delete(AppUser).where(AppUser.id.in_(ids)))
            s.execute(delete(AiTenantPolicy).where(AiTenantPolicy.tenant_id == f"oauth_t_{tag}"))
            s.execute(delete(AuditLog).where(AuditLog.actor_id.in_(ids)))
            if before is None:
                s.execute(delete(SystemMcpOAuth))
            else:
                row = s.get(SystemMcpOAuth, 1)
                row.enabled, row.default_login_provider = before
        mcp_oauth._cache.clear()
        engine.dispose()
        get_settings.cache_clear()


def _pkce() -> tuple[str, str]:
    verifier = secrets.token_urlsafe(48)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest())
    return verifier, challenge.rstrip(b"=").decode()


def _register(w: World, **body) -> dict:
    payload = {
        "client_name": f"测试客户端 {w.tag}",
        "redirect_uris": [REDIRECT],
        "token_endpoint_auth_method": "none",
        "grant_types": ["authorization_code", "refresh_token"],
        "response_types": ["code"],
    } | body
    response = w.client.post("/api/v1/oauth/register", json=payload)
    assert response.status_code == 201, response.text
    return response.json()


def _authorize(w: World, client_id: str, challenge: str, **params) -> str:
    query = {
        "response_type": "code",
        "client_id": client_id,
        "redirect_uri": REDIRECT,
        "code_challenge": challenge,
        "code_challenge_method": "S256",
        "state": "st-1",
        "resource": MCP_URL,
        "scope": "mcp:read",
    } | params
    query = {k: v for k, v in query.items() if v is not None}
    response = w.client.get("/api/v1/oauth/authorize", params=query, follow_redirects=False)
    assert response.status_code == 302, response.text
    return response.headers["location"]


def _query(location: str) -> dict[str, str]:
    return {k: v[0] for k, v in parse_qs(urlsplit(location).query).items()}


def _consent(
    w: World,
    location: str,
    user: AppUser | None = None,
    approve: bool = True,
    *,
    device: dict[str, str] | None = None,
) -> str:

    request_id = _query(location)["request"]
    who = w.bearer(user or w.user)
    info = w.client.get("/api/v1/oauth/consent", params={"request": request_id}, headers=who)
    assert info.status_code == 200, info.text
    decided = w.client.post(
        "/api/v1/oauth/consent",
        json={"request": request_id, "approve": approve},
        headers=who | (device or {}),
    )
    assert decided.status_code == 200, decided.text
    return decided.json()["redirect"]


def _token(w: World, form: dict, *, json_body: bool = False, auth=None):
    if json_body:
        return w.client.post("/api/v1/oauth/token", json=form, auth=auth)
    return w.client.post("/api/v1/oauth/token", data=form, auth=auth)


def _connect(
    w: World,
    client: dict | None = None,
    *,
    user: AppUser | None = None,
    device: dict[str, str] | None = None,
) -> dict:

    client = client or _register(w)
    verifier, challenge = _pkce()
    location = _authorize(w, client["client_id"], challenge)
    code = _query(_consent(w, location, user, device=device))["code"]
    response = _token(
        w,
        {
            "grant_type": "authorization_code",
            "code": code,
            "redirect_uri": REDIRECT,
            "code_verifier": verifier,
            "client_id": client["client_id"],
            "resource": MCP_URL,
        },
    )
    assert response.status_code == 200, response.text
    return response.json() | {"client_id": client["client_id"]}


def _burst(w: World, path: str, form: dict[str, str], count: int = 6) -> list[int]:

    sends = [lambda c: c.post(f"/api/v1/oauth/{path}", data=form)] * count
    return concurrently(w.client.app, sends, w.factory, base_url=BASE)


def _error_round_trip(w: World, location: str) -> dict[str, str]:

    assert location.startswith("/oauth/consent?request="), location
    request_id = _query(location)["request"]
    info = w.client.get(
        "/api/v1/oauth/consent", params={"request": request_id}, headers=w.bearer(w.user)
    ).json()
    assert info["error"] and info["skip"] is None
    back = w.client.post(
        "/api/v1/oauth/consent",
        json={"request": request_id, "approve": True},
        headers=w.bearer(w.user),
    ).json()["redirect"]
    assert back.startswith(REDIRECT)
    params = _query(back)
    assert "code" not in params
    return {k: params[k] for k in ("error", "state")}


def _mcp(w: World, access: str):
    return w.client.post(
        "/api/v1/mcp", json=TOOLS_LIST, headers={"Authorization": f"Bearer {access}"}
    )


def test_discovery_documents_and_401_challenge(world: World) -> None:
    w = world
    prm = w.client.get("/.well-known/oauth-protected-resource/api/v1/mcp").json()
    assert prm["resource"] == MCP_URL and prm["authorization_servers"] == [BASE]
    assert w.client.get("/.well-known/oauth-protected-resource").json()["resource"] == MCP_URL
    office = w.client.get("/.well-known/oauth-protected-resource/api/v1/assistant/office/mcp")
    assert office.json()["resource"] == f"{BASE}/api/v1/assistant/office/mcp"
    assert w.client.get("/.well-known/oauth-protected-resource/api/v1/query").status_code == 404
    asm = w.client.get("/.well-known/oauth-authorization-server").json()
    assert asm["issuer"] == BASE
    assert asm["token_endpoint"] == f"{BASE}/api/v1/oauth/token"
    assert asm["code_challenge_methods_supported"] == ["S256"]
    assert "client_secret_basic" in asm["token_endpoint_auth_methods_supported"]
    assert asm["client_id_metadata_document_supported"] is True
    assert w.client.get("/.well-known/openid-configuration").json() == asm

    response = w.client.post("/api/v1/mcp", json=TOOLS_LIST)
    assert response.status_code == 401
    header = response.headers["www-authenticate"]
    assert header.startswith("Bearer ")
    assert f'resource_metadata="{BASE}/.well-known/oauth-protected-resource/api/v1/mcp"' in header
    assert 'scope="mcp:read"' in header
    bad = w.client.post("/api/v1/mcp", json=TOOLS_LIST, headers={"Authorization": "Bearer x.y.z"})
    assert bad.status_code == 401 and 'error="invalid_token"' in bad.headers["www-authenticate"]

    assert "www-authenticate" not in w.client.get("/api/v1/users/me").headers


def test_switch_off_closes_everything(world: World) -> None:
    w = world
    tokens = _connect(w)
    assert _mcp(w, tokens["access_token"]).status_code == 200
    w.set_enabled(False)
    assert w.client.get("/.well-known/oauth-authorization-server").status_code == 404
    assert w.client.get("/.well-known/oauth-protected-resource/api/v1/mcp").status_code == 404
    assert "www-authenticate" not in w.client.post("/api/v1/mcp", json=TOOLS_LIST).headers
    assert (
        w.client.post("/api/v1/oauth/register", json={"redirect_uris": [REDIRECT]}).status_code
        == 403
    )
    _, challenge = _pkce()
    assert _query(_authorize(w, tokens["client_id"], challenge)) == {"error": "disabled"}

    assert _mcp(w, tokens["access_token"]).status_code == 401


def test_without_console_base_url_nothing_is_offered(world: World, monkeypatch) -> None:
    monkeypatch.setenv("CONSOLE_BASE_URL", "")
    get_settings.cache_clear()
    mcp_oauth._cache.clear()
    assert world.client.get("/.well-known/oauth-authorization-server").status_code == 404
    response = world.client.put(
        "/api/v1/admin/mcp-oauth/settings",
        json={"enabled": True},
        headers=world.bearer(world.admin),
    )
    assert response.status_code == 400


def test_full_flow_refresh_rotation_reuse_and_revoke(world: World) -> None:
    w = world
    tokens = _connect(w)
    assert tokens["token_type"] == "Bearer" and tokens["scope"] == "mcp:read"
    assert tokens["expires_in"] == 3600
    listed = _mcp(w, tokens["access_token"])
    assert listed.status_code == 200, listed.text
    assert any(t["name"] == "cube_query" for t in listed.json()["result"]["tools"])

    bearer = {"Authorization": f"Bearer {tokens['access_token']}"}
    assert w.client.get("/api/v1/auth/me", headers=bearer).status_code == 401
    assert (
        w.client.get("/api/v1/auth/me", params={"audience": MCP_URL}, headers=bearer).status_code
        == 401
    )

    refresh = {"grant_type": "refresh_token", "client_id": tokens["client_id"]}
    rotated = _token(w, refresh | {"refresh_token": tokens["refresh_token"]}, json_body=True)
    assert rotated.status_code == 200, rotated.text
    second = rotated.json()
    assert second["refresh_token"] != tokens["refresh_token"]
    assert _mcp(w, second["access_token"]).status_code == 200

    reused = _token(w, refresh | {"refresh_token": tokens["refresh_token"]})
    assert reused.status_code == 400 and reused.json()["error"] == "invalid_grant"
    assert _mcp(w, second["access_token"]).status_code == 401
    assert _token(w, refresh | {"refresh_token": second["refresh_token"]}).status_code == 400
    with w.factory() as s:
        actions = s.scalars(select(AuditLog.action).where(AuditLog.actor_id == w.user.id)).all()
    assert "oauth.authorize" in actions and "oauth.token.reuse" in actions

    third = _connect(w, {"client_id": tokens["client_id"]})
    assert _mcp(w, third["access_token"]).status_code == 200
    revoked = w.client.post(
        "/api/v1/oauth/revoke",
        data={"token": third["refresh_token"], "client_id": tokens["client_id"]},
    )
    assert revoked.status_code == 200
    assert _mcp(w, third["access_token"]).status_code == 401

    assert (
        w.client.post(
            "/api/v1/oauth/revoke", data={"token": "nope", "client_id": tokens["client_id"]}
        ).status_code
        == 200
    )


def test_remembered_consent_and_user_revoke(world: World) -> None:
    w = world
    client = _register(w)
    first = _connect(w, client)
    _, challenge = _pkce()
    request_id = _query(_authorize(w, client["client_id"], challenge))["request"]
    info = w.client.get(
        "/api/v1/oauth/consent", params={"request": request_id}, headers=w.bearer(w.user)
    ).json()
    assert info["skip"] == "remembered" and info["redirect_host"] == "client.example"
    mine = w.client.get("/api/v1/oauth/grants", headers=w.bearer(w.user)).json()
    assert [g["client_id"] for g in mine] == [client["client_id"]]
    assert (
        w.client.post(
            "/api/v1/oauth/grants/revoke",
            json={"client_id": client["client_id"]},
            headers=w.bearer(w.user),
        ).status_code
        == 204
    )
    assert _mcp(w, first["access_token"]).status_code == 401
    assert w.client.get("/api/v1/oauth/grants", headers=w.bearer(w.user)).json() == []

    _, challenge = _pkce()
    request_id = _query(_authorize(w, client["client_id"], challenge))["request"]
    again = w.client.get(
        "/api/v1/oauth/consent", params={"request": request_id}, headers=w.bearer(w.user)
    ).json()
    assert again["skip"] is None


def test_deny_redirects_with_access_denied(world: World) -> None:
    w = world
    client = _register(w)
    _, challenge = _pkce()
    back = _consent(w, _authorize(w, client["client_id"], challenge), approve=False)
    assert back.startswith(REDIRECT)
    params = _query(back)
    assert params == {"error": "access_denied", "state": "st-1", "iss": BASE}


def test_consent_request_is_single_use(world: World) -> None:
    w = world
    client = _register(w)
    _, challenge = _pkce()
    location = _authorize(w, client["client_id"], challenge)
    _consent(w, location)
    again = w.client.post(
        "/api/v1/oauth/consent",
        json={"request": _query(location)["request"], "approve": True},
        headers=w.bearer(w.user),
    )
    assert again.status_code == 404


def test_mcp_token_is_rejected_everywhere_else(world: World) -> None:
    w = world
    access = _connect(w)["access_token"]
    bearer = {"Authorization": f"Bearer {access}"}
    for path in ("/api/v1/users/me", "/api/v1/semantic-models/published", "/api/v1/oauth/grants"):
        assert w.client.get(path, headers=bearer).status_code == 401, path

    from apps.api.deps import principal_from_credential
    from contracts.errors import UnauthenticatedError

    with w.factory() as s, pytest.raises(UnauthenticatedError):
        principal_from_credential(s, access)


def test_assistant_audience_token_cannot_call_platform_mcp(world: World) -> None:

    w = world
    client = _register(w)
    verifier, challenge = _pkce()
    office = f"{BASE}/api/v1/assistant/office/mcp"
    location = _authorize(w, client["client_id"], challenge, resource=office, scope=None)
    code = _query(_consent(w, location))["code"]
    tokens = _token(
        w,
        {
            "grant_type": "authorization_code",
            "code": code,
            "code_verifier": verifier,
            "client_id": client["client_id"],
        },
    ).json()
    assert tokens["scope"] == "mcp:propose"
    assert _mcp(w, tokens["access_token"]).status_code == 401
    bearer = {"Authorization": f"Bearer {tokens['access_token']}"}

    assert w.client.get("/api/v1/auth/me", headers=bearer).status_code == 401

    for other in (
        f"{BASE}/api/v1/assistant/mcp",
        MCP_URL,
        "https://evil.example/api/v1/assistant/office/mcp",
    ):
        assert (
            w.client.get("/api/v1/auth/me", params={"audience": other}, headers=bearer).status_code
            == 401
        ), other
    me = w.client.get("/api/v1/auth/me", params={"audience": office}, headers=bearer)
    assert me.status_code == 200, me.text
    assert me.json()["audience"] == office and me.json()["scopes"] == ["mcp:propose"]
    assert me.json()["actor_id"] == w.user.id

    assert w.client.get("/api/v1/auth/me", headers=w.bearer(w.user)).json()["audience"] is None


def test_insufficient_scope_is_403_with_challenge(world: World) -> None:
    w = world
    tokens = _connect(w)
    with w.factory() as s:
        grant = s.scalars(select(OAuthGrant).where(OAuthGrant.user_id == w.user.id)).first()
    narrow = issue_mcp_token(
        user_id=w.user.id,
        role="viewer",
        tenant_id="default",
        display_name="x",
        auth_version=1,
        access=McpAccess(MCP_URL, tokens["client_id"], grant.id, ("mcp:propose",)),
        ttl_seconds=60,
    )
    response = _mcp(w, narrow)
    assert response.status_code == 403
    header = response.headers["www-authenticate"]
    assert 'error="insufficient_scope"' in header and 'scope="mcp:read"' in header


def test_write_tools_need_the_mcp_write_scope(world: World) -> None:

    w = world
    client = _register(w)
    verifier, challenge = _pkce()
    location = _authorize(w, client["client_id"], challenge, scope="mcp:read mcp:write")
    code = _query(_consent(w, location))["code"]
    tokens = _token(
        w,
        {
            "grant_type": "authorization_code",
            "code": code,
            "code_verifier": verifier,
            "client_id": client["client_id"],
        },
    ).json() | {"client_id": client["client_id"]}
    assert tokens["scope"] == "mcp:read mcp:write"
    assert _mcp(w, tokens["access_token"]).status_code == 200
    with w.factory() as s:
        grant = s.scalars(select(OAuthGrant).where(OAuthGrant.user_id == w.user.id)).first()

    def token(*scopes: str) -> str:
        return issue_mcp_token(
            user_id=w.user.id,
            role="viewer",
            tenant_id="default",
            display_name="x",
            auth_version=1,
            access=McpAccess(MCP_URL, tokens["client_id"], grant.id, scopes),
            ttl_seconds=60,
        )

    def save(access: str):
        body = {
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/call",
            "params": {
                "name": "code_save",
                "arguments": {"kind": "model", "code": "m", "base": {}},
            },
        }
        return w.client.post(
            "/api/v1/mcp", json=body, headers={"Authorization": f"Bearer {access}"}
        )

    refused = save(token("mcp:read"))
    assert refused.status_code == 403, refused.text
    header = refused.headers["www-authenticate"]
    assert 'error="insufficient_scope"' in header and 'scope="mcp:read mcp:write"' in header

    listed = _mcp(w, token("mcp:read")).json()["result"]["tools"]
    assert "code_apply" not in {t["name"] for t in listed}
    assert "code_get" in {t["name"] for t in listed}
    allowed = save(token("mcp:read", "mcp:write"))
    assert allowed.status_code == 200, allowed.text
    result = allowed.json()["result"]
    assert result["isError"] is True and "space_id" in result["content"][0]["text"]


def test_password_change_kills_tokens(world: World) -> None:
    w = world
    tokens = _connect(w)
    with w.factory.begin() as s:
        s.get(AppUser, w.user.id).auth_version += 1
    assert _mcp(w, tokens["access_token"]).status_code == 401
    refreshed = _token(
        w,
        {
            "grant_type": "refresh_token",
            "refresh_token": tokens["refresh_token"],
            "client_id": tokens["client_id"],
        },
    )
    assert refreshed.status_code == 400 and refreshed.json()["error"] == "invalid_grant"


def test_pat_and_login_tokens_still_work_on_mcp(world: World) -> None:
    from contracts.user import UserTokenCreate
    from modules.governance import users

    w = world
    assert (
        w.client.post("/api/v1/mcp", json=TOOLS_LIST, headers=w.bearer(w.user)).status_code == 200
    )
    with w.factory.begin() as s:
        pat, _ = users.create_token(s, s.get(AppUser, w.user.id), UserTokenCreate(name="豆包"))
    response = w.client.post(
        "/api/v1/mcp", json=TOOLS_LIST, headers={"Authorization": f"Bearer {pat}"}
    )
    assert response.status_code == 200


def test_pkce_is_required_and_verified(world: World) -> None:
    w = world
    client = _register(w)

    for extra in ({"code_challenge": None}, {"code_challenge_method": "plain"}):
        _, challenge = _pkce()
        assert _error_round_trip(w, _authorize(w, client["client_id"], challenge, **extra)) == {
            "error": "invalid_request",
            "state": "st-1",
        }
    _, challenge = _pkce()
    code = _query(_consent(w, _authorize(w, client["client_id"], challenge)))["code"]
    wrong, _ = _pkce()
    response = _token(
        w,
        {
            "grant_type": "authorization_code",
            "code": code,
            "code_verifier": wrong,
            "client_id": client["client_id"],
        },
    )
    assert response.status_code == 400 and response.json()["error"] == "invalid_grant"


def test_redirect_uri_must_match_exactly(world: World) -> None:
    w = world
    client = _register(w)
    _, challenge = _pkce()
    for uri in (
        "https://evil.example/callback",
        REDIRECT + "/x",
        REDIRECT + "?a=1",
        "https://client.example/Callback",
    ):
        location = _authorize(w, client["client_id"], challenge, redirect_uri=uri)

        assert location.startswith("/oauth/consent?"), location
        assert _query(location) == {"error": "invalid_redirect_uri"}
    unknown = _authorize(w, "dcr_nobody", challenge)
    assert _query(unknown) == {"error": "invalid_client", "reason": "unregistered"}


def test_register_rejects_bad_redirect_uris(world: World) -> None:
    w = world
    for uri in ("http://client.example/cb", "javascript:alert(1)", "https://x.example/cb#f"):
        response = w.client.post("/api/v1/oauth/register", json={"redirect_uris": [uri]})
        assert response.status_code == 400 and response.json()["error"] == "invalid_redirect_uri"
    loopback = _register(w, redirect_uris=["http://127.0.0.1:33418/callback"])
    assert loopback["token_endpoint_auth_method"] == "none"


def test_register_is_rate_limited(world: World, monkeypatch) -> None:
    monkeypatch.setattr(mcp_oauth, "REGISTER_PER_HOUR", 2)
    _register(world)
    _register(world)
    response = world.client.post("/api/v1/oauth/register", json={"redirect_uris": [REDIRECT]})
    assert response.status_code == 429


def test_resource_must_be_ours_and_match(world: World) -> None:
    w = world
    client = _register(w)
    _, challenge = _pkce()
    for resource in ("https://evil.example/api/v1/mcp", f"{BASE}/api/v1/query"):
        location = _authorize(w, client["client_id"], challenge, resource=resource)
        assert _error_round_trip(w, location)["error"] == "invalid_target"

    verifier, challenge = _pkce()
    code = _query(_consent(w, _authorize(w, client["client_id"], challenge, resource=None)))["code"]
    mismatch = _token(
        w,
        {
            "grant_type": "authorization_code",
            "code": code,
            "code_verifier": verifier,
            "client_id": client["client_id"],
            "resource": f"{BASE}/api/v1/assistant/mcp",
        },
    )
    assert mismatch.status_code == 400 and mismatch.json()["error"] == "invalid_target"


def test_code_reuse_revokes_what_it_issued(world: World) -> None:
    w = world
    client = _register(w)
    verifier, challenge = _pkce()
    code = _query(_consent(w, _authorize(w, client["client_id"], challenge)))["code"]
    form = {
        "grant_type": "authorization_code",
        "code": code,
        "code_verifier": verifier,
        "client_id": client["client_id"],
    }
    first = _token(w, form)
    assert first.status_code == 200
    second = _token(w, form)
    assert second.status_code == 400 and second.json()["error"] == "invalid_grant"
    assert _mcp(w, first.json()["access_token"]).status_code == 401


def test_concurrent_exchange_does_not_hang_the_process(world: World) -> None:

    w = world
    client = _register(w)
    verifier, challenge = _pkce()
    code = _query(_consent(w, _authorize(w, client["client_id"], challenge)))["code"]
    form = {
        "grant_type": "authorization_code",
        "code": code,
        "code_verifier": verifier,
        "client_id": client["client_id"],
    }
    assert _burst(w, "token", form) == [200, 400, 400, 400, 400, 400]
    tokens = _connect(w, client)
    refresh = {
        "grant_type": "refresh_token",
        "refresh_token": tokens["refresh_token"],
        "client_id": client["client_id"],
    }
    assert _burst(w, "token", refresh) == [200, 400, 400, 400, 400, 400]


def test_concurrent_revoke_does_not_hang_the_process(world: World) -> None:
    w = world
    tokens = _connect(w)
    form = {"token": tokens["refresh_token"], "client_id": tokens["client_id"]}
    assert _burst(w, "revoke", form) == [200] * 6


@pytest.mark.parametrize("method", ["client_secret_basic", "client_secret_post"])
def test_confidential_client_auth(world: World, method: str) -> None:
    w = world
    client = _register(w, token_endpoint_auth_method=method)
    secret = client["client_secret"]
    verifier, challenge = _pkce()
    code = _query(_consent(w, _authorize(w, client["client_id"], challenge)))["code"]
    form = {"grant_type": "authorization_code", "code": code, "code_verifier": verifier}

    no_secret = _token(w, form | {"client_id": client["client_id"]})
    assert no_secret.status_code == 401 and no_secret.json()["error"] == "invalid_client"
    wrong = _token(w, form, auth=(client["client_id"], "cs_wrong"))
    assert wrong.status_code == 401 and "basic" in wrong.headers["www-authenticate"].lower()
    if method == "client_secret_basic":
        ok = _token(w, form, auth=(client["client_id"], secret))
    else:
        ok = _token(w, form | {"client_id": client["client_id"], "client_secret": secret})
    assert ok.status_code == 200, ok.text
    with w.factory() as s:
        stored = s.get(OAuthClient, client["client_id"])
        assert stored.secret_hash and secret not in str(stored.meta)


def test_dcr_client_is_never_trusted_and_admin_delete_revokes(world: World) -> None:

    w = world
    client = _register(w)
    admin = w.bearer(w.admin)
    with w.factory.begin() as s:
        s.get(OAuthClient, client["client_id"]).trusted = True
    _, challenge = _pkce()
    request_id = _query(_authorize(w, client["client_id"], challenge))["request"]
    info = w.client.get(
        "/api/v1/oauth/consent", params={"request": request_id}, headers=w.bearer(w.user)
    ).json()
    assert info["skip"] is None and info["can_approve"] is True
    tokens = _connect(w, client)
    listed = w.client.get("/api/v1/admin/mcp-oauth/clients", headers=admin).json()
    mine = next(c for c in listed if c["client_id"] == client["client_id"])
    assert mine["active_grants"] == 1 and mine["source"] == "dcr"
    assert mine["verified"] is False and mine["trusted_by_policy"] is False

    assert (
        w.client.get("/api/v1/admin/mcp-oauth/clients", headers=w.bearer(w.user)).status_code == 403
    )
    assert (
        w.client.post(
            "/api/v1/admin/mcp-oauth/clients/delete",
            json={"client_id": client["client_id"]},
            headers=admin,
        ).status_code
        == 204
    )
    assert _mcp(w, tokens["access_token"]).status_code == 401


def test_default_login_provider_hint(world: World) -> None:
    from db.models import OidcProvider

    w = world
    provider = f"oauth_p_{w.tag}"
    with w.factory.begin() as s:
        s.add(
            OidcProvider(
                id=provider,
                display_name="飞书",
                issuer="https://idp.example",
                client_id="x",
                client_secret_enc="x",
            )
        )
    try:
        saved = w.client.put(
            "/api/v1/admin/mcp-oauth/settings",
            json={"default_login_provider": provider},
            headers=w.bearer(w.admin),
        )
        assert saved.status_code == 200 and saved.json()["enabled"] is True
        client = _register(w)
        _, challenge = _pkce()
        assert _query(_authorize(w, client["client_id"], challenge))["login"] == provider
    finally:
        w.set_enabled(True)
        with w.factory.begin() as s:
            s.execute(delete(OidcProvider).where(OidcProvider.id == provider))


def test_cimd_fetch_is_blocked_for_private_addresses(world: World, monkeypatch) -> None:
    w = world
    monkeypatch.setattr(
        mcp_oauth.outbound_policy, "rules", lambda _s: OutboundPolicyRules(site_rules=["*"])
    )
    fetched: list[str] = []
    monkeypatch.setattr(mcp_oauth, "_download", lambda url, address: fetched.append(url))
    _, challenge = _pkce()
    for client_id in (
        "https://10.1.2.3/client.json",
        "https://127.0.0.1/client.json",
        "https://169.254.169.254/latest/meta-data",
    ):
        assert _query(_authorize(w, client_id, challenge)) == {
            "error": "invalid_client",
            "reason": "outbound",
        }
    assert fetched == []


def test_cimd_client_document(world: World, monkeypatch) -> None:
    import json

    w = world
    client_id = f"https://cimd.example/{w.tag}/client.json"
    doc = {
        "client_id": client_id,
        "client_name": f"CIMD 客户端 {w.tag}",
        "redirect_uris": [REDIRECT],
        "token_endpoint_auth_method": "none",
    }
    checked = ipaddress.ip_address("203.0.113.9")
    monkeypatch.setattr(mcp_oauth, "check_outbound_url", lambda url, rules: [checked])

    def download(url, address):

        assert address == checked
        return json.dumps(doc).encode(), {"Cache-Control": "max-age=999999"}

    monkeypatch.setattr(mcp_oauth, "_download", download)
    try:
        tokens = _connect(w, {"client_id": client_id})
        assert _mcp(w, tokens["access_token"]).status_code == 200
        with w.factory() as s:
            row = s.get(OAuthClient, client_id)
            assert row.source == "cimd"

            assert row.created_ip == "testclient"

            assert (row.fetched_until - row.created_at).total_seconds() <= 24 * 3600 + 5

        other = f"https://cimd.example/{w.tag}/other.json"
        _, challenge = _pkce()
        assert _query(_authorize(w, other, challenge)) == {
            "error": "invalid_client",
            "reason": "metadata",
        }
    finally:
        with w.factory.begin() as s:
            s.execute(delete(OAuthClient).where(OAuthClient.id == client_id))


def test_other_tenant_cannot_see_or_revoke_my_grants(world: World) -> None:
    w = world
    tokens = _connect(w)
    with w.factory.begin() as s:
        s.add(
            AiTenantPolicy(
                tenant_id=w.other_user.tenant_id, enabled=True, model_ids=[], daily_token_quota=None
            )
        )
    outsider = w.bearer(w.other_user)
    assert w.client.get("/api/v1/oauth/grants", headers=outsider).json() == []
    assert (
        w.client.post(
            "/api/v1/oauth/grants/revoke", json={"client_id": tokens["client_id"]}, headers=outsider
        ).status_code
        == 204
    )
    assert _mcp(w, tokens["access_token"]).status_code == 200

    assert w.client.get("/api/v1/admin/mcp-oauth/clients", headers=outsider).status_code == 403


def test_tenant_without_ai_cannot_approve(world: World) -> None:
    w = world
    client = _register(w)
    _, challenge = _pkce()
    back = _query(_consent(w, _authorize(w, client["client_id"], challenge), user=w.other_user))
    assert back["error"] == "access_denied" and "code" not in back


def test_authorize_errors_never_go_straight_back_to_a_dcr_client(world: World) -> None:

    w = world
    client = _register(w)
    _, challenge = _pkce()
    first = _authorize(w, client["client_id"], challenge, response_type="token")
    assert first.startswith("/oauth/consent?request=")
    assert _error_round_trip(w, first)["error"] == "unsupported_response_type"
    with w.factory.begin() as s:
        s.get(OAuthClient, client["client_id"]).trusted = True
    again = _authorize(w, client["client_id"], challenge, response_type="token")
    assert again.startswith("/oauth/consent?request=")


def test_tokens_issued_at_auth_version_zero_die_on_password_change(world: World) -> None:
    w = world
    with w.factory.begin() as s:
        s.get(AppUser, w.user.id).auth_version = 0
    w.user.auth_version = 0
    tokens = _connect(w)
    assert _mcp(w, tokens["access_token"]).status_code == 200
    with w.factory.begin() as s:
        s.get(AppUser, w.user.id).auth_version = 1
    assert _mcp(w, tokens["access_token"]).status_code == 401


def test_loopback_redirect_ignores_port_only(world: World) -> None:
    w = world
    client = _register(w, redirect_uris=["http://127.0.0.1:1000/callback"])
    verifier, challenge = _pkce()
    other_port = "http://127.0.0.1:54321/callback"
    location = _authorize(w, client["client_id"], challenge, redirect_uri=other_port)
    back = _consent(w, location)
    assert back.startswith(other_port)
    token = _token(
        w,
        {
            "grant_type": "authorization_code",
            "code": _query(back)["code"],
            "code_verifier": verifier,
            "client_id": client["client_id"],
            "redirect_uri": other_port,
        },
    )
    assert token.status_code == 200, token.text
    for bad in (
        "http://127.0.0.1:54321/other",
        "http://localhost:54321/callback",
        "http://10.0.0.1:1000/callback",
    ):
        assert _query(_authorize(w, client["client_id"], challenge, redirect_uri=bad)) == {
            "error": "invalid_redirect_uri"
        }


def test_refresh_with_narrower_scope_issues_narrower_scope(world: World) -> None:
    import jwt

    w = world
    client = _register(w)
    verifier, challenge = _pkce()
    location = _authorize(w, client["client_id"], challenge, scope="mcp:read mcp:propose")
    code = _query(_consent(w, location))["code"]
    tokens = _token(
        w,
        {
            "grant_type": "authorization_code",
            "code": code,
            "code_verifier": verifier,
            "client_id": client["client_id"],
        },
    ).json()
    assert tokens["scope"] == "mcp:read mcp:propose"
    narrow = _token(
        w,
        {
            "grant_type": "refresh_token",
            "refresh_token": tokens["refresh_token"],
            "client_id": client["client_id"],
            "scope": "mcp:propose",
        },
    ).json()
    assert narrow["scope"] == "mcp:propose"
    claims = jwt.decode(narrow["access_token"], options={"verify_signature": False})
    assert claims["scope"] == "mcp:propose"

    assert _mcp(w, narrow["access_token"]).status_code == 403


def test_cimd_delete_blocks_and_fetches_are_throttled(world: World, monkeypatch) -> None:
    import json

    w = world
    client_id = f"https://cimd.example/{w.tag}/blocked.json"
    doc = {"client_id": client_id, "client_name": f"CIMD {w.tag}", "redirect_uris": [REDIRECT]}
    fetched: list[str] = []
    monkeypatch.setattr(
        mcp_oauth, "check_outbound_url", lambda url, rules: [ipaddress.ip_address("203.0.113.9")]
    )

    def download(url, address):
        fetched.append(url)
        return json.dumps(doc).encode(), {"Cache-Control": "no-store"}

    monkeypatch.setattr(mcp_oauth, "_download", download)
    try:
        tokens = _connect(w, {"client_id": client_id})

        _, challenge = _pkce()
        assert "request" in _query(_authorize(w, client_id, challenge))
        assert len(fetched) == 1

        admin = w.bearer(w.admin)
        assert (
            w.client.post(
                "/api/v1/admin/mcp-oauth/clients/delete",
                json={"client_id": client_id},
                headers=admin,
            ).status_code
            == 204
        )
        assert _mcp(w, tokens["access_token"]).status_code == 401
        mcp_oauth._cimd_attempts.clear()
        assert _query(_authorize(w, client_id, challenge)) == {
            "error": "invalid_client",
            "reason": "blocked",
        }
        assert len(fetched) == 1
        listed = w.client.get("/api/v1/admin/mcp-oauth/clients", headers=admin).json()
        assert next(c for c in listed if c["client_id"] == client_id)["blocked"] is True

        assert (
            w.client.post(
                "/api/v1/admin/mcp-oauth/clients/block",
                json={"client_id": client_id, "blocked": False},
                headers=admin,
            ).status_code
            == 204
        )
        assert "request" in _query(_authorize(w, client_id, challenge))
    finally:
        with w.factory.begin() as s:
            s.execute(delete(OAuthClient).where(OAuthClient.id == client_id))


def test_cimd_failures_are_cached_and_rate_limited_per_ip(world: World, monkeypatch) -> None:
    w = world
    calls: list[str] = []
    monkeypatch.setattr(
        mcp_oauth, "check_outbound_url", lambda url, rules: [ipaddress.ip_address("203.0.113.9")]
    )

    def fail(url, address):
        calls.append(url)
        raise mcp_oauth.OAuthProtocolError("invalid_client", "HTTP 500")

    monkeypatch.setattr(mcp_oauth, "_download", fail)
    _, challenge = _pkce()
    first = f"https://cimd.example/{w.tag}/a.json"
    assert _query(_authorize(w, first, challenge)) == {"error": "invalid_client"}
    for _ in range(2):
        assert _query(_authorize(w, first, challenge)) == {
            "error": "invalid_client",
            "reason": "throttled",
        }
    assert calls == [first]
    monkeypatch.setattr(mcp_oauth, "CIMD_FETCH_PER_HOUR", 2)
    for name in ("b", "c", "d"):
        _authorize(w, f"https://cimd.example/{w.tag}/{name}.json", challenge)
    assert len(calls) == 2


@pytest.mark.parametrize("error", [httpx.ConnectTimeout("timed out"), httpx.ConnectError("x")])
def test_unreachable_cimd_host_says_so(world: World, monkeypatch, error: Exception) -> None:

    w = world
    monkeypatch.setattr(
        mcp_oauth, "check_outbound_url", lambda url, rules: [ipaddress.ip_address("203.0.113.9")]
    )

    def fail(url, address):
        raise error

    monkeypatch.setattr(mcp_oauth, "_download", fail)
    _, challenge = _pkce()
    client_id = f"https://cimd.example/{w.tag}/{type(error).__name__}.json"
    assert _query(_authorize(w, client_id, challenge)) == {
        "error": "invalid_client",
        "reason": "unreachable",
    }


def test_cimd_connection_is_pinned_to_the_checked_address() -> None:
    target, headers, extensions = mcp_oauth._pinned(
        "https://cimd.example:8443/c/client.json?v=1", ipaddress.ip_address("203.0.113.9")
    )
    assert target == "https://203.0.113.9:8443/c/client.json?v=1"
    assert headers["Host"] == "cimd.example:8443"
    assert extensions == {"sni_hostname": "cimd.example"}
    v6, _, _ = mcp_oauth._pinned("https://cimd.example/c.json", ipaddress.ip_address("2001:db8::1"))
    assert v6 == "https://[2001:db8::1]/c.json"


def test_outbound_check_returns_the_addresses_it_checked() -> None:
    from modules.data_platform.guard import check_outbound_url

    rules = OutboundPolicyRules(site_rules=[], ip_rules=["203.0.113.0/24"])
    assert check_outbound_url("https://203.0.113.9/x", rules) == [
        ipaddress.ip_address("203.0.113.9")
    ]


def _no_network(monkeypatch) -> None:

    def deny(*_a, **_k):
        raise AssertionError("内置客户端不该联网取文档")

    monkeypatch.setattr(mcp_oauth, "check_outbound_url", deny)
    monkeypatch.setattr(mcp_oauth, "_download", deny)


@pytest.mark.parametrize(
    ("client_id", "redirect"),
    [
        (
            "https://claude.ai/oauth/mcp-oauth-client-metadata",
            "https://claude.ai/api/mcp/auth_callback",
        ),
        ("https://claude.ai/oauth/claude-code-client-metadata", "http://localhost:60622/callback"),
        ("https://claude.ai/oauth/claude-code-client-metadata", "http://127.0.0.1:3118/callback"),
        (
            "https://chatgpt.com/oauth/client.json",
            "https://chatgpt.com/connector_platform_oauth_redirect",
        ),
        ("https://chatgpt.com/oauth/codex/client.json", "http://127.0.0.1:57290/callback"),
        ("https://chatgpt.com/oauth/codex/client.json", "http://localhost:57290/callback"),
        ("https://vscode.dev/oauth/client-metadata.json", "http://127.0.0.1:33418/"),
        ("https://vscode.dev/oauth/client-metadata.json", "https://vscode.dev/redirect"),
    ],
)
def test_known_ai_clients_authorize_without_fetching(
    world: World, monkeypatch, client_id: str, redirect: str
) -> None:
    w = world
    _no_network(monkeypatch)
    with w.factory.begin() as s:
        s.execute(delete(OAuthClient).where(OAuthClient.id == client_id))
    try:
        verifier, challenge = _pkce()
        location = _authorize(w, client_id, challenge, redirect_uri=redirect)
        assert "request" in _query(location), location
        code = _query(_consent(w, location))["code"]
        response = _token(
            w,
            {
                "grant_type": "authorization_code",
                "code": code,
                "redirect_uri": redirect,
                "code_verifier": verifier,
                "client_id": client_id,
                "resource": MCP_URL,
            },
        )
        assert response.status_code == 200, response.text
        assert _mcp(w, response.json()["access_token"]).status_code == 200
        with w.factory() as s:
            row = s.get(OAuthClient, client_id)
            assert (row.source, row.auth_method, row.secret_hash) == ("cimd", "none", None)

        _, challenge = _pkce()
        assert _query(_authorize(w, client_id, challenge, redirect_uri=REDIRECT)) == {
            "error": "invalid_redirect_uri"
        }

        with w.factory.begin() as s:
            s.get(OAuthClient, client_id).blocked = True
        assert _query(_authorize(w, client_id, challenge, redirect_uri=redirect)) == {
            "error": "invalid_client",
            "reason": "blocked",
        }
    finally:
        with w.factory.begin() as s:
            s.execute(delete(OAuthClient).where(OAuthClient.id == client_id))


def test_known_ai_client_documents_pass_the_same_checks() -> None:
    for client_id, doc in mcp_oauth.KNOWN_CLIENTS.items():
        assert mcp_oauth._cimd_url_ok(client_id)
        assert mcp_oauth._cimd_problem(client_id, doc) is None, client_id


def test_cimd_public_client_is_judged_by_the_plural_auth_methods() -> None:

    url = "https://x.example/c.json"
    base = {"client_id": url, "client_name": "x", "redirect_uris": ["https://x.example/cb"]}
    both = {"token_endpoint_auth_method": "private_key_jwt"}
    assert mcp_oauth._cimd_problem(url, base) is None
    assert mcp_oauth._cimd_problem(url, base | both) is not None
    assert (
        mcp_oauth._cimd_problem(
            url,
            base | both | {"token_endpoint_auth_methods_supported": ["none", "private_key_jwt"]},
        )
        is None
    )
    assert (
        mcp_oauth._cimd_problem(
            url, base | both | {"token_endpoint_auth_methods_supported": ["private_key_jwt"]}
        )
        is not None
    )


def test_unknown_cimd_host_still_goes_through_outbound_policy(world: World, monkeypatch) -> None:

    w = world
    monkeypatch.setattr(mcp_oauth.outbound_policy, "rules", lambda _s: OutboundPolicyRules())
    fetched: list[str] = []
    monkeypatch.setattr(mcp_oauth, "_download", lambda url, address: fetched.append(url))
    _, challenge = _pkce()
    for client_id in (
        f"https://claude.ai/oauth/{w.tag}/other",
        f"https://evil.example/{w.tag}/client.json",
    ):
        assert _query(_authorize(w, client_id, challenge)) == {
            "error": "invalid_client",
            "reason": "outbound",
        }
    assert fetched == []


def test_switch_is_on_by_default_and_an_explicit_off_stays_off(world: World) -> None:

    w = world
    admin = w.bearer(w.admin)
    with w.factory.begin() as s:
        s.execute(delete(SystemMcpOAuth))
    mcp_oauth._cache.clear()
    assert w.client.get("/.well-known/oauth-authorization-server").status_code == 200
    assert w.client.get("/api/v1/admin/mcp-oauth/settings", headers=admin).json()["enabled"] is True
    _connect(w)

    saved = w.client.put(
        "/api/v1/admin/mcp-oauth/settings", json={"default_login_provider": None}, headers=admin
    )
    assert saved.status_code == 200 and saved.json()["enabled"] is True

    off = w.client.put("/api/v1/admin/mcp-oauth/settings", json={"enabled": False}, headers=admin)
    assert off.status_code == 200 and off.json()["enabled"] is False
    mcp_oauth._cache.clear()
    assert w.client.get("/.well-known/oauth-authorization-server").status_code == 404
    again = w.client.put(
        "/api/v1/admin/mcp-oauth/settings", json={"default_login_provider": None}, headers=admin
    )
    assert again.json()["enabled"] is False


@pytest.mark.real_accounts
def test_token_of_deleted_account_stops_working(world: World) -> None:

    w = world
    tokens = _connect(w)
    assert _mcp(w, tokens["access_token"]).status_code == 200
    with w.factory.begin() as s:
        s.execute(delete(AppUser).where(AppUser.id == w.user.id))
    assert _mcp(w, tokens["access_token"]).status_code == 401
