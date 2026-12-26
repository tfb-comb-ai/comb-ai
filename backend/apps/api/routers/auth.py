from __future__ import annotations

import time
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, NamedTuple
from urllib.parse import urlencode

import httpx
from authlib.integrations.base_client import OAuthError
from authlib.jose.errors import JoseError
from fastapi import APIRouter, Form, Request
from fastapi.responses import RedirectResponse, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import delete, func, select, text
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from apps.api.deps import PrincipalDep, SessionDep, client_ip
from contracts.errors import (
    AppError,
    ConflictError,
    ErrorCode,
    ForbiddenError,
    InvalidRequestError,
    RateLimitedError,
    UnauthenticatedError,
)
from contracts.oidc import PRESETS_BY_KIND, PROTOCOL_OAUTH2, match_preset
from contracts.signup import (
    LegalConsentRequest,
    LegalStatus,
    SignupCodeRequest,
    SignupProvider,
    SignupRequest,
    SignupStatus,
)
from core.logging import get_logger
from core.settings import get_settings
from db.models import AppUser, AuthAttempt, OidcProvider, RevokedRefreshToken, UserIdentity
from db.session import side_transaction
from modules.data_platform import outbound_policy
from modules.governance import (
    identity_keys,
    oauth2_login,
    oidc,
    session_policy,
    signup,
    spaces,
    sso_errors,
    sso_pending,
    users,
)
from modules.governance.audit import record as audit_record
from modules.governance.clients import exchange_credentials
from modules.governance.tokens import Principal, issue_token, verify_refresh
from modules.governance.users import authenticate, live_state, upsert_from_claims

router = APIRouter(prefix="/auth", tags=["auth"])
logger = get_logger(__name__)


class ProviderOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    display_name: str
    icon: str = "generic"

    inapp: str = ""

    client_id: str = ""


class TokenPair(BaseModel):
    model_config = ConfigDict(extra="forbid")

    access_token: str
    refresh_token: str | None = None
    token_type: str = "Bearer"
    expires_in: int


class WhoAmI(BaseModel):
    model_config = ConfigDict(extra="forbid")

    tenant_id: str

    actor_type: str
    actor_id: str
    role: str
    display_name: str

    audience: str | None = None
    client_id: str | None = None
    scopes: list[str] | None = None

    legal_reconsent: bool = False


@router.get("/providers", response_model=list[ProviderOut], summary="列出可用的登录方式")
def list_providers(session: SessionDep) -> list[ProviderOut]:
    """登录页用。只返回展示信息，不含任何密钥。"""
    return [
        ProviderOut(
            id=p.id, display_name=p.display_name, icon=p.icon, inapp=p.inapp, client_id=p.client_id
        )
        for p in oidc.list_enabled_providers(session)
    ]


def _callback_url(request: Request, provider_id: str) -> str:

    base = get_settings().console_base_url.rstrip("/")
    path = request.app.url_path_for("oidc_callback", provider_id=provider_id)
    return (
        f"{base}{path}" if base else str(request.url_for("oidc_callback", provider_id=provider_id))
    )


@router.get("/login/{provider_id}", name="oidc_start", summary="跳转到 OIDC 提供商授权")
async def login(
    provider_id: str, request: Request, session: SessionDep, accept_legal: bool = False
) -> RedirectResponse:
    """`accept_legal`：注册页上勾了同意用户协议和隐私政策再点第三方注册。记下当时的条文版本
    （服务端 session，回调时一次性取走），第一次建号时核对；从登录页直接点的不带，新人建不了号。"""

    def prepare() -> Any:

        if accept_legal:
            request.session[LEGAL_SESSION_KEY] = {
                "versions": signup.current_versions(session),
                "at": time.time(),
            }
        else:
            request.session.pop(LEGAL_SESSION_KEY, None)
        provider = oidc.get_provider(session, provider_id)
        rules = outbound_policy.rules(session)
        if provider.protocol == PROTOCOL_OAUTH2:
            url = oauth2_login.authorize_url(
                provider, request, _callback_url(request, provider_id), rules
            )
            return RedirectResponse(url, status_code=302)
        return oidc.build_oauth_client(provider, rules).create_client(provider.id)

    client = await run_in_threadpool(prepare)
    if isinstance(client, RedirectResponse):
        return client
    response: RedirectResponse = await client.authorize_redirect(
        request, _callback_url(request, provider_id)
    )
    return response


