from __future__ import annotations

import base64
import hashlib
import secrets
import time
from typing import Any
from urllib.parse import urlencode, urlsplit

import httpx
from authlib.integrations.base_client import OAuthError
from starlette.requests import Request

from contracts.errors import InvalidRequestError, OutboundHostDeniedError
from contracts.oidc import (
    EMAILS_ENDPOINT,
    OAUTH2_ENDPOINTS,
    TENANT_KEY,
    TOKEN_BODIES,
    TOKEN_BODY,
    USERINFO_ROOT,
    OidcProbe,
)
from contracts.outbound_policy import OutboundPolicyRules
from core.crypto import get_cipher
from db.models import OidcProvider
from modules.data_platform.guard import check_outbound_url

SESSION_KEY = "oauth2_flow"

FLOW_TTL_SECONDS = 600
TIMEOUT_S = 8.0

_transport: httpx.BaseTransport | None = None


def endpoints(provider: OidcProvider) -> dict[str, str]:

    raw = provider.endpoints if isinstance(provider.endpoints, dict) else {}
    out = {key: str(value) for key, value in raw.items() if isinstance(value, str)}
    missing = [key for key in OAUTH2_ENDPOINTS if not out.get(key)]
    if missing:
        raise InvalidRequestError(
            f"登录方式「{provider.display_name}」缺少 {'、'.join(missing)}，"
            "请到「系统设置 → 登录方式」补上"
        )
    return out


def validate_endpoints(raw: dict[str, str]) -> dict[str, str]:

    out: dict[str, str] = {}
    for key in OAUTH2_ENDPOINTS:
        url = (raw.get(key) or "").strip()
        if not url:
            raise InvalidRequestError(f"OAuth 2.0 登录方式必须填 {key}")
        if not _acceptable_url(url):
            raise InvalidRequestError(f"{key} 必须是 https 地址：{url}")
        out[key] = url
    root = (raw.get(USERINFO_ROOT) or "").strip()
    if root:
        out[USERINFO_ROOT] = root
    tenant = (raw.get(TENANT_KEY) or "").strip()
    if tenant:
        out[TENANT_KEY] = tenant
    emails = (raw.get(EMAILS_ENDPOINT) or "").strip()
    if emails:
        if not _acceptable_url(emails):
            raise InvalidRequestError(f"{EMAILS_ENDPOINT} 必须是 https 地址：{emails}")
        out[EMAILS_ENDPOINT] = emails
    body = (raw.get(TOKEN_BODY) or "form").strip()
    if body not in TOKEN_BODIES:
        raise InvalidRequestError(f"{TOKEN_BODY} 只能是 {' / '.join(TOKEN_BODIES)}")
    out[TOKEN_BODY] = body
    unknown = (
        set(raw) - set(OAUTH2_ENDPOINTS) - {USERINFO_ROOT, TOKEN_BODY, TENANT_KEY, EMAILS_ENDPOINT}
    )
    if unknown:
        raise InvalidRequestError(f"认不出的地址项：{'、'.join(sorted(unknown))}")
    return out


_LOOPBACK = {"localhost", "127.0.0.1", "::1"}


def _acceptable_url(url: str) -> bool:
    try:
        parts = urlsplit(url)
        host = parts.hostname
    except ValueError:
        return False
    if not host or parts.username is not None or parts.password is not None:
        return False
    if parts.scheme == "https":
        return True
    return parts.scheme == "http" and host in _LOOPBACK


def _challenge(verifier: str) -> str:
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    return base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")


def authorize_url(
    provider: OidcProvider, request: Request, redirect_uri: str, policy: OutboundPolicyRules
) -> str:

    ep = endpoints(provider)
    for key in OAUTH2_ENDPOINTS:
        check_outbound_url(ep[key], policy)
    state = secrets.token_urlsafe(24)

    verifier = secrets.token_urlsafe(48)
    request.session[SESSION_KEY] = {
        "provider": provider.id,
        "state": state,
        "verifier": verifier,
        "redirect_uri": redirect_uri,
        "at": time.time(),
    }
    params = {
        "client_id": provider.client_id,
        "response_type": "code",
        "redirect_uri": redirect_uri,
        "state": state,
        "code_challenge": _challenge(verifier),
        "code_challenge_method": "S256",
    }
    if provider.scopes.strip():
        params["scope"] = provider.scopes.strip()
    separator = "&" if "?" in ep["authorization_endpoint"] else "?"
    return f"{ep['authorization_endpoint']}{separator}{urlencode(params)}"


