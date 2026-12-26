from __future__ import annotations

import base64
import hashlib
import hmac
import json
import re
import secrets
import threading
import time
import uuid
from dataclasses import dataclass, replace
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import parse_qsl, unquote_plus, urlencode, urlsplit, urlunsplit

import httpx
from sqlalchemy import and_, delete, func, or_, select, update
from sqlalchemy.orm import Session, aliased

from contracts.errors import (
    ErrorCode,
    ForbiddenError,
    InvalidRequestError,
    NotFoundError,
    OutboundHostDeniedError,
    RateLimitedError,
    UnauthenticatedError,
)
from contracts.mcp_oauth import (
    READ_GROUPS,
    SCOPE_GROUPS,
    SCOPE_PROPOSE,
    SCOPE_QUERY,
    SCOPE_READ,
    SCOPE_SOURCE,
    SCOPE_WRITE,
    SCOPES,
    McpOAuthSettings,
    McpOAuthSettingsSave,
    OAuthClientOut,
    OAuthClientUser,
    OAuthConsentInfo,
    OAuthConsentLimit,
    OAuthDeviceInfo,
    OAuthGrantOut,
    OAuthPolicy,
    OAuthPolicySave,
)
from core.logging import get_logger
from core.settings import get_settings
from db.models import AppUser, OidcProvider
from db.oauth_models import (
    OAuthClient,
    OAuthCode,
    OAuthConsent,
    OAuthDeviceCode,
    OAuthGrant,
    OAuthRefreshToken,
    OAuthRequest,
    OAuthTenantPolicy,
    SystemMcpOAuth,
)
from db.session import side_transaction
from modules.data_platform import outbound_policy
from modules.data_platform.guard import IPAddress, check_outbound_url, pinned
from modules.governance import user_agent
from modules.governance.audit import record as audit_record
from modules.governance.tokens import McpAccess, Principal, issue_mcp_token, verify_mcp_token

logger = get_logger(__name__)

API_PREFIX = "/api/v1"


RESOURCES: dict[str, str] = {
    f"{API_PREFIX}/mcp": SCOPE_READ,
    f"{API_PREFIX}/assistant/office/mcp": SCOPE_PROPOSE,
    f"{API_PREFIX}/assistant/mcp": SCOPE_PROPOSE,
}
PLATFORM_MCP = f"{API_PREFIX}/mcp"


DOUBAO_MCP = f"{API_PREFIX}/doubao/mcp"


def doubao_client_id() -> str | None:

    app = get_settings().doubao_app_id.strip()
    return f"doubao:{app}" if app else None


WHOAMI = f"{API_PREFIX}/auth/me"
ASSISTANT_RESOURCES = frozenset(
    {f"{API_PREFIX}/assistant/office/mcp", f"{API_PREFIX}/assistant/mcp"}
)

ACCESS_TTL = timedelta(hours=1)
REFRESH_TTL = timedelta(days=30)
CODE_TTL = timedelta(seconds=60)
REQUEST_TTL = timedelta(minutes=10)


DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code"
DEVICE_TTL = timedelta(minutes=10)
DEVICE_INTERVAL = 5

USER_CODE_LETTERS = "BCDFGHJKLMNPQRSTVWXZ"
USER_CODE_LENGTH = 8

DEVICE_PER_HOUR = 120


USER_CODE_TRIES = 20


CIMD_TIMEOUT = httpx.Timeout(5.0, connect=2.0)
CIMD_MAX_BYTES = 64 * 1024
CIMD_MAX_CACHE = 24 * 3600
CIMD_DEFAULT_CACHE = 3600


CIMD_MIN_INTERVAL = 300

CIMD_FETCH_PER_HOUR = 30


REGISTER_PER_HOUR = 20


UNUSED_CLIENT_TTL = timedelta(days=365)


MAX_UNUSED_CLIENTS = 10000
MAX_REDIRECT_URIS = 10

_PKCE = re.compile(r"^[A-Za-z0-9\-._~]{43,128}$")


KNOWN_CLIENTS: dict[str, dict[str, Any]] = {
    "https://claude.ai/oauth/mcp-oauth-client-metadata": {
        "client_id": "https://claude.ai/oauth/mcp-oauth-client-metadata",
        "client_name": "Claude",
        "client_uri": "https://claude.ai",
        "redirect_uris": ["https://claude.ai/api/mcp/auth_callback"],
        "grant_types": [
            "authorization_code",
            "refresh_token",
            "urn:ietf:params:oauth:grant-type:jwt-bearer",
        ],
        "response_types": ["code"],
        "token_endpoint_auth_method": "none",
    },
    "https://claude.ai/oauth/claude-code-client-metadata": {
        "client_id": "https://claude.ai/oauth/claude-code-client-metadata",
        "client_name": "Claude Code",
        "client_uri": "https://claude.ai",
        "redirect_uris": ["http://localhost/callback", "http://127.0.0.1/callback"],
        "grant_types": ["authorization_code", "refresh_token"],
        "response_types": ["code"],
        "token_endpoint_auth_method": "none",
    },
    "https://chatgpt.com/oauth/client.json": {
        "client_id": "https://chatgpt.com/oauth/client.json",
        "client_uri": "https://chatgpt.com/",
        "redirect_uris": ["https://chatgpt.com/connector_platform_oauth_redirect"],
        "client_name": "ChatGPT",
        "logo_uri": "https://persistent.oaistatic.com/sonic/misc/openai-logo.png",
        "token_endpoint_auth_method": "private_key_jwt",
        "token_endpoint_auth_methods_supported": ["none", "private_key_jwt"],
        "grant_types": [
            "authorization_code",
            "refresh_token",
            "urn:ietf:params:oauth:grant-type:jwt-bearer",
        ],
        "response_types": ["code"],
        "token_endpoint_auth_signing_alg": "RS256",
        "jwks_uri": "https://chatgpt.com/oauth/jwks.json",
    },
    "https://chatgpt.com/oauth/codex/client.json": {
        "client_id": "https://chatgpt.com/oauth/codex/client.json",
        "client_uri": "https://chatgpt.com/codex",
        "application_type": "native",
        "redirect_uris": ["http://127.0.0.1/callback", "http://localhost/callback"],
        "token_endpoint_auth_method": "none",
        "token_endpoint_auth_methods_supported": ["none"],
        "grant_types": ["authorization_code", "refresh_token"],
        "response_types": ["code"],
        "client_name": "Codex",
        "logo_uri": "https://persistent.oaistatic.com/sonic/misc/openai-logo.png",
    },
    "https://vscode.dev/oauth/client-metadata.json": {
        "client_name": "Visual Studio Code",
        "logo_uri": "https://code.visualstudio.com/assets/branding/code-stable.png",
        "grant_types": [
            "authorization_code",
            "refresh_token",
            "urn:ietf:params:oauth:grant-type:device_code",
        ],
        "response_types": ["code"],
        "token_endpoint_auth_method": "none",
        "application_type": "native",
        "client_id": "https://vscode.dev/oauth/client-metadata.json",
        "client_uri": "https://vscode.dev/product",
        "redirect_uris": ["http://127.0.0.1:33418/", "https://vscode.dev/redirect"],
    },
}


PLATFORM_GROUPS = frozenset({*READ_GROUPS, SCOPE_SOURCE, SCOPE_WRITE})


def expand_scopes(scopes: Any) -> set[str]:

    given = list(scopes or ())
    out = {s for s in given if s in SCOPE_GROUPS}
    if SCOPE_READ in given:
        out |= set(READ_GROUPS)
    return out


def compact_scopes(groups: Any) -> list[str]:

    have = expand_scopes(groups)
    if set(READ_GROUPS) <= have:
        return [SCOPE_READ, *(s for s in SCOPE_GROUPS if s in have and s not in READ_GROUPS)]
    return [s for s in SCOPE_GROUPS if s in have]


def clamp_scopes(scopes: Any, maximum: list[str] | None) -> list[str]:

    have = expand_scopes(scopes)
    if maximum is not None:
        have &= expand_scopes(maximum)
    return compact_scopes(have)


def covers(scopes: Any, needed: str) -> bool:

    return needed in expand_scopes(scopes)


def _policy(session: Session, tenant_id: str) -> OAuthTenantPolicy | None:
    return session.get(OAuthTenantPolicy, tenant_id)


def _is_admin(principal: Principal) -> bool:

    return principal.actor_type == "user" and principal.is_admin


def member_cap(
    session: Session, tenant_id: str, *, admin: bool, policy: OAuthTenantPolicy | None = None
) -> list[str] | None:

    if admin:
        return None
    row = policy if policy is not None else _policy(session, tenant_id)
    return None if row is None else row.member_scopes


def effective_scopes(
    session: Session,
    scopes: Any,
    client: OAuthClient,
    *,
    tenant_id: str,
    admin: bool,
    policy: OAuthTenantPolicy | None = None,
) -> list[str]:

    out = clamp_scopes(scopes, client.max_scopes)
    return clamp_scopes(out, member_cap(session, tenant_id, admin=admin, policy=policy))


def host_trusted(host: str, patterns: list[str]) -> bool:

    host = host.lower()
    for pattern in patterns:
        if pattern.startswith("*."):
            suffix = pattern[1:]
            label = host[: -len(suffix)] if host.endswith(suffix) else ""
            if label and "." not in label:
                return True
        elif host == pattern:
            return True
    return False


