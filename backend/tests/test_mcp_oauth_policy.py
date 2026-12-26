from __future__ import annotations

import ipaddress
import json
import uuid
from collections.abc import Iterator
from dataclasses import dataclass

import pytest
from sqlalchemy import delete, func, select

from db.models import AiTenantPolicy, AppUser, AuditLog
from db.oauth_models import OAuthClient, OAuthConsent, OAuthTenantPolicy
from modules.governance import mcp_oauth
from tests.test_mcp_oauth import (
    REDIRECT,
    World,
    _authorize,
    _mcp,
    _pkce,
    _query,
    _register,
    _token,
    _user,
    world,  # noqa: F401
)
from tests.test_mcp_oauth_scopes import _call, _listed, _names

pytestmark = pytest.mark.integration


@dataclass
class Tenants:
    w: World
    member: AppUser
    admin: AppUser
    other_member: AppUser
    other_admin: AppUser

    def policy(self, who: AppUser, **body):
        return self.w.client.put("/api/v1/oauth/policy", json=body, headers=self.w.bearer(who))

    def read(self, who: AppUser):
        return self.w.client.get("/api/v1/oauth/policy", headers=self.w.bearer(who))


@pytest.fixture
def tenants(world: World) -> Iterator[Tenants]:  # noqa: F811
    w = world
    other = w.other_user.tenant_id
    other_admin = _user(w.tag, "oa", tenant=other, role="admin")
    with w.factory.begin() as s:
        saved = s.get(OAuthTenantPolicy, "default")
        before = (
            None
            if saved is None
            else (saved.member_consent, saved.member_scopes, list(saved.trusted_hosts))
        )
        s.add(other_admin)
        s.add(AiTenantPolicy(tenant_id=other, enabled=True, model_ids=[], daily_token_quota=None))
    try:
        yield Tenants(w, w.user, w.admin, w.other_user, other_admin)
    finally:
        with w.factory.begin() as s:
            s.execute(delete(OAuthTenantPolicy).where(OAuthTenantPolicy.tenant_id == other))
            row = s.get(OAuthTenantPolicy, "default")
            if before is None:
                if row is not None:
                    s.delete(row)
            elif row is not None:
                row.member_consent, row.member_scopes, row.trusted_hosts = before
            s.execute(delete(AuditLog).where(AuditLog.actor_id == other_admin.id))
            s.execute(delete(AppUser).where(AppUser.id == other_admin.id))


def _info(w: World, who: AppUser, client_id: str, scope: str | None = "mcp:read") -> dict:
    _, challenge = _pkce()
    location = _authorize(w, client_id, challenge, scope=scope)
    request_id = _query(location)["request"]
    response = w.client.get(
        "/api/v1/oauth/consent", params={"request": request_id}, headers=w.bearer(who)
    )
    assert response.status_code == 200, response.text
    return response.json()


def _approve(w: World, who: AppUser, client_id: str, scope: str = "mcp:read", keep=None):

    verifier, challenge = _pkce()
    request_id = _query(_authorize(w, client_id, challenge, scope=scope))["request"]
    info = w.client.get(
        "/api/v1/oauth/consent", params={"request": request_id}, headers=w.bearer(who)
    ).json()
    body: dict = {"request": request_id, "approve": True}
    if keep is not None:
        body["scopes"] = keep
    decided = w.client.post("/api/v1/oauth/consent", json=body, headers=w.bearer(who))
    return info, decided, verifier


def _tokens(w: World, who: AppUser, client_id: str, scope: str = "mcp:read") -> dict:
    _, decided, verifier = _approve(w, who, client_id, scope)
    assert decided.status_code == 200, decided.text
    code = _query(decided.json()["redirect"])["code"]
    response = _token(
        w,
        {
            "grant_type": "authorization_code",
            "code": code,
            "code_verifier": verifier,
            "client_id": client_id,
        },
    )
    assert response.status_code == 200, response.text
    return response.json()


_DOCS: dict[str, dict] = {}


