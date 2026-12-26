from __future__ import annotations

import time
from dataclasses import dataclass
from typing import Any

import httpx
from authlib.integrations.starlette_client import OAuth
from sqlalchemy import select
from sqlalchemy.orm import Session

from contracts.errors import ErrorCode, OutboundHostDeniedError, UnauthenticatedError, not_found
from contracts.oidc import (
    MATCH_EMAIL,
    MATCH_KEY_PREFIX,
    PRESETS_BY_KIND,
    PROTOCOL_OAUTH2,
    TENANT_KEY,
    OidcPreset,
    OidcProbe,
    match_preset,
)
from contracts.outbound_policy import OutboundPolicyRules
from core.crypto import get_cipher
from db.models import OidcProvider
from modules.data_platform.guard import check_outbound_url

DEFAULT_CLAIM_MAP = {
    "subject": "sub",
    "email": "email",
    "email_verified": "email_verified",
    "name": "name",
    "external_id": "oid",
}


@dataclass(frozen=True)
class ProviderInfo:
    id: str
    display_name: str

    icon: str = "generic"

    inapp: str = ""

    client_id: str = ""

    open_signup: bool = False


@dataclass(frozen=True)
class OidcIdentity:
    issuer: str
    subject: str
    email: str | None
    email_verified: bool
    display_name: str | None
    external_id: str | None = None


def list_enabled_providers(session: Session) -> list[ProviderInfo]:
    records = session.execute(
        select(OidcProvider).where(OidcProvider.enabled.is_(True)).order_by(OidcProvider.id)
    ).scalars()
    out: list[ProviderInfo] = []
    for r in records:
        preset = PRESETS_BY_KIND[match_preset(r.issuer, r.protocol)]
        inapp = preset.inapp if r.protocol == PROTOCOL_OAUTH2 else ""
        out.append(
            ProviderInfo(
                id=r.id,
                display_name=r.display_name,
                icon=preset.icon,
                inapp=inapp,
                client_id=r.client_id if inapp else "",
                open_signup=r.open_signup,
            )
        )
    return out


def get_provider(session: Session, provider_id: str) -> OidcProvider:
    record = session.execute(
        select(OidcProvider).where(OidcProvider.id == provider_id, OidcProvider.enabled.is_(True))
    ).scalar_one_or_none()
    if record is None:
        raise not_found(ErrorCode.UNAUTHENTICATED, f"OIDC 提供商不存在或已停用: {provider_id}")
    return record


def build_oauth_client(provider: OidcProvider, outbound_policy: OutboundPolicyRules) -> OAuth:

    metadata_url = _discovery_url(provider.issuer)
    check_outbound_url(metadata_url, outbound_policy)
    with httpx.Client(timeout=PROBE_TIMEOUT_S, follow_redirects=False) as http:
        response = http.get(metadata_url)
        response.raise_for_status()
        metadata = response.json()
    if not isinstance(metadata, dict):
        raise UnauthenticatedError("OIDC discovery 返回的不是 JSON 对象")
    for key in ("authorization_endpoint", "token_endpoint", "jwks_uri", "userinfo_endpoint"):
        endpoint = metadata.get(key)
        if endpoint:
            check_outbound_url(str(endpoint), outbound_policy)

    oauth = OAuth()
    kwargs = {"scope": provider.scopes}

    if getattr(provider, "open_signup", False):
        kwargs["code_challenge_method"] = "S256"
    client = oauth.register(
        name=provider.id,
        client_id=provider.client_id,
        client_secret=get_cipher().decrypt(provider.client_secret_enc),
        client_kwargs=kwargs,
    )
    client.server_metadata.update(metadata)
    client.server_metadata["_loaded_at"] = time.time()
    return oauth


def preset_of(provider: OidcProvider) -> OidcPreset:

    return PRESETS_BY_KIND[match_preset(provider.issuer, getattr(provider, "protocol", "oidc"))]


def identity_issuer(provider: OidcProvider) -> str:

    if getattr(provider, "protocol", "oidc") == PROTOCOL_OAUTH2:
        return f"{provider.issuer}#{provider.id}"
    return provider.issuer


