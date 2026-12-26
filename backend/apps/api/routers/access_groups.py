from __future__ import annotations

from typing import Annotated, Any
from uuid import uuid4

from fastapi import APIRouter, Query, Response
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from apps.api.deps import PrincipalDep, TenantSessionDep
from contracts.errors import (
    ConflictError,
    ErrorCode,
    InvalidQueryError,
    InvalidRequestError,
    not_found,
)
from contracts.row_policy import (
    AccessCatalogField,
    AccessCatalogModel,
    AccessCatalogView,
    DataAccessGroupCreate,
    DataAccessGroupOut,
    DataAccessGroupSave,
    DataAccessOverrideCreate,
    DataAccessOverrideDeleted,
    DataAccessOverrideOut,
    DataAccessOverrideSave,
    EffectiveModelAccess,
    EffectiveViewAccess,
    OverrideBatch,
    OverrideBatchItem,
    OverrideBatchResult,
    PolicyMember,
)
from db.code_models import CodeEnvironment, CodeRepo
from db.models import SemanticModel
from db.row_policy_models import DataAccessGroup, DataAccessOverride
from modules.codebase import deploy
from modules.codebase.codecs import PRODUCTION
from modules.cube_gateway import overlay, view_access
from modules.governance import access_groups
from modules.governance.audit import record as audit_record
from modules.governance.spaces import require_space
from modules.governance.tokens import Principal

router = APIRouter(prefix="/data-access-groups", tags=["data-access-groups"])


def _group(
    session: Session, principal: Principal, group_id: str, *, manage: bool
) -> DataAccessGroup:
    group = session.get(DataAccessGroup, group_id)
    if group is None or group.tenant_id != principal.tenant_id:
        raise not_found(ErrorCode.INVALID_REQUEST, "数据范围访问组不存在")
    if manage:
        require_space(session, principal, group.space_id, "rowpolicy.manage", write=True)
    else:
        require_space(session, principal, group.space_id)
    return group


def _override(
    session: Session, principal: Principal, override_id: str, *, manage: bool
) -> DataAccessOverride:
    row = session.get(DataAccessOverride, override_id)
    if row is None or row.tenant_id != principal.tenant_id:
        raise not_found(ErrorCode.INVALID_REQUEST, "个人权限设置不存在")
    if manage:
        require_space(session, principal, row.space_id, "rowpolicy.manage", write=True)
    else:
        require_space(session, principal, row.space_id)
    return row


_models_by_code = access_groups.models_by_code
_grant_status = access_groups.grant_status


def _find_model(session: Session, space_id: str, code: str) -> SemanticModel:
    found = _models_by_code(session, space_id, [code]).get(code)
    if found is None:
        raise InvalidRequestError(f"模型不在这个空间里：{code}")
    return found


def _check_view_fields(
    session: Session,
    space_id: str,
    model_code: str,
    view_name: str,
    fields: list[str],
    masked: list[str],
) -> None:
    model = _find_model(session, space_id, model_code)
    native = (model.draft or {}).get("native") or {}
    views = {v.get("name") for v in native.get("views", [])}
    if view_name not in views:
        raise InvalidRequestError(f"模型 {model_code} 里没有视图「{view_name}」")
    if fields or masked:
        exposed = set(overlay.exposed_members(native, view_name))
        unknown = sorted((set(fields) | set(masked)) - exposed)
        if unknown:
            raise InvalidRequestError(f"视图「{view_name}」里没有这些字段：{'、'.join(unknown)}")


def _check(
    session: Session,
    principal: Principal,
    space_id: str,
    body: DataAccessGroupSave,
    before: list[dict[str, Any]] | None = None,
) -> None:

    access_groups.check_members(session, principal.tenant_id, space_id, body.members)
    kept = _grant_keys(before or [])
    for item in body.views:
        if _grant_keys([item.model_dump(mode="json")]) <= kept:
            continue
        _check_view_fields(session, space_id, item.model, item.view, item.fields, item.masked)


def _views(body: DataAccessGroupSave) -> list[dict[str, Any]]:
    seen: dict[tuple[str, str], dict[str, Any]] = {}
    for item in body.views:
        seen.setdefault((item.model, item.view), item.model_dump(mode="json"))
    return list(seen.values())


