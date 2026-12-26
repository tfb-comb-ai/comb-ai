from __future__ import annotations

from collections.abc import Iterator
from types import SimpleNamespace
from typing import Any
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

import httpx
import pytest
from authlib.integrations.base_client import OAuthError
from authlib.jose.errors import InvalidClaimError
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session
from starlette.middleware.sessions import SessionMiddleware

from apps.api import deps
from apps.api.routers import auth
from contracts.errors import ConflictError
from core.settings import get_settings
from db.models import AppUser, OidcProvider, UserIdentity
from modules.governance.tokens import Principal, verify_token

USER = SimpleNamespace(
    id="u-sso-1",
    role="viewer",
    tenant_id="default",
    auth_version=1,
    display_name="张三",
    code="zhangsan",
)
LINKER = SimpleNamespace(
    id="u-linker",
    role="admin",
    tenant_id="default",
    auth_version=3,
    display_name="李四",
    code="lisi",
)


class _FakeIdpClient:
    error: Exception | None = None
    redirect_uri: str | None = None

    async def authorize_redirect(self, request: Any, redirect_uri: str) -> Any:
        from fastapi.responses import RedirectResponse

        self.redirect_uri = redirect_uri
        return RedirectResponse("https://idp.example/authorize", status_code=302)

    async def authorize_access_token(self, request: Any) -> dict[str, Any]:
        if self.error is not None:
            raise self.error
        return {"userinfo": {"sub": "idp-subject-1", "email": "z@example.com", "name": "张三"}}


class _FakeSession:
    def __init__(self) -> None:
        self.rolled_back = False

    def rollback(self) -> None:
        self.rolled_back = True

    def get(self, model: Any, key: Any) -> None:

        return None


@pytest.fixture
def env(monkeypatch: pytest.MonkeyPatch) -> SimpleNamespace:
    provider = SimpleNamespace(
        id="corp",
        display_name="公司 SSO",
        tenant_id="default",
        issuer="https://idp.example",
        protocol="oidc",
        claim_map=None,
        key_map={},
        auto_provision=True,
    )
    idp = _FakeIdpClient()
    state = SimpleNamespace(
        idp=idp, session=_FakeSession(), upserted=[], linked=[], link_error=None, stamped=[]
    )

    def upsert(session: Any, **claims: Any) -> Any:
        state.upserted.append(claims)
        return USER

    def link_identity(session: Any, user: Any, **identity: Any) -> None:
        if state.link_error is not None:
            raise state.link_error
        state.linked.append((user.id, identity["subject"]))

    monkeypatch.setattr(auth.oidc, "get_provider", lambda session, provider_id: provider)
    monkeypatch.setattr(auth.outbound_policy, "rules", lambda session: None)
    monkeypatch.setattr(
        auth.oidc,
        "build_oauth_client",
        lambda provider, rules: SimpleNamespace(create_client=lambda name: idp),
    )
    monkeypatch.setattr(auth, "upsert_from_claims", upsert)
    monkeypatch.setattr(auth.spaces, "remember_person", lambda *args: None)
    monkeypatch.setattr(auth.users, "get_user", lambda session, tenant, user_id: LINKER)
    monkeypatch.setattr(auth.users, "link_identity", link_identity)
    monkeypatch.setattr(auth, "audit_record", lambda session, **kwargs: None)

    monkeypatch.setattr(
        auth,
        "_stamp_identity_keys",
        lambda session, provider, identity, userinfo: state.stamped.append(identity.subject),
    )

    app = FastAPI()
    app.add_middleware(SessionMiddleware, secret_key="test-only")
    app.include_router(auth.router, prefix="/api/v1")
    app.dependency_overrides[deps.get_session] = lambda: state.session
    app.dependency_overrides[deps.get_principal] = lambda: Principal(
        actor_type="user", actor_id=LINKER.id, role="admin", tenant_id="default"
    )
    state.client = TestClient(app, follow_redirects=False)
    return state


def _fragment(response: Any) -> dict[str, str]:
    assert response.status_code == 303, response.text
    location = urlsplit(response.headers["location"])
    assert (location.scheme, location.netloc, location.path) == ("", "", "/login")

    assert location.query == ""
    assert response.headers["cache-control"] == "no-store"
    return {key: values[0] for key, values in parse_qs(location.fragment).items()}


