from __future__ import annotations

import json
from typing import Annotated, Any

from fastapi import APIRouter, Header, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse, RedirectResponse, Response

from apps.api.deps import AdminDep, PrincipalDep, SessionDep, client_ip
from contracts.errors import NotFoundError
from contracts.mcp_oauth import (
    McpOAuthSettings,
    McpOAuthSettingsSave,
    OAuthClientBlock,
    OAuthClientOut,
    OAuthClientRef,
    OAuthClientScopes,
    OAuthConsentDecision,
    OAuthConsentInfo,
    OAuthConsentResult,
    OAuthDeviceDecision,
    OAuthDeviceInfo,
    OAuthDeviceLookup,
    OAuthGrantOut,
    OAuthPolicy,
    OAuthPolicySave,
)
from modules.governance import mcp_oauth
from modules.governance.mcp_oauth import OAuthProtocolError

router = APIRouter(tags=["oauth"])
well_known = APIRouter(tags=["oauth"])

_NO_STORE = {"Cache-Control": "no-store", "Pragma": "no-cache"}


def _protocol_error(exc: OAuthProtocolError, *, basic: bool = False) -> JSONResponse:
    headers = dict(_NO_STORE)
    if exc.status == 401 and basic:
        headers["WWW-Authenticate"] = 'Basic realm="oauth"'
    return JSONResponse(
        {"error": exc.error, "error_description": exc.description},
        status_code=exc.status,
        headers=headers,
    )


def _not_found() -> NotFoundError:
    return NotFoundError("没有开放外部 AI 客户端接入")


@well_known.get("/.well-known/oauth-protected-resource", include_in_schema=False)
@well_known.get("/.well-known/oauth-protected-resource/{path:path}", include_in_schema=False)
def protected_resource(session: SessionDep, path: str = "") -> dict[str, Any]:
    """根路径兜底按平台 MCP 答（有的客户端只认根路径）。"""
    resource = "/" + path.strip("/") if path.strip("/") else mcp_oauth.PLATFORM_MCP
    if not mcp_oauth.enabled(session) or resource not in mcp_oauth.RESOURCES:
        raise _not_found()
    return mcp_oauth.protected_resource_metadata(resource)


@well_known.get("/.well-known/oauth-authorization-server", include_in_schema=False)
@well_known.get("/.well-known/openid-configuration", include_in_schema=False)
def authorization_server(session: SessionDep) -> dict[str, Any]:
    if not mcp_oauth.enabled(session):
        raise _not_found()
    return mcp_oauth.authorization_server_metadata()


async def _body(request: Request) -> dict[str, Any]:

    kind = request.headers.get("content-type", "").split(";")[0].strip().lower()
    if kind == "application/json":
        try:
            raw = json.loads(await request.body() or b"{}")
        except ValueError as exc:
            raise OAuthProtocolError("invalid_request", "请求体不是合法的 JSON") from exc
        if not isinstance(raw, dict):
            raise OAuthProtocolError("invalid_request", "请求体必须是 JSON 对象")
        return raw
    form = await request.form()
    return {k: v for k, v in form.items() if isinstance(v, str)}


def _strings(body: dict[str, Any]) -> dict[str, str]:
    return {k: str(v) for k, v in body.items() if isinstance(v, str | int | float)}


@router.post("/oauth/register", include_in_schema=False)
async def register(request: Request, session: SessionDep) -> Response:
    try:
        raw = json.loads(await request.body() or b"{}")
        if not isinstance(raw, dict):
            raise OAuthProtocolError("invalid_client_metadata", "请求体必须是 JSON 对象")
        out = await run_in_threadpool(
            mcp_oauth.register, session, raw, ip=client_ip(request), seen=client_ip(request)
        )
    except ValueError:
        return _protocol_error(
            OAuthProtocolError("invalid_client_metadata", "请求体不是合法的 JSON")
        )
    except OAuthProtocolError as exc:
        return _protocol_error(exc)
    return JSONResponse(out, status_code=201, headers=_NO_STORE)


@router.get("/oauth/authorize", include_in_schema=False)
def authorize(request: Request, session: SessionDep) -> RedirectResponse:
    outcome = mcp_oauth.authorize(
        session, dict(request.query_params), ip=client_ip(request), seen=client_ip(request)
    )
    response = RedirectResponse(outcome.redirect, status_code=302)
    response.headers.update({"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"})
    return response


@router.post("/oauth/token", include_in_schema=False)
async def token(
    request: Request,
    session: SessionDep,
    authorization: Annotated[str | None, Header()] = None,
) -> Response:
    basic = bool(authorization and authorization.lower().startswith("basic "))
    try:
        form = _strings(await _body(request))

        def exchange() -> dict[str, Any]:

            out = mcp_oauth.token(session, form, authorization if basic else None)
            session.commit()
            return out

        out = await run_in_threadpool(exchange)
    except OAuthProtocolError as exc:
        return _protocol_error(exc, basic=basic)
    return JSONResponse(out, headers=_NO_STORE)


@router.post("/oauth/device_authorization", include_in_schema=False)
async def device_authorization(
    request: Request,
    session: SessionDep,
    authorization: Annotated[str | None, Header()] = None,
) -> Response:
    basic = bool(authorization and authorization.lower().startswith("basic "))
    try:
        form = _strings(await _body(request))

        def start() -> dict[str, Any]:

            out = mcp_oauth.device_authorization(
                session,
                form,
                authorization if basic else None,
                ip=client_ip(request),
                seen=client_ip(request),
            )
            session.commit()
            return out

        out = await run_in_threadpool(start)
    except OAuthProtocolError as exc:
        return _protocol_error(exc, basic=basic)
    return JSONResponse(out, headers=_NO_STORE)


