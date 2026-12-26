from fastapi import APIRouter

from apps.api.deps import PrincipalDep, TenantSessionDep
from contracts.authorization import (
    GroupSave,
    MemberAccess,
    MemberAccessBatchSave,
    PermissionCatalog,
    ResourceAccess,
    ResourceAccessSave,
    ResourceCatalog,
    ResourceKind,
    ResourcePeopleAccess,
    ResourceSwitchesSave,
    RoleSave,
    SpaceGroup,
    SpaceRole,
)
from modules.governance import authorization as service

router = APIRouter(prefix="/spaces", tags=["space-authorization"])


@router.get("/{space_id}/permission-catalog", response_model=PermissionCatalog)
def permission_catalog(
    space_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> PermissionCatalog:
    return service.permission_catalog(session, principal, space_id)


@router.get("/{space_id}/roles", response_model=list[SpaceRole])
def roles(space_id: str, session: TenantSessionDep, principal: PrincipalDep) -> list[SpaceRole]:
    return service.roles(session, principal, space_id)


@router.post("/{space_id}/roles", response_model=SpaceRole, status_code=201)
def create_role(
    space_id: str, body: RoleSave, session: TenantSessionDep, principal: PrincipalDep
) -> SpaceRole:
    return service.save_role(session, principal, space_id, body)


@router.put("/{space_id}/roles/{role_id}", response_model=SpaceRole)
def save_role(
    space_id: str, role_id: str, body: RoleSave, session: TenantSessionDep, principal: PrincipalDep
) -> SpaceRole:
    return service.save_role(session, principal, space_id, body, role_id)


@router.delete("/{space_id}/roles/{role_id}", status_code=204)
def delete_role(
    space_id: str, role_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> None:
    service.delete_role(session, principal, space_id, role_id)


@router.get("/{space_id}/groups", response_model=list[SpaceGroup])
def groups(space_id: str, session: TenantSessionDep, principal: PrincipalDep) -> list[SpaceGroup]:
    return service.groups(session, principal, space_id)


@router.post("/{space_id}/groups", response_model=SpaceGroup, status_code=201)
def create_group(
    space_id: str, body: GroupSave, session: TenantSessionDep, principal: PrincipalDep
) -> SpaceGroup:
    return service.save_group(session, principal, space_id, body)


@router.put("/{space_id}/groups/{group_id}", response_model=SpaceGroup)
def save_group(
    space_id: str,
    group_id: str,
    body: GroupSave,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> SpaceGroup:
    return service.save_group(session, principal, space_id, body, group_id)


@router.delete("/{space_id}/groups/{group_id}", status_code=204)
def delete_group(
    space_id: str, group_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> None:
    service.delete_group(session, principal, space_id, group_id)


@router.get("/{space_id}/resources", response_model=ResourceCatalog)
def resources(space_id: str, session: TenantSessionDep, principal: PrincipalDep) -> ResourceCatalog:
    return service.resource_catalog(session, principal, space_id)


@router.get("/{space_id}/resources/{kind}/{resource_id}/access", response_model=ResourceAccess)
def resource_access(
    space_id: str,
    kind: ResourceKind,
    resource_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    user_id: str | None = None,
) -> ResourceAccess:
    return service.resource_access(session, principal, space_id, kind, resource_id, user_id)


@router.get(
    "/{space_id}/resources/{kind}/{resource_id}/people", response_model=ResourcePeopleAccess
)
def resource_people(
    space_id: str,
    kind: ResourceKind,
    resource_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> ResourcePeopleAccess:
    return service.resource_people(session, principal, space_id, kind, resource_id)


@router.get("/{space_id}/resources/{kind}/{resource_id}/export-check", status_code=204)
def check_resource_export(
    space_id: str,
    kind: ResourceKind,
    resource_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> None:
    service.check_resource_export(session, principal, space_id, kind, resource_id)


@router.put("/{space_id}/resources/{kind}/{resource_id}/access", response_model=ResourceAccess)
def save_resource_access(
    space_id: str,
    kind: ResourceKind,
    resource_id: str,
    body: ResourceAccessSave,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> ResourceAccess:
    return service.save_access(session, principal, space_id, kind, resource_id, body)


@router.put(
    "/{space_id}/resources/{kind}/{resource_id}/access/switches", response_model=ResourceAccess
)
def save_resource_switches(
    space_id: str,
    kind: ResourceKind,
    resource_id: str,
    body: ResourceSwitchesSave,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> ResourceAccess:
    """元素级总开关（导出 / 分享 / 复制）：关了对所有人生效，管理员也不例外。"""
    return service.save_switches(session, principal, space_id, kind, resource_id, body)


@router.get("/{space_id}/members/{user_id}/access", response_model=MemberAccess)
def member_access(
    space_id: str, user_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> MemberAccess:
    return service.member_access(session, principal, space_id, user_id)


@router.post("/{space_id}/members/{user_id}/access/batch", response_model=MemberAccess)
def save_member_access_batch(
    space_id: str,
    user_id: str,
    body: MemberAccessBatchSave,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> MemberAccess:
    return service.save_member_access_batch(session, principal, space_id, user_id, body)