def test_callback_redirects_to_login_with_tokens_in_fragment(env: SimpleNamespace) -> None:
    response = env.client.get("/api/v1/auth/callback/corp?code=abc&state=xyz")

    fields = _fragment(response)
    assert verify_token(fields["access_token"], expect_kind="access").actor_id == USER.id
    assert verify_token(fields["refresh_token"], expect_kind="refresh").actor_id == USER.id
    assert fields["token_type"] == "Bearer" and int(fields["expires_in"]) > 0
    assert "linked" not in fields
    assert env.stamped == ["idp-subject-1"]

    assert "access_token" not in response.text


def test_link_started_with_token_binds_on_callback(env: SimpleNamespace) -> None:
    start = env.client.post("/api/v1/auth/link/corp")
    assert start.status_code == 200, start.text
    assert start.json() == {"redirect": "/api/v1/auth/login/corp"}

    fields = _fragment(env.client.get("/api/v1/auth/callback/corp?code=abc&state=xyz"))
    assert env.linked == [(LINKER.id, "idp-subject-1")] and env.upserted == []
    assert env.stamped == ["idp-subject-1"]
    assert fields["linked"] == "1"
    assert verify_token(fields["access_token"], expect_kind="access").actor_id == LINKER.id

    _fragment(env.client.get("/api/v1/auth/callback/corp?code=abc&state=xyz"))
    assert len(env.linked) == 1 and len(env.upserted) == 1


def test_an_abandoned_link_does_not_hijack_a_later_login(
    env: SimpleNamespace, monkeypatch: pytest.MonkeyPatch
) -> None:
    env.client.post("/api/v1/auth/link/corp")

    monkeypatch.setattr(auth, "LINK_TTL_SECONDS", -1)
    fields = _fragment(env.client.get("/api/v1/auth/callback/corp?code=abc&state=xyz"))
    assert env.linked == [] and len(env.upserted) == 1
    assert verify_token(fields["access_token"], expect_kind="access").actor_id == USER.id


def test_link_conflict_goes_back_with_the_reason_and_rolls_back(env: SimpleNamespace) -> None:
    env.link_error = ConflictError("这个身份已经绑在另一个账号上了")
    env.client.post("/api/v1/auth/link/corp")
    fields = _fragment(env.client.get("/api/v1/auth/callback/corp?code=abc&state=xyz"))
    assert fields["sso_error"] == "这个身份已经绑在另一个账号上了"
    assert fields["flow"] == "link"
    assert env.session.rolled_back
    assert env.stamped == []


def test_idp_refusal_says_who_to_ask_and_keeps_the_raw_reason_for_admins(
    env: SimpleNamespace,
) -> None:
    env.idp.error = OAuthError(error="access_denied", description="用户取消了授权")
    fields = _fragment(env.client.get("/api/v1/auth/callback/corp?error=access_denied&state=x"))
    assert fields["flow"] == "login"

    assert "公司 SSO 拒绝了这次登录" in fields["sso_error"]

    assert "公司 SSO（corp）" in fields["sso_detail"]
    assert "access_denied: 用户取消了授权" in fields["sso_detail"]
    assert env.session.rolled_back and env.upserted == [] and env.stamped == []


def test_microsoft_error_codes_become_instructions(env: SimpleNamespace) -> None:
    env.idp.error = OAuthError(
        error="access_denied",
        description="AADSTS50105: Your administrator has configured the application to block users",
    )
    fields = _fragment(env.client.get("/api/v1/auth/callback/corp?error=access_denied&state=x"))
    assert "企业应用 → 公司 SSO → 用户和组" in fields["sso_error"]
    assert "AADSTS50105" in fields["sso_detail"]


@pytest.mark.parametrize(
    ("error", "expect"),
    [
        (InvalidClaimError("iss"), "issuer"),
        (httpx.ConnectError("name resolution failed"), "连不上 公司 SSO"),
        (RuntimeError("boom"), "意外的错误"),
    ],
)
def test_other_failures_still_land_on_the_login_page(
    env: SimpleNamespace, error: Exception, expect: str
) -> None:

    env.idp.error = error
    fields = _fragment(env.client.get("/api/v1/auth/callback/corp?code=abc&state=xyz"))
    assert expect in fields["sso_error"]
    assert "请求编号" in fields["sso_detail"]
    assert env.session.rolled_back


def test_link_can_no_longer_be_started_by_a_plain_page_navigation(env: SimpleNamespace) -> None:

    assert env.client.get("/api/v1/auth/link/corp").status_code == 405