def _cimd(w: World, monkeypatch, host: str = "client.example", redirect: str = REDIRECT) -> str:

    client_id = f"https://{host}/{w.tag}/{uuid.uuid4().hex[:6]}/client.json"
    doc = {
        "client_id": client_id,
        "client_name": f"CIMD 客户端 {w.tag}",
        "redirect_uris": [redirect],
        "token_endpoint_auth_method": "none",
    }
    monkeypatch.setattr(
        mcp_oauth, "check_outbound_url", lambda url, rules: [ipaddress.ip_address("203.0.113.9")]
    )
    _DOCS[client_id] = doc
    monkeypatch.setattr(
        mcp_oauth,
        "_download",
        lambda url, address: (json.dumps(_DOCS[url]).encode(), {"Cache-Control": "max-age=3600"}),
    )
    return client_id


def _drop(w: World, client_id: str) -> None:
    with w.factory.begin() as s:
        s.execute(delete(OAuthClient).where(OAuthClient.id == client_id))


def test_tenant_admin_reads_and_writes_only_its_own_policy(tenants: Tenants) -> None:
    t = tenants

    fresh = t.read(t.other_admin)
    assert fresh.status_code == 200, fresh.text
    body = fresh.json()
    assert (body["member_consent"], body["member_scopes"], body["trusted_hosts"]) == (
        True,
        None,
        [],
    )
    assert body["tenant_enabled"] is True and body["oauth_enabled"] is True
    saved = t.policy(t.other_admin, member_scopes=["mcp:query", "mcp:sql"])
    assert saved.status_code == 200, saved.text
    assert saved.json()["member_scopes"] == ["mcp:query", "mcp:sql"]

    again = t.policy(t.other_admin, trusted_hosts=["Claude.AI:443", "*.Example.com"]).json()
    assert again["member_scopes"] == ["mcp:query", "mcp:sql"]
    assert again["trusted_hosts"] == ["*.example.com", "claude.ai"]

    mine = t.read(t.admin).json()
    assert "claude.ai" not in mine["trusted_hosts"]

    assert (
        t.policy(
            t.other_admin, member_scopes=["mcp:read", "mcp:source", "mcp:write", "mcp:propose"]
        ).json()["member_scopes"]
        is None
    )
    assert t.policy(t.other_admin, member_scopes=[]).status_code == 400
    for bad in ("https://claude.ai", "claude.ai/x", "*.com", "*a.com", "a.*.com", "*"):
        assert t.policy(t.other_admin, trusted_hosts=[bad]).status_code == 422, bad

    with t.w.factory() as s:
        detail = s.scalars(
            select(AuditLog.detail)
            .where(AuditLog.actor_id == t.other_admin.id, AuditLog.action == "oauth.policy.update")
            .order_by(AuditLog.id)
        ).all()
    assert detail[0]["member_scopes"] == ["mcp:query", "mcp:sql"]
    assert detail[0]["tenant_id"] == t.other_member.tenant_id
    assert detail[1]["trusted_hosts"] == ["*.example.com", "claude.ai"]


def test_members_cannot_read_or_change_the_policy(tenants: Tenants) -> None:
    t = tenants
    for member in (t.member, t.other_member):
        assert t.read(member).status_code == 403
        assert t.policy(member, member_consent=False).status_code == 403
    with t.w.factory() as s:
        assert s.get(OAuthTenantPolicy, t.other_member.tenant_id) is None


def test_one_tenants_policy_does_not_touch_another_tenant(tenants: Tenants) -> None:
    t = tenants
    w = t.w
    client = _register(w)
    assert t.policy(t.other_admin, member_consent=False).status_code == 200

    info, decided, _ = _approve(w, t.other_member, client["client_id"])
    assert info["can_approve"] is False and info["skip"] is None
    assert [limit["rule"] for limit in info["limits"]] == ["member_consent_off"]
    assert decided.status_code == 403
    assert _mcp(w, _tokens(w, t.member, client["client_id"])["access_token"]).status_code == 200

    assert t.policy(t.other_admin, member_consent=True).status_code == 200
    assert t.policy(t.admin, member_scopes=["mcp:query"]).status_code == 200
    other = _info(w, t.other_member, client["client_id"])
    assert other["groups"] == ["mcp:query", "mcp:sql", "mcp:reports", "mcp:factory"]
    assert other["limits"] == []
    assert _info(w, t.member, client["client_id"])["groups"] == ["mcp:query"]


