from __future__ import annotations

from fastapi import Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from apps.api.deps import PrincipalDep, TenantSessionDep, require_admin
from contracts.authorization import RESOURCE_MODULES, ResourceAction, ResourceKind
from contracts.errors import AppError, ErrorCode, not_found
from db.models import LandingJob, TableAsset
from modules.governance.authorization import has_resource, require_capability, require_resource
from modules.governance.spaces import require_space, require_user
from modules.governance.tokens import Principal


def check_dataset_space_access(
    session: Session, principal: Principal, space_id: str | None
) -> None:

    if not space_id:
        return
    try:
        require_space(session, principal, space_id)
    except AppError:
        raise not_found(ErrorCode.DATASET_NOT_FOUND, "数据集不存在或不可访问") from None


LANDING_JOB_HIDDEN = (ErrorCode.DATASET_NOT_FOUND, "落地任务不存在或不可访问")


def check_landing_job_access(
    session: Session, principal: Principal, job: LandingJob | None
) -> LandingJob:

    if job is not None:
        table = TableAsset.__table__
        target = session.execute(
            select(table.c.tenant_id, table.c.space_id).where(table.c.id == job.dataset_id)
        ).first()
        if target is None:
            proof = (job.request or {}).get("_authorization")
            if (
                job.actor_id == principal.actor_id
                and isinstance(proof, dict)
                and proof.get("actor_id") == principal.actor_id
                and proof.get("tenant_id") == principal.tenant_id
            ):
                return job
        if target is not None and target.tenant_id == principal.tenant_id:
            try:
                check_dataset_space_access(session, principal, target.space_id)
                require_resource(
                    session, principal, "table", job.dataset_id, "view", include_recycled=True
                )
                return job
            except AppError:
                pass
    raise not_found(*LANDING_JOB_HIDDEN)


def require_hidden(
    session: Session,
    principal: Principal,
    kind: ResourceKind,
    model: type,
    rid: str,
    hidden: tuple[ErrorCode, str],
) -> None:

    table = model.__table__  # type: ignore[attr-defined]
    found = session.execute(
        select(table.c.id).where(table.c.id == rid, table.c.tenant_id == principal.tenant_id)
    ).first()
    if found is None:
        return
    try:
        require_resource(session, principal, kind, rid, "view", include_recycled=True)
    except AppError:
        raise not_found(*hidden) from None


def guard_dataset(request: Request, session: TenantSessionDep, principal: PrincipalDep) -> None:

    require_user(principal)
    dataset_id = request.path_params.get("dataset_id")
    if not dataset_id:
        return
    dataset = session.get(TableAsset, dataset_id)
    if dataset is None:
        hidden = (ErrorCode.DATASET_NOT_FOUND, "数据集不存在或不可访问")
        require_hidden(session, principal, "table", TableAsset, dataset_id, hidden)
        return
    check_dataset_space_access(session, principal, dataset.space_id)
    action: ResourceAction = "view"
    if request.method in {"PUT", "PATCH", "POST"}:
        action = "manage" if request.url.path.endswith("/share") else "edit"
    elif request.method == "DELETE":
        action = "delete"
    require_builder_resource(
        session, principal, "table", dataset_id, action, write=request.method != "GET"
    )


def require_builder_resource(
    session: Session,
    principal: Principal,
    kind: ResourceKind,
    resource_id: str,
    action: ResourceAction,
    *,
    write: bool = False,
) -> object:

    row = require_resource(session, principal, kind, resource_id, action, write=write)
    if not getattr(row, "space_id", None):
        require_admin(principal)
    return row


def can_view_builder_resource(
    session: Session,
    principal: Principal,
    kind: ResourceKind,
    resource_id: str,
    space_id: str | None,
) -> bool:
    return (bool(space_id) or principal.is_admin) and has_resource(
        session, principal, kind, resource_id
    )


def require_new_builder_resource(
    session: Session, principal: Principal, kind: ResourceKind, space_id: str | None
) -> None:
    if space_id:
        require_capability(
            session, principal, space_id, f"{RESOURCE_MODULES[kind]}.create", write=True
        )
    else:
        require_admin(principal)


def bind_dataset_space(session: Session, principal: Principal, space_id: str | None) -> str | None:

    if not space_id:
        return None
    return require_space(session, principal, space_id, write=True).id