def trusted_by_policy(client: OAuthClient, policy: OAuthTenantPolicy | None) -> bool:

    if policy is None or not policy.trusted_hosts or client.source != "cimd":
        return False
    if not _is_cimd_id(client.id):
        return False
    return host_trusted(urlsplit(client.id).hostname or "", list(policy.trusted_hosts))


def policy_out(session: Session, principal: Principal) -> OAuthPolicy:
    from modules.governance import ai_agent

    row = _policy(session, principal.tenant_id)
    tenant_enabled = True
    if principal.tenant_id != ai_agent.DEFAULT_TENANT:
        tenant = ai_agent.tenant_policy(session, principal.tenant_id)
        tenant_enabled = bool(tenant and tenant.enabled)
    return OAuthPolicy(
        member_consent=row.member_consent if row else True,
        member_scopes=None
        if row is None or row.member_scopes is None
        else compact_scopes(row.member_scopes),
        trusted_hosts=list(row.trusted_hosts) if row else [],
        oauth_enabled=enabled(session),
        tenant_enabled=tenant_enabled,
        updated_by=row.updated_by if row else "",
        updated_at=row.updated_at if row else None,
    )


def _require_tenant_admin(principal: Principal) -> None:
    if not _is_admin(principal) or principal.mcp is not None:
        raise ForbiddenError("该操作需要管理员权限", message_key="errors.adminRequired")


def get_policy(session: Session, principal: Principal) -> OAuthPolicy:

    _require_tenant_admin(principal)
    return policy_out(session, principal)


def save_policy(session: Session, principal: Principal, payload: OAuthPolicySave) -> OAuthPolicy:

    _require_tenant_admin(principal)
    given = payload.model_fields_set
    row = _policy(session, principal.tenant_id)
    if row is None:
        row = OAuthTenantPolicy(
            tenant_id=principal.tenant_id, member_consent=True, member_scopes=None, trusted_hosts=[]
        )
        session.add(row)
    changed: dict[str, Any] = {}
    if "member_consent" in given and payload.member_consent is not None:
        if row.member_consent != payload.member_consent:
            changed["member_consent"] = payload.member_consent
        row.member_consent = payload.member_consent
    if "member_scopes" in given:
        scopes = payload.member_scopes
        if scopes is not None:
            unknown = set(scopes) - set(SCOPES)
            if unknown:
                raise InvalidRequestError(f"不支持的作用域：{' '.join(sorted(unknown))}")
            if not scopes:
                raise InvalidRequestError(
                    "至少留一项；完全不让成员授权请关掉“成员可以自行授权”",
                    message_key="errors.oauthMemberScopesEmpty",
                )
            scopes = None if expand_scopes(scopes) >= set(SCOPE_GROUPS) else compact_scopes(scopes)
        if row.member_scopes != scopes:
            changed["member_scopes"] = scopes
        row.member_scopes = scopes
    if "trusted_hosts" in given and payload.trusted_hosts is not None:
        hosts = sorted(set(payload.trusted_hosts))
        if list(row.trusted_hosts or []) != hosts:
            changed["trusted_hosts"] = hosts
        row.trusted_hosts = hosts
    row.updated_by, row.updated_at = principal.actor_id, _now()
    if changed:
        audit_record(
            session,
            actor=principal,
            action="oauth.policy.update",
            resource="mcp-oauth-policy",
            detail={"tenant_id": principal.tenant_id, **changed},
        )
    session.flush()
    return policy_out(session, principal)


