from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any, Literal

import jwt

from contracts.errors import ErrorCode, UnauthenticatedError
from core.settings import get_settings

ALGORITHM = "HS256"
ISSUER = "shuzi"

ActorType = Literal["user", "client"]
TokenKind = Literal["access", "refresh"]


MCP_KIND = "mcp"


@dataclass(frozen=True)
class McpAccess:
    audience: str
    client_id: str
    grant_id: str
    scopes: tuple[str, ...]
    via: Literal["oauth", "pat"] = "oauth"


@dataclass(frozen=True)
class Principal:
    actor_type: ActorType
    actor_id: str
    role: str
    display_name: str = ""
    scopes: tuple[str, ...] = ()
    tenant_id: str = "default"

    auth_version: int = 0

    mcp: McpAccess | None = None

    pat: bool = False

    assistant: bool = False

    @property
    def is_admin(self) -> bool:
        return self.role == "admin"


DEV_PRINCIPAL = Principal(actor_type="user", actor_id="dev", role="admin", display_name="开发模式")


def issue_token(
    *,
    actor_type: ActorType,
    actor_id: str,
    role: str,
    kind: TokenKind = "access",
    display_name: str = "",
    scopes: tuple[str, ...] = (),
    ttl_seconds: int | None = None,
    tenant_id: str = "default",
    auth_version: int = 0,
    expires_at: int | None = None,
    session_started: int | None = None,
    session_id: str | None = None,
) -> str:

    settings = get_settings()
    if ttl_seconds is None:
        ttl_seconds = (
            settings.jwt_access_ttl_seconds
            if kind == "access"
            else settings.jwt_refresh_ttl_seconds
        )

    now = datetime.now(timezone.utc)
    payload: dict[str, Any] = {
        "tenant_id": tenant_id,
        "iss": ISSUER,
        "sub": actor_id,
        "typ": kind,
        "act": actor_type,
        "role": role,
        "name": display_name,
        "scopes": list(scopes),
        "av": auth_version,
        "iat": int(now.timestamp()),
        "exp": expires_at
        if expires_at is not None
        else int((now + timedelta(seconds=ttl_seconds)).timestamp()),
        "jti": str(uuid.uuid4()),
    }
    if session_started is not None:
        payload["sat"] = session_started
    if session_id is not None:
        payload["sid"] = session_id
    return jwt.encode(payload, settings.signing_keys[0], algorithm=ALGORITHM)


def verify_token(token: str, *, expect_kind: TokenKind = "access") -> Principal:

    return _principal(_verified_payload(token, expect_kind))


@dataclass(frozen=True)
class RefreshToken:
    principal: Principal
    jti: str
    expires: datetime
    issued: int

    started: int

    session_id: str


def verify_refresh(token: str) -> RefreshToken:

    payload = _verified_payload(token, "refresh")
    issued = int(payload.get("iat", 0))
    return RefreshToken(
        principal=_principal(payload),
        jti=str(payload.get("jti") or ""),
        expires=datetime.fromtimestamp(int(payload["exp"]), timezone.utc),
        issued=issued,
        started=int(payload.get("sat") or issued),
        session_id=str(payload.get("sid") or ""),
    )


def _verified_payload(token: str, expect_kind: TokenKind) -> dict[str, Any]:
    settings = get_settings()
    last_error: Exception | None = None

    for key in settings.signing_keys:
        try:
            payload = jwt.decode(token, key, algorithms=[ALGORITHM], issuer=ISSUER)
            break
        except jwt.ExpiredSignatureError as exc:
            raise UnauthenticatedError(
                "令牌已过期", code=ErrorCode.TOKEN_EXPIRED, message_key="errors.tokenExpired"
            ) from exc
        except jwt.PyJWTError as exc:
            last_error = exc
    else:
        raise UnauthenticatedError("令牌无效", message_key="errors.invalidToken") from last_error

    if payload.get("typ") != expect_kind:
        raise UnauthenticatedError(f"令牌类型不符，需要 {expect_kind}")
    return payload


def _principal(payload: dict[str, Any]) -> Principal:
    return Principal(
        tenant_id=str(payload.get("tenant_id", "default")),
        actor_type=payload.get("act", "user"),
        actor_id=str(payload.get("sub", "")),
        role=str(payload.get("role", "viewer")),
        display_name=str(payload.get("name", "")),
        scopes=tuple(payload.get("scopes", [])),
        auth_version=int(payload.get("av", 0)),
    )


def unverified_kind(token: str) -> str | None:

    try:
        payload = jwt.decode(token, options={"verify_signature": False})
    except jwt.PyJWTError:
        return None
    kind = payload.get("typ")
    return kind if isinstance(kind, str) else None


def issue_mcp_token(
    *,
    user_id: str,
    role: str,
    tenant_id: str,
    display_name: str,
    auth_version: int,
    access: McpAccess,
    ttl_seconds: int,
) -> str:
    now = datetime.now(timezone.utc)
    payload: dict[str, Any] = {
        "tenant_id": tenant_id,
        "iss": ISSUER,
        "sub": user_id,
        "typ": MCP_KIND,
        "act": "user",
        "role": role,
        "name": display_name,
        "aud": access.audience,
        "client_id": access.client_id,
        "gid": access.grant_id,
        "scope": " ".join(access.scopes),
        "av": auth_version,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(seconds=ttl_seconds)).timestamp()),
        "jti": str(uuid.uuid4()),
    }
    return jwt.encode(payload, get_settings().signing_keys[0], algorithm=ALGORITHM)


def verify_mcp_token(token: str) -> Principal:

    last_error: Exception | None = None
    for key in get_settings().signing_keys:
        try:
            payload = jwt.decode(
                token, key, algorithms=[ALGORITHM], issuer=ISSUER, options={"verify_aud": False}
            )
            break
        except jwt.ExpiredSignatureError as exc:
            raise UnauthenticatedError(
                "令牌已过期", code=ErrorCode.TOKEN_EXPIRED, message_key="errors.tokenExpired"
            ) from exc
        except jwt.PyJWTError as exc:
            last_error = exc
    else:
        raise UnauthenticatedError("令牌无效", message_key="errors.invalidToken") from last_error
    audience, grant = payload.get("aud"), payload.get("gid")
    if (
        payload.get("typ") != MCP_KIND
        or not isinstance(audience, str)
        or not isinstance(grant, str)
    ):
        raise UnauthenticatedError("令牌无效", message_key="errors.invalidToken")
    return Principal(
        tenant_id=str(payload.get("tenant_id", "default")),
        actor_type="user",
        actor_id=str(payload.get("sub", "")),
        role=str(payload.get("role", "viewer")),
        display_name=str(payload.get("name", "")),
        auth_version=int(payload.get("av", 0)),
        mcp=McpAccess(
            audience=audience,
            client_id=str(payload.get("client_id", "")),
            grant_id=grant,
            scopes=tuple(str(payload.get("scope", "")).split()),
        ),
    )
