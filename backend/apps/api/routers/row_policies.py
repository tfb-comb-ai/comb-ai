from __future__ import annotations

from typing import Annotated
from uuid import uuid4

from fastapi import APIRouter, File, Form, Query, Response, UploadFile
from fastapi.concurrency import run_in_threadpool
from sqlalchemy import select
from sqlalchemy.orm import Session

from apps.api.deps import PrincipalDep, TenantSessionDep
from apps.api.routers.uploads import (
    UploadCommit,
    UploadJob,
    _Resolved,
    parse_upload,
    read_upload,
    resolve_upload,
)
from contracts.dataset import DatasetSpec
from contracts.errors import (
    ConflictError,
    ErrorCode,
    ForbiddenError,
    InvalidRequestError,
    not_found,
)
from contracts.row_policy import (
    ColumnSuggestions,
    MatchChange,
    MemberMatch,
    PersonRowScope,
    PolicyMember,
    RowPolicyCreate,
    RowPolicyKey,
    RowPolicyOut,
    RowPolicyReport,
    RowPolicySave,
    ScopeChangeRequest,
    SuggestColumnsRequest,
)
from db.models import TableAsset
from db.row_policy_models import RowPolicy
from modules.data_platform import landing, repository
from modules.data_platform.materialize import published_assets
from modules.governance import access_groups, row_policy, storage_quota
from modules.governance.audit import record as audit_record
from modules.governance.authorization import has_resource
from modules.governance.execution import bind_row_policy_upload
from modules.governance.spaces import reachable_ids, require_space
from modules.governance.tokens import Principal

router = APIRouter(prefix="/row-policies", tags=["row-policies"])


def _see(session: Session, principal: Principal, space_id: str | None) -> None:
    if space_id is None:
        if not principal.is_admin:
            raise ForbiddenError("平台级行权限规则只有管理员能查看")
        return
    require_space(session, principal, space_id)


def _manage(
    session: Session, principal: Principal, space_id: str | None, *, write: bool = True
) -> None:

    if space_id is None:
        if not principal.is_admin:
            raise ForbiddenError("平台级行权限规则只有管理员能管理")
        return
    require_space(session, principal, space_id, "rowpolicy.manage", write=write)


def _policy(
    session: Session,
    principal: Principal,
    policy_id: str,
    *,
    manage: bool,
    write: bool = True,
) -> RowPolicy:
    policy = session.get(RowPolicy, policy_id)
    if policy is None:
        raise not_found(ErrorCode.INVALID_REQUEST, "行权限规则不存在")
    if manage:
        _manage(session, principal, policy.space_id, write=write)
    else:
        _see(session, principal, policy.space_id)
    return policy


def _check_dataset(
    session: Session,
    space_id: str | None,
    body: RowPolicySave,
    principal: Principal | None = None,
    *,
    lock: bool = True,
    same_table: bool = False,
) -> None:

    asset = session.get(
        TableAsset,
        body.dataset_id,
        with_for_update={"read": True} if lock else None,
        populate_existing=lock,
    )
    if asset is None or asset.deleted_at is not None or asset.space_id != space_id:
        raise InvalidRequestError("权限表必须是规则所在空间里的数据集")
    if principal is not None and not has_resource(session, principal, "table", asset.id, "use"):
        if same_table:
            raise InvalidRequestError("你没有这张权限表的使用权限，不能换它的列")
        raise InvalidRequestError("权限表必须是规则所在空间里的数据集")
    if (
        asset.origin == "dataset_internal"
        and asset.owner_dataset_id
        and asset.id not in published_assets(session, asset.owner_dataset_id)
    ):
        raise InvalidRequestError(f"表「{asset.name}」已经不在数据集里了，不能作权限表")
    columns = {str(c.get("column")) for c in asset.columns or []}
    for column in (body.user_column, body.value_column):
        if column not in columns:
            raise InvalidRequestError(f"权限表里没有列「{column}」")


def _out(session: Session, policy: RowPolicy) -> RowPolicyOut:
    asset = session.get(TableAsset, policy.dataset_id)
    usages = row_policy.usages(session, policy.id)
    return RowPolicyOut(
        id=policy.id,
        space_id=policy.space_id,
        name=policy.name,
        dataset_id=policy.dataset_id,
        user_column=policy.user_column,
        user_match=policy.user_match,
        value_column=policy.value_column,
        unrestricted_members=policy.unrestricted_members or [],
        revision=policy.revision,
        updated_by=policy.updated_by,
        used_by=[u.id for u in usages],
        used_by_detail=usages,
        dataset_name=asset.name if asset else "",
        owner_dataset_id=asset.owner_dataset_id if asset else None,
        data_version=row_policy.data_version(session, asset) if asset else None,
    )


@router.get("", response_model=list[RowPolicyOut], summary="列出空间（或平台）的行权限规则")
def list_policies(
    session: TenantSessionDep,
    principal: PrincipalDep,
    space_id: Annotated[str | None, Query(max_length=36)] = None,
) -> list[RowPolicyOut]:
    _see(session, principal, space_id)
    scope = RowPolicy.space_id.is_(None) if space_id is None else RowPolicy.space_id == space_id
    policies = session.scalars(select(RowPolicy).where(scope).order_by(RowPolicy.name))
    return [_out(session, p) for p in policies]