class OAuthProtocolError(Exception):
    def __init__(
        self, error: str, description: str, *, status: int = 400, reason: str = ""
    ) -> None:
        super().__init__(description)
        self.error, self.description, self.status = error, description, status

        self.reason = reason


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _digest(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def issuer() -> str | None:

    base = get_settings().console_base_url.strip()
    if not base:
        return None
    parts = urlsplit(base)
    if parts.scheme not in {"http", "https"} or not parts.netloc:
        return None
    return f"{parts.scheme}://{parts.netloc}"


def resource_url(path: str) -> str:
    return f"{issuer()}{path}"


def resources() -> list[str]:
    return [resource_url(path) for path in RESOURCES] if issuer() else []


def _row(session: Session) -> SystemMcpOAuth | None:
    return session.get(SystemMcpOAuth, 1)


def _switch(row: SystemMcpOAuth | None) -> bool:

    return True if row is None else bool(row.enabled)


def enabled(session: Session) -> bool:

    return _switch(_row(session)) and bool(issuer())


def settings_out(session: Session) -> McpOAuthSettings:
    row = _row(session)
    return McpOAuthSettings(
        enabled=_switch(row) and bool(issuer()),
        default_login_provider=row.default_login_provider if row else None,
        issuer=issuer(),
        resources=resources(),
        updated_by=row.updated_by if row else "",
        updated_at=row.updated_at if row else None,
    )


def save_settings(
    session: Session, payload: McpOAuthSettingsSave, *, actor: Principal
) -> McpOAuthSettings:
    row = _row(session)
    if row is None:
        row = SystemMcpOAuth(id=1, enabled=True)
        session.add(row)
    if payload.enabled is not None:
        if payload.enabled and not issuer():
            raise InvalidRequestError(
                "还没配平台对外地址（CONSOLE_BASE_URL），外部客户端找不到授权地址，不能打开"
            )
        row.enabled = payload.enabled
    if "default_login_provider" in payload.model_fields_set:
        provider = payload.default_login_provider or None
        if provider is not None and session.get(OidcProvider, provider) is None:
            raise InvalidRequestError(f"没有这个登录方式：{provider}")
        row.default_login_provider = provider
    row.updated_by, row.updated_at = actor.actor_id, _now()
    audit_record(
        session,
        actor=actor,
        action="oauth.settings.update",
        resource="mcp-oauth",
        detail={
            "enabled": row.enabled,
            "default_login_provider": row.default_login_provider,
            "changed": sorted(payload.model_fields_set),
        },
    )
    session.flush()
    _cache.clear()
    return settings_out(session)


_cache: dict[str, tuple[float, bool]] = {}
_CACHE_SECONDS = 10.0


def enabled_cached() -> bool:
    hit = _cache.get("enabled")
    if hit and time.monotonic() - hit[0] < _CACHE_SECONDS:
        return hit[1]
    from db.session import session_scope

    try:
        with session_scope() as session:
            value = enabled(session)
    except Exception as exc:  # noqa: BLE001
        logger.warning("mcp_oauth_settings_read_failed", error=str(exc))
        value = False
    _cache["enabled"] = (time.monotonic(), value)
    return value


def protected_resource_metadata(path: str) -> dict[str, Any]:

    base = issuer()
    return {
        "resource": f"{base}{path}",
        "authorization_servers": [base],
        "scopes_supported": list(SCOPES),
        "bearer_methods_supported": ["header"],
        "resource_name": "梳子 AI MCP",
    }


def authorization_server_metadata() -> dict[str, Any]:

    base = issuer()
    oauth = f"{base}{API_PREFIX}/oauth"
    return {
        "issuer": base,
        "authorization_endpoint": f"{oauth}/authorize",
        "token_endpoint": f"{oauth}/token",
        "registration_endpoint": f"{oauth}/register",
        "device_authorization_endpoint": f"{oauth}/device_authorization",
        "revocation_endpoint": f"{oauth}/revoke",
        "response_types_supported": ["code"],
        "response_modes_supported": ["query"],
        "grant_types_supported": ["authorization_code", "refresh_token", DEVICE_GRANT],
        "code_challenge_methods_supported": ["S256"],
        "token_endpoint_auth_methods_supported": [
            "none",
            "client_secret_basic",
            "client_secret_post",
        ],
        "revocation_endpoint_auth_methods_supported": [
            "none",
            "client_secret_basic",
            "client_secret_post",
        ],
        "scopes_supported": list(SCOPES),
        "client_id_metadata_document_supported": True,
        "authorization_response_iss_parameter_supported": True,
    }


def challenge(*, error: str | None = None, scope: str = SCOPE_READ) -> str:

    parts = [f'resource_metadata="{issuer()}/.well-known/oauth-protected-resource{PLATFORM_MCP}"']
    if error:
        parts.insert(0, f'error="{error}"')
    parts.append(f'scope="{scope}"')
    return "Bearer " + ", ".join(parts)


_TOUCH_EVERY = timedelta(minutes=1)


def principal_for_request(
    session: Session, token: str, path: str, *, audience: str | None = None
) -> Principal:

    principal = verify_mcp_token(token)
    access = principal.mcp
    assert access is not None
    audience_path = urlsplit(access.audience).path.rstrip("/")
    here = path.rstrip("/")
    if here == WHOAMI:
        wanted = (audience or "").rstrip("/")
        if (
            not wanted
            or wanted != access.audience.rstrip("/")
            or audience_path not in ASSISTANT_RESOURCES
            or wanted != resource_url(audience_path)
        ):
            raise UnauthenticatedError("这个令牌只能用于它授权的 MCP 接口")
    elif (audience_path not in RESOURCES and audience_path != DOUBAO_MCP) or here != audience_path:
        raise UnauthenticatedError("这个令牌只能用于它授权的 MCP 接口")
    if not enabled(session):
        raise UnauthenticatedError("平台已关闭外部 AI 客户端接入")
    grant = session.get(OAuthGrant, access.grant_id)
    if (
        grant is None
        or grant.revoked_at is not None
        or grant.user_id != principal.actor_id
        or grant.client_id != access.client_id
    ):
        raise UnauthenticatedError("授权已撤销，请在客户端里重新连接")
    current = session.execute(
        select(AppUser.auth_version, AppUser.enabled, AppUser.role).where(
            AppUser.id == principal.actor_id
        )
    ).first()

    if (
        current is None
        or not current.enabled
        or current.auth_version != grant.auth_version
        or principal.auth_version != grant.auth_version
    ):
        raise UnauthenticatedError("登录状态已失效，请在客户端里重新连接")
    client = session.get(OAuthClient, grant.client_id)
    if client is None or client.blocked:
        raise UnauthenticatedError("授权已撤销，请在客户端里重新连接")
    _touch(session, grant)

    scopes = tuple(
        effective_scopes(
            session,
            access.scopes,
            client,
            tenant_id=grant.tenant_id,
            admin=current.role == "admin",
        )
    )
    if scopes != access.scopes:
        principal = replace(principal, mcp=replace(access, scopes=scopes))
    if (
        here == audience_path
        and here == PLATFORM_MCP
        and not expand_scopes(scopes) & PLATFORM_GROUPS
    ):
        raise ForbiddenError(
            "这个令牌没有平台 MCP 的任何权限",
            params={"oauth_scope": SCOPE_READ},
            message_key="errors.insufficientScope",
        )
    return principal


PAT_MCP_ONLY = "这把访问令牌只能用于 AI 客户端（MCP）接口，不能调用其他接口"


def scoped_token_for_request(
    principal: Principal, scopes: Any, path: str | None, *, audience: str | None = None
) -> Principal:

    here = (path or "").rstrip("/")
    groups = compact_scopes(scopes)
    if here == PLATFORM_MCP:
        if not expand_scopes(groups) & PLATFORM_GROUPS:
            raise ForbiddenError(
                "这把令牌没有平台 MCP 的任何权限："
                "新建一把带取数、SQL、报表、数据工厂或修改权限的令牌"
            )
        resource = resource_url(PLATFORM_MCP) if issuer() else PLATFORM_MCP
    elif here == WHOAMI:
        wanted = (audience or "").rstrip("/")
        wanted_path = urlsplit(wanted).path.rstrip("/")
        if (
            not wanted
            or issuer() is None
            or wanted_path not in ASSISTANT_RESOURCES
            or wanted != resource_url(wanted_path)
        ):
            raise UnauthenticatedError(PAT_MCP_ONLY)
        resource = wanted
    else:
        raise UnauthenticatedError(PAT_MCP_ONLY)
    return replace(
        principal,
        mcp=McpAccess(
            audience=resource, client_id="", grant_id="", scopes=tuple(groups), via="pat"
        ),
    )


def _touch(session: Session, grant: OAuthGrant) -> None:

    now = _now()
    if grant.last_used_at and now - grant.last_used_at < _TOUCH_EVERY:
        return
    stale = or_(OAuthGrant.last_used_at.is_(None), OAuthGrant.last_used_at < now - _TOUCH_EVERY)
    target = (
        select(OAuthGrant.id)
        .where(OAuthGrant.id == grant.id, stale)
        .with_for_update(skip_locked=True)
        .scalar_subquery()
    )
    try:
        with side_transaction(session) as own:
            own.execute(update(OAuthGrant).where(OAuthGrant.id == target).values(last_used_at=now))
    except Exception as exc:  # noqa: BLE001
        logger.warning("oauth_grant_touch_failed", error=str(exc))


def valid_redirect_uri(uri: Any) -> bool:

    if not isinstance(uri, str) or len(uri) > 2000:
        return False
    try:
        parts = urlsplit(uri)
        host = parts.hostname
    except ValueError:
        return False
    if parts.fragment or not host or parts.username or parts.password:
        return False
    if parts.scheme == "https":
        return True
    return parts.scheme == "http" and host in {"localhost", "127.0.0.1", "::1"}


_LOOPBACK = {"localhost", "127.0.0.1", "::1"}


def redirect_matches(registered: list[str], presented: str) -> bool:

    if presented in registered:
        return True
    try:
        got = urlsplit(presented)
        got_host = got.hostname
    except ValueError:
        return False
    if got.scheme != "http" or got_host not in _LOOPBACK or got.fragment or got.username:
        return False
    for uri in registered:
        want = urlsplit(uri)
        if (
            want.scheme == "http"
            and want.hostname == got_host
            and want.path == got.path
            and want.query == got.query
        ):
            return True
    return False


def _hosts(uris: list[str]) -> list[str]:
    return sorted({urlsplit(u).hostname or "" for u in uris} - {""})


def _loopback(uris: list[str]) -> bool:
    return all(host in {"localhost", "127.0.0.1", "::1"} for host in _hosts([*uris]))


def _device_only(grants: Any) -> bool:

    return (
        isinstance(grants, list) and DEVICE_GRANT in grants and "authorization_code" not in grants
    )


def _register_metadata(
    body: dict[str, Any],
) -> tuple[str, list[str], str, str | None, list[str]]:

    grants = body.get("grant_types") or ["authorization_code"]
    supported = {"authorization_code", "refresh_token", DEVICE_GRANT}
    if (
        not isinstance(grants, list)
        or not all(isinstance(g, str) for g in grants)
        or not set(grants) <= supported
    ):
        raise OAuthProtocolError(
            "invalid_client_metadata",
            f"grant_types 只支持 authorization_code、refresh_token、{DEVICE_GRANT}",
        )
    device_only = _device_only(grants)
    uris = body.get("redirect_uris") or ([] if device_only else None)
    if (
        not isinstance(uris, list)
        or (not uris and not device_only)
        or len(uris) > MAX_REDIRECT_URIS
        or not all(valid_redirect_uri(u) for u in uris)
    ):
        raise OAuthProtocolError(
            "invalid_redirect_uri",
            "redirect_uris 必须是 1–10 个 https 地址，"
            "或回到本机（localhost / 127.0.0.1）的 http 地址",
        )

    method = body.get("token_endpoint_auth_method") or "client_secret_basic"
    if method not in {"none", "client_secret_basic", "client_secret_post"}:
        raise OAuthProtocolError(
            "invalid_client_metadata", f"不支持的 token_endpoint_auth_method：{method}"
        )
    types = body.get("response_types") or ["code"]
    if not isinstance(types, list) or set(types) != {"code"}:
        raise OAuthProtocolError("invalid_client_metadata", "response_types 只支持 code")
    name = body.get("client_name")
    name = name.strip()[:200] if isinstance(name, str) and name.strip() else "未命名客户端"
    homepage = body.get("client_uri")
    homepage = homepage if isinstance(homepage, str) and homepage.startswith("https://") else None

    given = ["refresh_token"] if device_only else ["authorization_code", "refresh_token"]
    if DEVICE_GRANT in grants:
        given.append(DEVICE_GRANT)
    return name, list(dict.fromkeys(uris)), method, homepage, given


_register_budget: dict[str, list[float]] = {}
_device_budget: dict[str, list[float]] = {}
_user_code_budget: dict[str, list[float]] = {}
_budget_lock = threading.Lock()


def _take(budget: dict[str, list[float]], key: str, limit: int, seconds: int) -> bool:

    now = time.monotonic()
    with _budget_lock:
        if len(budget) > 10000:
            budget.clear()
        recent = [t for t in budget.get(key, []) if now - t < seconds]
        if len(recent) >= limit:
            return False
        budget[key] = [*recent, now]
        return True


def _rate_limit(ip: str) -> None:
    if not _take(_register_budget, ip, REGISTER_PER_HOUR, 3600):
        raise OAuthProtocolError("too_many_requests", "注册太频繁，请一小时后再试", status=429)


def register(session: Session, body: dict[str, Any], *, ip: str, seen: str = "") -> dict[str, Any]:

    if not enabled(session):
        raise OAuthProtocolError("access_denied", "平台没有开放外部 AI 客户端接入", status=403)
    _rate_limit(ip)
    name, uris, method, homepage, grants = _register_metadata(body)

    wanted = body.get("scope")
    asked: list[str] = list(SCOPES)
    if wanted is not None:
        asked = wanted.split() if isinstance(wanted, str) else []
        if not asked or set(asked) - set(SCOPES):
            raise OAuthProtocolError("invalid_client_metadata", f"scope 只支持：{' '.join(SCOPES)}")

    other = aliased(OAuthClient)
    older = (
        select(other.id)
        .where(*_never_authorized(other))
        .order_by(other.created_at.desc())
        .offset(MAX_UNUSED_CLIENTS - 1)
    )
    session.execute(
        delete(OAuthClient).where(
            *_never_authorized(OAuthClient),
            or_(
                OAuthClient.created_at < _now() - UNUSED_CLIENT_TTL,
                OAuthClient.id.in_(older),
            ),
        )
    )
    client_id = "dcr_" + secrets.token_urlsafe(24)
    secret = None if method == "none" else "cs_" + secrets.token_urlsafe(32)
    meta = {k: v for k, v in body.items() if k != "client_secret" and isinstance(k, str)}
    session.add(
        OAuthClient(
            id=client_id,
            source="dcr",
            client_name=name,
            client_uri=homepage,
            redirect_uris=uris,
            auth_method=method,
            secret_hash=_digest(secret) if secret else None,
            meta=_clip(meta),
            created_ip=(seen or ip)[:64],
        )
    )
    session.flush()
    out: dict[str, Any] = {
        "client_id": client_id,
        "client_id_issued_at": int(time.time()),
        "client_name": name,
        "redirect_uris": uris,
        "token_endpoint_auth_method": method,
        "grant_types": grants,
        "response_types": ["code"] if "authorization_code" in grants else [],
        "scope": " ".join(SCOPES if wanted is None else compact_scopes(asked)),
    }
    if secret:
        out |= {"client_secret": secret, "client_secret_expires_at": 0}
    return out


def _clip(meta: dict[str, Any]) -> dict[str, Any]:

    text = json.dumps(meta, ensure_ascii=False, default=str)
    return json.loads(text) if len(text) <= 16000 else {"truncated": True}


def _is_cimd_id(client_id: str) -> bool:
    return client_id.startswith("https://")


def _cimd_url_ok(client_id: str) -> bool:

    try:
        parts = urlsplit(client_id)
    except ValueError:
        return False
    segments = parts.path.split("/")
    return (
        parts.scheme == "https"
        and bool(parts.hostname)
        and parts.path not in {"", "/"}
        and not parts.fragment
        and not parts.username
        and not parts.password
        and "." not in segments
        and ".." not in segments
        and len(client_id) <= 2048
    )


def _pinned(url: str, address: IPAddress) -> tuple[str, dict[str, str], dict[str, Any]]:

    target, headers, extensions = pinned(url, [address])
    return target, {**headers, "Accept": "application/json"}, extensions


def _download(url: str, address: IPAddress) -> tuple[bytes, dict[str, str]]:

    target, headers, extensions = _pinned(url, address)
    with (
        httpx.Client(follow_redirects=False, timeout=CIMD_TIMEOUT) as client,
        client.stream("GET", target, headers=headers, extensions=extensions) as response,
    ):
        if response.status_code != 200:
            raise OAuthProtocolError(
                "invalid_client",
                f"取客户端元数据文档失败：HTTP {response.status_code}",
                reason="fetch",
            )
        body = b""
        for chunk in response.iter_bytes():
            body += chunk
            if len(body) > CIMD_MAX_BYTES:
                raise OAuthProtocolError(
                    "invalid_client", "客户端元数据文档超过 64KB", reason="metadata"
                )
        return body, dict(response.headers)


def _cache_seconds(headers: dict[str, str]) -> int:
    control = {k.lower(): v for k, v in headers.items()}.get("cache-control", "")
    if "no-store" in control or "no-cache" in control:
        return 0
    found = re.search(r"max-age=(\d+)", control)
    seconds = int(found.group(1)) if found else CIMD_DEFAULT_CACHE
    return min(seconds, CIMD_MAX_CACHE)


_cimd_attempts: dict[str, float] = {}
_cimd_budget: dict[str, list[float]] = {}
_cimd_lock = threading.Lock()


def _cimd_gate(client_id: str, ip: str) -> None:

    now = time.monotonic()
    with _cimd_lock:
        if len(_cimd_attempts) > 10000:
            _cimd_attempts.clear()
        last = _cimd_attempts.get(client_id)
        if last is not None and now - last < CIMD_MIN_INTERVAL:
            raise OAuthProtocolError(
                "invalid_client", "客户端元数据文档刚取过且不可用，请稍后再试", reason="throttled"
            )
        if ip:
            if len(_cimd_budget) > 10000:
                _cimd_budget.clear()
            recent = [t for t in _cimd_budget.get(ip, []) if now - t < 3600]
            if len(recent) >= CIMD_FETCH_PER_HOUR:
                raise OAuthProtocolError(
                    "invalid_client", "取客户端元数据文档太频繁，请稍后再试", reason="throttled"
                )
            _cimd_budget[ip] = [*recent, now]
        _cimd_attempts[client_id] = now


def _cimd_document(session: Session, client_id: str, ip: str) -> tuple[Any, dict[str, str]]:

    if client_id in KNOWN_CLIENTS:
        return KNOWN_CLIENTS[client_id], {}
    _cimd_gate(client_id, ip)
    try:
        addresses = check_outbound_url(client_id, outbound_policy.rules(session))
    except OutboundHostDeniedError as exc:
        raise OAuthProtocolError(
            "invalid_client",
            f"客户端元数据文档地址没有通过出站访问策略：{exc}",
            reason="outbound",
        ) from exc
    if not addresses:
        raise OAuthProtocolError(
            "invalid_client", "客户端元数据文档地址解析不到可用地址", reason="fetch"
        )
    try:
        body, headers = _download(client_id, addresses[0])
        return json.loads(body), headers
    except OAuthProtocolError:
        raise
    except (httpx.TimeoutException, httpx.ConnectError) as exc:
        raise OAuthProtocolError(
            "invalid_client", f"连不上客户端元数据文档的网站：{exc}", reason="unreachable"
        ) from exc
    except (httpx.HTTPError, ValueError) as exc:
        raise OAuthProtocolError(
            "invalid_client", f"取客户端元数据文档失败：{exc}", reason="fetch"
        ) from exc


def _cimd_problem(client_id: str, doc: Any) -> str | None:

    if not isinstance(doc, dict) or doc.get("client_id") != client_id:
        return "客户端元数据文档里的 client_id 和地址不一致"
    name = doc.get("client_name")
    if not isinstance(name, str) or not name.strip():
        return "客户端元数据文档缺 client_name"
    device_only = _device_only(doc.get("grant_types"))
    uris = doc.get("redirect_uris") or ([] if device_only else None)
    if (
        not isinstance(uris, list)
        or (not uris and not device_only)
        or not all(valid_redirect_uri(u) for u in uris)
    ):
        return "客户端元数据文档的 redirect_uris 不合格"

    methods = doc.get("token_endpoint_auth_methods_supported")
    public = doc.get("token_endpoint_auth_method", "none") == "none" or (
        isinstance(methods, list) and "none" in methods
    )
    if not public:
        return "客户端元数据文档的客户端只支持公开客户端（token_endpoint_auth_method=none）"
    return None


def _fetch_cimd(
    session: Session, client_id: str, existing: OAuthClient | None, *, ip: str = "", seen: str = ""
) -> OAuthClient:
    if not _cimd_url_ok(client_id):
        raise OAuthProtocolError(
            "invalid_client", "client_id 不是合法的客户端元数据文档地址", reason="metadata"
        )
    doc, headers = _cimd_document(session, client_id, ip)
    bad = _cimd_problem(client_id, doc)
    if bad:
        raise OAuthProtocolError("invalid_client", bad, reason="metadata")
    name, uris = doc["client_name"], doc.get("redirect_uris") or []
    homepage = doc.get("client_uri")
    row = existing or OAuthClient(id=client_id, source="cimd", created_ip=(seen or ip)[:64])
    row.client_name = name.strip()[:200]
    row.client_uri = (
        homepage if isinstance(homepage, str) and homepage.startswith("https://") else None
    )
    row.redirect_uris = list(dict.fromkeys(uris))[:MAX_REDIRECT_URIS]
    row.auth_method = "none"
    row.secret_hash = None
    row.meta = _clip(doc)

    row.fetched_until = _now() + timedelta(seconds=max(_cache_seconds(headers), CIMD_MIN_INTERVAL))
    if existing is None:
        session.add(row)
    session.flush()
    return row


def resolve_client(
    session: Session, client_id: str, *, refresh_cimd: bool, ip: str = "", seen: str = ""
) -> OAuthClient:

    if not client_id or len(client_id) > 2048:
        raise OAuthProtocolError("invalid_client", "缺少或不合法的 client_id")
    row = session.get(OAuthClient, client_id)
    if row is not None and row.blocked:
        raise OAuthProtocolError(
            "invalid_client", "客户端已被管理员拉黑", status=401, reason="blocked"
        )
    if _is_cimd_id(client_id):
        stale = row is None or row.fetched_until is None or row.fetched_until <= _now()
        if refresh_cimd and stale:
            return _fetch_cimd(session, client_id, row, ip=ip, seen=seen)
    if row is None:
        raise OAuthProtocolError(
            "invalid_client",
            "客户端没有登记（或已被管理员删除）",
            status=401,
            reason="unregistered",
        )
    return row


def _normalize_resource(value: str) -> str | None:

    try:
        parts = urlsplit(value)
    except ValueError:
        return None
    base = urlsplit(issuer() or "")
    same_origin = (
        parts.scheme.lower() == base.scheme and (parts.netloc or "").lower() == base.netloc.lower()
    )
    path = parts.path.rstrip("/")
    if not same_origin or parts.query or parts.fragment or path not in RESOURCES:
        return None
    return path


def _target(client: OAuthClient, params: dict[str, str]) -> tuple[str, list[str]]:

    if client.id == doubao_client_id():
        return DOUBAO_MCP, clamp_scopes([SCOPE_QUERY], client.max_scopes)
    raw_resource = params.get("resource")

    path = _normalize_resource(raw_resource) if raw_resource else PLATFORM_MCP
    if path is None:
        raise OAuthProtocolError("invalid_target", "resource 不是本平台的 MCP 地址")
    requested = (params.get("scope") or "").split()
    unknown = set(requested) - set(SCOPES)
    if unknown:
        raise OAuthProtocolError("invalid_scope", f"不支持的作用域：{' '.join(sorted(unknown))}")
    scopes = clamp_scopes(requested or [RESOURCES[path]], client.max_scopes)
    if not scopes:
        raise OAuthProtocolError("invalid_scope", "平台管理员没有允许这个客户端使用这些权限")
    return path, scopes


@dataclass(frozen=True)
class AuthorizeOutcome:
    redirect: str


def with_params(uri: str, params: dict[str, str | None]) -> str:

    parts = urlsplit(uri)
    query = parse_qsl(parts.query, keep_blank_values=True)
    query += [(k, v) for k, v in params.items() if v is not None]
    return urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(query), ""))