LEGAL_SESSION_KEY = "signup_legal"
LEGAL_TTL_SECONDS = 600


def _pending_legal(value: Any) -> dict[str, str] | None:
    if not isinstance(value, dict) or not isinstance(value.get("versions"), dict):
        return None
    started = value.get("at")
    if not isinstance(started, int | float) or not 0 <= time.time() - started <= LEGAL_TTL_SECONDS:
        return None
    return {str(k): str(v) for k, v in value["versions"].items()}


LINK_SESSION_KEY = "oidc_link"


LINK_TTL_SECONDS = 600


class LinkStart(BaseModel):
    model_config = ConfigDict(extra="forbid")

    redirect: str


@router.post(
    "/link/{provider_id}", response_model=LinkStart, summary="开始把这个登录方式绑到当前账号"
)
def link(provider_id: str, request: Request, principal: PrincipalDep) -> LinkStart:
    """和登录走同一条授权跳转，**区别只在回来之后做什么**。

    绑定之前必须已经登录：登录是"你是谁"，绑定是"再给已经确认过的你加一条入口"。
    绑定人存在服务端 session 里而不是 URL 上——放 URL 上的话，任何人构造一个
    回调链接就能把自己的身份绑到别人账号上。

    **前端带着令牌发这个请求，再整页跳到返回的地址**。以前是整页跳到 GET 这个接口：
    整页跳转带不上存在浏览器里的令牌，永远是“要先登录才能绑定”，绑定从来没成功过（2026-11-04）。
    session cookie 由这个响应种下（同源请求），之后的整页跳转和回调都带着它。
    """
    if principal.actor_type != "user":
        raise UnauthenticatedError("要先登录才能绑定")
    request.session[LINK_SESSION_KEY] = {"user": principal.actor_id, "at": time.time()}
    return LinkStart(redirect=request.url_for("oidc_start", provider_id=provider_id).path)


def _pending_link(value: Any) -> str | None:

    if not isinstance(value, dict):
        return None
    user, started = value.get("user"), value.get("at")
    if not isinstance(user, str) or not isinstance(started, int | float):
        return None
    return user if 0 <= time.time() - started <= LINK_TTL_SECONDS else None


@router.get("/callback/{provider_id}", name="oidc_callback", summary="OIDC 回调")
async def callback(provider_id: str, request: Request, session: SessionDep) -> RedirectResponse:
    """校验 id_token → 找到/创建用户 → 签发我们自己的 JWT，带着它跳回登录页。

    这一步之后，下游全部鉴权逻辑都与提供商无关。

    **绑定走的是同一个回调**：session 里留了绑定人就当绑定处理，绑完把标记清掉。
    分成两个回调地址的话，IdP 那边要各登记一遍，而人只会记得登记一个。

    出错（身份已绑在别的账号上、IdP 那边拒绝、state 对不上）也跳回登录页、带上原因，
    不让浏览器停在一页错误 JSON 上；这时这次请求里写过的东西全部回滚。
    """

    link_user_id = _pending_link(request.session.pop(LINK_SESSION_KEY, None))
    legal = _pending_legal(request.session.pop(LEGAL_SESSION_KEY, None))
    flow = "link" if link_user_id else "login"
    label = provider_id
    try:
        label = (
            await run_in_threadpool(oidc.get_provider, session, provider_id)
        ).display_name or provider_id
        return await _complete(provider_id, request, session, link_user_id, legal)
    except AppError as exc:
        failure = (exc.message, f"{exc.code.value}: {exc.message}")
    except OAuthError as exc:
        raw = f"{exc.error}: {exc.description or ''}".strip()
        failure = (sso_errors.explain(exc.error or "", exc.description or "", label), raw)
    except JoseError as exc:
        failure = (sso_errors.explain_token(str(exc), label), f"id_token: {exc}")
    except httpx.HTTPError as exc:
        failure = (sso_errors.UNREACHABLE.format(provider=label), f"{type(exc).__name__}: {exc}")
    except Exception as exc:
        logger.exception("sso_callback_crashed", provider=provider_id, flow=flow)
        failure = (sso_errors.UNEXPECTED, f"{type(exc).__name__}")
    await run_in_threadpool(session.rollback)
    message, raw = failure
    logger.warning("sso_callback_failed", provider=provider_id, flow=flow, reason=raw[:500])
    request_id = getattr(request.state, "request_id", "")
    detail = "；".join(
        (
            f"时间 {datetime.now(timezone.utc):%Y-%m-%d %H:%M:%S} UTC",
            f"登录方式 {label}（{provider_id}）",
            "绑定" if flow == "link" else "登录",
            f"请求编号 {request_id}",
            f"原因 {raw}",
        )
    )
    return _back_with_error(message, flow, detail)


