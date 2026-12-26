from fastapi import Request
from sqlalchemy.orm import Session

from apps.api.deps import PrincipalDep, TenantSessionDep
from apps.api.routers.dataset_guards import (
    check_dataset_space_access,
    require_builder_resource,
    require_hidden,
)
from contracts.authorization import ResourceAction
from contracts.dataset_collection import DatasetCollectionDraft
from contracts.errors import ErrorCode, not_found
from db.models import CollectionJob, DatasetCollection
from modules.governance.spaces import require_user
from modules.governance.tokens import Principal

COLLECTION_JOB_HIDDEN = (ErrorCode.SOURCE_NOT_FOUND, "集合作业不存在或不可访问")


def authorize_collection_sources(
    session: Session, principal: Principal, draft: DatasetCollectionDraft, *, raw: bool = False
) -> None:

    from modules.governance.collection_execution import authorize_sources

    authorize_sources(session, principal, draft, raw=raw)


def guard_collection(request: Request, session: TenantSessionDep, principal: PrincipalDep) -> None:
    require_user(principal)
    cid = request.path_params.get("collection_id")
    if not cid and (jid := request.path_params.get("job_id")):
        job = session.get(CollectionJob, jid)
        if job is not None and job.tenant_id != principal.tenant_id:
            raise not_found(*COLLECTION_JOB_HIDDEN)
        cid = job.collection_id if job else None
    if not cid:
        return
    row = session.get(DatasetCollection, cid)
    if row is None:
        hidden = (ErrorCode.DATASET_NOT_FOUND, "数据集不存在或不可访问")
        require_hidden(session, principal, "collection", DatasetCollection, cid, hidden)
        return
    check_dataset_space_access(session, principal, row.space_id)

    action: ResourceAction = "view"
    if request.url.path.endswith("/refresh"):
        action = "run"
    elif request.url.path.endswith(("/rows", "/values")):
        action = "preview"

    executes = request.url.path.endswith(("/refresh", "/cancel"))
    require_builder_resource(
        session,
        principal,
        "collection",
        cid,
        action,
        write=request.method != "GET" and not executes,
    )
    if request.method != "GET" and not request.url.path.endswith("/cancel") and row.space_id:
        from modules.governance.authorization import require_controlled_space

        require_controlled_space(session, row.space_id)