def _same_host(client_id: str, redirect_uri: str) -> bool:
    try:
        mine, there = urlsplit(client_id), urlsplit(redirect_uri)
    except ValueError:
        return False
    return (
        mine.scheme == "https"
        and there.scheme == "https"
        and bool(mine.hostname)
        and mine.hostname == there.hostname
    )


def _consent_page(**params: str) -> str:
    return "/oauth/consent?" + urlencode(params)


def authorize(
    session: Session, params: dict[str, str], *, ip: str = "", seen: str = ""
) -> AuthorizeOutcome:

    if not enabled(session):
        return AuthorizeOutcome(_consent_page(error="disabled"))
    try:
        client = resolve_client(
            session, params.get("client_id", ""), refresh_cimd=True, ip=ip, seen=seen
        )
    except OAuthProtocolError as exc:
        logger.info(
            "oauth_authorize_bad_client",
            reason=exc.description,
            client=params.get("client_id", "")[:200],
        )
        cause = {"reason": exc.reason} if exc.reason else {}
        return AuthorizeOutcome(_consent_page(error="invalid_client", **cause))
    redirect_uri = params.get("redirect_uri") or ""
    if not redirect_uri and len(client.redirect_uris) == 1:
        redirect_uri = client.redirect_uris[0]
    if not redirect_matches(client.redirect_uris, redirect_uri):
        logger.info("oauth_authorize_bad_redirect", client=client.id[:200], uri=redirect_uri[:200])
        return AuthorizeOutcome(_consent_page(error="invalid_redirect_uri"))

    state = params.get("state")
    now = _now()

    def back(error: str, description: str) -> AuthorizeOutcome:

        if client.source == "cimd" and _same_host(client.id, redirect_uri):
            return AuthorizeOutcome(
                with_params(
                    redirect_uri,
                    {
                        "error": error,
                        "error_description": description,
                        "state": state,
                        "iss": issuer(),
                    },
                )
            )
        request_id = secrets.token_urlsafe(32)
        session.add(
            OAuthRequest(
                id=request_id,
                client_id=client.id,
                redirect_uri=redirect_uri,
                scopes=[],
                resource=resource_url(PLATFORM_MCP),
                state=state,
                code_challenge="",
                error=error,
                error_description=description[:500],
                expires_at=now + REQUEST_TTL,
            )
        )
        session.flush()
        return AuthorizeOutcome(_consent_page(request=request_id))

    if params.get("response_type") != "code":
        return back("unsupported_response_type", "只支持 response_type=code")
    challenge_value = params.get("code_challenge") or ""
    if params.get("code_challenge_method") != "S256" or not _PKCE.match(challenge_value):
        return back("invalid_request", "必须使用 PKCE（code_challenge_method=S256）")
    try:
        path, scopes = _target(client, params)
    except OAuthProtocolError as exc:
        return back(exc.error, exc.description)

    session.execute(delete(OAuthRequest).where(OAuthRequest.expires_at < now - timedelta(days=1)))
    request_id = secrets.token_urlsafe(32)
    session.add(
        OAuthRequest(
            id=request_id,
            client_id=client.id,
            redirect_uri=redirect_uri,
            scopes=scopes,
            resource=resource_url(path),
            state=state,
            code_challenge=challenge_value,
            expires_at=now + REQUEST_TTL,
        )
    )
    session.flush()
    row = _row(session)
    hint = {"login": row.default_login_provider} if row and row.default_login_provider else {}
    return AuthorizeOutcome(_consent_page(request=request_id, **hint))