async def _complete(
    provider_id: str,
    request: Request,
    session: Session,
    link_user_id: str | None,
    legal: dict[str, str] | None = None,
) -> RedirectResponse:
    def prepare() -> tuple[OidcProvider, Any, Any]:

        provider = oidc.get_provider(session, provider_id)
        rules = outbound_policy.rules(session)
        if provider.protocol == PROTOCOL_OAUTH2:
            return provider, None, oauth2_login.complete(provider, request, rules)
        return provider, oidc.build_oauth_client(provider, rules).create_client(provider.id), None

    provider, client, userinfo = await run_in_threadpool(prepare)
    if client is not None:
        token = await client.authorize_access_token(request)
        userinfo = token.get("userinfo") or await client.userinfo(token=token)

    visitor = _Visitor(client_ip(request), request.headers.get("user-agent", ""), legal)
    return await run_in_threadpool(_finish, session, provider, userinfo, link_user_id, visitor)


class _Visitor(NamedTuple):
    peer: str = ""
    user_agent: str = ""
    legal: dict[str, str] | None = None


def _finish(
    session: Session,
    provider: OidcProvider,
    userinfo: Any,
    link_user_id: str | None,
    visitor: _Visitor | None = None,
) -> RedirectResponse:

    identity = oidc.extract_identity(provider, dict(userinfo))

    if link_user_id:
        user = users.get_user(session, provider.tenant_id, link_user_id)
        users.link_identity(
            session,
            user,
            provider_id=provider.id,
            issuer=identity.issuer,
            subject=identity.subject,
            email=identity.email or "",
        )

        _stamp_identity_keys(session, provider, identity, userinfo)
        audit_record(
            session,
            actor=Principal(
                actor_type="user",
                actor_id=user.id,
                role=user.role,
                tenant_id=user.tenant_id,
                display_name=user.display_name or user.code,
            ),
            action="user.identity_link",
            resource=user.code,
            detail={"provider": provider.id, "issuer": identity.issuer},
        )
        return _back_to_login(_pair(session, user), linked=True)

    return _back_to_login(
        _pair(session, _sign_in(session, provider, identity, userinfo, visitor=visitor))
    )


def _sign_in(
    session: Session,
    provider: OidcProvider,
    identity: oidc.OidcIdentity,
    userinfo: Any,
    *,
    visitor: _Visitor | None = None,
) -> AppUser:

    if getattr(provider, "open_signup", False):
        return _sign_up(session, provider, identity, userinfo, visitor or _Visitor())
    match = oidc.match_rule(provider)
    value = oidc.match_value(provider, dict(userinfo)) if match else None
    try:
        user = upsert_from_claims(
            session,
            tenant_id=provider.tenant_id,
            provider_id=provider.id,
            issuer=identity.issuer,
            subject=identity.subject,
            email=identity.email,
            email_verified=identity.email_verified,
            display_name=identity.display_name,
            external_id=identity.external_id,
            auto_provision=provider.auto_provision,
            match_target=match[1] if match else None,
            match_value=value,
            match_linked=oidc.linked_claim_ok(provider),
        )
    except (ForbiddenError, ConflictError) as exc:
        reason = str((exc.params or {}).get("reason") or "")
        if match and reason in sso_pending.RECORDED:
            session.rollback()
            sso_pending.record(session, provider, identity, value, reason, exc.message)
            session.commit()
        raise
    _stamp_identity_keys(session, provider, identity, userinfo)

    spaces.remember_person(session, user.tenant_id, user.id, user.display_name or user.code)
    return user


