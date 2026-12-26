from __future__ import annotations

import hmac
import uuid
from typing import Any

from sqlalchemy import select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session

from contracts.errors import NotFoundError, UnauthenticatedError
from contracts.mcp_oauth import SCOPE_QUERY
from core.logging import get_logger
from core.settings import get_settings
from db.oauth_models import DoubaoResult, OAuthClient, OAuthGrant
from db.session import side_transaction
from modules.governance import mcp_oauth
from modules.governance.audit import record as audit_record
from modules.governance.mcp_oauth import API_PREFIX, OAuthProtocolError
from modules.governance.tokens import Principal

logger = get_logger(__name__)

OPEN_ID_MAX = 128
CALLBACK = f"{API_PREFIX}/doubao/auth/callback"

REFRESH_EXPIRED = (50401, "token expired")


class DoubaoAppError(Exception):
    def __init__(self, msg: str, *, status: int = 400, code: int = 1) -> None:
        super().__init__(msg)
        self.msg, self.status, self.code = msg, status, code


def app_id() -> str:
    return get_settings().doubao_app_id.strip()


def enabled(session: Session) -> bool:

    return bool(app_id()) and mcp_oauth.enabled(session)


def require_enabled(session: Session) -> None:
    if not enabled(session):
        raise NotFoundError("没有开放豆包应用插件接入")


def client_id() -> str:
    return f"doubao:{app_id()}"


def callback_url() -> str:
    return mcp_oauth.resource_url(CALLBACK)


def ensure_client(session: Session) -> OAuthClient:

    row = session.get(OAuthClient, client_id())
    if row is None:
        session.execute(
            pg_insert(OAuthClient)
            .values(
                id=client_id(),
                source="dcr",
                client_name="豆包应用插件",
                auth_method="none",
                redirect_uris=[callback_url()],
                max_scopes=[SCOPE_QUERY],
            )
            .on_conflict_do_nothing(index_elements=["id"])
        )
        row = session.get(OAuthClient, client_id())
        assert row is not None
    row.redirect_uris = [callback_url()]
    row.max_scopes = [SCOPE_QUERY]
    session.flush()
    return row


def _usable_client(session: Session) -> OAuthClient:
    client = ensure_client(session)
    if client.blocked:
        raise DoubaoAppError("平台管理员已停用豆包应用插件接入", status=403)
    return client


def _check_app(session: Session, body: dict[str, Any]) -> None:
    if not enabled(session):
        raise DoubaoAppError("豆包应用插件未启用", status=404)
    claimed = body.get("app_id")
    if not isinstance(claimed, str) or not hmac.compare_digest(claimed.encode(), app_id().encode()):
        raise DoubaoAppError("app_id 不对", status=403)


def _tokens(out: dict[str, Any]) -> dict[str, Any]:
    return {
        "code": 0,
        "msg": "success",
        "data": {
            "access_token": out["access_token"],
            "expires_in": out["expires_in"],
            "refresh_token": out["refresh_token"],
            "refresh_token_expires_in": int(mcp_oauth.REFRESH_TTL.total_seconds()),
        },
    }


def fetch_token(session: Session, body: dict[str, Any]) -> dict[str, Any]:
    _check_app(session, body)
    code, _, verifier = str(body.get("code") or "").partition(".")
    if not code or not verifier:
        raise DoubaoAppError("code 不合法")
    form = {
        "grant_type": "authorization_code",
        "code": code,
        "code_verifier": verifier,
        "redirect_uri": callback_url(),
    }
    try:
        return _tokens(mcp_oauth._exchange_code(session, _usable_client(session), form))
    except OAuthProtocolError as exc:
        raise DoubaoAppError(exc.description) from exc


def refresh_token(session: Session, body: dict[str, Any]) -> dict[str, Any]:
    _check_app(session, body)
    presented = body.get("refresh_token")
    if not isinstance(presented, str) or not presented:
        raise DoubaoAppError("缺少 refresh_token")
    try:
        client = _usable_client(session)
        return _tokens(mcp_oauth._refresh(session, client, {"refresh_token": presented}))
    except OAuthProtocolError as exc:
        raise DoubaoAppError(REFRESH_EXPIRED[1], code=REFRESH_EXPIRED[0]) from exc


def delete_userinfo(session: Session, body: dict[str, Any]) -> dict[str, Any]:

    if not enabled(session):
        raise DoubaoAppError("豆包应用插件未启用", status=404)
    open_id = body.get("open_id")
    if not isinstance(open_id, str) or not open_id or len(open_id) > OPEN_ID_MAX:
        raise DoubaoAppError("缺少 open_id")
    grants = session.scalars(
        select(OAuthGrant)
        .where(OAuthGrant.client_id == client_id(), OAuthGrant.external_subject == open_id)
        .with_for_update()
    ).all()
    for grant in grants:
        if grant.revoked_at is None:
            mcp_oauth._revoke(session, grant, "user_deleted")
        grant.external_subject = None
        user = mcp_oauth._live_user(session, grant.user_id)
        if user is not None:
            audit_record(
                session,
                actor=mcp_oauth._actor(user),
                action="oauth.grant.doubao_delete",
                resource=grant.client_id,
                detail={"grant_id": grant.id, "source": "doubao_delete_userinfo_callback"},
            )
    return {"success": True, "error_code": 0, "error_message": ""}


def bind_open_id(session: Session, principal: Principal, open_id: str | None) -> None:

    access = principal.mcp
    if access is None or access.client_id != client_id():
        raise UnauthenticatedError("这个令牌不是豆包应用插件的授权")
    if not open_id or len(open_id) > OPEN_ID_MAX:
        raise UnauthenticatedError("缺少 X-DB-OPENID")
    grant = session.get(OAuthGrant, access.grant_id)
    if grant is None or grant.revoked_at is not None:
        raise UnauthenticatedError("授权已撤销，请在豆包里重新登录")
    bound = grant.external_subject
    if bound is None:
        try:
            with side_transaction(session) as own:
                own.execute(
                    update(OAuthGrant)
                    .where(OAuthGrant.id == grant.id, OAuthGrant.external_subject.is_(None))
                    .values(external_subject=open_id)
                )
                bound = own.scalar(
                    select(OAuthGrant.external_subject).where(OAuthGrant.id == grant.id)
                )
        except Exception as exc:
            logger.warning("doubao_app_bind_failed", error=type(exc).__name__)
            raise UnauthenticatedError("暂时无法核对豆包用户，请稍后再试") from exc

    if bound is None or not hmac.compare_digest(bound.encode(), open_id.encode()):
        raise UnauthenticatedError("令牌和豆包用户对不上，请在豆包里重新登录")


def save_request(session: Session, principal: Principal, request: dict[str, Any]) -> str:
    row = DoubaoResult(
        id=str(uuid.uuid4()),
        tenant_id=principal.tenant_id,
        user_id=principal.actor_id,
        request=request,
    )
    session.add(row)
    session.flush()
    return row.id


def load_request(session: Session, principal: Principal, result_id: str) -> dict[str, Any]:

    row = session.get(DoubaoResult, result_id) if _uuid(result_id) else None
    if row is None or row.user_id != principal.actor_id or row.tenant_id != principal.tenant_id:
        raise NotFoundError("没有这个结果，或者不是你查的")
    return dict(row.request)


def _uuid(value: str) -> bool:
    try:
        uuid.UUID(value)
    except ValueError:
        return False
    return True