def _pending(session: Session, request_id: str, *, lock: bool = False) -> OAuthRequest:
    query = select(OAuthRequest).where(OAuthRequest.id == request_id)
    row = session.scalars(query.with_for_update() if lock else query).first()
    if row is None or row.used_at is not None or row.expires_at <= _now():
        raise NotFoundError(
            "授权请求不存在或已过期，请回到客户端重新连接",
            code=ErrorCode.INVALID_REQUEST,
            message_key="errors.oauthRequestExpired",
        )
    return row


def _require_user(principal: Principal) -> None:
    if principal.actor_type != "user" or principal.mcp is not None:
        raise ForbiddenError("要用平台账号登录后才能授权")


@dataclass(frozen=True)
class _Decision:
    groups: list[str]
    limits: list[OAuthConsentLimit]
    can_approve: bool
    policy: OAuthTenantPolicy | None


def _decision(
    session: Session, principal: Principal, client: OAuthClient, scopes: list[str]
) -> _Decision:

    policy = _policy(session, principal.tenant_id)
    admin = _is_admin(principal)
    client_groups = expand_scopes(clamp_scopes(scopes, client.max_scopes))
    have = expand_scopes(
        effective_scopes(
            session,
            scopes,
            client,
            tenant_id=principal.tenant_id,
            admin=admin,
            policy=policy,
        )
    )
    groups = [s for s in SCOPE_GROUPS if s in have]
    limits: list[OAuthConsentLimit] = []
    can_approve = bool(groups)
    if not admin and policy is not None:
        if not policy.member_consent:
            limits.append(OAuthConsentLimit(rule="member_consent_off"))
            can_approve = False
        dropped = [s for s in SCOPE_GROUPS if s in client_groups - have]
        if policy.member_scopes is not None and dropped:
            limits.append(
                OAuthConsentLimit(
                    rule="member_scopes",
                    allowed=[s for s in SCOPE_GROUPS if s in expand_scopes(policy.member_scopes)],
                    dropped=dropped,
                )
            )
    return _Decision(groups, limits, can_approve, policy)


def _checked(groups: list[str], consent: OAuthConsent | None) -> list[str]:

    declined = expand_scopes(consent.declined) if consent is not None else set()
    agreed = expand_scopes(consent.scopes) if consent is not None else set()
    usual = [g for g in groups if g != SCOPE_SOURCE or g in agreed]
    return [g for g in usual if g not in declined] or usual or groups


def _kept(
    decision: _Decision, scopes: list[str] | None, consent: OAuthConsent | None = None
) -> set[str]:

    if not decision.can_approve and any(
        limit.rule == "member_consent_off" for limit in decision.limits
    ):
        raise ForbiddenError(
            "本企业不允许成员自行授权外部 AI 客户端，请联系管理员",
            message_key="errors.oauthMemberConsentOff",
        )
    groups = decision.groups
    if not groups and decision.limits:
        raise ForbiddenError(
            "本企业只允许成员自行授权部分权限，这次请求的权限都不在其中，请联系管理员",
            message_key="errors.oauthMemberScopes",
        )
    if scopes is None:
        usual = set(_checked(groups, consent))
        kept = {g for g in groups if g != SCOPE_SOURCE or g in usual}
    else:
        kept = set(scopes)
    if not kept or not kept <= set(groups):
        raise InvalidRequestError(
            "至少留一项权限，且只能从这次请求的权限里选", message_key="errors.oauthScopePick"
        )
    return kept


def _skip(session: Session, user_id: str, client: OAuthClient, decision: _Decision) -> str | None:

    groups = decision.groups
    if not decision.can_approve or not groups:
        return None
    consent = session.get(OAuthConsent, (user_id, client.id))
    agreed = expand_scopes(consent.scopes) if consent is not None else set()

    if trusted_by_policy(client, decision.policy) and not (
        SCOPE_SOURCE in groups and SCOPE_SOURCE not in agreed
    ):
        return "trusted_host"
    if consent is not None and set(groups) <= expand_scopes(consent.scopes):
        return "remembered"
    return None


def consent_info(session: Session, principal: Principal, request_id: str) -> OAuthConsentInfo:
    _require_user(principal)
    if not enabled(session):
        raise ForbiddenError("平台没有开放外部 AI 客户端接入")
    pending = _pending(session, request_id)
    client = session.get(OAuthClient, pending.client_id)
    assert client is not None
    host = urlsplit(pending.redirect_uri).hostname or ""
    decision = _decision(session, principal, client, pending.scopes)
    groups = decision.groups
    consent = session.get(OAuthConsent, (principal.actor_id, client.id))
    return OAuthConsentInfo(
        request=pending.id,
        client_id=client.id,
        client_name=client.client_name,
        client_uri=client.client_uri,
        source=client.source,
        redirect_host=host,
        loopback=_loopback([pending.redirect_uri]),
        scopes=list(pending.scopes),
        groups=groups,
        checked=_checked(groups, consent),
        resource=pending.resource,
        skip=None if pending.error else _skip(session, principal.actor_id, client, decision),
        limits=[] if pending.error else decision.limits,
        can_approve=True if pending.error else decision.can_approve,
        error=pending.error,
        error_description=pending.error_description,
    )