def _sign_up(
    session: Session,
    provider: OidcProvider,
    identity: oidc.OidcIdentity,
    userinfo: Any,
    visitor: _Visitor,
) -> AppUser:

    label = provider.display_name or provider.id
    email = signup.check_third_party(identity.email, identity.email_verified, label)
    created: list[bool] = []
    linked = session.scalar(
        select(UserIdentity.id).where(
            UserIdentity.issuer == identity.issuer, UserIdentity.subject == identity.subject
        )
    )

    def before_create() -> None:
        signup.before_third_party_create(session, email, visitor.legal)

        if not SIGNUP_REG_PER_IP.allow(session, visitor.peer):
            raise RateLimitedError("尝试太多次，请稍后再试")
        created.append(True)

    user = upsert_from_claims(
        session,
        tenant_id=provider.tenant_id,
        provider_id=provider.id,
        issuer=identity.issuer,
        subject=identity.subject,
        email=email,
        email_verified=True,
        display_name=identity.display_name or email.split("@", 1)[0],
        auto_provision=True,
        before_create=before_create,
    )

    if linked is None and not created and (user.role == "admin" or not user.self_signup):
        raise ForbiddenError(
            signup.THIRD_PARTY_ADMIN.format(provider=label),
            params={"reason": "admin_needs_link" if user.role == "admin" else "needs_link"},
        )
    if created:
        signup.finish_third_party(
            session, user, provider.id, ip=visitor.peer, user_agent=visitor.user_agent
        )
    _stamp_identity_keys(session, provider, identity, userinfo)
    spaces.remember_person(session, user.tenant_id, user.id, user.display_name or user.code)
    return user


class SharedThrottle:
    def __init__(self, name: str, limit: int, window: int = 60) -> None:
        self.name, self.limit, self.window = name, limit, window

    def _count(self, own: Session, key: str) -> int:
        since = func.now() - text(f"interval '{int(self.window)} seconds'")
        return (
            own.scalar(
                select(func.count())
                .select_from(AuthAttempt)
                .where(AuthAttempt.key == f"{self.name}:{key}", AuthAttempt.created_at > since)
            )
            or 0
        )

    def full(self, session: Session, key: str) -> bool:

        with side_transaction(session) as own:
            return self._count(own, key) >= self.limit

    def hit(self, session: Session, key: str) -> None:
        with side_transaction(session) as own:
            own.execute(
                delete(AuthAttempt).where(
                    AuthAttempt.created_at < func.now() - text("interval '1 hour'")
                )
            )
            own.add(AuthAttempt(key=f"{self.name}:{key}"))

    def allow(self, session: Session, key: str) -> bool:

        if self.full(session, key):
            return False
        self.hit(session, key)
        return True


CODE_LOGIN_PER_IP = SharedThrottle("code-ip", 10)
CODE_LOGIN_PER_PROVIDER = SharedThrottle("code-provider", 600)


class CodeLogin(BaseModel):
    model_config = ConfigDict(extra="forbid")

    code: str = Field(min_length=1, max_length=512)


@router.post(
    "/code/{provider_id}", response_model=TokenPair, summary="用客户端里拿到的授权码登录（免登）"
)
def code_login(
    provider_id: str, body: CodeLogin, request: Request, session: SessionDep
) -> TokenPair:
    """在飞书客户端里打开平台时，登录页用飞书 JSSDK 的 `requestAccess` 静默拿到授权码，
    交到这里换登录
    （设计 MCP 对外接入 §7.4）。换令牌、取用户信息、认人和回调是同一条路，只是授权码不是从授权地址
    回来的：没有回调地址和 PKCE verifier。

    只给能免登的登录方式（预置里写了 `inapp`）：别的登录方式的授权码只该从回调进来。
    出错按普通接口回错误（登录页自己显示），话和回调里的一样。
    """

    ip = client_ip(request)
    if not CODE_LOGIN_PER_IP.allow(session, ip) or not CODE_LOGIN_PER_PROVIDER.allow(
        session, provider_id
    ):
        raise RateLimitedError("登录尝试太频繁，请稍后再试")
    provider = oidc.get_provider(session, provider_id)
    preset = PRESETS_BY_KIND[match_preset(provider.issuer, provider.protocol)]
    if provider.protocol != PROTOCOL_OAUTH2 or not preset.inapp:
        raise InvalidRequestError("这个登录方式不支持在客户端里免登")
    label = provider.display_name or provider_id
    try:
        userinfo = oauth2_login.exchange(provider, body.code, outbound_policy.rules(session))
    except OAuthError as exc:
        logger.warning("sso_code_login_failed", provider=provider_id, reason=str(exc)[:500])
        raise UnauthenticatedError(
            sso_errors.explain(exc.error or "", exc.description or "", label),
            params={"reason": exc.error or ""},
        ) from None
    except httpx.HTTPError as exc:
        logger.warning("sso_code_login_failed", provider=provider_id, reason=type(exc).__name__)
        raise UnauthenticatedError(sso_errors.UNREACHABLE.format(provider=label)) from None
    identity = oidc.extract_identity(provider, dict(userinfo))
    return _pair(session, _sign_in(session, provider, identity, userinfo))