def test_member_consent_off_only_admins_can_authorize(tenants: Tenants) -> None:
    t = tenants
    w = t.w
    client = _register(w)
    assert t.policy(t.admin, member_consent=False).status_code == 200
    info, decided, _ = _approve(w, t.member, client["client_id"])
    assert info["can_approve"] is False
    assert decided.status_code == 403
    assert decided.json()["error"]["message_key"] == "errors.oauthMemberConsentOff"

    request_id = info["request"]
    back = w.client.post(
        "/api/v1/oauth/consent",
        json={"request": request_id, "approve": False},
        headers=w.bearer(t.member),
    )
    assert back.status_code == 200 and _query(back.json()["redirect"])["error"] == "access_denied"

    admin_tokens = _tokens(w, t.admin, client["client_id"])
    assert _mcp(w, admin_tokens["access_token"]).status_code == 200

    assert t.policy(t.admin, member_consent=True).status_code == 200
    _tokens(w, t.member, client["client_id"])
    assert _info(w, t.member, client["client_id"])["skip"] == "remembered"
    assert t.policy(t.admin, member_consent=False).status_code == 200
    assert _info(w, t.member, client["client_id"])["skip"] is None


def test_member_scopes_narrow_consent_and_live_tokens_but_not_admins(tenants: Tenants) -> None:
    t = tenants
    w = t.w
    client = _register(w)
    member_tokens = _tokens(w, t.member, client["client_id"], "mcp:read mcp:write")
    admin_tokens = _tokens(w, t.admin, client["client_id"], "mcp:read mcp:write")
    assert "code_apply" in _listed(w, member_tokens["access_token"])

    assert t.policy(t.admin, member_scopes=["mcp:query"]).status_code == 200

    assert _listed(w, member_tokens["access_token"]) == _names(w, "mcp:query")
    assert _call(w, member_tokens["access_token"], "cube_sql", {"model_id": "x"}).status_code == 403
    mine = w.client.get("/api/v1/oauth/grants", headers=w.bearer(t.member)).json()
    assert [g["scopes"] for g in mine if g["client_id"] == client["client_id"]] == [["mcp:query"]]

    refreshed = _token(
        w,
        {
            "grant_type": "refresh_token",
            "refresh_token": member_tokens["refresh_token"],
            "client_id": client["client_id"],
        },
    ).json()
    assert refreshed["scope"] == "mcp:query"

    assert "code_apply" in _listed(w, admin_tokens["access_token"])

    listed = w.client.get("/api/v1/admin/mcp-oauth/clients", headers=w.bearer(t.admin)).json()
    users = {
        u["user_id"]: u["scopes"]
        for c in listed
        if c["client_id"] == client["client_id"]
        for u in c["users"]
    }
    assert users[t.member.id] == ["mcp:query"] and "mcp:write" in users[t.admin.id]

    info = _info(w, t.member, client["client_id"], "mcp:read mcp:write")
    assert info["groups"] == ["mcp:query"]
    assert info["limits"] == [
        {
            "rule": "member_scopes",
            "allowed": ["mcp:query"],
            "dropped": ["mcp:sql", "mcp:reports", "mcp:factory", "mcp:write"],
        }
    ]
    assert info["can_approve"] is True

    empty, decided, _ = _approve(w, t.member, client["client_id"], "mcp:write")
    assert empty["groups"] == [] and empty["can_approve"] is False
    assert decided.status_code == 403

    assert t.policy(t.admin, member_scopes=None).status_code == 200
    assert "code_apply" in _listed(w, member_tokens["access_token"])


