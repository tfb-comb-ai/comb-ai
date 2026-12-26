from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Query
from sqlalchemy.orm import Session

from apps.api.deps import AdminDep, PrincipalDep, TenantSessionDep
from apps.api.routers.auth import SharedThrottle
from contracts.alert import (
    AlertChannel,
    AlertChannelList,
    AlertChannelSave,
    AlertDelivery,
    AlertTestResult,
)
from contracts.errors import (
    AppError,
    ConflictError,
    ForbiddenError,
    NotFoundError,
    RateLimitedError,
)
from core.settings import get_settings
from db.alert_models import AlertChannel as ChannelRow
from db.models import AppUser
from db.space_models import Space
from modules.governance.audit import record as audit_record
from modules.governance.spaces import permissions, require_space
from modules.governance.tokens import Principal
from modules.tasks import alerts

CAPABILITY = "alerts.edit"
router = APIRouter(prefix="/spaces/{space_id}/tasks/channels", tags=["tasks"])
system_router = APIRouter(prefix="/system/alert-channels", tags=["tasks"])


def _space(
    session: Session,
    principal: Principal,
    space_id: str,
    *,
    edit: bool = False,
    change: bool = False,
) -> Space:

    try:
        space = require_space(session, principal, space_id)
    except AppError:
        raise NotFoundError(alerts.HIDDEN) from None
    if edit:
        space = require_space(session, principal, space_id, CAPABILITY)
        if change and space.archived:
            raise ConflictError("空间已归档，请先恢复空间")
    return space


def _listing(
    session: Session,
    space_id: str | None,
    can_edit: bool,
    *,
    admin: bool,
    include_global: bool = True,
) -> AlertChannelList:
    ok, reason = alerts.email_status(get_settings())
    return AlertChannelList(
        items=alerts.list_channels(
            session,
            space_id=space_id,
            include_global=include_global and space_id is not None,
            reveal_global=admin,
        ),
        email_available=ok,
        email_unavailable_reason=reason,
        can_edit=can_edit,
    )


def _audit(
    session: Session, principal: Principal, action: str, row: ChannelRow, **detail: object
) -> None:

    audit_record(
        session,
        actor=principal,
        action=action,
        resource=row.id,
        detail={"name": row.name, "kind": row.kind, "space_id": row.space_id, **detail},
    )


SIGNUP_TEST = SharedThrottle("alert-test", 5, 3600)
SIGNUP_RECIPIENTS = "开放注册的账号的邮件告警只能发给自己已验证的邮箱"


def _signup_recipients(session: Session, principal: Principal, body: AlertChannelSave) -> None:
    if body.kind != "email" or not alerts.signup_only(session, principal.actor_id):
        return
    user = session.get(AppUser, principal.actor_id)
    own = (user.email or "").lower() if user is not None and user.email_verified else ""
    if not own or any(r.lower() != own for r in body.recipients):
        raise ForbiddenError(SIGNUP_RECIPIENTS, params={"reason": "signup_recipients"})