def test_callback_url_uses_the_public_address_when_configured(
    env: SimpleNamespace, monkeypatch: pytest.MonkeyPatch
) -> None:

    env.client.get("/api/v1/auth/login/corp")
    assert env.idp.redirect_uri == "http://testserver/api/v1/auth/callback/corp"
    monkeypatch.setattr(
        auth, "get_settings", lambda: SimpleNamespace(console_base_url="https://portal.example/")
    )
    env.client.get("/api/v1/auth/login/corp")
    assert env.idp.redirect_uri == "https://portal.example/api/v1/auth/callback/corp"


EMAIL_PREFIX = {"claim": "email", "take": "before_at"}
EMAIL_WHOLE = {"claim": "email", "take": "whole"}


class _UserinfoIdp(_FakeIdpClient):
    def __init__(self) -> None:
        self.userinfo: dict[str, Any] = {}

    async def authorize_access_token(self, request: Any) -> dict[str, Any]:
        return {"userinfo": dict(self.userinfo)}


@pytest.fixture
def real(monkeypatch: pytest.MonkeyPatch) -> Iterator[SimpleNamespace]:
    get_settings.cache_clear()
    engine = create_engine(get_settings().database_url)
    with engine.connect() as connection, connection.begin() as transaction:
        tag = uuid4().hex[:8]
        tenant = f"t_{tag}"
        session = Session(connection, join_transaction_mode="create_savepoint")
        provider = OidcProvider(
            id=f"corp_{tag}",
            tenant_id=tenant,
            display_name="公司 SSO",
            issuer=f"https://idp-{tag}.example",
            client_id="c",
            client_secret_enc="x",
            key_map={"emp": EMAIL_PREFIX},
            auto_provision=True,
        )
        linker = AppUser(
            id=str(uuid4()), tenant_id=tenant, code=f"linker{tag}", email=f"linker{tag}@x.example"
        )
        session.add_all([provider, linker])
        session.commit()
        idp = _UserinfoIdp()
        monkeypatch.setattr(auth.outbound_policy, "rules", lambda session: None)
        monkeypatch.setattr(
            auth.oidc,
            "build_oauth_client",
            lambda provider, rules: SimpleNamespace(create_client=lambda name: idp),
        )
        monkeypatch.setattr(auth.spaces, "remember_person", lambda *args: None)
        monkeypatch.setattr(auth, "audit_record", lambda session, **kwargs: None)

        app = FastAPI()
        app.add_middleware(SessionMiddleware, secret_key="test-only")
        app.include_router(auth.router, prefix="/api/v1")
        app.dependency_overrides[deps.get_session] = lambda: session
        app.dependency_overrides[deps.get_principal] = lambda: Principal(
            actor_type="user", actor_id=linker.id, role="viewer", tenant_id=tenant
        )
        yield SimpleNamespace(
            tag=tag,
            tenant=tenant,
            session=session,
            provider=provider,
            linker=linker,
            idp=idp,
            client=TestClient(app, follow_redirects=False),
            callback=f"/api/v1/auth/callback/{provider.id}?code=abc&state=xyz",
        )
        session.close()
        transaction.rollback()
    engine.dispose()
    get_settings.cache_clear()


def _identity(real: SimpleNamespace, subject: str) -> UserIdentity:
    row: UserIdentity = real.session.scalars(
        select(UserIdentity).where(
            UserIdentity.issuer == real.provider.issuer, UserIdentity.subject == subject
        )
    ).one()
    real.session.refresh(row)
    return row


@pytest.mark.integration
def test_login_stamps_identity_keys(real: SimpleNamespace) -> None:
    real.idp.userinfo = {"sub": "s1", "email": f"li.si.{real.tag}@corp.com", "name": "李四"}
    _fragment(real.client.get(real.callback))
    assert _identity(real, "s1").keys == {
        "emp": {"value": f"li.si.{real.tag}", "rule": EMAIL_PREFIX}
    }

    real.idp.userinfo = {"sub": "s1", "name": "李四"}
    _fragment(real.client.get(real.callback))
    assert _identity(real, "s1").keys == {}


