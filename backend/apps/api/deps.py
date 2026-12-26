from __future__ import annotations

import json
from collections.abc import Iterator
from dataclasses import replace
from typing import Annotated

from fastapi import Depends, Header, Request
from sqlalchemy.orm import Session

from apps.api import tenant_gate
from contracts.common import ColumnCondition
from contracts.errors import ErrorCode, ForbiddenError, InvalidRequestError, UnauthenticatedError
from core.settings import get_settings
from db.session import get_callback_session_factory, limit_lock_wait, session_scope
from modules.cube_gateway.service import CubeQueryService
from modules.governance import users as user_service
from modules.governance.authorization import remember_within_request
from modules.governance.tokens import DEV_PRINCIPAL, MCP_KIND, Principal, verify_token
from modules.governance.tokens import unverified_kind as verify_kind

_CUBE_CALLBACKS = "/api/v1/internal/cube/"


def get_session(request: Request) -> Iterator[Session]:
    callback = request.url.path.startswith(_CUBE_CALLBACKS)
    with session_scope(get_callback_session_factory() if callback else None) as session:
        remember_within_request(session)
        limit_lock_wait(session)
        yield session


SessionDep = Annotated[Session, Depends(get_session, scope="function")]


def get_principal(
    request: Request,
    session: SessionDep,
    authorization: Annotated[str | None, Header()] = None,
) -> Principal:

    from modules.governance.execution import bind_credential_use

    if get_settings().dev_skip_auth:
        session.info["tenant_id"] = DEV_PRINCIPAL.tenant_id
        bind_credential_use(session, DEV_PRINCIPAL)
        _view_environment(request, session, DEV_PRINCIPAL)
        remember_actor(request, DEV_PRINCIPAL)
        return DEV_PRINCIPAL

    if not authorization or not authorization.lower().startswith("bearer "):
        raise UnauthenticatedError("缺少 Bearer 令牌", message_key="errors.missingBearerToken")
    credential = authorization.split(" ", 1)[1].strip()
    if verify_kind(credential) == MCP_KIND:
        from modules.governance import mcp_oauth

        principal = _refresh_user_state(
            session,
            mcp_oauth.principal_for_request(
                session,
                credential,
                request.url.path,
                audience=request.query_params.get("audience"),
            ),
        )
    else:
        principal = principal_from_credential(
            session,
            credential,
            path=request.url.path,
            audience=request.query_params.get("audience"),
        )

    session.info["tenant_id"] = principal.tenant_id

    bind_credential_use(session, principal)
    if (
        principal.tenant_id != "default"
        and tenant_gate.family(request.url.path, request.method) is None
    ):
        if not tenant_gate.families():
            raise ForbiddenError("这个部署只有默认租户（多租户是商业版功能）")
        raise ForbiddenError("该租户还不能使用这类接口（平台级功能只对平台运营方开放）")
    require_legal(session, principal, request.url.path)
    _view_environment(request, session, principal)
    remember_actor(request, principal)
    return principal


LEGAL_EXEMPT = ("/api/v1/auth/me", "/api/v1/auth/legal")


def require_legal(session: Session, principal: Principal, path: str | None) -> None:

    from modules.governance import signup

    if principal.actor_type != "user" or not principal.actor_id:
        return
    if path is not None and path.startswith(LEGAL_EXEMPT):
        return
    if signup.reconsent_required(session, principal.actor_id):
        raise ForbiddenError(signup.LEGAL_RECONSENT, params={"reason": "legal_reconsent_required"})


def remember_actor(request: Request, principal: Principal) -> None:

    request.state.log_user_id = principal.actor_id
    request.state.log_user = (
        principal.actor_id
        if principal.actor_type == "client"
        else principal.display_name or principal.actor_id
    )


def _view_environment(request: Request, session: Session, principal: Principal) -> None:

    from modules.codebase.deploy import viewing_scope

    environment = request.headers.get("x-shuzi-environment")
    session.info["environment"] = (
        viewing_scope(session, principal, environment) if environment else None
    )


def principal_from_credential(
    session: Session,
    credential: str,
    *,
    path: str | None = None,
    audience: str | None = None,
) -> Principal:

    principal = (
        _from_access_token(session, credential, path=path, audience=audience)
        if credential.startswith(user_service.TOKEN_PREFIX)
        else verify_token(credential)
    )
    if principal.actor_type == "user":
        principal = _refresh_user_state(session, principal)
    return principal


def _from_access_token(
    session: Session, token: str, *, path: str | None, audience: str | None
) -> Principal:

    found = user_service.live_access_token(session, token)
    if found is None:
        raise UnauthenticatedError("访问令牌无效或已撤销", message_key="errors.invalidAccessToken")
    user, record = found
    principal = Principal(
        actor_type="user",
        actor_id=user.id,
        role=user.role,
        display_name=user.display_name or user.code,
        tenant_id=user.tenant_id,
        auth_version=user.auth_version,
        pat=True,
    )
    if record.scopes is None:
        return principal
    from modules.governance import mcp_oauth

    return mcp_oauth.scoped_token_for_request(principal, record.scopes, path, audience=audience)


def _refresh_user_state(session: Session, principal: Principal) -> Principal:

    state = user_service.live_state(session, principal.actor_id)
    if state is None or (principal.auth_version and principal.auth_version < state[1]):
        raise UnauthenticatedError(
            "登录状态已失效，请重新登录",
            code=ErrorCode.TOKEN_EXPIRED,
            message_key="errors.sessionExpired",
        )
    role = state[0]
    return principal if role == principal.role else replace(principal, role=role)


PrincipalDep = Annotated[Principal, Depends(get_principal)]


def get_tenant_session(principal: PrincipalDep, session: SessionDep) -> Session:
    from modules.governance.cube_context import bind

    bind(session, principal)
    return session


TenantSessionDep = Annotated[Session, Depends(get_tenant_session)]


def require_admin(principal: PrincipalDep) -> Principal:

    if not principal.is_admin:
        raise ForbiddenError("该操作需要管理员权限", message_key="errors.adminRequired")
    return principal


AdminDep = Annotated[Principal, Depends(require_admin)]


def get_query_service(session: TenantSessionDep, principal: PrincipalDep) -> CubeQueryService:
    from apps.api.runtime import get_query_service as runtime_service

    return runtime_service()


QueryServiceDep = Annotated[CubeQueryService, Depends(get_query_service)]


def client_ip(request: Request) -> str:

    return (request.headers.get("x-real-ip") or (request.client.host if request.client else ""))[
        :64
    ]


def get_request_id(request: Request) -> str:
    return getattr(request.state, "request_id", "")


def parse_filters(raw: str) -> list[ColumnCondition]:

    if not raw.strip():
        return []
    try:
        parsed = json.loads(raw)
        return [ColumnCondition.model_validate(item) for item in parsed]
    except (ValueError, TypeError) as exc:
        raise InvalidRequestError(
            f"筛选条件不是合法的 JSON 数组：{exc}", code=ErrorCode.INVALID_QUERY
        ) from exc