def test_trusted_hosts_skip_consent_only_for_verified_clients(
    tenants: Tenants, monkeypatch
) -> None:
    t = tenants
    w = t.w
    client_id = _cimd(w, monkeypatch, host="client.example")
    try:
        assert _info(w, t.member, client_id)["skip"] is None
        assert t.policy(t.admin, trusted_hosts=["client.example"]).status_code == 200
        info = _info(w, t.member, client_id)
        assert info["skip"] == "trusted_host" and info["source"] == "cimd"

        assert t.policy(t.admin, member_scopes=["mcp:query"]).status_code == 200
        _tokens(w, t.member, client_id)
        with w.factory() as s:
            audit = s.scalars(
                select(AuditLog.detail).where(
                    AuditLog.actor_id == t.member.id, AuditLog.action == "oauth.authorize"
                )
            ).all()
        assert audit[-1]["skipped"] == "trusted_host" and audit[-1]["granted"] == ["mcp:query"]

        assert t.policy(t.admin, member_consent=False).status_code == 200
        assert _info(w, t.member, client_id)["skip"] is None
        assert t.policy(t.admin, member_consent=True, member_scopes=None).status_code == 200

        assert _info(w, t.other_member, client_id)["skip"] is None

        listed = w.client.get("/api/v1/admin/mcp-oauth/clients", headers=w.bearer(t.admin)).json()
        row = next(c for c in listed if c["client_id"] == client_id)
        assert row["verified"] is True and row["trusted_by_policy"] is True
        assert "trusted" not in row

        dcr = _register(w)
        with w.factory.begin() as s:
            s.get(OAuthClient, dcr["client_id"]).trusted = True
        assert _info(w, t.member, dcr["client_id"])["skip"] is None
        row = next(
            c
            for c in w.client.get(
                "/api/v1/admin/mcp-oauth/clients",
                params={"include_unused": "true"},
                headers=w.bearer(t.admin),
            ).json()
            if c["client_id"] == dcr["client_id"]
        )
        assert row["verified"] is False and row["trusted_by_policy"] is False
    finally:
        _drop(w, client_id)


def test_wildcard_matches_exactly_one_label() -> None:
    patterns = ["*.example.com", "claude.ai"]
    assert mcp_oauth.host_trusted("a.example.com", patterns)
    assert mcp_oauth.host_trusted("CLAUDE.ai", patterns)
    assert not mcp_oauth.host_trusted("example.com", patterns)
    assert not mcp_oauth.host_trusted("a.b.example.com", patterns)
    assert not mcp_oauth.host_trusted("evilexample.com", patterns)
    assert not mcp_oauth.host_trusted("www.claude.ai", patterns)


def test_trust_endpoint_is_gone(tenants: Tenants) -> None:
    t = tenants
    client = _register(t.w)
    gone = t.w.client.post(
        "/api/v1/admin/mcp-oauth/clients/trust",
        json={"client_id": client["client_id"], "trusted": True},
        headers=t.w.bearer(t.admin),
    )
    assert gone.status_code == 410
    with t.w.factory() as s:
        assert s.get(OAuthClient, client["client_id"]).trusted is False


def test_errors_go_straight_back_only_to_a_cimd_clients_own_host(
    tenants: Tenants, monkeypatch
) -> None:
    w = tenants.w
    same = _cimd(w, monkeypatch, host="client.example")
    elsewhere = _cimd(w, monkeypatch, host="docs.example")
    dcr = _register(w)
    with w.factory.begin() as s:
        s.get(OAuthClient, dcr["client_id"]).trusted = True
    try:
        _, challenge = _pkce()
        direct = _authorize(w, same, challenge, response_type="token")
        assert (
            direct.startswith(REDIRECT) and _query(direct)["error"] == "unsupported_response_type"
        )
        for client_id in (elsewhere, dcr["client_id"]):
            stay = _authorize(w, client_id, challenge, response_type="token")
            assert stay.startswith("/oauth/consent?request="), client_id
    finally:
        _drop(w, same)
        _drop(w, elsewhere)


def test_cleanup_no_longer_spares_trusted_but_keeps_clients_in_use(tenants: Tenants) -> None:
    from datetime import timedelta

    w = tenants.w
    old = mcp_oauth._now() - mcp_oauth.UNUSED_CLIENT_TTL - timedelta(days=1)
    trusted, consented, used, waiting = (_register(w) for _ in range(4))
    _tokens(w, tenants.member, used["client_id"])
    with w.factory.begin() as s:
        for c in (trusted, consented, used):
            s.get(OAuthClient, c["client_id"]).created_at = old
        s.get(OAuthClient, trusted["client_id"]).trusted = True

        s.get(OAuthClient, waiting["client_id"]).created_at = mcp_oauth._now() - timedelta(days=30)
        s.add(
            OAuthConsent(
                user_id=tenants.member.id,
                client_id=consented["client_id"],
                tenant_id="default",
                scopes=["mcp:read"],
            )
        )
    _register(w)
    with w.factory() as s:
        assert s.get(OAuthClient, trusted["client_id"]) is None
        assert s.get(OAuthClient, consented["client_id"]) is not None
        assert s.get(OAuthClient, used["client_id"]) is not None
        assert s.get(OAuthClient, waiting["client_id"]) is not None