@router.get("", response_model=AlertChannelList, summary="这个空间的告警渠道（含只读的全局渠道）")
def list_space_channels(
    space_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> AlertChannelList:
    space = _space(session, principal, space_id)
    return _listing(
        session,
        space_id,
        CAPABILITY in permissions(session, principal, space),
        admin=principal.is_admin,
        include_global=not alerts.signup_only(session, principal.actor_id),
    )


@router.post("", response_model=AlertChannel, status_code=201, summary="新建告警渠道")
def create_space_channel(
    space_id: str, body: AlertChannelSave, session: TenantSessionDep, principal: PrincipalDep
) -> AlertChannel:
    space = _space(session, principal, space_id, edit=True, change=True)
    _signup_recipients(session, principal, body)
    row = alerts.create(
        session,
        get_settings(),
        tenant_id=space.tenant_id,
        space_id=space_id,
        body=body,
        actor_id=principal.actor_id,
    )
    _audit(session, principal, "alert_channel.create", row)
    session.commit()
    return alerts.to_out(row)


@router.put(
    "/{channel_id}", response_model=AlertChannel, summary="修改告警渠道（地址 / 密钥不填 = 保留）"
)
def save_space_channel(
    space_id: str,
    channel_id: str,
    body: AlertChannelSave,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> AlertChannel:
    _space(session, principal, space_id, edit=True, change=True)
    _signup_recipients(session, principal, body)
    row = alerts.save(
        session, get_settings(), alerts.get(session, channel_id, space_id), body, principal.actor_id
    )
    _audit(session, principal, "alert_channel.save", row)
    session.commit()
    return alerts.to_out(row)


@router.delete("/{channel_id}", status_code=204, summary="删除告警渠道")
def delete_space_channel(
    space_id: str, channel_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> None:
    _space(session, principal, space_id, edit=True, change=True)
    row = alerts.get(session, channel_id, space_id)
    _audit(session, principal, "alert_channel.delete", row)
    alerts.remove(session, row)
    session.commit()


@router.post("/{channel_id}/test", response_model=AlertTestResult, summary="发一条测试消息")
def test_space_channel(
    space_id: str, channel_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> AlertTestResult:
    _space(session, principal, space_id, edit=True, change=True)
    row = alerts.get(session, channel_id, space_id)
    if alerts.signup_only(session, principal.actor_id) and not SIGNUP_TEST.allow(
        session, principal.actor_id
    ):
        raise RateLimitedError("发送测试太频繁，请一小时后再试", params={"reason": "alert_test"})

    ok, error = alerts.send_test(session, get_settings(), row, principal.actor_id)
    _audit(session, principal, "alert_channel.test", row, ok=ok)
    session.commit()
    return AlertTestResult(ok=ok, error=error)


@router.get("/deliveries", response_model=list[AlertDelivery], summary="最近的发送记录")
def space_deliveries(
    space_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    channel_id: Annotated[str | None, Query(max_length=36)] = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
) -> list[AlertDelivery]:
    _space(session, principal, space_id, edit=True)
    return alerts.deliveries(session, space_id=space_id, channel_id=channel_id, limit=limit)


@system_router.get("", response_model=AlertChannelList, summary="全局告警渠道")
def list_global_channels(session: TenantSessionDep, principal: AdminDep) -> AlertChannelList:
    return _listing(session, None, True, admin=True)


@system_router.post("", response_model=AlertChannel, status_code=201, summary="新建全局告警渠道")
def create_global_channel(
    body: AlertChannelSave, session: TenantSessionDep, principal: AdminDep
) -> AlertChannel:
    row = alerts.create(
        session,
        get_settings(),
        tenant_id=principal.tenant_id,
        space_id=None,
        body=body,
        actor_id=principal.actor_id,
    )
    _audit(session, principal, "alert_channel.create", row)
    session.commit()
    return alerts.to_out(row)


@system_router.put("/{channel_id}", response_model=AlertChannel, summary="修改全局告警渠道")
def save_global_channel(
    channel_id: str, body: AlertChannelSave, session: TenantSessionDep, principal: AdminDep
) -> AlertChannel:
    row = alerts.save(
        session, get_settings(), alerts.get(session, channel_id, None), body, principal.actor_id
    )
    _audit(session, principal, "alert_channel.save", row)
    session.commit()
    return alerts.to_out(row)


@system_router.delete("/{channel_id}", status_code=204, summary="删除全局告警渠道")
def delete_global_channel(channel_id: str, session: TenantSessionDep, principal: AdminDep) -> None:
    row = alerts.get(session, channel_id, None)
    _audit(session, principal, "alert_channel.delete", row)
    alerts.remove(session, row)
    session.commit()


@system_router.post("/{channel_id}/test", response_model=AlertTestResult, summary="发一条测试消息")
def test_global_channel(
    channel_id: str, session: TenantSessionDep, principal: AdminDep
) -> AlertTestResult:
    row = alerts.get(session, channel_id, None)
    ok, error = alerts.send_test(session, get_settings(), row, principal.actor_id)
    _audit(session, principal, "alert_channel.test", row, ok=ok)
    session.commit()
    return AlertTestResult(ok=ok, error=error)


@system_router.get(
    "/deliveries", response_model=list[AlertDelivery], summary="全局渠道最近的发送记录"
)
def global_deliveries(
    session: TenantSessionDep,
    principal: AdminDep,
    channel_id: Annotated[str | None, Query(max_length=36)] = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
) -> list[AlertDelivery]:
    return alerts.deliveries(session, space_id=None, channel_id=channel_id, limit=limit)
