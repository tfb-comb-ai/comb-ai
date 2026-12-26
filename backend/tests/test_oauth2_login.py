from __future__ import annotations

import base64
import hashlib
import json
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
from contracts.errors import ForbiddenError, InvalidRequestError
from contracts.oidc import PRESETS_BY_KIND
from contracts.sso_pending import SsoBatchBind
from core.crypto import get_cipher
from core.settings import get_settings
from db.models import AppUser, IdentityKey, OidcProvider, SsoPendingClaim, UserIdentity
from modules.governance import identity_keys, oauth2_login, oidc, sso_pending, users
from modules.governance.tokens import verify_token

FEISHU = PRESETS_BY_KIND["feishu"]


TENANT_KEY = "tk_corp"


class FakeFeishu:
    def __init__(self) -> None:
        self.userinfo: dict[str, Any] = {}
        self.token_requests: list[dict[str, Any]] = []
        self.userinfo_auth: list[str] = []
        self.token_error: dict[str, Any] | None = None

    def handler(self, request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/authen/v2/oauth/token"):
            assert request.headers["content-type"].startswith("application/json")
            body = json.loads(request.content)
            self.token_requests.append(body)
            if self.token_error is not None:
                return httpx.Response(400, json=self.token_error)
            return httpx.Response(
                200,
                json={
                    "code": 0,
                    "access_token": "u-token",
                    "token_type": "Bearer",
                    "expires_in": 7200,
                },
            )
        if request.url.path.endswith("/authen/v1/user_info"):
            self.userinfo_auth.append(request.headers.get("authorization", ""))

            data = {"tenant_key": TENANT_KEY, **self.userinfo}
            data = {k: v for k, v in data.items() if v is not None}
            return httpx.Response(200, json={"code": 0, "msg": "success", "data": data})
        return httpx.Response(404)


@pytest.fixture
def env(monkeypatch: pytest.MonkeyPatch) -> Iterator[SimpleNamespace]:
    get_settings.cache_clear()
    engine = create_engine(get_settings().database_url)
    with engine.connect() as connection, connection.begin() as transaction:
        tag = uuid4().hex[:8]
        tenant = f"t_{tag}"
        session = Session(connection, join_transaction_mode="create_savepoint")
        provider = OidcProvider(
            id=f"feishu_{tag}",
            tenant_id=tenant,
            display_name="飞书",
            protocol="oauth2",
            issuer=f"https://open.feishu.cn/{tag}",
            client_id="cli_app",
            client_secret_enc=get_cipher().encrypt("app-secret"),
            scopes="",
            endpoints={**FEISHU.endpoints, "tenant_key": TENANT_KEY},
            claim_map=dict(FEISHU.claim_map),
            match=dict(FEISHU.match),
            key_map={},
            auto_provision=False,
            match_linked=FEISHU.match_linked,
        )

        sso = OidcProvider(
            id=f"corp_{tag}",
            tenant_id=tenant,
            display_name="公司 SSO",
            issuer=f"https://idp-{tag}.example",
            client_id="c",
            client_secret_enc="x",
        )

        admin = AppUser(
            id=str(uuid4()),
            tenant_id=tenant,
            code=f"admin{tag}",
            role="admin",
            email=f"boss-{tag}@corp.com",
        )

        zhang = AppUser(
            id=str(uuid4()),
            tenant_id=tenant,
            code=f"zhang{tag}",
            email=f" Zhang.San@Corp-{tag}.com ",
            display_name="张三",
        )

        wang = AppUser(
            id=str(uuid4()), tenant_id=tenant, code=f"wang{tag}", email=f"wang-{tag}@corp.com"
        )
        session.add_all([provider, sso, admin, zhang, wang])
        session.flush()
        session.add(
            UserIdentity(
                tenant_id=tenant,
                user_id=wang.id,
                provider_id=sso.id,
                issuer=sso.issuer,
                subject="corp-wang",
                email=wang.email,
            )
        )
        session.commit()

        fake = FakeFeishu()
        checked: list[str] = []
        monkeypatch.setattr(oauth2_login, "_transport", httpx.MockTransport(fake.handler))
        monkeypatch.setattr(
            oauth2_login, "check_outbound_url", lambda url, rules: checked.append(url)
        )
        monkeypatch.setattr(auth.outbound_policy, "rules", lambda session: None)
        monkeypatch.setattr(auth.spaces, "remember_person", lambda *args: None)
        monkeypatch.setattr(auth, "CODE_LOGIN_PER_IP", auth.SharedThrottle("code-ip-test", 1000))

        app = FastAPI()
        register_error_handlers(app)
        app.add_middleware(SessionMiddleware, secret_key="test-only")
        app.include_router(auth.router, prefix="/api/v1")
        app.dependency_overrides[deps.get_session] = lambda: session
        yield SimpleNamespace(
            tag=tag,
            tenant=tenant,
            session=session,
            provider=provider,
            sso=sso,
            admin=admin,
            zhang=zhang,
            wang=wang,
            fake=fake,
            checked=checked,
            client=TestClient(app, follow_redirects=False),
        )
        session.close()
        transaction.rollback()
    engine.dispose()
    get_settings.cache_clear()


def _login(env: SimpleNamespace, *, state: str | None = None) -> dict[str, str]:

    start = env.client.get(f"/api/v1/auth/login/{env.provider.id}")
    assert start.status_code == 302, start.text
    query = {k: v[0] for k, v in parse_qs(urlsplit(start.headers["location"]).query).items()}
    callback = env.client.get(
        f"/api/v1/auth/callback/{env.provider.id}",
        params={"code": "the-code", "state": state if state is not None else query["state"]},
    )
    assert callback.status_code == 303, callback.text
    env.last_authorize = query
    return {k: v[0] for k, v in parse_qs(urlsplit(callback.headers["location"]).fragment).items()}


def _user_of(fragment: dict[str, str]) -> str:
    assert "access_token" in fragment, fragment
    return verify_token(fragment["access_token"]).actor_id


def _feishu_identity(env: SimpleNamespace) -> list[UserIdentity]:
    return list(
        env.session.scalars(select(UserIdentity).where(UserIdentity.provider_id == env.provider.id))
    )


def _zhang(env: SimpleNamespace, **extra: Any) -> dict[str, Any]:
    return {"union_id": "on_zhang", "enterprise_email": f"zhang.san@corp-{env.tag}.com", **extra}


@pytest.mark.integration
def test_授权跳转带_state_和_PKCE_回调按_JSON_换令牌_从_data_里取用户信息(
    env: SimpleNamespace,
) -> None:
    env.fake.userinfo = _zhang(env, open_id="ou_zhang", name="张三")
    fragment = _login(env)

    authorize = env.last_authorize
    assert authorize["client_id"] == "cli_app"
    assert authorize["response_type"] == "code"
    assert authorize["code_challenge_method"] == "S256"
    assert authorize["redirect_uri"].endswith(f"/api/v1/auth/callback/{env.provider.id}")
    assert urlsplit(FEISHU.endpoints["authorization_endpoint"]).netloc == "accounts.feishu.cn"

    (token_request,) = env.fake.token_requests
    assert token_request["grant_type"] == "authorization_code"
    assert token_request["client_secret"] == "app-secret"
    assert token_request["code"] == "the-code"
    assert token_request["redirect_uri"] == authorize["redirect_uri"]

    digest = hashlib.sha256(token_request["code_verifier"].encode()).digest()
    assert base64.urlsafe_b64encode(digest).rstrip(b"=").decode() == authorize["code_challenge"]
    assert env.fake.userinfo_auth == ["Bearer u-token"]
    assert set(env.checked) >= {
        FEISHU.endpoints["authorization_endpoint"],
        FEISHU.endpoints["token_endpoint"],
        FEISHU.endpoints["userinfo_endpoint"],
    }

    assert _user_of(fragment) == env.zhang.id
    (identity,) = _feishu_identity(env)
    assert (identity.user_id, identity.subject) == (env.zhang.id, "on_zhang")

    assert identity.issuer == f"{env.provider.issuer}#{env.provider.id}"


@pytest.mark.integration
def test_认过一次之后按_union_id_认_企业邮箱改了也是同一个人(env: SimpleNamespace) -> None:
    env.fake.userinfo = _zhang(env)
    assert _user_of(_login(env)) == env.zhang.id
    env.fake.userinfo = _zhang(env, enterprise_email=f"new-{env.tag}@corp.com")
    assert _user_of(_login(env)) == env.zhang.id
    assert len(_feishu_identity(env)) == 1


@pytest.mark.integration
def test_邮箱比较两边同一种规整_不用_casefold(env: SimpleNamespace) -> None:

    env.zhang.email = f"Straße-{env.tag}@corp.com"
    env.session.commit()
    env.fake.userinfo = _zhang(env, enterprise_email=f"STRAßE-{env.tag}@CORP.COM")
    assert _user_of(_login(env)) == env.zhang.id


@pytest.mark.integration
def test_飞书没给企业邮箱就是匹配不到_不退回个人邮箱(env: SimpleNamespace) -> None:
    env.fake.userinfo = {"union_id": "on_zhang", "email": f"zhang.san@corp-{env.tag}.com"}
    fragment = _login(env)
    assert "access_token" not in fragment
    assert "开通" in fragment["sso_error"]
    assert "匹配规则" in fragment["sso_error"]
    assert _feishu_identity(env) == []


@pytest.mark.integration
@pytest.mark.parametrize("tenant_key", ["tk_other", None])
def test_企业编号对不上或没返回就拒绝(env: SimpleNamespace, tenant_key: str | None) -> None:

    env.fake.userinfo = _zhang(env, tenant_key=tenant_key)
    fragment = _login(env)
    assert "access_token" not in fragment
    assert "不属于这个系统接入的企业" in fragment["sso_error"]
    assert _feishu_identity(env) == []


@pytest.mark.integration
def test_没填企业编号的飞书登录方式谁都登不进来(env: SimpleNamespace) -> None:
    env.provider.endpoints = dict(FEISHU.endpoints)
    env.session.commit()
    env.fake.userinfo = _zhang(env)
    fragment = _login(env)
    assert "企业编号" in fragment["sso_error"]
    assert _feishu_identity(env) == []


@pytest.mark.integration
def test_对上两个账号就不认(env: SimpleNamespace) -> None:
    env.session.add(
        AppUser(
            id=str(uuid4()),
            tenant_id=env.tenant,
            code=f"zhang2{env.tag}",
            email=f"ZHANG.SAN@corp-{env.tag}.com",
        )
    )
    env.session.commit()
    env.fake.userinfo = _zhang(env)
    fragment = _login(env)
    assert "access_token" not in fragment
    assert "2 个账号" in fragment["sso_error"]
    assert _feishu_identity(env) == []


@pytest.mark.integration
def test_没有对得上的账号_没开自动开通就请管理员开通_开了就建(env: SimpleNamespace) -> None:
    env.fake.userinfo = {
        "union_id": "on_li",
        "name": "李四",
        "enterprise_email": f"li-{env.tag}@corp.com",
    }
    fragment = _login(env)
    assert "开通" in fragment["sso_error"]
    assert _feishu_identity(env) == []

    env.provider.auto_provision = True
    env.session.commit()
    user_id = _user_of(_login(env))
    created = env.session.get(AppUser, user_id)
    assert created is not None
    assert created.email == f"li-{env.tag}@corp.com"

    assert created.email_verified is True


def _pending(env: SimpleNamespace) -> list[SsoPendingClaim]:
    return list(
        env.session.scalars(
            select(SsoPendingClaim).where(SsoPendingClaim.provider_id == env.provider.id)
        )
    )


@pytest.mark.integration
def test_用公司_SSO_登录过的账号_飞书第一次登录自动认上(env: SimpleNamespace) -> None:

    env.fake.userinfo = {"union_id": "on_wang", "enterprise_email": f"WANG-{env.tag}@corp.com"}
    assert _user_of(_login(env)) == env.wang.id
    (identity,) = _feishu_identity(env)
    assert identity.user_id == env.wang.id
    assert _pending(env) == []


@pytest.mark.integration
def test_设了本地口令的账号_开关开着也自动认上(env: SimpleNamespace) -> None:
    env.zhang.password_hash = "pbkdf2$x"
    env.session.commit()
    env.fake.userinfo = _zhang(env)
    assert _user_of(_login(env)) == env.zhang.id


@pytest.mark.integration
def test_开关关着_已经登录过的账号不自动认_记进待处理(env: SimpleNamespace) -> None:
    env.provider.match_linked = False
    env.session.commit()
    env.fake.userinfo = {
        "union_id": "on_wang",
        "name": "王五",
        "enterprise_email": f"wang-{env.tag}@corp.com",
    }
    fragment = _login(env)
    assert "需要管理员先绑定" in fragment["sso_error"]
    assert _feishu_identity(env) == []
    (row,) = _pending(env)
    assert (row.reason, row.subject, row.display_name) == ("match_needs_link", "on_wang", "王五")
    assert row.candidates == [env.wang.id]


@pytest.mark.integration
def test_平台管理员账号永远不自动认_出现在待处理里(env: SimpleNamespace) -> None:
    env.zhang.role = "admin"
    env.session.commit()
    env.fake.userinfo = _zhang(env, name="张三")
    fragment = _login(env)
    assert "需要管理员先绑定" in fragment["sso_error"]
    assert _feishu_identity(env) == []
    (row,) = _pending(env)
    assert (row.reason, row.candidates, row.match_value) == (
        "match_admin",
        [env.zhang.id],
        f"zhang.san@corp-{env.tag}.com",
    )

    _login(env)
    (row,) = _pending(env)
    env.session.refresh(row)
    assert row.attempts == 2


@pytest.mark.integration
def test_账号已接这个登录方式的另一个身份_不认(env: SimpleNamespace) -> None:
    env.session.add(
        UserIdentity(
            tenant_id=env.tenant,
            user_id=env.zhang.id,
            provider_id=env.provider.id,
            issuer=f"{env.provider.issuer}#{env.provider.id}",
            subject="on_someone_else",
        )
    )
    env.session.commit()
    env.fake.userinfo = _zhang(env)
    assert "需要管理员先绑定" in _login(env)["sso_error"]
    assert [r.reason for r in _pending(env)] == ["match_same_provider"]


@pytest.mark.integration
def test_停用的账号不认(env: SimpleNamespace) -> None:
    env.zhang.enabled = False
    env.session.commit()
    env.fake.userinfo = _zhang(env)
    assert "停用" in _login(env)["sso_error"]
    assert [r.reason for r in _pending(env)] == ["match_disabled"]


@pytest.mark.integration
def test_用户能改的字段_开关不起作用(env: SimpleNamespace) -> None:

    env.provider.match = {"claim": "email", "target": "email"}
    env.session.commit()
    env.fake.userinfo = {"union_id": "on_wang", "email": f"wang-{env.tag}@corp.com"}
    assert "需要管理员先绑定" in _login(env)["sso_error"]


@pytest.mark.integration
def test_管理员处理待处理_绑定_新建_忽略(env: SimpleNamespace) -> None:
    env.zhang.role = "admin"
    env.session.commit()
    env.fake.userinfo = _zhang(env)
    _login(env)
    env.fake.userinfo = {
        "union_id": "on_li",
        "name": "李四",
        "enterprise_email": f"li-{env.tag}@corp.com",
    }
    _login(env)
    env.fake.userinfo = {"union_id": "on_zz", "enterprise_email": f"zz-{env.tag}@corp.com"}
    _login(env)
    rows = {r.subject: r for r in _pending(env)}
    assert set(rows) == {"on_zhang", "on_li", "on_zz"}

    sso_pending.bind(env.session, rows["on_zhang"].id, env.zhang.id, "boss")
    created = sso_pending.create_account(env.session, rows["on_li"].id, "boss")
    sso_pending.ignore(env.session, rows["on_zz"].id, "boss")
    env.session.commit()
    assert {r.subject: r.status for r in _pending(env)} == {
        "on_zhang": "bound",
        "on_li": "created",
        "on_zz": "ignored",
    }
    assert sso_pending.list_pending(env.session, env.provider.id) == []

    env.fake.userinfo = _zhang(env)
    assert _user_of(_login(env)) == env.zhang.id
    env.fake.userinfo = {"union_id": "on_li", "enterprise_email": f"li-{env.tag}@corp.com"}
    assert _user_of(_login(env)) == created.id
    assert created.role == "viewer"


@pytest.mark.integration
def test_批量绑定预览只列唯一精确的_管理员默认不绑(env: SimpleNamespace) -> None:
    env.provider.match_linked = False
    env.zhang.role = "admin"
    twin = AppUser(
        id=str(uuid4()), tenant_id=env.tenant, code=f"t1{env.tag}", email=f"dup-{env.tag}@corp.com"
    )
    twin2 = AppUser(
        id=str(uuid4()), tenant_id=env.tenant, code=f"t2{env.tag}", email=f"DUP-{env.tag}@corp.com"
    )
    env.session.add_all([twin, twin2])
    env.session.commit()
    for info in (
        _zhang(env),
        {"union_id": "on_wang", "enterprise_email": f"wang-{env.tag}@corp.com"},
        {"union_id": "on_dup", "enterprise_email": f"dup-{env.tag}@corp.com"},
        {"union_id": "on_none", "enterprise_email": f"none-{env.tag}@corp.com"},
    ):
        env.fake.userinfo = info
        _login(env)
    preview = {r.match_value: r for r in sso_pending.batch_preview(env.session, env.provider.id)}

    assert set(preview) == {f"zhang.san@corp-{env.tag}.com", f"wang-{env.tag}@corp.com"}
    assert preview[f"zhang.san@corp-{env.tag}.com"].admin is True
    assert preview[f"wang-{env.tag}@corp.com"].account.id == env.wang.id

    ids = [r.pending_id for r in preview.values()]
    result = sso_pending.batch_bind(env.session, SsoBatchBind(pending_ids=ids), "boss")
    assert (result.bound, result.skipped) == (1, 1)
    result = sso_pending.batch_bind(
        env.session,
        SsoBatchBind(
            pending_ids=ids, include_admins=[preview[f"zhang.san@corp-{env.tag}.com"].pending_id]
        ),
        "boss",
    )
    assert (result.bound, result.skipped) == (1, 1)
    env.session.commit()
    owners = {i.subject: i.user_id for i in _feishu_identity(env)}
    assert owners == {"on_wang": env.wang.id, "on_zhang": env.zhang.id}


@pytest.mark.integration
def test_别的登录方式目录导入的账号不是候选(env: SimpleNamespace) -> None:
    env.zhang.source_provider_id = env.sso.id
    env.zhang.external_id = f"oid-{env.tag}"
    env.session.commit()
    env.fake.userinfo = _zhang(env)
    fragment = _login(env)
    assert "access_token" not in fragment
    assert _feishu_identity(env) == []

    env.provider.auto_provision = True
    env.session.commit()
    fragment = _login(env)
    assert "已经有账号" in fragment["sso_error"]
    assert _feishu_identity(env) == []


def _define_emp(env: SimpleNamespace) -> None:
    with identity_keys.in_tenant(env.session, env.tenant):
        env.session.add(IdentityKey(id="emp", name="工号", created_by="t", updated_by="t"))
    env.provider.match = {"claim": "employee_no", "target": "key:emp"}


@pytest.mark.integration
def test_按权限键认账号(env: SimpleNamespace) -> None:
    _define_emp(env)
    env.zhang.manual_keys = {"emp": "E1001"}
    env.session.commit()
    env.fake.userinfo = {"union_id": "on_zhang", "employee_no": " e1001 "}
    assert _user_of(_login(env)) == env.zhang.id


@pytest.mark.integration
def test_权限键有冲突的账号不能按键认领(env: SimpleNamespace) -> None:

    _define_emp(env)
    env.sso.key_map = {"emp": {"claim": "employee_no", "take": "whole"}}
    env.zhang.manual_keys = {"emp": "E1001"}
    env.session.add(
        UserIdentity(
            tenant_id=env.tenant,
            user_id=env.zhang.id,
            provider_id=env.sso.id,
            issuer=env.sso.issuer,
            subject="corp-zhang",
            keys={"emp": {"value": "E2002", "rule": {"claim": "employee_no", "take": "whole"}}},
        )
    )
    env.session.commit()
    identity_keys.clear_holder_cache()
    env.fake.userinfo = {"union_id": "on_zhang", "employee_no": "E1001"}
    fragment = _login(env)
    assert "冲突" in fragment["sso_error"]
    assert _feishu_identity(env) == []


@pytest.mark.integration
def test_身份认到别的租户的账号就不签(env: SimpleNamespace) -> None:
    other = AppUser(id=str(uuid4()), tenant_id=f"o_{env.tag}", code=f"o{env.tag}")
    env.session.add(other)
    env.session.flush()
    env.session.add(
        UserIdentity(
            tenant_id=other.tenant_id,
            user_id=other.id,
            provider_id="elsewhere",
            issuer="https://shared.example",
            subject="s-1",
        )
    )
    env.session.commit()
    with pytest.raises(ForbiddenError, match="另一个租户"):
        users.upsert_from_claims(
            env.session,
            tenant_id=env.tenant,
            provider_id=env.provider.id,
            issuer="https://shared.example",
            subject="s-1",
            email=None,
            email_verified=False,
            display_name=None,
            auto_provision=True,
        )


@pytest.mark.integration
def test_state_对不上就不换令牌(env: SimpleNamespace) -> None:
    env.fake.userinfo = _zhang(env)
    fragment = _login(env, state="forged")
    assert "access_token" not in fragment
    assert "失效" in fragment["sso_error"]
    assert env.fake.token_requests == []


@pytest.mark.integration
def test_密钥不对_照回调的规矩翻成人话(env: SimpleNamespace) -> None:
    env.fake.token_error = {
        "code": 20002,
        "error": "invalid_client",
        "error_description": "The client secret is invalid.",
    }
    fragment = _login(env)
    assert "客户端 ID 或密钥不对" in fragment["sso_error"]
    assert "invalid_client" in fragment["sso_detail"]


@pytest.mark.integration
def test_飞书客户端里免登_用授权码直接换登录(env: SimpleNamespace) -> None:
    env.fake.userinfo = _zhang(env)
    response = env.client.post(f"/api/v1/auth/code/{env.provider.id}", json={"code": "jssdk-code"})
    assert response.status_code == 200, response.text
    assert verify_token(response.json()["access_token"]).actor_id == env.zhang.id
    (token_request,) = env.fake.token_requests
    assert token_request["code"] == "jssdk-code"
    assert "redirect_uri" not in token_request
    assert "code_verifier" not in token_request

    providers = env.client.get("/api/v1/auth/providers").json()
    mine = next(p for p in providers if p["id"] == env.provider.id)
    assert (mine["inapp"], mine["client_id"], mine["icon"]) == ("feishu", "cli_app", "feishu")


@pytest.mark.integration
def test_免登失败按接口错误回话(env: SimpleNamespace) -> None:
    env.fake.token_error = {"code": 20003, "error": "invalid_grant", "error_description": "used"}
    response = env.client.post(f"/api/v1/auth/code/{env.provider.id}", json={"code": "old"})
    assert response.status_code == 401
    assert "重新点一次" in response.text


@pytest.mark.integration
def test_免登按来源地址限流(env: SimpleNamespace, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(auth, "CODE_LOGIN_PER_IP", auth.SharedThrottle("code-ip-test", 3))
    env.fake.token_error = {"code": 20003, "error": "invalid_grant", "error_description": "used"}
    url = f"/api/v1/auth/code/{env.provider.id}"

    codes = [
        env.client.post(
            url,
            json={"code": "x"},
            headers={"x-forwarded-for": f"10.0.0.{i}", "x-real-ip": "203.0.113.9"},
        ).status_code
        for i in range(5)
    ]
    assert codes == [401, 401, 401, 429, 429]
    assert len(env.fake.token_requests) == 3


@pytest.mark.integration
def test_OIDC_登录方式不收客户端授权码(env: SimpleNamespace) -> None:
    response = env.client.post(f"/api/v1/auth/code/{env.sso.id}", json={"code": "x"})
    assert response.status_code == 400
    assert env.fake.token_requests == []


@pytest.mark.parametrize(
    "url",
    [
        "http://localhost.evil.example/token",
        "http://localhost@evil.example/token",
        "http://user:pw@localhost/token",
        "http://10.0.0.1/token",
        "ftp://localhost/token",
        "https://",
    ],
)
def test_地址只收_https_http_只给本机(url: str) -> None:
    endpoints = {**FEISHU.endpoints, "token_endpoint": url}
    with pytest.raises(InvalidRequestError):
        oauth2_login.validate_endpoints(endpoints)


@pytest.mark.parametrize("url", ["http://localhost:9000/t", "http://127.0.0.1/t", "http://[::1]/t"])
def test_本机地址可以用_http(url: str) -> None:
    endpoints = {**FEISHU.endpoints, "token_endpoint": url}
    assert oauth2_login.validate_endpoints(endpoints)["token_endpoint"] == url


def test_OIDC_的邮箱不因为选作匹配键就当已验证() -> None:

    provider = SimpleNamespace(
        id="corp",
        issuer="https://idp.example",
        protocol="oidc",
        claim_map={},
        endpoints={},
        match={"claim": "email", "target": "email"},
        display_name="公司 SSO",
    )
    identity = oidc.extract_identity(provider, {"sub": "s", "email": "a@corp.com"})  # type: ignore[arg-type]
    assert identity.email_verified is False