def test_never_authorized_clients_are_capped_oldest_first(
    tenants: Tenants, monkeypatch: pytest.MonkeyPatch
) -> None:

    from datetime import timedelta

    w = tenants.w
    monkeypatch.setattr(mcp_oauth, "MAX_UNUSED_CLIENTS", 2)

    used = _register(w)
    _tokens(w, tenants.member, used["client_id"])
    oldest, older = _register(w), _register(w)
    with w.factory.begin() as s:
        for c, days in ((oldest, 300), (older, 299), (used, 300)):
            s.get(OAuthClient, c["client_id"]).created_at = mcp_oauth._now() - timedelta(days=days)
    newest = _register(w)
    with w.factory() as s:
        assert s.get(OAuthClient, oldest["client_id"]) is None
        assert s.get(OAuthClient, newest["client_id"]) is not None
        assert s.get(OAuthClient, used["client_id"]) is not None
        unused = s.scalar(
            select(func.count())
            .select_from(OAuthClient)
            .where(*mcp_oauth._never_authorized(OAuthClient))
        )
        assert unused <= 2


def test_admin_list_leaves_out_never_authorized_clients_unless_asked(tenants: Tenants) -> None:
    w = tenants.w
    unused, used = _register(w), _register(w)
    _tokens(w, tenants.member, used["client_id"])

    def listed(**params: str) -> set[str]:
        got = w.client.get(
            "/api/v1/admin/mcp-oauth/clients", params=params, headers=w.bearer(tenants.admin)
        )
        assert got.status_code == 200, got.text
        return {c["client_id"] for c in got.json()}

    assert used["client_id"] in listed() and unused["client_id"] not in listed()
    assert {used["client_id"], unused["client_id"]} <= listed(include_unused="true")


def test_migration_moves_trusted_cimd_hosts_to_the_default_tenant_only(world) -> None:  # noqa: F811

    import importlib

    from alembic.migration import MigrationContext
    from alembic.operations import Operations
    from sqlalchemy import text

    migration = importlib.import_module("db.migrations.versions.0202_oauth_tenant_policy")
    w = world
    engine = w.factory.kw["bind"]
    cimd = f"https://Trusted.Example/{w.tag}/client.json"
    with engine.connect() as conn, conn.begin() as tx:
        conn.execute(text("DELETE FROM oauth_tenant_policy"))
        conn.execute(
            text(
                "INSERT INTO oauth_tenant_policy (tenant_id, trusted_hosts) VALUES"
                " ('default', '[\"kept.example\"]'), ('other_t', '[]')"
            )
        )
        for cid, source in ((cimd, "cimd"), (f"dcr_{w.tag}", "dcr")):
            conn.execute(
                text(
                    "INSERT INTO oauth_client (id, source, client_name, redirect_uris, auth_method,"
                    " trusted) VALUES (:i, :s, 'x', '[]', 'none', true)"
                ),
                {"i": cid, "s": source},
            )
        conn.execute(
            text("UPDATE oauth_client SET trusted = false WHERE id NOT IN (:a, :b)"),
            {"a": cimd, "b": f"dcr_{w.tag}"},
        )
        with Operations.context(MigrationContext.configure(conn)):
            migration.upgrade()
            migration.upgrade()
        hosts = dict(
            conn.execute(text("SELECT tenant_id, trusted_hosts FROM oauth_tenant_policy")).all()
        )
        assert hosts["default"] == ["kept.example", "trusted.example"]
        assert hosts["other_t"] == []
        conn.execute(text("UPDATE oauth_client SET trusted = false WHERE id = :i"), {"i": cimd})
        with Operations.context(MigrationContext.configure(conn)):
            migration.downgrade()
        restored = dict(
            conn.execute(
                text("SELECT id, trusted FROM oauth_client WHERE id IN (:a, :b)"),
                {"a": cimd, "b": f"dcr_{w.tag}"},
            ).all()
        )
        assert restored[cimd] is True
        tx.rollback()