def complete(
    provider: OidcProvider, request: Request, policy: OutboundPolicyRules
) -> dict[str, Any]:

    flow = request.session.pop(SESSION_KEY, None)
    query = request.query_params
    if query.get("error"):
        raise OAuthError(error=query["error"], description=query.get("error_description") or "")
    if (
        not isinstance(flow, dict)
        or flow.get("provider") != provider.id
        or not query.get("state")
        or not secrets.compare_digest(str(flow.get("state") or ""), query["state"])
        or not isinstance(flow.get("at"), int | float)
        or not 0 <= time.time() - flow["at"] <= FLOW_TTL_SECONDS
    ):
        raise OAuthError(error="mismatching_state", description="state 对不上或已过期")
    code = query.get("code")
    if not code:
        raise OAuthError(error="invalid_request", description="回调里没有授权码")
    return exchange(
        provider,
        code,
        policy,
        redirect_uri=str(flow.get("redirect_uri") or ""),
        verifier=str(flow.get("verifier") or ""),
    )


def exchange(
    provider: OidcProvider,
    code: str,
    policy: OutboundPolicyRules,
    *,
    redirect_uri: str | None = None,
    verifier: str | None = None,
) -> dict[str, Any]:

    ep = endpoints(provider)
    for key in ("token_endpoint", "userinfo_endpoint", EMAILS_ENDPOINT):
        if ep.get(key):
            check_outbound_url(ep[key], policy)
    body: dict[str, str] = {
        "grant_type": "authorization_code",
        "client_id": provider.client_id,
        "client_secret": get_cipher().decrypt(provider.client_secret_enc),
        "code": code,
    }
    if redirect_uri:
        body["redirect_uri"] = redirect_uri
    if verifier:
        body["code_verifier"] = verifier
    with httpx.Client(timeout=TIMEOUT_S, follow_redirects=False, transport=_transport) as http:
        if ep.get(TOKEN_BODY) == "json":
            response = http.post(ep["token_endpoint"], json=body)
        else:
            response = http.post(
                ep["token_endpoint"], data=body, headers={"Accept": "application/json"}
            )
        token = _json(response, "令牌接口")
        access = _access_token(token, response.status_code)
        info = http.get(
            ep["userinfo_endpoint"],
            headers={"Authorization": f"Bearer {access}", "Accept": "application/json"},
        )
        payload = _json(info, "用户信息接口")
        _raise_for_error(payload, info.status_code)
        found = _dig(payload, ep.get(USERINFO_ROOT, ""))
        if not isinstance(found, dict):
            raise OAuthError(
                error="invalid_userinfo",
                description=f"用户信息接口返回里 {ep.get(USERINFO_ROOT) or '顶层'} 不是一个对象",
            )
        userinfo: dict[str, Any] = found
        if ep.get(EMAILS_ENDPOINT):
            listed = http.get(
                ep[EMAILS_ENDPOINT],
                headers={"Authorization": f"Bearer {access}", "Accept": "application/json"},
            )
            userinfo = {**userinfo, **verified_email(listed)}
    return userinfo


def verified_email(response: httpx.Response) -> dict[str, Any]:

    try:
        items = response.json()
    except ValueError:
        items = None
    if response.status_code >= 400 or not isinstance(items, list):
        raise OAuthError(
            error="server_error",
            description=f"邮箱列表接口没给出列表（HTTP {response.status_code}），"
            "多半是授权范围里少了 user:email",
        )
    for item in items:
        if (
            isinstance(item, dict)
            and item.get("primary") is True
            and item.get("verified") is True
            and isinstance(item.get("email"), str)
            and item["email"].strip()
        ):
            return {"email": item["email"].strip(), "email_verified": True}
    return {"email": None, "email_verified": False}


