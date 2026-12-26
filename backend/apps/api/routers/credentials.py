from __future__ import annotations

from datetime import datetime

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from apps.api.deps import AdminDep, PrincipalDep, TenantSessionDep
from apps.api.routers.dataset_guards import bind_dataset_space
from apps.api.routers.resource_guards import guard_credential
from contracts.errors import ConflictError, ForbiddenError, NotFoundError
from db.models import FlowCredential
from db.space_models import Space
from modules.data_platform import credentials as store
from modules.governance.audit import record as audit_record
from modules.governance.authorization import (
    cleanup_resource_access,
    has_resource,
    require_capability,
    require_resource,
)
from modules.governance.spaces import reachable_ids

router = APIRouter(
    prefix="/credentials", tags=["credentials"], dependencies=[Depends(guard_credential)]
)


class CredentialSummary(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    code: str
    name: str
    description: str = ""
    kind: str = "token"

    allowed_hosts: list[str] = Field(default_factory=list)

    spaces: list[str] = Field(default_factory=list)

    space_id: str | None = None
    actor_id: str = ""
    updated_at: datetime


class CredentialCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    code: str = Field(min_length=1, max_length=64)

    name: str = Field(default="", max_length=200)
    secret: str = Field(min_length=1)
    description: str = ""
    kind: str = Field(default="token", max_length=32)
    allowed_hosts: list[str] = Field(default_factory=list, max_length=50)
    reason: str = Field(default="", max_length=2000)

    space_id: str | None = Field(default=None, max_length=36)


class CredentialUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, max_length=200)

    secret: str = ""
    description: str = ""
    kind: str = Field(default="token", max_length=32)

    allowed_hosts: list[str] = Field(default_factory=list, max_length=50)

    reason: str = Field(default="", max_length=2000)


class CredentialGrantSave(BaseModel):
    model_config = ConfigDict(extra="forbid")

    reason: str = Field(default="", max_length=2000)


class CredentialVersionSummary(BaseModel):
    """一版的元数据。**永远不含明文**——取明文走 `/reveal`。"""

    model_config = ConfigDict(extra="forbid")

    version: int
    fingerprint: str
    actor_id: str = ""
    reason: str = ""
    created_at: datetime
    superseded_at: datetime | None = None

    value_available: bool


class CredentialReveal(BaseModel):
    model_config = ConfigDict(extra="forbid")

    reason: str = Field(min_length=1, max_length=2000)