def _stamp_identity_keys(
    session: Session, provider: OidcProvider, identity: oidc.OidcIdentity, userinfo: Any
) -> None:

    row = session.scalars(
        select(UserIdentity).where(
            UserIdentity.issuer == identity.issuer, UserIdentity.subject == identity.subject
        )
    ).first()
    if row is None:
        return
    row.keys = identity_keys.stamp(provider, dict(userinfo))

    row.email = identity.email or ""

    session.flush()


def _back_to_login(pair: TokenPair, *, linked: bool = False) -> RedirectResponse:

    fields: dict[str, Any] = {k: v for k, v in pair.model_dump().items() if v is not None}
    if linked:
        fields["linked"] = "1"
    return _redirect_with_fragment(fields)


def _back_with_error(message: str, flow: str, detail: str = "") -> RedirectResponse:

    fields = {"sso_error": message[:400], "flow": flow}
    if detail:
        fields["sso_detail"] = detail[:800]
    return _redirect_with_fragment(fields)


def _redirect_with_fragment(fields: dict[str, Any]) -> RedirectResponse:
    response = RedirectResponse(f"/login#{urlencode(fields)}", status_code=303)
    response.headers["Cache-Control"] = "no-store"
    response.headers["Referrer-Policy"] = "no-referrer"
    return response


PASSWORD_LOGIN_PER_IP = SharedThrottle("pw-ip", 30)
PASSWORD_LOGIN_PER_ACCOUNT = SharedThrottle("pw-acct", 5)


@router.post("/password", response_model=TokenPair, summary="用登录码/邮箱 + 口令登录")
def password_login(
    request: Request, session: SessionDep, username: str = Form(...), password: str = Form(...)
) -> TokenPair:
    """本地口令登录。

    **为什么要有它。** 原来唯一的登录路径是 OIDC，于是"还没接上 IdP"和
    "没人能进系统"是同一件事——登录页上只有一句"还没有配置登录方式"。
    第一个管理员用 `scripts/create_admin.py` 从命令行开出来。

    自助注册（默认关）建出来的账号也走这里登录：登录名写邮箱即可。
    """

    peer, account = client_ip(request), username.strip().lower()[:256]
    if PASSWORD_LOGIN_PER_IP.full(session, peer) or PASSWORD_LOGIN_PER_ACCOUNT.full(
        session, account
    ):
        raise RateLimitedError("登录失败次数太多，请稍后再试")
    try:
        user = authenticate(session, username=username, password=password)
    except UnauthenticatedError:
        PASSWORD_LOGIN_PER_IP.hit(session, peer)
        PASSWORD_LOGIN_PER_ACCOUNT.hit(session, account)
        raise
    spaces.remember_person(session, user.tenant_id, user.id, user.display_name or user.code)
    return _pair(session, user)


SIGNUP_CODE_PER_IP = SharedThrottle("signup-ip", 200, 3600)
SIGNUP_CODE_PER_EMAIL = SharedThrottle("signup-mail", 5, 3600)


SIGNUP_FAIL_PER_EMAIL = SharedThrottle("signup-fail", 30, 3600)

SIGNUP_REG_PER_IP = SharedThrottle("signup-reg-ip", 200, 3600)


@router.get("/signup", response_model=SignupStatus, summary="开放注册开没开（登录页用）")
def signup_status(session: SessionDep) -> SignupStatus:
    enabled = signup.get(session).enabled
    return SignupStatus(
        enabled=enabled,
        turnstile_site_key=signup.site_key(session),
        providers=[
            SignupProvider(id=p.id, display_name=p.display_name, icon=p.icon)
            for p in oidc.list_enabled_providers(session)
            if enabled and p.open_signup
        ],
    )