@router.get(
    "/identity-keys",
    response_model=list[RowPolicyKey],
    summary="规则表单里能选的权限键（默认键在前）",
)
def list_match_keys(session: TenantSessionDep, principal: PrincipalDep) -> list[RowPolicyKey]:

    return row_policy.match_keys(session, principal.tenant_id)


@router.get(
    "/person",
    response_model=list[PersonRowScope],
    summary="空间里每条规则给某个人的结果（查人员权限）",
)
def person_scopes(
    session: TenantSessionDep,
    principal: PrincipalDep,
    space_id: Annotated[str, Query(min_length=1, max_length=36)],
    user_id: Annotated[str, Query(min_length=1, max_length=64)],
) -> list[PersonRowScope]:

    _manage(session, principal, space_id, write=False)
    access_groups.check_members(
        session, principal.tenant_id, space_id, [PolicyMember(kind="user", id=user_id)]
    )
    return row_policy.person_scopes(session, space_id, user_id)


@router.post("", response_model=RowPolicyOut, summary="新建行权限规则")
def create_policy(
    body: RowPolicyCreate, session: TenantSessionDep, principal: PrincipalDep
) -> RowPolicyOut:
    _manage(session, principal, body.space_id)
    _check_dataset(session, body.space_id, body, principal)
    access_groups.check_members(
        session, principal.tenant_id, body.space_id, body.unrestricted_members or []
    )
    user_match = row_policy.resolve_match(session, principal.tenant_id, body.user_match)
    policy = RowPolicy(
        id=f"rp_{uuid4().hex[:16]}",
        tenant_id=principal.tenant_id,
        space_id=body.space_id,
        name=body.name,
        dataset_id=body.dataset_id,
        user_column=body.user_column,
        user_match=user_match,
        value_column=body.value_column,
        unrestricted_members=[m.model_dump() for m in body.unrestricted_members or []],
        created_by=principal.actor_id,
        updated_by=principal.actor_id,
    )
    session.add(policy)
    session.flush()
    audit_record(
        session,
        actor=principal,
        action="row_policy.create",
        resource=policy.id,
        detail={**body.model_dump(mode="json"), "user_match": user_match},
    )
    return _out(session, policy)


@router.put("/{policy_id}", response_model=RowPolicyOut, summary="修改行权限规则")
def update_policy(
    policy_id: str, body: RowPolicySave, session: TenantSessionDep, principal: PrincipalDep
) -> RowPolicyOut:
    policy = _policy(session, principal, policy_id, manage=True)
    if policy.revision != body.expected_revision:
        raise ConflictError("规则已被别人修改，请刷新后再改")

    moved = (body.dataset_id, body.user_column, body.value_column) != (
        policy.dataset_id,
        policy.user_column,
        policy.value_column,
    )
    _check_dataset(
        session,
        policy.space_id,
        body,
        principal if moved else None,
        same_table=body.dataset_id == policy.dataset_id,
    )
    if body.unrestricted_members is not None:
        access_groups.check_members(
            session, policy.tenant_id, policy.space_id, body.unrestricted_members
        )

    user_match = (
        policy.user_match
        if body.user_match is None
        else row_policy.resolve_match(session, policy.tenant_id, body.user_match)
    )
    for name in ("name", "dataset_id", "user_column", "value_column"):
        setattr(policy, name, getattr(body, name))
    policy.user_match = user_match
    if body.unrestricted_members is not None:
        policy.unrestricted_members = [m.model_dump() for m in body.unrestricted_members]
    policy.revision += 1
    policy.updated_by = principal.actor_id
    session.flush()
    audit_record(
        session,
        actor=principal,
        action="row_policy.update",
        resource=policy.id,
        detail={**body.model_dump(mode="json"), "user_match": user_match},
    )
    return _out(session, policy)


@router.delete("/{policy_id}", status_code=204, summary="删除行权限规则")
def delete_policy(policy_id: str, session: TenantSessionDep, principal: PrincipalDep) -> Response:
    policy = _policy(session, principal, policy_id, manage=True)
    users = row_policy.used_by(session, policy.id)
    if users:
        raise ConflictError(f"这些模型还在用这条规则，先改掉再删：{'、'.join(users)}")
    session.delete(policy)
    session.flush()
    audit_record(session, actor=principal, action="row_policy.delete", resource=policy_id)
    return Response(status_code=204)