def _grant_keys(
    views: list[dict[str, Any]],
) -> set[tuple[str, str, str, tuple[str, ...], tuple[str, ...]]]:
    return {
        (
            str(v.get("model")),
            str(v.get("view")),
            str(v.get("field_mode", "all")),
            tuple(sorted(v.get("fields") or [])),
            tuple(sorted(v.get("masked") or [])),
        )
        for v in views
    }


def _members(body: DataAccessGroupSave) -> list[dict[str, str]]:
    seen: dict[tuple[str, str], dict[str, str]] = {}
    for item in body.members:
        seen.setdefault((item.kind, item.id), {"kind": item.kind, "id": item.id})
    return list(seen.values())


def _problems(
    models: dict[str, SemanticModel], views: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    out = []
    for v in views:
        model, view = str(v.get("model")), str(v.get("view"))
        found = _grant_status(models, model, view, v.get("fields"), v.get("masked"))
        if found["status"] != "ok":
            out.append({"model": model, "view": view, **found})
    return out


def _all_models(session: Session, space_id: str) -> dict[str, SemanticModel]:
    return _models_by_code(session, space_id, include_retired=True)


def _out(
    group: DataAccessGroup,
    deployment_id: str | None = None,
    models: dict[str, SemanticModel] | None = None,
) -> DataAccessGroupOut:
    if models is None:
        session = Session.object_session(group)
        assert session is not None
        models = _all_models(session, group.space_id)
    return DataAccessGroupOut.model_validate(
        {
            "id": group.id,
            "space_id": group.space_id,
            "name": group.name,
            "description": group.description,
            "members": group.members or [],
            "views": group.views or [],
            "problems": _problems(models, group.views or []),
            "revision": group.revision,
            "updated_by": group.updated_by,
            "deployment_id": deployment_id,
        }
    )


def _override_out(
    row: DataAccessOverride,
    deployment_id: str | None = None,
    models: dict[str, SemanticModel] | None = None,
) -> DataAccessOverrideOut:
    if models is None:
        session = Session.object_session(row)
        assert session is not None
        models = _all_models(session, row.space_id)
    status = _grant_status(models, row.model, row.view, row.fields, row.masked)
    return DataAccessOverrideOut.model_validate(
        {
            "id": row.id,
            "space_id": row.space_id,
            "user_id": row.user_id,
            "model": row.model,
            "view": row.view,
            "field_mode": row.field_mode,
            "fields": row.fields or [],
            "masked": row.masked or [],
            "denied": row.denied,
            "revision": row.revision,
            "updated_by": row.updated_by,
            "deployment_id": deployment_id,
            **status,
        }
    )


@router.get("", response_model=list[DataAccessGroupOut], summary="列出空间的数据范围访问组")
def list_groups(
    session: TenantSessionDep,
    principal: PrincipalDep,
    space_id: Annotated[str, Query(min_length=1, max_length=36)],
) -> list[DataAccessGroupOut]:
    require_space(session, principal, space_id)
    rows = session.scalars(
        select(DataAccessGroup)
        .where(
            DataAccessGroup.tenant_id == principal.tenant_id,
            DataAccessGroup.space_id == space_id,
        )
        .order_by(DataAccessGroup.name)
    )
    models = _all_models(session, space_id)
    return [_out(g, models=models) for g in rows]


def _production_choices(session: Session, space_id: str) -> dict[str, Any]:

    repo = session.scalar(select(CodeRepo).where(CodeRepo.space_id == space_id))
    if repo is None:
        return {}
    env = session.scalar(
        select(CodeEnvironment).where(
            CodeEnvironment.repo_id == repo.id,
            CodeEnvironment.name == PRODUCTION,
            CodeEnvironment.change_id.is_(None),
        )
    )
    return dict(env.row_policies or {}) if env is not None else {}


def _view_access_enabled(
    session: Session, space_id: str, model: str, choices: dict[str, Any] | None = None
) -> bool:
    choice = (choices if choices is not None else _production_choices(session, space_id)).get(model)
    return bool(isinstance(choice, dict) and choice.get("view_access"))


@router.get(
    "/catalog",
    response_model=list[AccessCatalogModel],
    summary="访问组能选的模型、视图和字段",
)
def catalog(
    session: TenantSessionDep,
    principal: PrincipalDep,
    space_id: Annotated[str, Query(min_length=1, max_length=36)],
) -> list[AccessCatalogModel]:
    """读已上线的模型定义（部署写的投影），不读已发布模型列表——那份按调用者的访问组筛过视图和字段，
    管理员自己不在组里时会看不到要配的东西。只给能管行权限的人（字段名也是定义的一部分）。"""
    require_space(session, principal, space_id, "rowpolicy.manage")
    choices = _production_choices(session, space_id)
    out: list[AccessCatalogModel] = []
    for model in session.scalars(
        select(SemanticModel)
        .where(
            SemanticModel.space_id == space_id,
            SemanticModel.deleted_at.is_(None),
            SemanticModel.environment_id.is_(None),
        )
        .order_by(SemanticModel.id)
    ):
        draft = model.draft or {}
        native = draft.get("native") or {}
        views = []
        for view in native.get("views") or []:
            if view.get("public", True) is False or not isinstance(view.get("name"), str):
                continue
            try:
                members = [
                    AccessCatalogField(name=n, title=t, description=d, kind=k)
                    for n, t, d, k in overlay.exposed_fields(native, view["name"])
                ]
            except InvalidQueryError:
                members = []
            views.append(
                AccessCatalogView(
                    view=view["name"],
                    title=str(view.get("title") or ""),
                    fields=[m.name for m in members],
                    members=members,
                )
            )
        code = view_access.model_code(model.id)
        out.append(
            AccessCatalogModel(
                model=code,
                name=str(draft.get("name") or code),
                views=views,
                view_access_enabled=_view_access_enabled(session, space_id, code, choices),
            )
        )
    return out


@router.get(
    "/overrides",
    response_model=list[DataAccessOverrideOut],
    summary="列出空间的个人列权限覆盖",
)
def list_overrides(
    session: TenantSessionDep,
    principal: PrincipalDep,
    space_id: Annotated[str, Query(min_length=1, max_length=36)],
    user_id: Annotated[str | None, Query(min_length=1, max_length=64)] = None,
    model: Annotated[str | None, Query(min_length=1, max_length=128)] = None,
) -> list[DataAccessOverrideOut]:
    require_space(session, principal, space_id)
    query = select(DataAccessOverride).where(
        DataAccessOverride.tenant_id == principal.tenant_id,
        DataAccessOverride.space_id == space_id,
    )
    if user_id is not None:
        query = query.where(DataAccessOverride.user_id == user_id)
    if model is not None:
        query = query.where(DataAccessOverride.model == model)
    rows = session.scalars(
        query.order_by(
            DataAccessOverride.user_id, DataAccessOverride.model, DataAccessOverride.view
        )
    )
    models = _all_models(session, space_id)
    return [_override_out(row, models=models) for row in rows]


@router.get(
    "/effective",
    response_model=EffectiveModelAccess,
    summary="计算某成员在某模型各视图上的当前有效权限",
)
def effective_access(
    session: TenantSessionDep,
    principal: PrincipalDep,
    space_id: Annotated[str, Query(min_length=1, max_length=36)],
    user_id: Annotated[str, Query(min_length=1, max_length=64)],
    model: Annotated[str, Query(min_length=1, max_length=128)],
) -> EffectiveModelAccess:
    require_space(session, principal, space_id, "rowpolicy.manage")
    access_groups.check_members(
        session, principal.tenant_id, space_id, [PolicyMember(kind="user", id=user_id)]
    )
    sem_model = _find_model(session, space_id, model)
    native = (sem_model.draft or {}).get("native") or {}
    computed = access_groups.effective(session, principal.tenant_id, space_id, model, user_id)
    has_override = any(item["source"] == "override" for item in computed.values())
    if not has_override:
        has_override = (
            session.scalar(
                select(DataAccessOverride.id)
                .where(
                    DataAccessOverride.tenant_id == principal.tenant_id,
                    DataAccessOverride.space_id == space_id,
                    DataAccessOverride.user_id == user_id,
                    DataAccessOverride.model == model,
                )
                .limit(1)
            )
            is not None
        )
    view_access_enabled = _view_access_enabled(session, space_id, model)
    views_out: list[EffectiveViewAccess] = []
    for view in native.get("views") or []:
        if view.get("public", True) is False or not isinstance(view.get("name"), str):
            continue
        vname = view["name"]
        try:
            all_fields = sorted(overlay.exposed_members(native, vname))
        except InvalidQueryError:
            all_fields = []
        found = computed.get(vname)
        grant = found["grant"] if found is not None else None
        readable, masked, hidden = view_access.resolve_fields(all_fields, grant)
        group_part: dict[str, Any] = {}
        if found is not None and found["source"] == "override":
            g_grant = found.get("group_grant")
            g_readable, g_masked, _ = view_access.resolve_fields(all_fields, g_grant)
            group_part = {
                "group_accessible": g_grant is not None,
                "group_readable_fields": g_readable,
                "group_masked_fields": g_masked,
            }
        views_out.append(
            EffectiveViewAccess(
                view=vname,
                title=str(view.get("title") or ""),
                source=found["source"] if found is not None else "none",
                accessible=grant is not None,
                readable_fields=readable,
                masked_fields=masked,
                hidden_fields=hidden,
                groups=list(found["groups"]) if found is not None else [],
                override_id=found.get("override_id") if found is not None else None,
                **group_part,
            )
        )
    return EffectiveModelAccess(
        space_id=space_id,
        user_id=user_id,
        model=model,
        has_override=has_override,
        synthetic_group=view_access.user_group(space_id, user_id, model) if has_override else None,
        view_access_enabled=view_access_enabled,
        views=views_out,
    )


@router.post(
    "/overrides",
    response_model=DataAccessOverrideOut,
    summary="新建个人列权限覆盖",
)
def create_override(
    body: DataAccessOverrideCreate, session: TenantSessionDep, principal: PrincipalDep
) -> DataAccessOverrideOut:
    require_space(session, principal, body.space_id, "rowpolicy.manage", write=True)
    access_groups.check_members(
        session, principal.tenant_id, body.space_id, [PolicyMember(kind="user", id=body.user_id)]
    )
    _check_view_fields(session, body.space_id, body.model, body.view, body.fields, body.masked)
    if session.scalar(
        select(DataAccessOverride.id).where(
            DataAccessOverride.space_id == body.space_id,
            DataAccessOverride.user_id == body.user_id,
            DataAccessOverride.model == body.model,
            DataAccessOverride.view == body.view,
        )
    ):
        raise ConflictError("该成员在这个视图上已有个人设置，请直接修改")
    queued = deploy.redeploy_for_access_groups(session, principal, body.space_id)
    row = DataAccessOverride(
        id=f"dao_{uuid4().hex[:16]}",
        tenant_id=principal.tenant_id,
        space_id=body.space_id,
        user_id=body.user_id,
        model=body.model,
        view=body.view,
        field_mode=body.field_mode,
        fields=list(body.fields),
        masked=list(body.masked),
        denied=body.denied,
        created_by=principal.actor_id,
        updated_by=principal.actor_id,
    )
    session.add(row)
    session.flush()
    audit_record(
        session,
        actor=principal,
        action="data_access_override.create",
        resource=row.id,
        detail={**body.model_dump(mode="json"), "deployment": queued.id if queued else None},
    )
    return _override_out(row, queued.id if queued else None)


def _override_key(field_mode: str, fields: Any, masked: Any, denied: bool) -> tuple:
    return (field_mode, tuple(sorted(fields or [])), tuple(sorted(masked or [])), denied)


@router.put(
    "/overrides/person",
    response_model=OverrideBatchResult,
    summary="一次保存一个人的个人列权限（单独调整，只上线一次）",
)
def save_person_overrides(
    body: OverrideBatch, session: TenantSessionDep, principal: PrincipalDep
) -> OverrideBatchResult:
    """设计 2026-12-09 §6：一个事务；任何一条的版本对不上整批 409、一条都不写；
    真有变化才排一单部署（同单条接口：先排部署再改，撞上在途部署时什么都没改）。"""
    require_space(session, principal, body.space_id, "rowpolicy.manage", write=True)
    access_groups.check_members(
        session, principal.tenant_id, body.space_id, [PolicyMember(kind="user", id=body.user_id)]
    )
    keys = [(item.model, item.view) for item in body.items]
    if len(set(keys)) != len(keys):
        raise InvalidRequestError("同一个视图在一次保存里出现了两次")
    existing = {
        (row.model, row.view): row
        for row in session.scalars(
            select(DataAccessOverride)
            .where(
                DataAccessOverride.tenant_id == principal.tenant_id,
                DataAccessOverride.space_id == body.space_id,
                DataAccessOverride.user_id == body.user_id,
            )
            .with_for_update()
        )
    }
    for item in body.items:
        row = existing.get((item.model, item.view))
        if (row.revision if row is not None else 0) != item.expected_revision:
            raise ConflictError(f"「{item.view}」的个人权限已被别人修改，请刷新后再改")
    changes: list[tuple[OverrideBatchItem, DataAccessOverride | None]] = []
    for item in body.items:
        row = existing.get((item.model, item.view))
        if item.action == "inherit":
            if row is not None:
                changes.append((item, row))
            continue

        if row is None or _override_key(
            item.field_mode, item.fields, item.masked, False
        ) != _override_key(row.field_mode, row.fields, row.masked, False):
            _check_view_fields(
                session, body.space_id, item.model, item.view, item.fields, item.masked
            )
        after = _override_key(item.field_mode, item.fields, item.masked, item.action == "deny")
        if (
            row is None
            or _override_key(row.field_mode, row.fields, row.masked, row.denied) != after
        ):
            changes.append((item, row))
    queued = (
        deploy.redeploy_for_access_groups(session, principal, body.space_id) if changes else None
    )
    detail: list[dict[str, Any]] = []
    for item, row in changes:
        before = None if row is None else _override_out(row).model_dump(mode="json")
        if item.action == "inherit":
            if row is not None:
                session.delete(row)
        else:
            if row is None:
                row = DataAccessOverride(
                    id=f"dao_{uuid4().hex[:16]}",
                    tenant_id=principal.tenant_id,
                    space_id=body.space_id,
                    user_id=body.user_id,
                    model=item.model,
                    view=item.view,
                    created_by=principal.actor_id,
                )
                session.add(row)
            else:
                row.revision += 1
            row.field_mode = item.field_mode
            row.fields = list(item.fields)
            row.masked = list(item.masked)
            row.denied = item.action == "deny"
            row.updated_by = principal.actor_id
        detail.append({"before": before, "after": item.model_dump(mode="json")})
    try:
        session.flush()
    except IntegrityError as error:
        raise ConflictError(
            "个人权限刚被别人同时修改，请刷新后再改", code=ErrorCode.EDIT_CONFLICT
        ) from error
    if changes:
        audit_record(
            session,
            actor=principal,
            action="data_access_override.batch",
            resource=body.user_id,
            detail={
                "space_id": body.space_id,
                "changes": detail,
                "deployment": queued.id if queued else None,
            },
        )
    return OverrideBatchResult(
        deployment_id=queued.id if queued else None,
        overrides=list_overrides(session, principal, body.space_id, user_id=body.user_id),
    )


@router.put(
    "/overrides/{override_id}",
    response_model=DataAccessOverrideOut,
    summary="修改个人列权限覆盖",
)
def update_override(
    override_id: str,
    body: DataAccessOverrideSave,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> DataAccessOverrideOut:
    row = _override(session, principal, override_id, manage=True)
    if row.revision != body.expected_revision:
        raise ConflictError("个人权限已被别人修改，请刷新后再改")
    if _override_key(body.field_mode, body.fields, body.masked, False) != _override_key(
        row.field_mode, row.fields, row.masked, False
    ):
        _check_view_fields(session, row.space_id, row.model, row.view, body.fields, body.masked)
    before = {
        "field_mode": row.field_mode,
        "fields": row.fields,
        "masked": row.masked,
        "denied": row.denied,
    }
    queued = deploy.redeploy_for_access_groups(session, principal, row.space_id)
    row.field_mode = body.field_mode
    row.fields = list(body.fields)
    row.masked = list(body.masked)
    row.denied = body.denied
    row.revision += 1
    row.updated_by = principal.actor_id
    session.flush()
    audit_record(
        session,
        actor=principal,
        action="data_access_override.update",
        resource=row.id,
        detail={
            "user_id": row.user_id,
            "model": row.model,
            "view": row.view,
            "before": before,
            "after": body.model_dump(mode="json"),
            "deployment": queued.id if queued else None,
        },
    )
    return _override_out(row, queued.id if queued else None)


@router.delete(
    "/overrides/{override_id}",
    response_model=DataAccessOverrideDeleted,
    summary="删除个人列权限覆盖（恢复跟随访问组）",
)
def delete_override(
    override_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> DataAccessOverrideDeleted:
    row = _override(session, principal, override_id, manage=True)
    queued = deploy.redeploy_for_access_groups(session, principal, row.space_id)
    audit_record(
        session,
        actor=principal,
        action="data_access_override.delete",
        resource=row.id,
        detail={
            "user_id": row.user_id,
            "model": row.model,
            "view": row.view,
            "field_mode": row.field_mode,
            "fields": row.fields,
            "masked": row.masked,
            "denied": row.denied,
            "deployment": queued.id if queued else None,
        },
    )
    session.delete(row)
    session.flush()
    return DataAccessOverrideDeleted(deployment_id=queued.id if queued else None)


@router.post("", response_model=DataAccessGroupOut, summary="新建数据范围访问组")
def create_group(
    body: DataAccessGroupCreate, session: TenantSessionDep, principal: PrincipalDep
) -> DataAccessGroupOut:
    require_space(session, principal, body.space_id, "rowpolicy.manage", write=True)
    _check(session, principal, body.space_id, body)
    if session.scalar(
        select(DataAccessGroup.id).where(
            DataAccessGroup.space_id == body.space_id, DataAccessGroup.name == body.name
        )
    ):
        raise ConflictError("这个空间里已经有同名的访问组")
    group = DataAccessGroup(
        id=f"dag_{uuid4().hex[:16]}",
        tenant_id=principal.tenant_id,
        space_id=body.space_id,
        name=body.name,
        description=body.description,
        members=_members(body),
        views=_views(body),
        created_by=principal.actor_id,
        updated_by=principal.actor_id,
    )
    session.add(group)
    session.flush()
    queued = (
        deploy.redeploy_for_access_groups(session, principal, body.space_id)
        if group.views
        else None
    )
    audit_record(
        session,
        actor=principal,
        action="data_access_group.create",
        resource=group.id,
        detail={**body.model_dump(mode="json"), "deployment": queued.id if queued else None},
    )
    return _out(group, queued.id if queued else None)


@router.put("/{group_id}", response_model=DataAccessGroupOut, summary="修改数据范围访问组")
def update_group(
    group_id: str, body: DataAccessGroupSave, session: TenantSessionDep, principal: PrincipalDep
) -> DataAccessGroupOut:
    group = _group(session, principal, group_id, manage=True)
    if group.revision != body.expected_revision:
        raise ConflictError("访问组已被别人修改，请刷新后再改")
    _check(session, principal, group.space_id, body, group.views or [])
    before = {"members": group.members, "views": group.views, "name": group.name}
    views = _views(body)
    new_members = _members(body)

    changed_views = _grant_keys(views) != _grant_keys(group.views or [])

    affected_override_member = False
    if not changed_views:
        before_users = access_groups.expanded_users(session, group.space_id, group.members or [])
        after_users = access_groups.expanded_users(session, group.space_id, new_members)
        changed_users = before_users ^ after_users
        if changed_users:
            affected_override_member = bool(
                changed_users
                & access_groups.override_users(session, principal.tenant_id, group.space_id)
            )

    queued = (
        deploy.redeploy_for_access_groups(session, principal, group.space_id)
        if (changed_views or affected_override_member)
        else None
    )
    group.name, group.description = body.name, body.description
    group.members, group.views = new_members, views
    group.revision += 1
    group.updated_by = principal.actor_id
    session.flush()
    audit_record(
        session,
        actor=principal,
        action="data_access_group.update",
        resource=group.id,
        detail={
            "before": before,
            "after": body.model_dump(mode="json"),
            "deployment": queued.id if queued else None,
        },
    )
    return _out(group, queued.id if queued else None)


@router.delete("/{group_id}", status_code=204, summary="删除数据范围访问组")
def delete_group(group_id: str, session: TenantSessionDep, principal: PrincipalDep) -> Response:
    group = _group(session, principal, group_id, manage=True)
    space_id, had_views = group.space_id, bool(group.views)
    queued = deploy.redeploy_for_access_groups(session, principal, space_id) if had_views else None
    audit_record(
        session,
        actor=principal,
        action="data_access_group.delete",
        resource=group.id,
        detail={
            "name": group.name,
            "members": group.members,
            "views": group.views,
            "deployment": queued.id if queued else None,
        },
    )
    session.delete(group)
    session.flush()
    return Response(status_code=204)
