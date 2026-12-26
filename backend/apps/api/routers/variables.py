from __future__ import annotations

from fastapi import APIRouter

from apps.api.deps import PrincipalDep, SessionDep
from apps.api.routers.recycle import DeleteDep
from contracts.errors import ForbiddenError
from contracts.variable import (
    VariableGroupOut,
    VariableGroupSave,
    VariableOut,
    VariableSave,
)
from db.variable_models import Variable, VariableGroup
from modules.data_platform import variables as store
from modules.governance import recycle
from modules.governance.audit import record as audit_record
from modules.governance.authorization import has_resource, require_capability, require_resource
from modules.governance.spaces import reachable_ids, require_space

router = APIRouter(prefix="/variables", tags=["variables"])


def _actor(principal: PrincipalDep) -> tuple[str, str, bool]:
    if principal.actor_type != "user":
        raise ForbiddenError("变量管理仅向登录用户开放")
    return principal.tenant_id, principal.actor_id or "", principal.is_admin


@router.get("/groups", response_model=list[VariableGroupOut], summary="看得见的变量组")
def list_groups(session: SessionDep, principal: PrincipalDep) -> list[VariableGroupOut]:
    tenant, user, admin = _actor(principal)
    spaces = reachable_ids(session, principal)
    return [
        VariableGroupOut(
            id=g.id,
            scope=g.scope,
            owner_id=g.owner_id,
            space_id=g.owner_id if g.scope == "space" else None,
            name=g.name,
            description=g.description,
            updated_at=g.updated_at,
            editable=store.can_edit(g, user_id=user, is_admin=admin, space_ids=spaces)
            and has_resource(session, principal, "variable_group", g.id, "edit"),
        )
        for g in store.visible_groups(session, tenant_id=tenant, user_id=user, space_ids=spaces)
        if has_resource(session, principal, "variable_group", g.id, "view")
    ]


@router.post("/groups", response_model=VariableGroupOut, status_code=201, summary="新建变量组")
def create_group(
    payload: VariableGroupSave, session: SessionDep, principal: PrincipalDep
) -> VariableGroupOut:
    tenant, user, admin = _actor(principal)
    if payload.scope == "space" and payload.space_id:
        require_space(session, principal, payload.space_id, write=True)
        if not admin:
            require_capability(session, principal, payload.space_id, "variables.create", write=True)
    group = store.save_group(
        session,
        payload,
        tenant_id=tenant,
        user_id=user,
        is_admin=admin,
        space_ids=reachable_ids(session, principal),
    )
    audit_record(
        session,
        actor=principal,
        action="variable_group.create",
        resource=group.id,
        detail={"scope": group.scope, "name": group.name},
    )
    return VariableGroupOut(
        id=group.id,
        scope=group.scope,
        owner_id=group.owner_id,
        space_id=group.owner_id if group.scope == "space" else None,
        name=group.name,
        description=group.description,
        updated_at=group.updated_at,
        editable=True,
    )


@router.delete("/groups/{group_id}", status_code=204, summary="删除变量组")
def delete_group(
    group_id: str, session: SessionDep, principal: PrincipalDep, options: DeleteDep
) -> None:
    recycle.remove(session, principal, "variable_group", group_id, options)


@router.get("", response_model=list[VariableOut], summary="看得见的变量")
def list_variables(session: SessionDep, principal: PrincipalDep) -> list[VariableOut]:
    tenant, user, _ = _actor(principal)
    spaces = reachable_ids(session, principal)
    return [
        _out(row, group)
        for row, group in store.visible_variables(
            session, tenant_id=tenant, user_id=user, space_ids=spaces
        )
        if has_resource(session, principal, "variable_group", group.id, "view")
    ]


@router.put("/groups/{group_id}/items/{name}", response_model=VariableOut, summary="新建或更新变量")
def save_variable(
    group_id: str,
    name: str,
    payload: VariableSave,
    session: SessionDep,
    principal: PrincipalDep,
    variable_id: str | None = None,
) -> VariableOut:
    tenant, user, admin = _actor(principal)
    spaces = reachable_ids(session, principal)
    require_resource(session, principal, "variable_group", group_id, "edit", write=True)
    row = store.save_variable(
        session,
        group_id,
        payload,
        tenant_id=tenant,
        user_id=user,
        is_admin=admin,
        variable_id=variable_id,
        space_ids=spaces,
    )
    group = store.require_group(session, group_id, tenant_id=tenant, user_id=user, space_ids=spaces)
    audit_record(
        session,
        actor=principal,
        action="variable.update" if variable_id else "variable.create",
        resource=row.id,
        detail={"group_id": group_id, "name": row.name, "value": row.value},
    )
    return _out(row, group)


@router.delete("/items/{variable_id}", status_code=204, summary="删除变量")
def delete_variable(
    variable_id: str, session: SessionDep, principal: PrincipalDep, options: DeleteDep
) -> None:
    recycle.remove(session, principal, "variable", variable_id, options)


def _out(row: Variable, group: VariableGroup) -> VariableOut:
    return VariableOut(
        id=row.id,
        group_id=group.id,
        group_name=group.name,
        scope=group.scope,
        space_id=group.owner_id if group.scope == "space" else None,
        name=row.name,
        label_zh=row.label_zh,
        label_en=row.label_en,
        description=row.description,
        type=row.type,
        value=row.value,
        max_length=row.max_length,
        choices=row.choices,
        updated_at=row.updated_at,
    )