@router.post("/oauth/revoke", include_in_schema=False)
async def revoke(
    request: Request,
    session: SessionDep,
    authorization: Annotated[str | None, Header()] = None,
) -> Response:
    basic = bool(authorization and authorization.lower().startswith("basic "))
    try:
        form = _strings(await _body(request))

        def run() -> None:

            mcp_oauth.revoke(session, form, authorization if basic else None)
            session.commit()

        await run_in_threadpool(run)
    except OAuthProtocolError as exc:
        return _protocol_error(exc, basic=basic)
    return Response(status_code=200, headers=_NO_STORE)


@router.get("/oauth/consent", response_model=OAuthConsentInfo)
def consent(request: str, session: SessionDep, principal: PrincipalDep) -> OAuthConsentInfo:
    return mcp_oauth.consent_info(session, principal, request)


@router.post("/oauth/consent", response_model=OAuthConsentResult)
def decide(
    body: OAuthConsentDecision, request: Request, session: SessionDep, principal: PrincipalDep
) -> OAuthConsentResult:

    return OAuthConsentResult(
        redirect=mcp_oauth.decide(
            session,
            principal,
            body.request,
            approve=body.approve,
            scopes=body.scopes,
            ip=client_ip(request),
            agent=request.headers.get("user-agent", ""),
        )
    )


@router.post("/oauth/device/lookup", response_model=OAuthDeviceInfo)
def device_lookup(
    body: OAuthDeviceLookup, session: SessionDep, principal: PrincipalDep
) -> OAuthDeviceInfo:
    return mcp_oauth.device_info(session, principal, body.user_code)


@router.post("/oauth/device/decide", status_code=204)
def device_decide(
    body: OAuthDeviceDecision, request: Request, session: SessionDep, principal: PrincipalDep
) -> Response:
    mcp_oauth.decide_device(
        session,
        principal,
        body.user_code,
        approve=body.approve,
        scopes=body.scopes,
        ip=client_ip(request),
        agent=request.headers.get("user-agent", ""),
    )
    return Response(status_code=204)


@router.get("/oauth/grants", response_model=list[OAuthGrantOut])
def my_grants(session: SessionDep, principal: PrincipalDep) -> list[OAuthGrantOut]:
    return mcp_oauth.my_grants(session, principal)


@router.post("/oauth/grants/revoke", status_code=204)
def revoke_mine(body: OAuthClientRef, session: SessionDep, principal: PrincipalDep) -> Response:
    mcp_oauth.revoke_mine(session, principal, body.client_id)
    return Response(status_code=204)


@router.get("/oauth/policy", response_model=OAuthPolicy)
def get_policy(session: SessionDep, principal: PrincipalDep) -> OAuthPolicy:
    return mcp_oauth.get_policy(session, principal)


@router.put("/oauth/policy", response_model=OAuthPolicy)
def save_policy(body: OAuthPolicySave, session: SessionDep, principal: PrincipalDep) -> OAuthPolicy:
    return mcp_oauth.save_policy(session, principal, body)


@router.get("/admin/mcp-oauth/settings", response_model=McpOAuthSettings)
def get_settings(session: SessionDep, admin: AdminDep) -> McpOAuthSettings:
    return mcp_oauth.settings_out(session)


@router.put("/admin/mcp-oauth/settings", response_model=McpOAuthSettings)
def save_settings(
    body: McpOAuthSettingsSave, session: SessionDep, admin: AdminDep
) -> McpOAuthSettings:
    return mcp_oauth.save_settings(session, body, actor=admin)


@router.get("/admin/mcp-oauth/clients", response_model=list[OAuthClientOut])
def list_clients(
    session: SessionDep, admin: AdminDep, include_unused: bool = False
) -> list[OAuthClientOut]:
    """`include_unused`：连从没授权过的动态客户端一起列（默认不列）。"""
    return mcp_oauth.list_clients(session, admin, include_unused=include_unused)


@router.post("/admin/mcp-oauth/clients/trust", include_in_schema=False)
def trust_client(admin: AdminDep) -> Response:
    """逐条客户端的「企业信任」2026-11-30 去掉了：信任改成每个租户自己的授权策略
    （`/oauth/policy` 的可信来源，只对 CIMD 客户端生效）。老页面 / 脚本调到这里明确告诉它不在了。"""
    return JSONResponse(
        {
            "error": {
                "code": "INVALID_REQUEST",
                "message": "「企业信任」已改成本企业的授权策略（可信来源），请在授权策略里设置",
            }
        },
        status_code=410,
    )


@router.post("/admin/mcp-oauth/clients/block", status_code=204)
def block_client(body: OAuthClientBlock, session: SessionDep, admin: AdminDep) -> Response:
    mcp_oauth.set_blocked(session, admin, body.client_id, body.blocked)
    return Response(status_code=204)


@router.post("/admin/mcp-oauth/clients/scopes", status_code=204)
def client_scopes(body: OAuthClientScopes, session: SessionDep, admin: AdminDep) -> Response:
    mcp_oauth.set_max_scopes(session, admin, body.client_id, body.max_scopes)
    return Response(status_code=204)


@router.post("/admin/mcp-oauth/clients/delete", status_code=204)
def delete_client(body: OAuthClientRef, session: SessionDep, admin: AdminDep) -> Response:
    mcp_oauth.delete_client(session, admin, body.client_id)
    return Response(status_code=204)