@pytest.mark.integration
def test_login_refreshes_the_stored_email_so_a_later_provider_save_cannot_revert_it(
    real: SimpleNamespace,
) -> None:

    from modules.governance import identity_keys

    real.idp.userinfo = {"sub": "s6", "email": f"old.{real.tag}@corp.com"}
    _fragment(real.client.get(real.callback))
    real.idp.userinfo = {"sub": "s6", "email": f"new.{real.tag}@corp.com"}
    _fragment(real.client.get(real.callback))
    identity = _identity(real, "s6")
    assert identity.email == f"new.{real.tag}@corp.com"
    stamped = {"emp": {"value": f"new.{real.tag}", "rule": EMAIL_PREFIX}}
    assert identity.keys == stamped

    assert identity_keys.restamp_from_email(real.session, real.provider) == 0
    assert _identity(real, "s6").keys == stamped

    real.idp.userinfo = {"sub": "s6", "name": "李四"}
    _fragment(real.client.get(real.callback))
    identity = _identity(real, "s6")
    assert identity.email == "" and identity.keys == {}
    assert identity_keys.restamp_from_email(real.session, real.provider) == 0
    assert _identity(real, "s6").keys == {}


@pytest.mark.integration
def test_login_rewrites_keys_with_the_current_rule(real: SimpleNamespace) -> None:

    real.idp.userinfo = {"sub": "s2", "email": f"wang.{real.tag}@corp.com"}
    _fragment(real.client.get(real.callback))
    assert _identity(real, "s2").keys["emp"]["rule"] == EMAIL_PREFIX

    real.provider.key_map = {"mail": EMAIL_WHOLE}
    real.session.commit()
    _fragment(real.client.get(real.callback))
    assert _identity(real, "s2").keys == {
        "mail": {"value": f"wang.{real.tag}@corp.com", "rule": EMAIL_WHOLE}
    }


@pytest.mark.integration
def test_login_does_not_touch_the_other_identities_of_the_same_user(real: SimpleNamespace) -> None:

    real.idp.userinfo = {"sub": "s3", "email": f"zhao.{real.tag}@corp.com"}
    _fragment(real.client.get(real.callback))
    user_id = _identity(real, "s3").user_id

    other = UserIdentity(
        tenant_id=real.tenant,
        user_id=user_id,
        provider_id="other",
        issuer="https://other-idp.example",
        subject="o3",
        keys={"emp": {"value": "old", "rule": EMAIL_PREFIX}},
    )
    real.session.add(other)
    real.session.commit()
    _fragment(real.client.get(real.callback))
    real.session.refresh(other)
    assert other.keys == {"emp": {"value": "old", "rule": EMAIL_PREFIX}}


@pytest.mark.integration
def test_link_stamps_identity_keys(real: SimpleNamespace) -> None:
    real.idp.userinfo = {"sub": "s4", "email": f"qian.{real.tag}@corp.com"}
    assert real.client.post(f"/api/v1/auth/link/{real.provider.id}").status_code == 200
    fields = _fragment(real.client.get(real.callback))
    assert fields["linked"] == "1"
    identity = _identity(real, "s4")
    assert identity.user_id == real.linker.id
    assert identity.keys == {"emp": {"value": f"qian.{real.tag}", "rule": EMAIL_PREFIX}}

    real.idp.userinfo = {"sub": "s4", "email": f"qian.new.{real.tag}@corp.com"}
    real.client.post(f"/api/v1/auth/link/{real.provider.id}")
    _fragment(real.client.get(real.callback))
    assert _identity(real, "s4").keys["emp"]["value"] == f"qian.new.{real.tag}"


@pytest.mark.integration
def test_refused_link_does_not_stamp_the_identity_of_another_account(
    real: SimpleNamespace,
) -> None:

    victim = AppUser(id=str(uuid4()), tenant_id=real.tenant, code=f"victim{real.tag}")
    real.session.add(victim)
    real.session.flush()
    kept = {"emp": {"value": "kept", "rule": EMAIL_PREFIX}}
    real.session.add(
        UserIdentity(
            tenant_id=real.tenant,
            user_id=victim.id,
            provider_id=real.provider.id,
            issuer=real.provider.issuer,
            subject="s5",
            keys=kept,
        )
    )
    real.session.commit()

    real.idp.userinfo = {"sub": "s5", "email": f"evil.{real.tag}@corp.com"}
    real.client.post(f"/api/v1/auth/link/{real.provider.id}")
    fields = _fragment(real.client.get(real.callback))
    assert fields["flow"] == "link" and "sso_error" in fields
    assert _identity(real, "s5").keys == kept