def _json(response: httpx.Response, what: str) -> dict[str, Any]:
    try:
        payload = response.json()
    except ValueError:
        raise OAuthError(
            error="server_error",
            description=f"{what}返回的不是 JSON（HTTP {response.status_code}）",
        ) from None
    if not isinstance(payload, dict):
        raise OAuthError(error="server_error", description=f"{what}返回的不是一个 JSON 对象")
    return payload


def _raise_for_error(payload: dict[str, Any], status: int) -> None:

    error = payload.get("error")
    code = payload.get("code")
    if error or (isinstance(code, int) and code != 0) or status >= 400:
        description = str(
            payload.get("error_description") or payload.get("msg") or payload.get("message") or ""
        )
        if isinstance(code, int) and code:
            description = f"{description}（错误码 {code}）".strip()
        raise OAuthError(error=str(error or "server_error"), description=description)


def _access_token(payload: dict[str, Any], status: int) -> str:
    _raise_for_error(payload, status)

    data = payload.get("data")
    token = payload.get("access_token") or (
        data.get("access_token") if isinstance(data, dict) else None
    )
    if not isinstance(token, str) or not token:
        raise OAuthError(error="server_error", description="令牌接口的返回里没有 access_token")
    return token


def _dig(payload: dict[str, Any], path: str) -> Any:
    node: Any = payload
    for part in [p for p in path.split(".") if p]:
        node = node.get(part) if isinstance(node, dict) else None
    return node


def probe_credentials(
    provider_endpoints: dict[str, str],
    *,
    client_id: str,
    client_secret: str,
    policy: OutboundPolicyRules,
) -> tuple[bool | None, str]:

    url = provider_endpoints.get("token_endpoint", "")
    if not url or not client_id or not client_secret:
        return None, "没填密钥，跳过这一步——密钥留空表示沿用已存的那把。"
    body = {
        "grant_type": "authorization_code",
        "client_id": client_id,
        "client_secret": client_secret,
        "code": "shuzi-probe",
    }
    try:
        check_outbound_url(url, policy)
        with httpx.Client(timeout=TIMEOUT_S, transport=_transport) as http:
            if provider_endpoints.get(TOKEN_BODY) == "json":
                response = http.post(url, json=body)
            else:
                response = http.post(url, data=body, headers={"Accept": "application/json"})
        payload = response.json() if response.content else {}
    except Exception as exc:  # noqa: BLE001
        return None, f"敲令牌接口没成功：{str(exc).splitlines()[0][:160]}"
    error = str(payload.get("error") or "") if isinstance(payload, dict) else ""
    if error == "invalid_client" or response.status_code == 401:
        return False, "App ID / Client ID 或密钥不对（令牌接口回的是 invalid_client）"
    return True, "密钥通过了认证。"


def probe(
    *, endpoints: dict[str, str], client_id: str, client_secret: str, policy: OutboundPolicyRules
) -> OidcProbe:

    started = time.perf_counter()

    def done(result: OidcProbe) -> OidcProbe:
        return result.model_copy(update={"elapsed_ms": int((time.perf_counter() - started) * 1000)})

    try:
        checked = validate_endpoints(endpoints)
        for key in OAUTH2_ENDPOINTS:
            check_outbound_url(checked[key], policy)
    except (InvalidRequestError, OutboundHostDeniedError) as exc:
        return done(OidcProbe(ok=False, message=str(exc)))
    credentials_ok, credentials_message = probe_credentials(
        checked, client_id=client_id, client_secret=client_secret, policy=policy
    )
    return done(
        OidcProbe(
            ok=credentials_ok is not False,
            message="三个地址都在出站允许范围内。",
            authorization_endpoint=checked["authorization_endpoint"],
            token_endpoint=checked["token_endpoint"],
            credentials_ok=credentials_ok,
            credentials_message=credentials_message,
        )
    )
