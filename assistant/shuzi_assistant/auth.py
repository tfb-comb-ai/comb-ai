from __future__ import annotations

from dataclasses import dataclass, replace
from typing import TYPE_CHECKING
from urllib.parse import urlsplit

from fastapi import Depends, Request

from shuzi_assistant.errors import AssistantError

if TYPE_CHECKING:
    from shuzi_assistant.platform import PlatformClient


@dataclass(frozen=True)
class Principal:
    tenant_id: str
    actor_id: str
    role: str
    display_name: str

    token: str

    environment_id: str | None = None

    audience: str | None = None
    scopes: tuple[str, ...] | None = None

    client_id: str | None = None

    chat_session: str | None = None
    client_ip: str | None = None

    @property
    def platform_headers(self) -> dict[str, str]:
        headers = bearer(self.token)
        if self.environment_id is not None:
            headers["X-Shuzi-Environment"] = self.environment_id
        return headers

    @property
    def llm_headers(self) -> dict[str, str]:

        headers = self.platform_headers
        if self.chat_session:
            headers["X-Shuzi-Session"] = self.chat_session
        if self.client_ip:
            headers["X-Shuzi-Client-IP"] = self.client_ip
        return headers

    def in_chat(self, request: Request, session_id: object) -> Principal:

        forwarded = request.headers.get("x-forwarded-for", "").split(",")[0].strip()
        ip = forwarded or request.headers.get("x-real-ip", "").strip()
        if not ip and request.client:
            ip = request.client.host
        return replace(self, chat_session=str(session_id), client_ip=ip or None)

    @property
    def is_admin(self) -> bool:
        return self.role == "admin"


def bearer(token: str) -> dict[str, str]:

    return {"Authorization": f"Bearer {token}"} if token else {}


async def current_principal(request: Request) -> Principal:

    authorization = request.headers.get("authorization", "")
    scheme, _, token = authorization.partition(" ")
    token = token.strip() if scheme.lower() == "bearer" else ""
    platform: PlatformClient = request.app.state.platform
    try:
        return await platform.whoami(
            token, environment_id=request.headers.get("x-shuzi-environment") or None
        )
    except AssistantError as exc:
        if not token and exc.status == 401:
            raise AssistantError("UNAUTHENTICATED", "缺少 Bearer 令牌", 401) from exc
        raise


MCP_SCOPE = "mcp:propose"


def _origin(base: str) -> str | None:

    parts = urlsplit(base.strip())
    if parts.scheme not in ("http", "https") or not parts.netloc:
        return None
    return f"{parts.scheme}://{parts.netloc}"


def _challenge(origin: str, path: str, error: str | None) -> dict[str, str]:
    fields = [f'resource_metadata="{origin}/.well-known/oauth-protected-resource{path}"']
    if error:
        fields.insert(0, f'error="{error}"')
    fields.append(f'scope="{MCP_SCOPE}"')
    return {"WWW-Authenticate": "Bearer " + ", ".join(fields)}


async def mcp_principal(request: Request) -> Principal:

    authorization = request.headers.get("authorization", "")
    scheme, _, token = authorization.partition(" ")
    token = token.strip() if scheme.lower() == "bearer" else ""
    platform: PlatformClient = request.app.state.platform
    path = request.url.path.rstrip("/")
    origin = _origin(request.app.state.settings.console_base_url)
    try:
        principal = await platform.whoami(
            token,
            environment_id=request.headers.get("x-shuzi-environment") or None,
            audience=f"{origin}{path}" if origin else None,
        )
    except AssistantError as exc:
        if exc.status != 401:
            raise
        headers = (
            _challenge(origin, path, "invalid_token" if token else None)
            if origin and await platform.oauth_enabled(path)
            else None
        )
        message = exc.message if token else "缺少 Bearer 令牌"
        raise AssistantError("UNAUTHENTICATED", message, 401, headers=headers) from exc
    if principal.audience is not None and MCP_SCOPE not in (principal.scopes or ()):
        assert origin is not None

        message = (
            f"这个令牌没有 {MCP_SCOPE} 权限：请在客户端里重新授权、勾选提议修改"
            if principal.client_id
            else "这把令牌没有提议修改的权限：新建一把勾了「只提议」的令牌"
        )
        raise AssistantError(
            "INSUFFICIENT_SCOPE",
            message,
            403,
            headers=_challenge(origin, path, "insufficient_scope"),
        )
    return principal


DEFAULT_TENANT = "default"


async def require_admin(principal: Principal = Depends(current_principal)) -> Principal:

    if not principal.is_admin:
        raise AssistantError("FORBIDDEN", "需要平台管理员权限", 403)
    return principal


async def require_platform_admin(principal: Principal = Depends(require_admin)) -> Principal:

    if principal.tenant_id != DEFAULT_TENANT:
        raise AssistantError("FORBIDDEN", "只有平台管理员能管理助手的数据库", 403)
    return principal
