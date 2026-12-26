from fastapi import APIRouter

from apps.api.deps import AdminDep, SessionDep
from contracts.log_retention import LogRetentionOut, LogRetentionSave
from contracts.storage_quota import StorageQuotaOut, StorageQuotaSave
from modules.governance import log_retention, storage_quota
from modules.governance.audit import record as audit_record

router = APIRouter(prefix="/admin/log-retention", tags=["admin"])


@router.get("", response_model=LogRetentionOut)
def get_retention(session: SessionDep, admin: AdminDep) -> LogRetentionOut:
    return log_retention.to_out(log_retention.get(session))


@router.put("", response_model=LogRetentionOut)
def put_retention(
    payload: LogRetentionSave, session: SessionDep, admin: AdminDep
) -> LogRetentionOut:
    row = log_retention.save(session, payload, actor=admin.actor_id or "")
    audit_record(
        session,
        actor=admin,
        action="log_retention.update",
        resource="global",
        detail=payload.model_dump(),
    )
    return log_retention.to_out(row)


quota_router = APIRouter(prefix="/admin/storage-quota", tags=["admin"])


@quota_router.get("", response_model=StorageQuotaOut)
def get_quota(session: SessionDep, admin: AdminDep) -> StorageQuotaOut:
    return storage_quota.get(session)


@quota_router.put("", response_model=StorageQuotaOut)
def put_quota(payload: StorageQuotaSave, session: SessionDep, admin: AdminDep) -> StorageQuotaOut:
    saved = storage_quota.save(session, payload, actor=admin.actor_id or "")
    audit_record(
        session,
        actor=admin,
        action="storage_quota.update",
        resource="global",
        detail=payload.model_dump(),
    )
    return saved
