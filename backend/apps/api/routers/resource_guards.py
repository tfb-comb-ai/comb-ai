from __future__ import annotations

from fastapi import Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from apps.api.deps import PrincipalDep, TenantSessionDep
from apps.api.routers.dataset_guards import require_hidden
from contracts.authorization import ResourceAction
from contracts.errors import AppError, ErrorCode, not_found
from db.models import DataConnection, FlowCredential
from modules.governance.authorization import require_resource
from modules.governance.spaces import require_space
from modules.governance.tokens import Principal


def check_space_access(
    session: Session, principal: Principal, space_id: str | None, *, label: str, code: ErrorCode
) -> None:

    if not space_id:
        return
    try:
        require_space(session, principal, space_id)
    except AppError:
        raise not_found(code, f"{label}不存在或不可访问") from None


def check_connection_access(session: Session, principal: Principal, space_id: str | None) -> None:
    check_space_access(
        session, principal, space_id, label="数据源", code=ErrorCode.SOURCE_NOT_FOUND
    )


def guard_connection(request: Request, session: TenantSessionDep, principal: PrincipalDep) -> None:

    connection_id = request.path_params.get("connection_id")
    if not connection_id:
        return
    if request.method == "PUT" and request.query_params.get("create") == "true":
        return
    row = session.get(DataConnection, connection_id)
    if row is None:
        hidden = (ErrorCode.SOURCE_NOT_FOUND, "数据源不存在或不可访问")
        require_hidden(session, principal, "connection", DataConnection, connection_id, hidden)
        return
    check_connection_access(session, principal, row.space_id)
    action: ResourceAction = "view"
    if request.method == "DELETE":
        action = "delete"
    elif request.method == "PUT" or request.url.path.endswith("/check"):
        action = "edit"
    elif "/preview" in request.url.path or "/tables/" in request.url.path:
        action = "preview"
    elif (
        "/tables" in request.url.path
        or "/schemas" in request.url.path
        or "/compile" in request.url.path
    ):
        action = "use"
    require_resource(
        session, principal, "connection", connection_id, action, write=request.method != "GET"
    )


def check_credential_access(session: Session, principal: Principal, space_id: str | None) -> None:
    check_space_access(session, principal, space_id, label="凭证", code=ErrorCode.SOURCE_NOT_FOUND)


def guard_credential(request: Request, session: TenantSessionDep, principal: PrincipalDep) -> None:

    credential_id = request.path_params.get("credential_id")
    if not credential_id:
        return
    row = session.scalar(select(FlowCredential).where(FlowCredential.id == credential_id))
    if row is None:
        return
    check_credential_access(session, principal, row.space_id)
    action: ResourceAction = "view"
    if request.url.path.endswith("/reveal"):
        action = "reveal"
    elif "/spaces/" in request.url.path:
        action = "share"
    elif request.method == "DELETE":
        action = "delete"
    elif request.method == "PUT":
        action = "edit"
    require_resource(
        session, principal, "credential", credential_id, action, write=request.method != "GET"
    )