@router.get("/{policy_id}/report", response_model=RowPolicyReport, summary="匹配报告")
def policy_report(
    policy_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> RowPolicyReport:

    return row_policy.report(
        session, _policy(session, principal, policy_id, manage=True, write=False)
    )


@router.get(
    "/{policy_id}/match-change",
    response_model=MatchChange,
    summary="把匹配方式换掉，谁多看到、谁少看到（只算，不改规则）",
)
def match_change(
    policy_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    user_match: Annotated[str, Query(max_length=64)],
) -> MatchChange:

    policy = _policy(session, principal, policy_id, manage=True, write=False)
    return row_policy.compare_match(session, policy, user_match)


@router.post(
    "/{policy_id}/scope-change",
    response_model=MatchChange,
    summary="把权限表 / 列换掉，谁多看到、谁少看到（只算，不改规则）",
)
def scope_change(
    policy_id: str, body: ScopeChangeRequest, session: TenantSessionDep, principal: PrincipalDep
) -> MatchChange:

    policy = _policy(session, principal, policy_id, manage=True, write=False)
    target = (
        body.dataset_id or policy.dataset_id,
        body.user_column or policy.user_column,
        body.value_column or policy.value_column,
    )
    if target == (policy.dataset_id, policy.user_column, policy.value_column):
        raise InvalidRequestError("要比较的权限表或列至少换一项")
    if target[1] == target[2]:
        raise InvalidRequestError("人员列和权限值列不能是同一列")

    members = body.unrestricted_members
    if members is not None:
        access_groups.check_members(session, policy.tenant_id, policy.space_id, members)

    _check_dataset(
        session,
        policy.space_id,
        RowPolicySave(
            name=policy.name,
            dataset_id=target[0],
            user_column=target[1],
            value_column=target[2],
        ),
        principal,
        lock=False,
        same_table=target[0] == policy.dataset_id,
    )
    return row_policy.compare_scope(
        session,
        policy,
        dataset_id=target[0],
        user_column=target[1],
        value_column=target[2],
        user_match=body.user_match,
        unrestricted_members=None if members is None else [m.model_dump() for m in members],
    )


@router.post("/suggest-columns", response_model=ColumnSuggestions, summary="推荐人员列与匹配方式")
def suggest_columns(
    body: SuggestColumnsRequest, session: TenantSessionDep, principal: PrincipalDep
) -> ColumnSuggestions:
    asset = session.get(TableAsset, body.dataset_id)
    if asset is None:
        raise not_found(ErrorCode.INVALID_REQUEST, "数据集不存在")
    _manage(session, principal, asset.space_id)
    return row_policy.suggest_columns(session, asset)


@router.post(
    "/{policy_id}/upload", response_model=UploadJob, status_code=202, summary="上传权限表新版本"
)
async def upload_version(
    policy_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    file: Annotated[UploadFile, File()],
    sheet: Annotated[str, Form()] = "",
) -> UploadJob:
    """整表替换（full）。只换数据，不改列定义；落地由 scheduler 做（api 的数据卷只读）。"""

    def load() -> tuple[RowPolicy, DatasetSpec]:
        policy = _policy(session, principal, policy_id, manage=True)
        return policy, repository.get_dataset(session, policy.dataset_id)

    policy, spec = await run_in_threadpool(load)
    if not sheet:
        raw = await run_in_threadpool(read_upload, file)
        sheet = (await parse_upload(raw, file.filename or "权限表"))[0].name
        await file.seek(0)
    request = UploadCommit(
        dataset_id=spec.id,
        name=spec.name,
        table=spec.table,
        sheet=sheet,
        primary_key=list(spec.primary_key),
        columns=list(spec.columns),
        mode="full",
        existing=True,
    )
    resolved = await resolve_upload(session, principal, file, request, purpose="row_policy")
    return await run_in_threadpool(
        _enqueue_version, session, principal, policy, spec, sheet, resolved, file.filename
    )


def _enqueue_version(
    session: Session,
    principal: Principal,
    policy: RowPolicy,
    spec: DatasetSpec,
    sheet: str,
    resolved: _Resolved,
    file_name: str | None,
) -> UploadJob:
    bind_row_policy_upload(session, principal, policy)

    target = session.get(TableAsset, spec.id)
    if target is not None:
        storage_quota.check_personal_upload(session, target, len(resolved.sheet.rows), mode="full")
    job = landing.enqueue(
        session,
        dataset_id=spec.id,
        source="upload",
        mode="full",
        actor_id=principal.actor_id,
        request={
            "sheet": sheet,
            "mapping": resolved.mapping,
            storage_quota.ROW_COUNT: len(resolved.sheet.rows),
        },
        file=resolved.raw,
        file_name=file_name or "",
    )
    audit_record(
        session,
        actor=principal,
        action="row_policy.upload",
        resource=policy.id,
        detail={"file": file_name, "rows": len(resolved.sheet.rows)},
    )
    return UploadJob(job_id=job.id, status=job.status, dataset_id=spec.id)


@router.post(
    "/{policy_id}/suggest-member/{model_id}",
    response_model=list[MemberMatch],
    summary="推荐被筛成员",
)
def suggest_member(
    policy_id: str, model_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> list[MemberMatch]:
    from apps.api.routers.model_guards import check_model_space_access
    from modules.semantic_models import service as models

    policy = _policy(session, principal, policy_id, manage=False)
    session.info["reachable_space_ids"] = reachable_ids(session, principal)
    record = models.get_model(session, model_id)
    check_model_space_access(session, principal, record.draft.space_id)
    return row_policy.suggest_members(session, record.draft, policy)
