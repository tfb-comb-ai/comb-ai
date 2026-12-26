from __future__ import annotations

from collections.abc import Iterator
from types import SimpleNamespace
from typing import Any
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session
from starlette.middleware.sessions import SessionMiddleware

from apps.api import deps
from apps.api.errors import register_error_handlers
from apps.api.routers import auth
from contracts.errors import ForbiddenError
from contracts.oidc import PRESETS_BY_KIND
from core.crypto import get_cipher
from core.settings import get_settings
from db.models import AppUser, LegalConsent, OidcProvider, SystemSignup, UserIdentity
from db.space_models import Space
from modules.governance import oauth2_login, signup
from modules.governance.tokens import verify_token

GITHUB = PRESETS_BY_KIND["github"]
pytestmark = pytest.mark.integration


class FakeGitHub:
    def __init__(self, tag: str) -> None:
        self.user: dict[str, Any] = {"id": 4242, "login": f"octo{tag}", "name": "Octo Cat"}
        self.emails: list[dict[str, Any]] = []
        self.token_requests: list[dict[str, list[str]]] = []

    def handler(self, request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path == "/login/oauth/access_token":
            self.token_requests.append(parse_qs(request.content.decode()))
            return httpx.Response(200, json={"access_token": "gho_x", "token_type": "bearer"})
        assert request.headers["authorization"] == "Bearer gho_x"
        if path == "/user":
            return httpx.Response(200, json=self.user)
        if path == "/user/emails":
            return httpx.Response(200, json=self.emails)
        return httpx.Response(404)


@pytest.fixture
def env(monkeypatch: pytest.MonkeyPatch) -> Iterator[SimpleNamespace]:
    get_settings.cache_clear()
    engine = create_engine(get_settings().database_url)
    with engine.connect() as connection, connection.begin() as transaction:
        tag = uuid4().hex[:8]
        session = Session(connection, join_transaction_mode="create_savepoint")
        provider = OidcProvider(
            id=f"github_{tag}",
            tenant_id="default",
            display_name="GitHub",
            protocol="oauth2",
            issuer="https://github.com",
            client_id="gh_app",
            client_secret_enc=get_cipher().encrypt("gh-secret"),
            scopes=GITHUB.scopes,
            endpoints=oauth2_login.validate_endpoints(dict(GITHUB.endpoints)),
            claim_map=dict(GITHUB.claim_map),
            open_signup=True,
        )
        session.add(provider)
        session.merge(
            SystemSignup(
                id=1,
                enabled=True,
                domain_restricted=False,
                domains=[],
                legal={},
                legal_reconsent=False,
            )
        )
        session.commit()

        fake = FakeGitHub(tag)
        monkeypatch.setattr(oauth2_login, "_transport", httpx.MockTransport(fake.handler))
        monkeypatch.setattr(oauth2_login, "check_outbound_url", lambda url, rules: None)
        monkeypatch.setattr(auth.outbound_policy, "rules", lambda session: None)
        monkeypatch.setattr(
            auth, "SIGNUP_REG_PER_IP", auth.SharedThrottle(f"signup-reg-{tag}", 1000, 3600)
        )

        app = FastAPI()
        register_error_handlers(app)
        app.add_middleware(SessionMiddleware, secret_key="test-only")
        app.include_router(auth.router, prefix="/api/v1")
        app.dependency_overrides[deps.get_session] = lambda: session
        yield SimpleNamespace(
            tag=tag,
            session=session,
            provider=provider,
            fake=fake,
            email=f"octo-{tag}@example.com",
            client=TestClient(app, follow_redirects=False),
        )
        session.close()
        transaction.rollback()
    engine.dispose()
    get_settings.cache_clear()


def _login(env: SimpleNamespace, **params: str) -> dict[str, str]:
    start = env.client.get(f"/api/v1/auth/login/{env.provider.id}", params=params)
    assert start.status_code == 302, start.text
    query = {k: v[0] for k, v in parse_qs(urlsplit(start.headers["location"]).query).items()}
    env.authorize = query
    callback = env.client.get(
        f"/api/v1/auth/callback/{env.provider.id}",
        params={"code": "the-code", "state": query["state"]},
    )
    assert callback.status_code == 303, callback.text
    return {k: v[0] for k, v in parse_qs(urlsplit(callback.headers["location"]).fragment).items()}


def _policy(env: SimpleNamespace, **values: Any) -> None:
    row = env.session.get(SystemSignup, 1)
    for key, value in values.items():
        setattr(row, key, value)
    env.session.commit()


def _accounts(env: SimpleNamespace) -> list[AppUser]:
    return list(env.session.scalars(select(AppUser).where(AppUser.email == env.email)))


def _verified(env: SimpleNamespace) -> None:
    env.fake.user["email"] = f"public-{env.tag}@example.com"
    env.fake.emails = [
        {"email": f"other-{env.tag}@example.com", "primary": False, "verified": True},
        {"email": env.email, "primary": True, "verified": True},
    ]


def test_注册开着_第一次用_GitHub_登录就建自助注册的号(env: SimpleNamespace) -> None:
    _verified(env)
    fragment = _login(env)

    assert env.authorize["code_challenge_method"] == "S256" and env.authorize["state"]
    assert env.authorize["scope"] == "read:user user:email"
    (token_request,) = env.fake.token_requests
    assert token_request["code_verifier"][0]

    (user,) = _accounts(env)
    assert verify_token(fragment["access_token"]).actor_id == user.id
    assert (user.tenant_id, user.role, user.self_signup, user.email_verified) == (
        "default",
        "viewer",
        True,
        True,
    )
    assert user.display_name == "Octo Cat"
    assert env.session.scalar(select(Space.id).where(Space.owner_id == user.id)) is not None
    identity = env.session.scalars(
        select(UserIdentity).where(UserIdentity.user_id == user.id)
    ).one()
    assert identity.subject == "4242"

    assert not env.session.scalars(
        select(AppUser).where(AppUser.email == f"public-{env.tag}@example.com")
    ).first()

    assert verify_token(_login(env)["access_token"]).actor_id == user.id
    assert len(_accounts(env)) == 1


def test_注册关着不建号_说清原因(env: SimpleNamespace) -> None:
    _verified(env)
    _policy(env, enabled=False)
    fragment = _login(env)
    assert "access_token" not in fragment
    assert fragment["sso_error"] == signup.THIRD_PARTY_CLOSED
    assert _accounts(env) == []


def test_没有已验证的主邮箱_既不建号也不认已有账号(env: SimpleNamespace) -> None:
    env.session.add(
        AppUser(
            id=str(uuid4()),
            tenant_id="default",
            code=f"o{env.tag}",
            email=env.email,
            email_verified=True,
            self_signup=True,
        )
    )
    env.session.commit()
    env.fake.user["email"] = env.email
    env.fake.emails = [{"email": env.email, "primary": True, "verified": False}]
    fragment = _login(env)
    assert "access_token" not in fragment
    assert "已验证的邮箱" in fragment["sso_error"]
    assert not env.session.scalars(
        select(UserIdentity).where(UserIdentity.provider_id == env.provider.id)
    ).first()


def test_已验证邮箱相同_登录到已有账号_注册关着也行(env: SimpleNamespace) -> None:
    existing = AppUser(
        id=str(uuid4()),
        tenant_id="default",
        code=f"o{env.tag}",
        email=env.email,
        email_verified=True,
        self_signup=True,
        role="viewer",
    )
    env.session.add(existing)
    env.session.commit()
    _policy(env, enabled=False)
    _verified(env)
    fragment = _login(env)
    assert verify_token(fragment["access_token"]).actor_id == existing.id
    assert len(_accounts(env)) == 1


def test_域名名单对第三方邮箱同样生效(env: SimpleNamespace) -> None:
    _verified(env)
    _policy(env, domain_restricted=True, domains=["corp.example"])
    fragment = _login(env)
    assert fragment["sso_error"] == signup.DOMAIN_DENIED
    assert _accounts(env) == []


def test_注册页只列开放注册的登录方式_注册关着一个不列(env: SimpleNamespace) -> None:
    plain = OidcProvider(
        id=f"corp_{env.tag}",
        tenant_id="default",
        display_name="公司 SSO",
        issuer=f"https://idp-{env.tag}.example",
        client_id="c",
        client_secret_enc="x",
    )
    env.session.add(plain)
    env.session.commit()
    ids = [p["id"] for p in env.client.get("/api/v1/auth/signup").json()["providers"]]
    assert env.provider.id in ids and plain.id not in ids
    listed = next(
        p
        for p in env.client.get("/api/v1/auth/signup").json()["providers"]
        if p["id"] == env.provider.id
    )
    assert listed["icon"] == "github"
    _policy(env, enabled=False)
    assert env.client.get("/api/v1/auth/signup").json()["providers"] == []


def test_Google_没验证的邮箱不认() -> None:
    with pytest.raises(ForbiddenError) as caught:
        signup.check_third_party("a@example.com", False, "Google")
    assert (caught.value.params or {})["reason"] == "email_unverified"
    assert signup.check_third_party(" A@Example.com ", True, "Google") == "a@example.com"


def test_填了条文_第三方第一次建号要先在注册页勾同意(env: SimpleNamespace) -> None:
    _verified(env)
    terms = {"version": "v3", "content_zh": "条款", "content_en": ""}
    _policy(env, legal={"terms": terms, "privacy": {}})

    fragment = _login(env)
    assert fragment["sso_error"] == signup.LEGAL_REQUIRED
    assert _accounts(env) == []

    fragment = _login(env, accept_legal="1")
    (user,) = _accounts(env)
    assert verify_token(fragment["access_token"]).actor_id == user.id
    consents = env.session.scalars(select(LegalConsent).where(LegalConsent.user_id == user.id))
    assert [(c.kind, c.version) for c in consents] == [("terms", "v3")]

    other = f"late-{env.tag}@example.com"
    env.fake.user["id"] = 5151
    env.fake.emails = [{"email": other, "primary": True, "verified": True}]
    start = env.client.get(f"/api/v1/auth/login/{env.provider.id}", params={"accept_legal": "1"})
    state = parse_qs(urlsplit(start.headers["location"]).query)["state"][0]
    _policy(env, legal={"terms": {**terms, "version": "v4"}, "privacy": {}})
    callback = env.client.get(
        f"/api/v1/auth/callback/{env.provider.id}", params={"code": "c", "state": state}
    )
    fragment = {
        k: v[0] for k, v in parse_qs(urlsplit(callback.headers["location"]).fragment).items()
    }
    assert fragment["sso_error"] == signup.LEGAL_REQUIRED


def test_别的租户已有同邮箱_不再建号(env: SimpleNamespace) -> None:
    _verified(env)
    env.session.add(
        AppUser(id=str(uuid4()), tenant_id=f"t_{env.tag}", code=f"o{env.tag}", email=env.email)
    )
    env.session.commit()
    fragment = _login(env)
    assert fragment["sso_error"] == signup.THIRD_PARTY_TAKEN
    assert [u.tenant_id for u in _accounts(env)] == [f"t_{env.tag}"]


def test_同邮箱的管理员账号_不自动认_绑过的照常登录(env: SimpleNamespace) -> None:
    boss = AppUser(
        id=str(uuid4()),
        tenant_id="default",
        code=f"b{env.tag}",
        email=env.email,
        email_verified=True,
        role="admin",
    )
    env.session.add(boss)
    env.session.commit()
    _verified(env)
    fragment = _login(env)
    assert "access_token" not in fragment and "已经有账号" in fragment["sso_error"]
    assert not env.session.scalars(
        select(UserIdentity).where(UserIdentity.user_id == boss.id)
    ).first()

    env.session.add(
        UserIdentity(
            tenant_id="default",
            user_id=boss.id,
            provider_id=env.provider.id,
            issuer=f"https://github.com#{env.provider.id}",
            subject="4242",
            email=env.email,
        )
    )
    env.session.commit()
    assert verify_token(_login(env)["access_token"]).actor_id == boss.id


@pytest.mark.parametrize("source", ["sso", "admin_created"])
def test_同邮箱的非自助注册账号_不自动认(env: SimpleNamespace, source: str) -> None:

    member = AppUser(
        id=str(uuid4()),
        tenant_id="default",
        code=f"m{env.tag}",
        email=env.email,
        email_verified=True,
        role="viewer",
    )
    env.session.add(member)
    if source == "sso":
        env.session.add(
            UserIdentity(
                tenant_id="default",
                user_id=member.id,
                provider_id="corp-sso",
                issuer="https://sso.example.com",
                subject=f"s{env.tag}",
                email=env.email,
            )
        )
    env.session.commit()
    _verified(env)
    fragment = _login(env)
    assert "access_token" not in fragment and "已经有账号" in fragment["sso_error"]
    assert not env.session.scalars(
        select(UserIdentity).where(
            UserIdentity.user_id == member.id, UserIdentity.provider_id == env.provider.id
        )
    ).first()
    assert len(_accounts(env)) == 1


def test_开放注册只给_GitHub_Google_且只能接默认租户() -> None:
    from apps.api.main import create_app
    from modules.governance.tokens import issue_token

    admin = {
        "Authorization": f"Bearer {issue_token(actor_type='user', actor_id='boss', role='admin')}"
    }
    tag = uuid4().hex[:8]
    base = {
        "client_id": "c",
        "client_secret": "s",
        "open_signup": True,
        "protocol": "oauth2",
        "issuer": "https://github.com",
        "endpoints": dict(GITHUB.endpoints),
    }
    with TestClient(create_app()) as client:
        cases: list[tuple[dict[str, Any], str]] = [
            ({"tenant_id": f"t{tag}"}, "默认租户"),
            (
                {
                    "protocol": "oidc",
                    "issuer": "https://login.microsoftonline.com/x/v2.0",
                    "endpoints": {},
                },
                "GitHub、Google",
            ),
        ]
        for extra, words in cases:
            pid = f"p{tag}"
            body = {**base, "id": pid, "display_name": "x", **extra}
            saved = client.put(f"/api/v1/admin/oidc-providers/{pid}", json=body, headers=admin)
            assert saved.status_code == 400, saved.text
            assert words in saved.json()["error"]["message"]