@router.post("/signup/code", status_code=204, summary="给注册邮箱发验证码")
def signup_code(body: SignupCodeRequest, request: Request, session: SessionDep) -> Response:
    """邮箱已注册时也回 204（信里不带验证码，只提示去登录）：回答里看不出账号在不在。"""
    signup.require_open(session, body.email)
    peer = client_ip(request)

    if not SIGNUP_CODE_PER_IP.allow(session, peer) or SIGNUP_CODE_PER_EMAIL.full(
        session, body.email
    ):
        raise RateLimitedError("验证码发得太频繁，请稍后再试")
    signup.require_human(session, body.turnstile_token, peer)
    if not SIGNUP_CODE_PER_EMAIL.allow(session, body.email):
        raise RateLimitedError("验证码发得太频繁，请稍后再试")
    signup.send_code(session, body.email, body.locale)
    return Response(status_code=204)


@router.post("/signup", response_model=TokenPair, summary="邮箱 + 验证码 + 口令注册并登录")
def signup_register(body: SignupRequest, request: Request, session: SessionDep) -> TokenPair:
    signup.require_open(session, body.email)
    peer = client_ip(request)
    if SIGNUP_FAIL_PER_EMAIL.full(session, body.email) or not SIGNUP_REG_PER_IP.allow(
        session, peer
    ):
        raise RateLimitedError("尝试太多次，请稍后再试")
    signup.require_human(session, body.turnstile_token, peer)
    try:
        user = signup.register(
            session, body, ip=peer, user_agent=request.headers.get("user-agent", "")
        )
    except InvalidRequestError:
        SIGNUP_FAIL_PER_EMAIL.hit(session, body.email)
        raise
    return _pair(session, user)


@router.get("/legal", response_model=LegalStatus, summary="用户协议、隐私政策全文（不用登录）")
def legal(session: SessionDep) -> LegalStatus:
    return LegalStatus(docs=signup.legal_docs(session))


def _user_id(principal: Principal) -> str:
    if principal.actor_type != "user" or not principal.actor_id:
        raise ForbiddenError("只有用户本人能同意条文")
    return principal.actor_id


@router.get(
    "/legal/pending", response_model=LegalStatus, summary="我要重新同意的条文（开关关着时是空的）"
)
def legal_pending(session: SessionDep, principal: PrincipalDep) -> LegalStatus:
    if principal.actor_type != "user" or not principal.actor_id:
        return LegalStatus(docs=[])
    return LegalStatus(docs=signup.pending_legal(session, principal.actor_id))


@router.post("/legal/consent", status_code=204, summary="同意当前版本的条文")
def legal_consent(
    body: LegalConsentRequest, request: Request, session: SessionDep, principal: PrincipalDep
) -> Response:
    signup.accept_legal(
        session,
        _user_id(principal),
        body.versions,
        ip=client_ip(request),
        user_agent=request.headers.get("user-agent", ""),
    )
    return Response(status_code=204)


@router.post("/logout", status_code=204, summary="退出登录：作废这枚 refresh token")
def logout(session: SessionDep, refresh_token: str = Form("")) -> Response:
    """记下这枚刷新令牌的 jti，之后 `/refresh` 不再认它。

    令牌无效 / 过期 / 缺了也一样回 204：退出不该因此失败，也不告诉调用方令牌对不对。
    访问令牌不作废（取数每条都过它，不能为此加查询），1 小时内自然过期。
    """
    try:
        token = verify_refresh(refresh_token)
    except UnauthenticatedError:
        return Response(status_code=204)
    rows = []
    if token.jti:
        rows.append({"jti": token.jti, "expires_at": token.expires})
    if token.session_id:
        rows.append(
            {
                "jti": _session_key(token.session_id),
                "expires_at": datetime.now(timezone.utc) + timedelta(days=SESSION_KEY_DAYS),
            }
        )
    if rows:
        now = datetime.now(timezone.utc)
        session.execute(delete(RevokedRefreshToken).where(RevokedRefreshToken.expires_at < now))
        session.execute(pg_insert(RevokedRefreshToken).values(rows).on_conflict_do_nothing())
        session.commit()
    return Response(status_code=204)


SESSION_KEY_DAYS = 181


def _session_key(session_id: str) -> str:
    return f"sid:{session_id}"