def decide(
    session: Session,
    principal: Principal,
    request_id: str,
    *,
    approve: bool,
    scopes: list[str] | None = None,
    ip: str = "",
    agent: str = "",
) -> str:

    from modules.governance import ai_agent

    _require_user(principal)
    if not enabled(session):
        raise ForbiddenError("平台没有开放外部 AI 客户端接入")
    pending = _pending(session, request_id, lock=True)
    pending.used_at = _now()
    client = session.get(OAuthClient, pending.client_id)
    assert client is not None
    base = {"state": pending.state, "iss": issuer()}
    detail = {"client_id": client.id, "client_name": client.client_name, "scopes": pending.scopes}
    if pending.error:
        return with_params(
            pending.redirect_uri,
            {"error": pending.error, "error_description": pending.error_description, **base},
        )
    if not approve:
        audit_record(
            session, actor=principal, action="oauth.deny", resource=client.id[:200], detail=detail
        )
        return with_params(pending.redirect_uri, {"error": "access_denied", **base})
    try:
        ai_agent.require_tenant_enabled(session, principal)
    except ForbiddenError as exc:
        audit_record(
            session,
            actor=principal,
            action="oauth.deny",
            resource=client.id[:200],
            detail=detail | {"reason": "tenant_not_enabled"},
        )
        return with_params(
            pending.redirect_uri,
            {"error": "access_denied", "error_description": exc.message, **base},
        )
    decision = _decision(session, principal, client, pending.scopes)
    consent = session.get(OAuthConsent, (principal.actor_id, client.id))
    kept = _kept(decision, scopes, consent)
    granted = compact_scopes(kept)
    dropped = set(decision.groups) - kept
    skip = _skip(session, principal.actor_id, client, decision)

    if consent is None:
        session.add(
            OAuthConsent(
                user_id=principal.actor_id,
                client_id=client.id,
                tenant_id=principal.tenant_id,
                scopes=granted,
                declined=compact_scopes(dropped),
            )
        )
    else:
        consent.scopes = compact_scopes((expand_scopes(consent.scopes) - dropped) | kept)
        consent.declined = compact_scopes((expand_scopes(consent.declined) - kept) | dropped)
        consent.updated_at = _now()
    code = secrets.token_urlsafe(32)
    session.execute(delete(OAuthCode).where(OAuthCode.expires_at < _now() - timedelta(days=1)))
    session.add(
        OAuthCode(
            code_hash=_digest(code),
            client_id=client.id,
            tenant_id=principal.tenant_id,
            user_id=principal.actor_id,
            redirect_uri=pending.redirect_uri,
            scopes=granted,
            resource=pending.resource,
            code_challenge=pending.code_challenge,
            expires_at=_now() + CODE_TTL,
            authorized_ip=ip[:64] or None,
            authorized_agent=agent[:300] or None,
        )
    )
    audit_record(
        session,
        actor=principal,
        action="oauth.authorize",
        resource=client.id[:200],
        detail=detail | {"resource": pending.resource, "skipped": skip, "granted": granted},
    )
    session.flush()
    return with_params(pending.redirect_uri, {"code": code, **base})


def _client_credentials(
    form: dict[str, str], authorization: str | None
) -> tuple[str, str | None, bool]:

    if authorization and authorization.lower().startswith("basic "):
        try:
            raw = base64.b64decode(authorization.split(" ", 1)[1].strip()).decode()
            client_id, _, secret = raw.partition(":")
        except (ValueError, UnicodeDecodeError) as exc:
            raise OAuthProtocolError("invalid_client", "Basic 认证头不合法", status=401) from exc
        return unquote_plus(client_id), unquote_plus(secret), True
    return form.get("client_id", ""), form.get("client_secret") or None, False


def authenticate_client(
    session: Session,
    form: dict[str, str],
    authorization: str | None,
    *,
    refresh_cimd: bool = False,
    ip: str = "",
    seen: str = "",
) -> OAuthClient:
    client_id, secret, _basic = _client_credentials(form, authorization)
    try:
        client = resolve_client(session, client_id, refresh_cimd=refresh_cimd, ip=ip, seen=seen)
    except OAuthProtocolError as exc:
        raise OAuthProtocolError("invalid_client", exc.description, status=401) from exc

    if client.auth_method != "none" and (
        not secret
        or not client.secret_hash
        or not hmac.compare_digest(_digest(secret), client.secret_hash)
    ):
        raise OAuthProtocolError("invalid_client", "客户端认证失败", status=401)
    return client


def _pkce_ok(verifier: str, challenge_value: str) -> bool:
    if not _PKCE.match(verifier or ""):
        return False
    digest = hashlib.sha256(verifier.encode()).digest()
    expected = base64.urlsafe_b64encode(digest).rstrip(b"=").decode()
    return hmac.compare_digest(expected, challenge_value)


def _actor(user: AppUser) -> Principal:
    return Principal(
        actor_type="user",
        actor_id=user.id,
        role=user.role,
        display_name=user.display_name or user.code,
        tenant_id=user.tenant_id,
        auth_version=user.auth_version,
    )


def _revoke(session: Session, grant: OAuthGrant, reason: str) -> None:
    if grant.revoked_at is None:
        grant.revoked_at, grant.revoked_reason = _now(), reason


def _issue(
    session: Session,
    grant: OAuthGrant,
    user: AppUser,
    client: OAuthClient,
    scopes: list[str] | None = None,
) -> dict:

    wanted = expand_scopes(grant.scopes)
    if scopes is not None:
        wanted &= expand_scopes(scopes)

    granted = effective_scopes(
        session, wanted, client, tenant_id=grant.tenant_id, admin=user.role == "admin"
    )
    if not granted:
        raise OAuthProtocolError("invalid_scope", "平台管理员没有允许这个客户端使用这些权限")
    refresh = "rt_" + secrets.token_urlsafe(32)
    session.add(
        OAuthRefreshToken(
            token_hash=_digest(refresh), grant_id=grant.id, expires_at=_now() + REFRESH_TTL
        )
    )
    client.last_used_at = _now()
    grant.last_used_at = _now()
    access = issue_mcp_token(
        user_id=user.id,
        role=user.role,
        tenant_id=user.tenant_id,
        display_name=user.display_name or user.code,
        auth_version=user.auth_version,
        access=McpAccess(
            audience=grant.resource,
            client_id=client.id,
            grant_id=grant.id,
            scopes=tuple(granted),
        ),
        ttl_seconds=int(ACCESS_TTL.total_seconds()),
    )
    session.flush()
    return {
        "access_token": access,
        "token_type": "Bearer",
        "expires_in": int(ACCESS_TTL.total_seconds()),
        "refresh_token": refresh,
        "scope": " ".join(granted),
    }


def _live_user(session: Session, user_id: str) -> AppUser | None:
    user = session.get(AppUser, user_id)
    return user if user is not None and user.enabled else None


def token(session: Session, form: dict[str, str], authorization: str | None) -> dict[str, Any]:

    if not enabled(session):
        raise OAuthProtocolError("access_denied", "平台没有开放外部 AI 客户端接入", status=403)
    client = authenticate_client(session, form, authorization)
    grant_type = form.get("grant_type")
    if grant_type == "authorization_code":
        return _exchange_code(session, client, form)
    if grant_type == "refresh_token":
        return _refresh(session, client, form)
    if grant_type == DEVICE_GRANT:
        return _exchange_device(session, client, form)
    raise OAuthProtocolError("unsupported_grant_type", f"不支持的 grant_type：{grant_type}")


def _exchange_code(session: Session, client: OAuthClient, form: dict[str, str]) -> dict:
    code = form.get("code") or ""
    row = session.scalars(
        select(OAuthCode).where(OAuthCode.code_hash == _digest(code)).with_for_update()
    ).first()
    if row is None or row.client_id != client.id:
        raise OAuthProtocolError("invalid_grant", "授权码无效")
    if row.used_at is not None:
        _revoke_reused(session, row)
        raise OAuthProtocolError("invalid_grant", "授权码已经用过")
    if row.expires_at <= _now():
        raise OAuthProtocolError("invalid_grant", "授权码已过期")
    redirect_uri = form.get("redirect_uri")
    if redirect_uri is not None and redirect_uri != row.redirect_uri:
        raise OAuthProtocolError("invalid_grant", "redirect_uri 和授权时的不一致")
    resource = form.get("resource")
    if resource is not None and _normalize_resource(resource) != urlsplit(row.resource).path:
        raise OAuthProtocolError("invalid_target", "resource 和授权时的不一致")
    if not _pkce_ok(form.get("code_verifier") or "", row.code_challenge):
        raise OAuthProtocolError("invalid_grant", "PKCE 校验失败（code_verifier 不对）")
    row.used_at = _now()
    user = _live_user(session, row.user_id)
    if user is None:
        raise OAuthProtocolError("invalid_grant", "账号已停用")
    return _first_tokens(session, row, user, client)


def _revoke_reused(session: Session, row: OAuthCode | OAuthDeviceCode) -> None:

    grant = session.get(OAuthGrant, row.grant_id) if row.grant_id else None
    if grant is not None:
        _revoke(session, grant, "reuse")
        user = session.get(AppUser, grant.user_id)
        if user is not None:
            audit_record(
                session,
                actor=_actor(user),
                action="oauth.code.reuse",
                resource=row.client_id[:200],
                detail={"grant_id": grant.id},
            )
    session.commit()


def _first_tokens(
    session: Session, row: OAuthCode | OAuthDeviceCode, user: AppUser, client: OAuthClient
) -> dict:

    grant = OAuthGrant(
        id=str(uuid.uuid4()),
        tenant_id=user.tenant_id,
        user_id=user.id,
        client_id=client.id,
        scopes=effective_scopes(
            session, row.scopes, client, tenant_id=user.tenant_id, admin=user.role == "admin"
        ),
        resource=row.resource,
        auth_version=user.auth_version,
        authorized_ip=row.authorized_ip,
        authorized_agent=row.authorized_agent,
    )
    session.add(grant)
    session.flush()
    row.grant_id = grant.id
    return _issue(session, grant, user, client)