class CredentialSecret(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    code: str
    version: int
    secret: str


def _summary(session: Session, row: FlowCredential) -> CredentialSummary:
    return CredentialSummary(
        id=row.id,
        code=row.code,
        name=row.name or row.code,
        description=row.description,
        kind=row.kind,
        allowed_hosts=list(row.allowed_hosts or []),
        spaces=[g.space_id for g in store.spaces_of(session, row.id)],
        space_id=row.space_id,
        actor_id=row.actor_id,
        updated_at=row.updated_at,
    )


@router.get("", response_model=list[CredentialSummary], summary="列出凭证（不含明文）")
def list_credentials(session: TenantSessionDep, admin: PrincipalDep) -> list[CredentialSummary]:
    """平台管理员看全部；空间里的人只看自己空间里、有「查看」权限的（2026-12-10：连接表单要能选本空间的口令）。
    平台级凭证照旧只给平台管理员。不含明文。"""
    reachable = reachable_ids(session, admin)
    return [
        _summary(session, row)
        for row in store.list_all(session)
        if (row.space_id in reachable if row.space_id else admin.is_admin)
        and has_resource(session, admin, "credential", row.id, "view")
    ]


def _require_write(
    session: Session,
    principal: PrincipalDep,
    space_id: str | None,
    action: str,
    credential_id: str | None = None,
) -> None:

    if space_id is None:
        if not principal.is_admin:
            raise ForbiddenError("平台级凭证只有平台管理员能新建、修改、删除")
        return
    if credential_id is None:
        require_capability(session, principal, space_id, "credentials.create", write=True)
    else:
        require_resource(session, principal, "credential", credential_id, action, write=True)  # type: ignore[arg-type]


@router.post("", response_model=CredentialSummary, status_code=201, summary="新建凭证")
def create_credential(
    payload: CredentialCreate, session: TenantSessionDep, admin: PrincipalDep
) -> CredentialSummary:

    space_id = bind_dataset_space(session, admin, payload.space_id)
    _require_write(session, admin, space_id, "create")
    row, _ = store.save(
        session,
        code=payload.code,
        name=payload.name or None,
        secret=payload.secret,
        description=payload.description,
        kind=payload.kind,
        allowed_hosts=payload.allowed_hosts,
        actor_id=admin.actor_id,
        reason=payload.reason,
        space_id=space_id,
    )
    audit_record(
        session,
        actor=admin,
        action="credential.create",
        resource=row.id,
        detail={"code": row.code, "kind": payload.kind, "space_id": space_id},
    )
    return _summary(session, row)


@router.put("/{credential_id}", response_model=CredentialSummary, summary="更新凭证")
def update_credential(
    credential_id: str, payload: CredentialUpdate, session: TenantSessionDep, admin: PrincipalDep
) -> CredentialSummary:
    _require_write(
        session, admin, store.get(session, credential_id).space_id, "edit", credential_id
    )

    history = store.versions(session, credential_id)
    before = history[0].fingerprint if history else None
    row, rotated = store.save(
        session,
        credential_id=credential_id,
        name=payload.name,
        secret=payload.secret,
        description=payload.description,
        kind=payload.kind,
        allowed_hosts=payload.allowed_hosts,
        actor_id=admin.actor_id,
        reason=payload.reason,
    )
    current = store.versions(session, credential_id)
    audit_record(
        session,
        actor=admin,
        action="credential.update",
        resource=row.id,
        detail={
            "code": row.code,
            "kind": payload.kind,
            "rotated": rotated,
            "fingerprint_before": before,
            "fingerprint_after": current[0].fingerprint if current else None,
            "reason": payload.reason,
        },
    )
    return _summary(session, row)


@router.put("/{credential_id}/spaces/{space_id}", status_code=204, summary="把凭证授权给一个空间")
def grant_credential(
    credential_id: str,
    space_id: str,
    payload: CredentialGrantSave,
    session: TenantSessionDep,
    admin: AdminDep,
) -> None:
    """批准之后，这个空间下的工作流才能引用 `{{secret.编号}}`。

    **"能用"不等于"能看见"**：获准的空间只能让平台带着它去连已获准的主机，
    看明文仍然要走 `/reveal`，那是另一个权限、另一条审计。
    """
    row = store.get(session, credential_id)
    if row.space_id:
        bind_dataset_space(session, admin, space_id)
    else:
        target = session.scalar(
            select(Space)
            .where(Space.id == space_id, Space.tenant_id == admin.tenant_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if target is None:
            raise NotFoundError("空间不存在或不可访问", message_key="errors.spaceUnavailable")
        if target.archived:
            raise ConflictError("空间已归档，请先恢复空间", message_key="errors.spaceArchived")
    store.grant(session, credential_id, space_id, actor_id=admin.actor_id, reason=payload.reason)
    audit_record(
        session,
        actor=admin,
        action="credential.grant",
        resource=credential_id,
        detail={"code": row.code, "space_id": space_id, "reason": payload.reason},
    )


@router.delete(
    "/{credential_id}/spaces/{space_id}", status_code=204, summary="收回一个空间的使用授权"
)
def revoke_credential(
    credential_id: str, space_id: str, session: TenantSessionDep, admin: AdminDep
) -> None:
    """撤权**立刻生效，包括已经发布、正在排队的流程**——授权是执行时查的。"""
    store.revoke(session, credential_id, space_id)
    audit_record(
        session,
        actor=admin,
        action="credential.revoke",
        resource=credential_id,
        detail={"space_id": space_id},
    )


@router.delete("/{credential_id}", status_code=204, summary="删除凭证")
def delete_credential(credential_id: str, session: TenantSessionDep, admin: PrincipalDep) -> None:
    row = store.get(session, credential_id)
    _require_write(session, admin, row.space_id, "delete", credential_id)
    code = row.code
    store.remove(session, credential_id)
    cleanup_resource_access(session, admin.tenant_id, "credential", credential_id)
    audit_record(
        session,
        actor=admin,
        action="credential.delete",
        resource=credential_id,
        detail={"code": code},
    )


@router.get(
    "/{credential_id}/versions",
    response_model=list[CredentialVersionSummary],
    summary="列出历史版本（不含明文）",
)
def list_versions(
    credential_id: str, session: TenantSessionDep, admin: AdminDep
) -> list[CredentialVersionSummary]:
    return [
        CredentialVersionSummary(
            version=row.version,
            fingerprint=row.fingerprint,
            actor_id=row.actor_id,
            reason=row.reason,
            created_at=row.created_at,
            superseded_at=row.superseded_at,
            value_available=row.secret_enc is not None,
        )
        for row in store.versions(session, credential_id)
    ]


@router.post(
    "/{credential_id}/versions/{version}/reveal",
    response_model=CredentialSecret,
    summary="取回某一版的明文（单独授权，每次审计）",
)
def reveal_version(
    credential_id: str,
    version: int,
    payload: CredentialReveal,
    session: TenantSessionDep,
    admin: AdminDep,
) -> CredentialSecret:
    """取回明文。

    **为什么是 POST 而不是 GET**：它有副作用（写一条审计），而且理由要放在请求体里。
    GET 还会让凭证编号和版本号落进访问日志和浏览器历史。

    **为什么审计先写**：先记后取，取的过程中出错也留下了"有人试图取"这条记录。
    审计里记的是"读了哪一版"，不是值——明文不进审计表。

    `AdminDep` 是当前的授权实现，不是最终形态：权限模型落地之后这里换成独立的
    "查看凭证明文"权限（23 §4.1），
    执行层和存储层不用动。接缝留在这一处，比以后到处补判断便宜。
    """
    row = store.get(session, credential_id)
    audit_record(
        session,
        actor=admin,
        action="credential.reveal",
        resource=f"{credential_id}/v{version}",
        detail={"code": row.code, "reason": payload.reason},
    )
    return CredentialSecret(
        id=row.id,
        code=row.code,
        version=version,
        secret=store.reveal(session, credential_id, version),
    )