@router.post("/refresh", response_model=TokenPair, summary="用 refresh token 续期")
def refresh(session: SessionDep, refresh_token: str = Form(...)) -> TokenPair:

    token = verify_refresh(refresh_token)
    principal, jti = token.principal, token.jti
    keys = [key for key in (jti, token.session_id and _session_key(token.session_id)) if key]
    if keys and session.scalar(
        select(RevokedRefreshToken.jti).where(RevokedRefreshToken.jti.in_(keys)).limit(1)
    ):
        raise UnauthenticatedError("登录状态已失效，请重新登录")
    limits = session_policy.limits(session)
    now = int(time.time())

    if not limits.still_valid(now=now, started=token.started, issued=token.issued):
        raise UnauthenticatedError(
            "登录已超过保持期限，请重新登录",
            code=ErrorCode.TOKEN_EXPIRED,
            message_key="errors.tokenExpired",
        )
    role, scopes, auth_version = principal.role, principal.scopes, principal.auth_version
    display_name = principal.display_name
    if principal.actor_type == "user":
        state = live_state(session, principal.actor_id)

        if state is None:
            raise UnauthenticatedError("登录状态已失效，请重新登录")
        role, auth_version = state

        if principal.auth_version and principal.auth_version < auth_version:
            raise UnauthenticatedError("登录状态已失效，请重新登录")

        user = session.get(AppUser, principal.actor_id)
        if user is not None:
            display_name = user.display_name or user.code
    return TokenPair(
        access_token=issue_token(
            actor_type=principal.actor_type,
            actor_id=principal.actor_id,
            role=role,
            tenant_id=principal.tenant_id,
            scopes=scopes,
            display_name=display_name,
            auth_version=auth_version,
        ),
        refresh_token=issue_token(
            actor_type=principal.actor_type,
            actor_id=principal.actor_id,
            role=role,
            tenant_id=principal.tenant_id,
            scopes=scopes,
            auth_version=auth_version,
            kind="refresh",
            expires_at=limits.expires_at(now=now, started=token.started),
            session_started=token.started,
            session_id=token.session_id or uuid.uuid4().hex,
        ),
        expires_in=get_settings().jwt_access_ttl_seconds,
    )


def _pair(session: Session, user: AppUser) -> TokenPair:

    now = int(time.time())
    return TokenPair(
        access_token=issue_token(
            actor_type="user",
            actor_id=user.id,
            role=user.role,
            tenant_id=user.tenant_id,
            auth_version=user.auth_version,
            display_name=user.display_name or user.code,
        ),
        refresh_token=issue_token(
            actor_type="user",
            actor_id=user.id,
            role=user.role,
            tenant_id=user.tenant_id,
            auth_version=user.auth_version,
            kind="refresh",
            expires_at=session_policy.limits(session).expires_at(now=now, started=now),
            session_started=now,
            session_id=uuid.uuid4().hex,
        ),
        expires_in=get_settings().jwt_access_ttl_seconds,
    )


CLIENT_TOKEN_PER_CLIENT = SharedThrottle("client", 5)


@router.post("/token", response_model=TokenPair, summary="OAuth2 Client Credentials")
def client_credentials(
    session: SessionDep,
    grant_type: str = Form(...),
    client_id: str = Form(...),
    client_secret: str = Form(...),
) -> TokenPair:
    """外部系统换取短期 JWT。

    用标准的 form 编码而不是 JSON，是为了让通用 OAuth2 客户端库能直接用。
    """
    if grant_type != "client_credentials":
        raise UnauthenticatedError(f"不支持的 grant_type: {grant_type}")

    key = client_id[:256]
    if CLIENT_TOKEN_PER_CLIENT.full(session, key):
        raise RateLimitedError("凭证校验失败次数太多，请稍后再试")
    try:
        access = exchange_credentials(session, client_id=client_id, client_secret=client_secret)
    except UnauthenticatedError:
        CLIENT_TOKEN_PER_CLIENT.hit(session, key)
        raise
    return TokenPair(access_token=access, expires_in=get_settings().jwt_access_ttl_seconds)


@router.get("/me", response_model=WhoAmI, summary="当前身份")
def whoami(principal: PrincipalDep, session: SessionDep) -> WhoAmI:
    return WhoAmI(
        tenant_id=principal.tenant_id,
        actor_type=principal.actor_type,
        actor_id=principal.actor_id,
        role=principal.role,
        display_name=principal.display_name,
        audience=principal.mcp.audience if principal.mcp else None,
        client_id=principal.mcp.client_id if principal.mcp and principal.mcp.client_id else None,
        scopes=list(principal.mcp.scopes) if principal.mcp else None,
        legal_reconsent=principal.actor_type == "user"
        and signup.reconsent_required(session, principal.actor_id),
    )