def _user_code_digest(value: str) -> str | None:

    code = re.sub(r"[\s\-]", "", value).upper()
    if len(code) != USER_CODE_LENGTH or set(code) - set(USER_CODE_LETTERS):
        return None
    key = get_settings().signing_keys[0].encode()
    return hmac.new(key, f"oauth-user-code:{code}".encode(), hashlib.sha256).hexdigest()


def device_authorization(
    session: Session,
    form: dict[str, str],
    authorization: str | None,
    *,
    ip: str = "",
    seen: str = "",
) -> dict[str, Any]:

    if not enabled(session):
        raise OAuthProtocolError("access_denied", "平台没有开放外部 AI 客户端接入", status=403)
    if not _take(_device_budget, ip, DEVICE_PER_HOUR, 3600):
        raise OAuthProtocolError("too_many_requests", "发起授权太频繁，请稍后再试", status=429)

    client = authenticate_client(session, form, authorization, refresh_cimd=True, ip=ip, seen=seen)
    declared = client.meta.get("grant_types")
    if not isinstance(declared, list) or DEVICE_GRANT not in declared:
        raise OAuthProtocolError(
            "unauthorized_client", f"客户端登记时没有在 grant_types 里写 {DEVICE_GRANT}"
        )
    path, scopes = _target(client, form)
    now = _now()
    session.execute(
        delete(OAuthDeviceCode).where(OAuthDeviceCode.expires_at < now - timedelta(days=1))
    )
    device_code = "dc_" + secrets.token_urlsafe(32)
    letters = "".join(secrets.choice(USER_CODE_LETTERS) for _ in range(USER_CODE_LENGTH))
    user_code = f"{letters[:4]}-{letters[4:]}"
    session.add(
        OAuthDeviceCode(
            device_hash=_digest(device_code),
            user_code_hash=_user_code_digest(user_code),
            client_id=client.id,
            scopes=scopes,
            resource=resource_url(path),
            interval_seconds=DEVICE_INTERVAL,
            requested_ip=(seen or ip)[:64],
            expires_at=now + DEVICE_TTL,
        )
    )
    session.flush()
    page = f"{issuer()}/oauth/device"
    return {
        "device_code": device_code,
        "user_code": user_code,
        "verification_uri": page,
        "verification_uri_complete": f"{page}?user_code={user_code}",
        "expires_in": int(DEVICE_TTL.total_seconds()),
        "interval": DEVICE_INTERVAL,
    }


def _pending_device(
    session: Session, principal: Principal, user_code: str, *, lock: bool = False
) -> tuple[OAuthDeviceCode, OAuthClient]:

    _require_user(principal)
    if not enabled(session):
        raise ForbiddenError("平台没有开放外部 AI 客户端接入")
    if not _take(_user_code_budget, principal.actor_id, USER_CODE_TRIES, 600):
        raise RateLimitedError("验证码试得太多了，请 10 分钟后再试")
    digest = _user_code_digest(user_code)
    query = select(OAuthDeviceCode).where(OAuthDeviceCode.user_code_hash == digest)
    row = session.scalars(query.with_for_update() if lock else query).first() if digest else None
    client = session.get(OAuthClient, row.client_id) if row is not None else None
    if (
        row is None
        or client is None
        or client.blocked
        or row.decided_at is not None
        or row.expires_at <= _now()
    ):
        raise NotFoundError(
            "验证码不对，或者已经过期、已经用过。请核对程序里显示的验证码，或让它重新发起一次",
            code=ErrorCode.INVALID_REQUEST,
        )
    return row, client


def device_info(session: Session, principal: Principal, user_code: str) -> OAuthDeviceInfo:

    row, client = _pending_device(session, principal, user_code)
    decision = _decision(session, principal, client, row.scopes)
    return OAuthDeviceInfo(
        client_name=client.client_name,
        groups=decision.groups,
        checked=_checked(decision.groups, None),
        limits=decision.limits,
        can_approve=decision.can_approve,
    )


def decide_device(
    session: Session,
    principal: Principal,
    user_code: str,
    *,
    approve: bool,
    scopes: list[str] | None = None,
    ip: str = "",
    agent: str = "",
) -> None:

    from modules.governance import ai_agent

    row, client = _pending_device(session, principal, user_code, lock=True)
    detail = {
        "client_id": client.id,
        "client_name": client.client_name,
        "scopes": row.scopes,
        "flow": "device",
        "requested_ip": row.requested_ip,
    }
    if approve:
        ai_agent.require_tenant_enabled(session, principal)
        kept = _kept(_decision(session, principal, client, row.scopes), scopes)
        user = _live_user(session, principal.actor_id)
        assert user is not None
        row.scopes = compact_scopes(kept)
        row.user_id, row.auth_version = user.id, user.auth_version
        row.authorized_ip, row.authorized_agent = ip[:64] or None, agent[:300] or None
        detail |= {"resource": row.resource, "granted": row.scopes}
    row.decided_at = _now()
    audit_record(
        session,
        actor=principal,
        action="oauth.authorize" if approve else "oauth.deny",
        resource=client.id[:200],
        detail=detail,
    )
    session.flush()


def _exchange_device(session: Session, client: OAuthClient, form: dict[str, str]) -> dict:

    row = session.scalars(
        select(OAuthDeviceCode)
        .where(OAuthDeviceCode.device_hash == _digest(form.get("device_code") or ""))
        .with_for_update()
    ).first()
    if row is None or row.client_id != client.id:
        raise OAuthProtocolError("invalid_grant", "设备码无效")
    if row.used_at is not None:
        _revoke_reused(session, row)
        raise OAuthProtocolError("invalid_grant", "设备码已经用过")
    now = _now()
    if row.expires_at <= now:
        raise OAuthProtocolError("expired_token", "设备码已过期，请重新发起")
    if row.decided_at is None:
        early = row.polled_at is not None and now - row.polled_at < timedelta(
            seconds=row.interval_seconds - 1
        )
        row.polled_at = now
        if early:
            row.interval_seconds += 5
        interval = row.interval_seconds
        session.commit()
        if early:
            raise OAuthProtocolError("slow_down", f"轮询太快，请至少间隔 {interval} 秒")
        raise OAuthProtocolError("authorization_pending", "用户还没有确认")
    if row.user_id is None:
        raise OAuthProtocolError("access_denied", "用户拒绝了授权")
    resource = form.get("resource")
    if resource is not None and _normalize_resource(resource) != urlsplit(row.resource).path:
        raise OAuthProtocolError("invalid_target", "resource 和授权时的不一致")
    user = _live_user(session, row.user_id)
    if user is None or user.auth_version != row.auth_version:
        raise OAuthProtocolError("invalid_grant", "账号状态已变化，请重新发起")
    row.used_at = now
    return _first_tokens(session, row, user, client)


def _refresh(session: Session, client: OAuthClient, form: dict[str, str]) -> dict:
    presented = form.get("refresh_token") or ""
    row = session.scalars(
        select(OAuthRefreshToken)
        .where(OAuthRefreshToken.token_hash == _digest(presented))
        .with_for_update()
    ).first()
    if row is None:
        raise OAuthProtocolError("invalid_grant", "刷新令牌无效")
    grant = session.scalars(
        select(OAuthGrant).where(OAuthGrant.id == row.grant_id).with_for_update()
    ).one()
    if grant.client_id != client.id:
        raise OAuthProtocolError("invalid_grant", "刷新令牌无效")
    if grant.revoked_at is not None:
        raise OAuthProtocolError("invalid_grant", "授权已撤销，请重新连接")
    if row.used_at is not None:
        _revoke(session, grant, "reuse")
        user = session.get(AppUser, grant.user_id)
        if user is not None:
            audit_record(
                session,
                actor=_actor(user),
                action="oauth.token.reuse",
                resource=client.id[:200],
                detail={"grant_id": grant.id},
            )
        session.commit()
        raise OAuthProtocolError("invalid_grant", "刷新令牌已经用过，这次授权已撤销，请重新连接")
    if row.expires_at <= _now():
        raise OAuthProtocolError("invalid_grant", "刷新令牌已过期，请重新连接")
    resource = form.get("resource")
    if resource is not None and _normalize_resource(resource) != urlsplit(grant.resource).path:
        raise OAuthProtocolError("invalid_target", "resource 和授权时的不一致")
    user = _live_user(session, grant.user_id)
    if user is None or user.auth_version != grant.auth_version:
        _revoke(session, grant, "auth_changed")
        session.commit()
        raise OAuthProtocolError("invalid_grant", "账号状态已变化，请重新连接")
    requested = (form.get("scope") or "").split()
    if requested and (
        set(requested) - set(SCOPES) or not expand_scopes(requested) <= expand_scopes(grant.scopes)
    ):
        raise OAuthProtocolError("invalid_scope", "刷新时不能要更多的作用域")
    row.used_at = _now()
    return _issue(session, grant, user, client, requested or None)