def check_tenant(provider: OidcProvider, userinfo: dict[str, Any]) -> None:

    preset = preset_of(provider)
    if getattr(provider, "protocol", "oidc") != PROTOCOL_OAUTH2 or not preset.tenant_claim:
        return
    endpoints = provider.endpoints if isinstance(provider.endpoints, dict) else {}
    expected = str(endpoints.get(TENANT_KEY) or "").strip()
    actual = userinfo.get(preset.tenant_claim)
    if not expected:
        raise UnauthenticatedError(
            f"登录方式「{provider.display_name}」还没填企业编号（{preset.tenant_claim}），"
            "为了安全不能登录。请联系平台管理员在「系统设置 → 登录方式」里补上。",
            params={"reason": "tenant_unpinned"},
        )
    if not isinstance(actual, str) or actual.strip() != expected:
        raise UnauthenticatedError(
            f"你登录的{preset.label}账号不属于这个系统接入的企业，不能用来登录。"
            "请换成公司的账号再登录。",
            params={"reason": "tenant_mismatch"},
        )


def extract_identity(provider: OidcProvider, userinfo: dict[str, Any]) -> OidcIdentity:

    check_tenant(provider, userinfo)
    mapping = {**DEFAULT_CLAIM_MAP, **(provider.claim_map or {})}

    subject = userinfo.get(mapping["subject"])
    if not subject:
        raise UnauthenticatedError(f"用户信息里缺少 {mapping['subject']}，无法确定用户身份")

    email = _optional_str(userinfo.get(mapping["email"]))

    preset = preset_of(provider)
    trusted = (
        getattr(provider, "protocol", "oidc") == PROTOCOL_OAUTH2
        and bool(preset.trusted_email_claim)
        and mapping["email"] == preset.trusted_email_claim
    )
    return OidcIdentity(
        issuer=identity_issuer(provider),
        subject=str(subject),
        email=email,
        email_verified=bool(email and trusted)
        or bool(userinfo.get(mapping["email_verified"], False)),
        display_name=_optional_str(userinfo.get(mapping["name"])),
        external_id=_optional_str(userinfo.get(mapping["external_id"])),
    )


def linked_claim_eligible(provider: OidcProvider) -> bool:

    if getattr(provider, "protocol", "oidc") != PROTOCOL_OAUTH2:
        return False
    preset = preset_of(provider)
    endpoints = provider.endpoints if isinstance(provider.endpoints, dict) else {}
    rule = match_rule(provider)
    return bool(
        preset.tenant_claim
        and preset.trusted_email_claim
        and str(endpoints.get(TENANT_KEY) or "").strip()
        and rule == (preset.trusted_email_claim, MATCH_EMAIL)
    )


def linked_claim_ok(provider: OidcProvider) -> bool:

    return bool(getattr(provider, "match_linked", False)) and linked_claim_eligible(provider)


def match_rule(provider: OidcProvider) -> tuple[str, str] | None:

    raw = provider.match if isinstance(getattr(provider, "match", None), dict) else {}
    claim, target = raw.get("claim"), raw.get("target")
    if not isinstance(claim, str) or not claim or not isinstance(target, str):
        return None
    if target != MATCH_EMAIL and not (
        target.startswith(MATCH_KEY_PREFIX) and len(target) > len(MATCH_KEY_PREFIX)
    ):
        return None
    return claim, target


def match_value(provider: OidcProvider, userinfo: dict[str, Any]) -> str | None:

    rule = match_rule(provider)
    if rule is None:
        return None
    raw = userinfo.get(rule[0])
    if isinstance(raw, bool) or not isinstance(raw, str | int):
        return None
    text = str(raw).strip()
    return text or None


def _discovery_url(issuer: str) -> str:
    return f"{issuer.rstrip('/')}/.well-known/openid-configuration"


def _optional_str(value: Any) -> str | None:
    return str(value) if value else None


PROBE_TIMEOUT_S = 8.0