def revoke(session: Session, form: dict[str, str], authorization: str | None) -> None:

    client = authenticate_client(session, form, authorization)
    presented = form.get("token") or ""
    grant: OAuthGrant | None = None
    row = session.get(OAuthRefreshToken, _digest(presented))
    if row is not None:
        grant = session.get(OAuthGrant, row.grant_id)
    else:
        try:
            access = verify_mcp_token(presented).mcp
        except UnauthenticatedError:
            access = None
        if access is not None:
            grant = session.get(OAuthGrant, access.grant_id)
    if grant is None or grant.client_id != client.id or grant.revoked_at is not None:
        return
    _revoke(session, grant, "client")
    user = session.get(AppUser, grant.user_id)
    if user is not None:
        audit_record(
            session,
            actor=_actor(user),
            action="oauth.revoke",
            resource=client.id[:200],
            detail={"grant_id": grant.id, "by": "client"},
        )


def _active(query):  # type: ignore[no-untyped-def]
    return query.where(OAuthGrant.revoked_at.is_(None))


def my_grants(session: Session, principal: Principal) -> list[OAuthGrantOut]:
    _require_user(principal)
    rows = session.execute(
        _active(
            select(OAuthGrant, OAuthClient)
            .join(OAuthClient, OAuthClient.id == OAuthGrant.client_id)
            .where(
                OAuthGrant.user_id == principal.actor_id,
                OAuthGrant.tenant_id == principal.tenant_id,
            )
        ).order_by(OAuthGrant.created_at)
    ).all()
    merged: dict[str, OAuthGrantOut] = {}
    policy = _policy(session, principal.tenant_id)
    for grant, client in rows:
        last = grant.last_used_at
        out = merged.get(client.id)

        effective = expand_scopes(
            effective_scopes(
                session,
                grant.scopes,
                client,
                tenant_id=principal.tenant_id,
                admin=_is_admin(principal),
                policy=policy,
            )
        )
        if out is None:
            merged[client.id] = OAuthGrantOut(
                client_id=client.id,
                client_name=client.client_name,
                redirect_hosts=_hosts(client.redirect_uris),
                scopes=[s for s in SCOPE_GROUPS if s in effective],
                resources=[grant.resource],
                created_at=grant.created_at,
                last_used_at=last,
                device=user_agent.describe(grant.authorized_agent),
                authorized_ip=grant.authorized_ip,
                client_created_ip=client.created_ip or None,
            )
            continue

        if grant.authorized_agent or grant.authorized_ip:
            out.device = user_agent.describe(grant.authorized_agent)
            out.authorized_ip = grant.authorized_ip
        out.scopes = [s for s in SCOPE_GROUPS if s in set(out.scopes) | effective]
        if grant.resource not in out.resources:
            out.resources.append(grant.resource)
        if last and (out.last_used_at is None or last > out.last_used_at):
            out.last_used_at = last
    return sorted(merged.values(), key=lambda g: g.last_used_at or g.created_at, reverse=True)


def revoke_mine(session: Session, principal: Principal, client_id: str) -> int:

    _require_user(principal)
    grants = session.scalars(
        _active(
            select(OAuthGrant).where(
                OAuthGrant.user_id == principal.actor_id,
                OAuthGrant.tenant_id == principal.tenant_id,
                OAuthGrant.client_id == client_id,
            )
        ).with_for_update()
    ).all()
    for grant in grants:
        _revoke(session, grant, "user")
    deleted = session.scalars(
        delete(OAuthConsent)
        .where(OAuthConsent.user_id == principal.actor_id, OAuthConsent.client_id == client_id)
        .returning(OAuthConsent.client_id)
    ).all()
    if grants or deleted:
        audit_record(
            session,
            actor=principal,
            action="oauth.revoke",
            resource=client_id[:200],
            detail={"by": "user", "grants": len(grants)},
        )
    return len(grants)


def _client_users(
    session: Session, clients: dict[str, OAuthClient]
) -> tuple[dict[str, int], dict[str, list[OAuthClientUser]]]:

    rows = session.execute(
        _active(
            select(
                OAuthGrant.client_id,
                OAuthGrant.user_id,
                OAuthGrant.scopes,
                OAuthGrant.last_used_at,
                AppUser.display_name,
                AppUser.code,
                AppUser.email,
                OAuthGrant.tenant_id,
                AppUser.role,
            ).join(AppUser, AppUser.id == OAuthGrant.user_id)
        )
    ).all()
    policies = (
        {
            row.tenant_id: row
            for row in session.scalars(
                select(OAuthTenantPolicy).where(
                    OAuthTenantPolicy.tenant_id.in_({r.tenant_id for r in rows})
                )
            )
        }
        if rows
        else {}
    )
    counts: dict[str, int] = {}
    people: dict[str, dict[str, OAuthClientUser]] = {}
    for client_id, user_id, scopes, last, display_name, code, email, tenant_id, role in rows:
        client = clients.get(client_id)
        if client is None:
            continue
        counts[client_id] = counts.get(client_id, 0) + 1
        policy = policies.get(tenant_id)
        effective = expand_scopes(
            clamp_scopes(
                clamp_scopes(scopes, client.max_scopes),
                None if role == "admin" or policy is None else policy.member_scopes,
            )
        )
        slot = people.setdefault(client_id, {})
        person = slot.get(user_id)
        if person is None:
            slot[user_id] = OAuthClientUser(
                user_id=user_id,
                name=display_name or code or user_id,
                email=email or "",
                scopes=[s for s in SCOPE_GROUPS if s in effective],
                last_used_at=last,
            )
            continue
        person.scopes = [s for s in SCOPE_GROUPS if s in set(person.scopes) | effective]
        if last and (person.last_used_at is None or last > person.last_used_at):
            person.last_used_at = last
    floor = datetime.min.replace(tzinfo=timezone.utc)
    users = {
        client_id: sorted(
            slot.values(), key=lambda p: (p.last_used_at or floor, p.name), reverse=True
        )
        for client_id, slot in people.items()
    }
    return counts, users


def _never_authorized(c: Any) -> list[Any]:

    return [
        c.source == "dcr",
        c.last_used_at.is_(None),
        ~select(OAuthGrant.id).where(OAuthGrant.client_id == c.id).exists(),
        ~select(OAuthConsent.user_id).where(OAuthConsent.client_id == c.id).exists(),
    ]


def list_clients(
    session: Session, principal: Principal, *, include_unused: bool = False
) -> list[OAuthClientOut]:

    query = select(OAuthClient).order_by(OAuthClient.created_at.desc())
    if not include_unused:
        query = query.where(~and_(*_never_authorized(OAuthClient)))
    rows = session.scalars(query).all()
    counts, users = _client_users(session, {row.id: row for row in rows})
    policy = _policy(session, principal.tenant_id)
    return [
        OAuthClientOut(
            client_id=row.id,
            client_name=row.client_name,
            source=row.source,
            auth_method=row.auth_method,
            redirect_hosts=_hosts(row.redirect_uris),
            verified=row.source == "cimd",
            trusted_by_policy=trusted_by_policy(row, policy),
            blocked=row.blocked,
            created_at=row.created_at,
            last_used_at=row.last_used_at,
            active_grants=counts.get(row.id, 0),
            max_scopes=None if row.max_scopes is None else compact_scopes(row.max_scopes),
            created_ip=row.created_ip or "",
            users=users.get(row.id, []),
        )
        for row in rows
    ]


def _client(session: Session, client_id: str) -> OAuthClient:
    row = session.get(OAuthClient, client_id)
    if row is None:
        raise NotFoundError("客户端不存在", code=ErrorCode.INVALID_REQUEST)
    return row


def set_max_scopes(
    session: Session, actor: Principal, client_id: str, max_scopes: list[str] | None
) -> None:

    row = _client(session, client_id)
    if max_scopes is not None:
        unknown = set(max_scopes) - set(SCOPES)
        if unknown:
            raise InvalidRequestError(f"不支持的作用域：{' '.join(sorted(unknown))}")
        if not max_scopes:
            raise InvalidRequestError("至少留一项；完全不让它用请拉黑")
        if expand_scopes(max_scopes) >= set(SCOPE_GROUPS):
            max_scopes = None
    row.max_scopes = None if max_scopes is None else compact_scopes(max_scopes)
    audit_record(
        session,
        actor=actor,
        action="oauth.client.scopes",
        resource=client_id[:200],
        detail={"client_name": row.client_name, "max_scopes": row.max_scopes},
    )


def set_blocked(session: Session, actor: Principal, client_id: str, blocked: bool) -> None:

    row = _client(session, client_id)
    row.blocked = blocked
    if blocked:
        for grant in session.scalars(
            _active(select(OAuthGrant).where(OAuthGrant.client_id == client_id))
        ).all():
            _revoke(session, grant, "admin")
        session.execute(delete(OAuthConsent).where(OAuthConsent.client_id == client_id))
    audit_record(
        session,
        actor=actor,
        action="oauth.client.block" if blocked else "oauth.client.unblock",
        resource=client_id[:200],
        detail={"client_name": row.client_name, "source": row.source},
    )


def delete_client(session: Session, actor: Principal, client_id: str) -> None:

    row = _client(session, client_id)
    if row.source == "cimd":
        set_blocked(session, actor, client_id, True)
        return
    grants = session.scalar(
        _active(select(func.count()).select_from(OAuthGrant)).where(
            OAuthGrant.client_id == client_id
        )
    )
    audit_record(
        session,
        actor=actor,
        action="oauth.client.delete",
        resource=client_id[:200],
        detail={"client_name": row.client_name, "source": row.source, "grants": grants},
    )
    session.delete(row)
    session.flush()