def probe(
    *,
    issuer: str,
    client_id: str,
    client_secret: str,
    scopes: str,
    outbound_policy: OutboundPolicyRules,
) -> OidcProbe:

    started = time.perf_counter()

    def done(result: OidcProbe) -> OidcProbe:
        return result.model_copy(update={"elapsed_ms": int((time.perf_counter() - started) * 1000)})

    url = _discovery_url(issuer)
    try:
        check_outbound_url(url, outbound_policy)
    except OutboundHostDeniedError as exc:
        return done(OidcProbe(ok=False, message=str(exc)))

    try:
        with httpx.Client(timeout=PROBE_TIMEOUT_S, follow_redirects=False) as client:
            response = client.get(url)
            response.raise_for_status()
            doc = response.json()
    except httpx.HTTPStatusError as exc:
        return done(
            OidcProbe(
                ok=False,
                message=f"拉 {url} 返回 {exc.response.status_code}。"
                f"issuer 多半写错了——它不是登录页地址，是 IdP 文档里那个 issuer。",
            )
        )
    except Exception as exc:  # noqa: BLE001
        return done(OidcProbe(ok=False, message=f"拉 {url} 失败：{str(exc).splitlines()[0][:200]}"))

    if not isinstance(doc, dict):
        return done(OidcProbe(ok=False, message=f"{url} 返回的不是一个 JSON 对象"))

    found = OidcProbe(
        ok=True,
        issuer=str(doc.get("issuer") or ""),
        authorization_endpoint=str(doc.get("authorization_endpoint") or ""),
        token_endpoint=str(doc.get("token_endpoint") or ""),
        jwks_uri=str(doc.get("jwks_uri") or ""),
        scopes_supported=[str(x) for x in doc.get("scopes_supported") or []],
    )

    if "{tenantid}" in found.issuer.lower():
        return done(
            found.model_copy(
                update={
                    "ok": False,
                    "message": "这是 Microsoft 的多租户地址（common / organizations），"
                    "不能用来登录："
                    "每个人令牌里的 issuer 是他自己租户的地址，对不上。"
                    "请把地址里的 common / organizations 换成公司的租户 ID"
                    "（Entra 管理中心「概述」里，形如 xxxxxxxx-xxxx-…）。",
                }
            )
        )

    if found.issuer and found.issuer.rstrip("/") != issuer.rstrip("/"):
        return done(
            found.model_copy(
                update={
                    "ok": False,
                    "message": f"这个地址上的 issuer 是「{found.issuer}」，和填的不一样。"
                    f"按它写的那个填，登录时要逐字比对。",
                }
            )
        )
    missing = [
        name
        for name, value in (
            ("authorization_endpoint", found.authorization_endpoint),
            ("token_endpoint", found.token_endpoint),
            ("jwks_uri", found.jwks_uri),
        )
        if not value
    ]
    if missing:
        return done(
            found.model_copy(
                update={"ok": False, "message": f"discovery 文档里缺了 {'、'.join(missing)}"}
            )
        )

    unsupported = [
        s for s in scopes.split() if found.scopes_supported and s not in found.scopes_supported
    ]
    note = f"这家不支持 scope：{'、'.join(unsupported)}。" if unsupported else ""

    credentials_ok, credentials_message = _probe_credentials(
        found.token_endpoint,
        client_id=client_id,
        client_secret=client_secret,
        outbound_policy=outbound_policy,
    )
    return done(
        found.model_copy(
            update={
                "ok": not unsupported,
                "message": note or "discovery 拉到了，端点齐全。",
                "credentials_ok": credentials_ok,
                "credentials_message": credentials_message,
            }
        )
    )


def _probe_credentials(
    token_endpoint: str,
    *,
    client_id: str,
    client_secret: str,
    outbound_policy: OutboundPolicyRules,
) -> tuple[bool | None, str]:

    if not token_endpoint or not client_id or not client_secret:
        return None, "没填密钥，跳过这一步——密钥留空表示沿用已存的那把。"
    try:
        check_outbound_url(token_endpoint, outbound_policy)
    except OutboundHostDeniedError as exc:
        return None, f"令牌端点不在出站允许清单内：{exc}"
    try:
        with httpx.Client(timeout=PROBE_TIMEOUT_S) as client:
            response = client.post(
                token_endpoint,
                data={
                    "grant_type": "client_credentials",
                    "client_id": client_id,
                    "client_secret": client_secret,
                },
            )
        body = response.json() if response.content else {}
        error = str(body.get("error") or "") if isinstance(body, dict) else ""
    except Exception as exc:  # noqa: BLE001
        return None, f"敲令牌端点没成功：{str(exc).splitlines()[0][:160]}"

    if error == "invalid_client" or response.status_code == 401:
        return False, "client_id 或 client_secret 不对（令牌端点回的是 invalid_client）"
    return True, "密钥通过了认证。"
