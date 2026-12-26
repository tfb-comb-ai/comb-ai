from __future__ import annotations

from collections.abc import Callable, Iterable
from dataclasses import dataclass, field, replace
from datetime import datetime, timezone
from functools import partial
from typing import Any, TypeVar, cast
from uuid import uuid4

from sqlalchemy import delete, event, func, or_, select, update
from sqlalchemy.orm import ORMExecuteState, Session, defer, object_session

from contracts.authorization import (
    CAPABILITIES,
    FOLDER_DESCENDANT_ACTIONS,
    FOLDER_RESOURCE_KINDS,
    RESOURCE_ACTIONS,
    RESOURCE_MODULES,
    GrantScope,
    GrantSubject,
    GroupSave,
    InheritedResourceGrant,
    MemberAccess,
    MemberAccessBatchSave,
    MemberResourceAccess,
    MemberResourceAccessPatch,
    PermissionCapability,
    PermissionCatalog,
    PermissionExplanation,
    PermissionSource,
    ResourceAccess,
    ResourceAccessSave,
    ResourceAction,
    ResourceCatalog,
    ResourceKind,
    ResourcePeopleAccess,
    ResourcePersonAccess,
    ResourceSummary,
    ResourceSwitchesSave,
    RoleSave,
    capability_label,
    missing_capability,
    switchable_actions,
)
from contracts.authorization import (
    ResourceGrant as GrantOut,
)
from contracts.authorization import (
    SpaceGroup as GroupOut,
)
from contracts.authorization import (
    SpaceRole as RoleOut,
)
from contracts.errors import (
    AppError,
    ConflictError,
    ForbiddenError,
    InvalidRequestError,
    NotFoundError,
)
from db.asset_models import AssetDirectory
from db.authorization_models import (
    ResourceGrant,
    ResourcePolicy,
    SpaceGroup,
    SpaceGroupMember,
    SpaceGroupRole,
    SpaceMemberRole,
    SpaceRole,
)
from db.models import (
    AppUser,
    CredentialGrant,
    DataConnection,
    DatasetCollection,
    FlowCredential,
    SemanticModel,
    TableAsset,
    Workflow,
)
from db.report_models import LibraryEntry, ReportShareGrant
from db.space_connection_models import SpaceConnection, SpaceConnectionGrant
from db.space_models import Space, SpaceMember, SpacePerson
from db.variable_models import VariableGroup
from modules.governance import directory_sync, env_counterparts
from modules.governance.audit import record
from modules.governance.report_audience import (
    alias_audience_matches,
    audience_clause,
    load_alias_audiences,
)
from modules.governance.tokens import Principal

MODELS: dict[str, Any] = {
    "table": TableAsset,
    "collection": DatasetCollection,
    "model": SemanticModel,
    "workflow": Workflow,
    "folder": LibraryEntry,
    "report": LibraryEntry,
    "connection": DataConnection,
    "credential": FlowCredential,
    "variable_group": VariableGroup,
}


PLATFORM_ACTIONS: dict[str, set[str]] = {
    "table": {"run", "schedule"},
    "workflow": {"run", "schedule", "publish"},
    "credential": {"share", "reveal"},
    "variable_group": {"edit", "delete"},
}
MODULE_NAMES = {
    "tables": "表资产",
    "datasets": "数据集",
    "models": "语义模型",
    "workflows": "工作流",
    "folders": "文件夹",
    "reports": "报表",
    "connections": "连接",
    "credentials": "凭证",
    "variables": "变量组",
    "members": "成员",
    "roles": "角色",
    "groups": "用户组",
    "access": "资源授权",
    "rowpolicy": "数据范围",
    "portal": "报表中心",
    "code": "代码仓库",
}
ACTION_NAMES = {
    "view": "查看",
    "use": "使用",
    "preview": "预览",
    "create": "新增",
    "edit": "编辑",
    "delete": "删除",
    "publish": "发布",
    "share": "分享",
    "copy": "复制",
    "export": "导出",
    "manage": "管理授权",
    "run": "运行",
    "schedule": "调度",
    "reveal": "查看密钥明文",
    "review": "评审与合并",
    "admin": "管理设置",
}


def capability(kind: str, action: str) -> str:
    return f"{RESOURCE_MODULES[kind]}.{action}"


_MEMO = "authorization_memo"
_T = TypeVar("_T")


def remember_within_request(session: Session) -> None:

    session.info[_MEMO] = {}


def remembered(session: Session, key: tuple[Any, ...], load: Callable[[], _T]) -> _T:
    memo = session.info.get(_MEMO)
    if memo is None or session.new or session.dirty or session.deleted:
        return load()

    key = (
        *key,
        session.info.get("tenant_id", "default"),
        bool(session.info.get("include_recycled")),
    )
    if key not in memo:
        memo[key] = load()
    return cast(_T, memo[key])


def _forget(session: Session) -> None:
    memo = session.info.get(_MEMO)
    if memo:
        memo.clear()


@event.listens_for(Session, "do_orm_execute")
def _forget_on_write(state: ORMExecuteState) -> None:
    if not state.is_select:
        _forget(state.session)


@event.listens_for(Session, "after_flush")
def _forget_after_flush(session: Session, _context: Any) -> None:
    _forget(session)


@event.listens_for(Session, "after_transaction_end")
def _forget_after_transaction(session: Session, _transaction: Any) -> None:
    _forget(session)


def _space(
    session: Session,
    principal: Principal,
    sid: str,
    action: str | None = None,
    *,
    write: bool = False,
) -> Space:
    from modules.governance.spaces import require_space

    return require_space(session, principal, sid, action, write=write)


def _role_ids(session: Session, sid: str, uid: str) -> list[str]:
    return sorted(
        session.scalars(
            select(SpaceMemberRole.role_id).where(
                SpaceMemberRole.space_id == sid,
                SpaceMemberRole.user_id == uid,
            )
        )
    )


def _group_ids(session: Session, sid: str, uid: str) -> list[str]:
    return sorted(
        session.scalars(
            select(SpaceGroupMember.group_id).where(
                SpaceGroupMember.space_id == sid,
                SpaceGroupMember.user_id == uid,
            )
        )
    )


def acts_as_owner(principal: Principal, space: Space) -> bool:

    if principal.actor_id == space.owner_id:
        return True
    return (
        principal.actor_type == "user"
        and principal.is_admin
        and principal.tenant_id == space.tenant_id
    )


SIGNUP_DENIED = frozenset(
    {"members.manage", "groups.manage", "roles.manage", "access.manage", "rowpolicy.manage"}
)


def _signup_space(space: Space) -> bool:

    session = object_session(space)
    if space.kind != "personal" or session is None:
        return False
    owner = session.get(AppUser, space.owner_id)
    return bool(owner is not None and owner.self_signup)


def is_signup(session: Session, principal: Principal) -> bool:

    if principal.actor_type != "user" or principal.is_admin:
        return False
    user = session.get(AppUser, principal.actor_id)
    return bool(user is not None and user.self_signup)


def _operation_sources(
    principal: Principal,
    space: Space,
    member: SpaceMember | None,
    roles: dict[str, SpaceRole],
    role_ids: list[str],
    groups: dict[str, SpaceGroup],
    group_roles: list[SpaceGroupRole],
) -> list[PermissionSource]:

    if acts_as_owner(principal, space):
        owner = principal.actor_id == space.owner_id
        actions = CAPABILITIES | {"space.manage"}
        if owner and _signup_space(space):
            actions = actions - SIGNUP_DENIED
        return [
            PermissionSource(
                kind="owner",
                id=space.owner_id if owner else principal.actor_id,
                name="空间所有者" if owner else "平台管理员",
                actions=sorted(actions),
            )
        ]
    if member is None:
        return []
    sources = [
        PermissionSource(
            kind="legacy",
            id=principal.actor_id,
            name="直接成员操作",
            actions=sorted(member.actions),
        )
    ]
    for rid in role_ids:
        role = roles.get(rid)
        if role:
            sources.append(
                PermissionSource(kind="role", id=role.id, name=role.name, actions=role.actions)
            )
    for assignment in group_roles:
        role, group = roles.get(assignment.role_id), groups.get(assignment.group_id)
        if role and group:
            sources.append(
                PermissionSource(
                    kind="group_role",
                    id=role.id,
                    name=role.name,
                    actions=role.actions,
                    via=group.name,
                )
            )
    return sources


def operation_sources(
    session: Session, principal: Principal, space: Space
) -> list[PermissionSource]:
    if acts_as_owner(principal, space):
        return _operation_sources(principal, space, None, {}, [], {}, [])
    return remembered(
        session,
        ("operations", principal, space.id),
        lambda: _load_operation_sources(session, principal, space),
    )


def _load_operation_sources(
    session: Session, principal: Principal, space: Space
) -> list[PermissionSource]:
    member = session.get(SpaceMember, (space.id, principal.actor_id), populate_existing=True)
    if member is None:
        return []
    roles = {
        r.id: r
        for r in session.scalars(
            select(SpaceRole)
            .where(SpaceRole.space_id == space.id)
            .execution_options(populate_existing=True)
        )
    }
    gids = _group_ids(session, space.id, principal.actor_id)
    groups = {
        g.id: g
        for g in session.scalars(
            select(SpaceGroup).where(SpaceGroup.space_id == space.id, SpaceGroup.id.in_(gids))
        )
    }
    group_roles = list(
        session.scalars(
            select(SpaceGroupRole).where(
                SpaceGroupRole.space_id == space.id, SpaceGroupRole.group_id.in_(gids)
            )
        )
    )
    return _operation_sources(
        principal,
        space,
        member,
        roles,
        _role_ids(session, space.id, principal.actor_id),
        groups,
        group_roles,
    )


def remember_operations(session: Session, principal: Principal, rows: list[Space]) -> None:

    session.info.setdefault(_MEMO, {})
    asked = [space for space in rows if not acts_as_owner(principal, space)]
    ids = [space.id for space in asked]
    if not ids:
        return
    uid = principal.actor_id
    members = {
        m.space_id: m
        for m in session.scalars(
            select(SpaceMember).where(SpaceMember.space_id.in_(ids), SpaceMember.user_id == uid)
        )
    }
    roles: dict[str, dict[str, SpaceRole]] = {}
    for role in session.scalars(select(SpaceRole).where(SpaceRole.space_id.in_(ids))):
        roles.setdefault(role.space_id, {})[role.id] = role
    role_ids: dict[str, list[str]] = {}
    for sid, rid in session.execute(
        select(SpaceMemberRole.space_id, SpaceMemberRole.role_id)
        .where(SpaceMemberRole.space_id.in_(ids), SpaceMemberRole.user_id == uid)
        .order_by(SpaceMemberRole.role_id)
    ):
        role_ids.setdefault(sid, []).append(rid)
    groups: dict[str, dict[str, SpaceGroup]] = {}
    for group in session.scalars(
        select(SpaceGroup)
        .join(
            SpaceGroupMember,
            (SpaceGroupMember.space_id == SpaceGroup.space_id)
            & (SpaceGroupMember.group_id == SpaceGroup.id),
        )
        .where(SpaceGroup.space_id.in_(ids), SpaceGroupMember.user_id == uid)
    ):
        groups.setdefault(group.space_id, {})[group.id] = group
    group_roles: dict[str, list[SpaceGroupRole]] = {}
    for link in session.scalars(select(SpaceGroupRole).where(SpaceGroupRole.space_id.in_(ids))):
        group_roles.setdefault(link.space_id, []).append(link)
    for space in asked:
        sid = space.id
        sources = _operation_sources(
            principal,
            space,
            members.get(sid),
            roles.get(sid, {}),
            role_ids.get(sid, []),
            groups.get(sid, {}),
            group_roles.get(sid, []),
        )
        remembered(session, ("operations", principal, sid), partial(list, sources))


RAW_QUERY_ACTIONS = frozenset({"datasets.preview", "datasets.run"})


def can_query_raw(session: Session, principal: Principal) -> bool:

    if principal.is_admin:
        return True
    key = ("can_query_raw", principal.tenant_id, principal.actor_id)
    cached = session.info.get(key)
    if cached is not None:
        return bool(cached)
    from modules.governance.spaces import reachable_ids

    allowed = False
    for space_id in sorted(reachable_ids(session, principal)):
        space = session.get(Space, space_id)

        if (
            space is not None
            and space.kind == "team"
            and RAW_QUERY_ACTIONS.intersection(effective_actions(session, principal, space))
        ):
            allowed = True
            break
    session.info[key] = allowed
    return allowed


def can_see_data_tables(session: Session, principal: Principal) -> bool:

    if principal.is_admin:
        return True
    key = ("can_see_data_tables", principal.tenant_id, principal.actor_id)
    cached = session.info.get(key)
    if cached is not None:
        return bool(cached)
    from modules.governance.spaces import reachable_ids

    allowed = False
    for space_id in sorted(reachable_ids(session, principal)):
        space = session.get(Space, space_id)
        if (
            space is not None
            and space.kind == "team"
            and "tables.view" in effective_actions(session, principal, space)
        ):
            allowed = True
            break
    session.info[key] = allowed
    return allowed


def effective_actions(session: Session, principal: Principal, space: Space) -> list[str]:

    return sorted(
        {
            action
            for source in operation_sources(session, principal, space)
            for action in source.actions
        }
    )


def require_capability(
    session: Session, principal: Principal, space_id: str, action: str, *, write: bool = False
) -> Space:
    return _space(session, principal, space_id, action, write=write)


def _grantable(session: Session, principal: Principal, space: Space, actions: set[str]) -> None:
    if not actions.issubset(set(effective_actions(session, principal, space))):
        raise ForbiddenError("不能授予或修改超出自身授权范围的操作")


def _roles(session: Session, sid: str, ids: list[str]) -> list[SpaceRole]:
    rows = list(
        session.scalars(select(SpaceRole).where(SpaceRole.space_id == sid, SpaceRole.id.in_(ids)))
    )
    if {r.id for r in rows} != set(ids):
        raise InvalidRequestError("角色不存在或不属于此空间")
    return rows


def roles(session: Session, principal: Principal, sid: str) -> list[RoleOut]:
    _space(session, principal, sid)
    return [
        _role_out(row)
        for row in session.scalars(
            select(SpaceRole)
            .where(SpaceRole.space_id == sid)
            .order_by(SpaceRole.name, SpaceRole.id)
        )
    ]


def _role_out(row: SpaceRole) -> RoleOut:
    return RoleOut(
        id=row.id,
        name=row.name,
        description=row.description,
        actions=sorted(row.actions),
        revision=row.revision,
        system=row.system,
    )


def save_role(
    session: Session, principal: Principal, sid: str, body: RoleSave, rid: str | None = None
) -> RoleOut:
    space = _space(session, principal, sid, "roles.manage", write=True)
    old = session.get(SpaceRole, (sid, rid), populate_existing=True) if rid else None
    if rid and old is None:
        raise NotFoundError("角色不存在")
    if body.expected_revision != (old.revision if old else 0):
        raise ConflictError("角色已变更，请刷新后重试")
    if old is not None and old.system and body.name != old.name:
        raise InvalidRequestError("预置角色不能改名")
    _grantable(session, principal, space, set(body.actions) | set(old.actions if old else []))
    if session.scalar(
        select(SpaceRole).where(
            SpaceRole.space_id == sid, SpaceRole.name == body.name, SpaceRole.id != (rid or "")
        )
    ):
        raise ConflictError("当前空间已有同名角色")
    row = old or SpaceRole(space_id=sid, id=str(uuid4()), revision=0)
    if old is None:
        session.add(row)
    row.name, row.description, row.actions = body.name, body.description, body.actions
    row.revision += 1
    record(
        session,
        actor=principal,
        action="space.role.save",
        resource=row.id,
        detail={"tenant_id": principal.tenant_id, "space_id": sid, "actions": row.actions},
    )
    session.flush()
    return _role_out(row)


def delete_role(session: Session, principal: Principal, sid: str, rid: str) -> None:
    space = _space(session, principal, sid, "roles.manage", write=True)
    role = session.get(SpaceRole, (sid, rid), populate_existing=True)
    if role and role.system:
        raise InvalidRequestError("预置角色不能删除")
    if role:
        _grantable(session, principal, space, set(role.actions))
        session.delete(role)
        record(
            session,
            actor=principal,
            action="space.role.delete",
            resource=rid,
            detail={"tenant_id": principal.tenant_id, "space_id": sid},
        )


def set_member_roles(
    session: Session, principal: Principal, space: Space, uid: str, role_ids: list[str]
) -> None:
    rows = _roles(session, space.id, role_ids)
    existing = _roles(session, space.id, _role_ids(session, space.id, uid))
    _grantable(session, principal, space, {a for role in [*rows, *existing] for a in role.actions})
    session.execute(
        delete(SpaceMemberRole).where(
            SpaceMemberRole.space_id == space.id, SpaceMemberRole.user_id == uid
        )
    )
    session.add_all(
        SpaceMemberRole(space_id=space.id, user_id=uid, role_id=rid)
        for rid in sorted(set(role_ids))
    )
    session.flush()


def member_extra(session: Session, principal: Principal, space: Space, uid: str) -> dict[str, Any]:
    member = session.get(SpaceMember, (space.id, uid))
    person = replace(principal, actor_id=uid)
    return {
        "role_ids": _role_ids(session, space.id, uid),
        "group_ids": _group_ids(session, space.id, uid),
        "legacy_actions": sorted(member.actions) if member else [],
        "is_owner": uid == space.owner_id,
        "actions": effective_actions(session, person, space),
    }


def _group_out(session: Session, row: SpaceGroup) -> GroupOut:
    return GroupOut(
        id=row.id,
        name=row.name,
        description=row.description,
        revision=row.revision,
        directory_group=directory_sync.ref(session, row.directory_group_id),
        synced_member_ids=sorted(
            session.scalars(
                select(SpaceGroupMember.user_id).where(
                    SpaceGroupMember.space_id == row.space_id,
                    SpaceGroupMember.group_id == row.id,
                    SpaceGroupMember.source == "directory",
                )
            )
        ),
        role_ids=sorted(
            session.scalars(
                select(SpaceGroupRole.role_id).where(
                    SpaceGroupRole.space_id == row.space_id, SpaceGroupRole.group_id == row.id
                )
            )
        ),
        member_ids=sorted(
            session.scalars(
                select(SpaceGroupMember.user_id).where(
                    SpaceGroupMember.space_id == row.space_id, SpaceGroupMember.group_id == row.id
                )
            )
        ),
    )


def groups(session: Session, principal: Principal, sid: str) -> list[GroupOut]:
    _space(session, principal, sid)
    return [
        _group_out(session, g)
        for g in session.scalars(
            select(SpaceGroup)
            .where(SpaceGroup.space_id == sid)
            .order_by(SpaceGroup.name, SpaceGroup.id)
        )
    ]


def _check_subject_acl_changes(
    session: Session, principal: Principal, space: Space, grants: list[ResourceGrant]
) -> None:
    if acts_as_owner(principal, space) or not grants:
        return
    ctx = Evaluation.load(session, principal, space)
    ceilings: dict[tuple[str, str], dict[GrantScope, list[ResourceAction]]] = {}
    for grant in grants:
        kind = cast(ResourceKind, grant.kind)
        key = (kind, grant.resource_id)
        if key not in ceilings:
            row = require_resource(session, principal, kind, grant.resource_id, "manage")
            ceilings[key] = _grantable_scopes(ctx, kind, row)
        if not set(grant.actions).issubset(ceilings[key][cast(GrantScope, grant.apply_to)]):
            raise ForbiddenError("主体变更会改写超出自身作用范围的授权")


def save_group(
    session: Session, principal: Principal, sid: str, body: GroupSave, gid: str | None = None
) -> GroupOut:
    space = _space(session, principal, sid, "groups.manage", write=True)
    old = session.get(SpaceGroup, (sid, gid), populate_existing=True) if gid else None
    if gid and old is None:
        raise NotFoundError("用户组不存在")
    if body.expected_revision != (old.revision if old else 0):
        raise ConflictError("用户组已变更，请刷新后重试")
    members = set(session.scalars(select(SpaceMember.user_id).where(SpaceMember.space_id == sid)))
    if not set(body.member_ids).issubset(members):
        raise InvalidRequestError("用户组只能包含当前空间普通成员；所有者不通过用户组授予身份")
    previous = _group_out(session, old) if old else None
    link = body.directory_group_id or None
    relinked = link != (old.directory_group_id if old else None)
    if link and relinked:
        directory_sync.hooks().require_link(session, principal, link)
    role_rows = _roles(
        session, sid, sorted(set(body.role_ids) | set(previous.role_ids if previous else []))
    )
    _grantable(session, principal, space, {a for role in role_rows for a in role.actions})

    manual_before = set(previous.member_ids if previous else []) - set(
        previous.synced_member_ids if previous else []
    )
    if old and (set(body.member_ids) != manual_before or relinked):
        _check_subject_acl_changes(
            session,
            principal,
            space,
            list(
                session.scalars(
                    select(ResourceGrant).where(
                        ResourceGrant.space_id == sid,
                        ResourceGrant.subject_type == "group",
                        ResourceGrant.subject_id == gid,
                    )
                )
            ),
        )
    if session.scalar(
        select(SpaceGroup).where(
            SpaceGroup.space_id == sid, SpaceGroup.name == body.name, SpaceGroup.id != (gid or "")
        )
    ):
        raise ConflictError("当前空间已有同名用户组")
    row = old or SpaceGroup(space_id=sid, id=str(uuid4()), revision=0)
    if old is None:
        session.add(row)
    row.name, row.description = body.name, body.description
    row.directory_group_id = link
    row.revision += 1
    session.flush()
    session.execute(
        delete(SpaceGroupRole).where(
            SpaceGroupRole.space_id == sid, SpaceGroupRole.group_id == row.id
        )
    )

    replaced = delete(SpaceGroupMember).where(
        SpaceGroupMember.space_id == sid, SpaceGroupMember.group_id == row.id
    )
    if link and not relinked:
        replaced = replaced.where(
            or_(
                SpaceGroupMember.source != "directory",
                SpaceGroupMember.user_id.in_(body.member_ids),
            )
        )
    session.execute(replaced)
    session.add_all(
        SpaceGroupRole(space_id=sid, group_id=row.id, role_id=rid) for rid in body.role_ids
    )
    session.add_all(
        SpaceGroupMember(space_id=sid, group_id=row.id, user_id=uid) for uid in body.member_ids
    )
    session.flush()
    synced: dict[str, object] = {}
    if link or relinked:
        synced = directory_sync.hooks().group_saved(
            session, principal, sid, link if relinked else None
        )
    record(
        session,
        actor=principal,
        action="space.group.save",
        resource=row.id,
        detail={
            "tenant_id": principal.tenant_id,
            "space_id": sid,
            "role_ids": body.role_ids,
            "member_ids": body.member_ids,
            "directory_group_id": link,
            "synced": synced,
        },
    )
    session.flush()
    session.refresh(row)
    return _group_out(session, row)


def _revoke_subject_grants(session: Session, sid: str, subject_type: str, subject_id: str) -> None:

    subject = (
        ResourceGrant.space_id == sid,
        ResourceGrant.subject_type == subject_type,
        ResourceGrant.subject_id == subject_id,
    )
    affected = (
        select(ResourceGrant.resource_id)
        .where(
            *subject,
            ResourceGrant.kind == ResourcePolicy.kind,
            ResourceGrant.resource_id == ResourcePolicy.resource_id,
        )
        .exists()
    )
    session.execute(
        update(ResourcePolicy)
        .where(ResourcePolicy.space_id == sid, affected)
        .values(revision=ResourcePolicy.revision + 1)
    )
    session.execute(delete(ResourceGrant).where(*subject))


def delete_group(session: Session, principal: Principal, sid: str, gid: str) -> None:
    space = _space(session, principal, sid, "groups.manage", write=True)
    group = session.get(SpaceGroup, (sid, gid), populate_existing=True)
    if group:
        roles = _roles(session, sid, _group_out(session, group).role_ids)
        _grantable(session, principal, space, {a for r in roles for a in r.actions})
        _check_subject_acl_changes(
            session,
            principal,
            space,
            list(
                session.scalars(
                    select(ResourceGrant).where(
                        ResourceGrant.space_id == sid,
                        ResourceGrant.subject_type == "group",
                        ResourceGrant.subject_id == gid,
                    )
                )
            ),
        )
        _revoke_subject_grants(session, sid, "group", gid)
        session.delete(group)
        record(
            session,
            actor=principal,
            action="space.group.delete",
            resource=gid,
            detail={"tenant_id": principal.tenant_id, "space_id": sid},
        )


def revoke_member(session: Session, principal: Principal, space: Space, uid: str) -> None:
    target = replace(principal, actor_id=uid)
    _grantable(session, principal, space, set(effective_actions(session, target, space)))
    group_ids = _group_ids(session, space.id, uid)
    _check_subject_acl_changes(
        session,
        principal,
        space,
        list(
            session.scalars(
                select(ResourceGrant).where(
                    ResourceGrant.space_id == space.id,
                    or_(
                        (ResourceGrant.subject_type == "user") & (ResourceGrant.subject_id == uid),
                        (ResourceGrant.subject_type == "group")
                        & ResourceGrant.subject_id.in_(group_ids),
                    ),
                )
            )
        ),
    )
    _revoke_subject_grants(session, space.id, "user", uid)


def resource_space_id(row: Any, kind: str) -> str | None:
    return (
        row.owner_id
        if kind == "variable_group" and row.scope == "space"
        else getattr(row, "space_id", None)
    )


def _inherited_parent(
    kind: str, row: Any, folders: dict[str, LibraryEntry], asset_folders: set[str] | None = None
) -> str | None:
    parent = getattr(row, "parent_id", None)
    if kind in {"table", "workflow"}:
        parent = getattr(row, "folder_id", parent)
    elif kind == "model" and hasattr(row, "draft_folder_id"):
        parent = row.draft_folder_id
    elif kind in {"model", "collection"} and hasattr(row, "draft"):
        parent = (row.draft or {}).get("folder_id")

    if (
        kind in {"table", "model", "collection"}
        and parent not in folders
        and parent in (asset_folders or set())
    ):
        parent = None
    return parent


def _asset_folder_ids(session: Session, tenant: str) -> set[str]:
    return set(
        session.scalars(
            select(AssetDirectory.id).where(
                AssetDirectory.tenant_id == tenant, AssetDirectory.kind == "folder"
            )
        )
    )


def require_controlled_space(session: Session, space_id: str) -> Space:
    tenant_id = session.info.get("tenant_id", "default")
    space = session.get(Space, space_id, populate_existing=True)
    if space is None or space.tenant_id != tenant_id or space.archived:
        raise ForbiddenError("资源所属空间已归档或不可访问")
    return space


def require_controlled_inheritance(
    session: Session, space_id: str, kind: ResourceKind, resource_id: str
) -> None:

    tenant_id = session.info.get("tenant_id", "default")
    require_controlled_space(session, space_id)
    row = session.get(MODELS[kind], resource_id, populate_existing=True)
    if (
        row is None
        or getattr(row, "tenant_id", tenant_id) != tenant_id
        or getattr(row, "deleted_at", None) is not None
        or resource_space_id(row, kind) != space_id
    ):
        raise ForbiddenError("受控执行资源不存在或不可访问")
    folders = {
        folder.id: folder
        for folder in session.scalars(
            select(LibraryEntry)
            .options(defer(LibraryEntry.document))
            .where(
                LibraryEntry.space_id == space_id,
                LibraryEntry.kind == "folder",
            )
            .execution_options(populate_existing=True)
        )
    }
    asset_folders = _asset_folder_ids(session, tenant_id)
    visited: set[str] = set()
    while True:
        if getattr(row, "deleted_at", None) is not None:
            raise ForbiddenError("资源继承目录已回收，受控执行已取消")
        policy = session.get(ResourcePolicy, (space_id, kind, resource_id), populate_existing=True)
        if policy is not None and not policy.inherit:
            raise ForbiddenError("资源已停止继承，受控身份未获执行授权；请恢复继承后再运行")

        parent = _inherited_parent(kind, row, folders, asset_folders)
        if not parent:
            return
        if parent in visited or len(visited) >= 32 or parent not in folders:
            raise ForbiddenError("资源继承目录已失效，受控执行已取消")
        visited.add(parent)
        kind, resource_id, row = "folder", parent, folders[parent]


def _resource(
    session: Session,
    principal: Principal,
    kind: ResourceKind,
    rid: str,
    *,
    include_recycled: bool = False,
) -> Any:
    row = remembered(
        session,
        ("row", kind, rid, include_recycled),
        lambda: session.get(
            MODELS[kind],
            rid,
            populate_existing=True,
            execution_options={"include_recycled": include_recycled},
            options=[defer(SemanticModel.draft)] if MODELS[kind] is SemanticModel else None,
        ),
    )
    if (
        row is None
        or (getattr(row, "tenant_id", principal.tenant_id) != principal.tenant_id)
        or (getattr(row, "deleted_at", None) is not None and not include_recycled)
    ):
        raise NotFoundError("资源不存在或不可访问")
    if kind in {"folder", "report"} and (row.kind == "folder") != (kind == "folder"):
        raise NotFoundError("资源类型不匹配")
    sid = resource_space_id(row, kind)
    if sid:
        _space(session, principal, sid)
    elif (
        kind == "variable_group" and row.scope == "personal" and row.owner_id != principal.actor_id
    ):
        raise NotFoundError("资源不存在或不可访问")
    return row


REPORT_OWNERSHIP_SINCE = datetime(2026, 11, 15, tzinfo=timezone.utc)
OWNED_REPORT_ACTIONS = frozenset({"edit", "delete"})


GATED_DEFAULT_KINDS = frozenset({"collection", "table", "workflow"})

_ALSO_OPENS = {"table": frozenset({"rowpolicy.manage"})}


def opens_default_scope(kind: str, actions: Iterable[str]) -> bool:

    if kind not in GATED_DEFAULT_KINDS:
        return True
    prefix = f"{RESOURCE_MODULES[kind]}."
    extra = _ALSO_OPENS.get(kind, frozenset())
    return any(a.startswith(prefix) or a in extra for a in actions)


@dataclass
class Evaluation:
    session: Session
    principal: Principal
    space: Space
    operations: list[PermissionSource]
    group_ids: set[str]
    policies: dict[tuple[str, str], ResourcePolicy]
    grants: dict[tuple[str, str], list[ResourceGrant]]
    folders: dict[str, LibraryEntry]
    subject_names: dict[str, str]
    asset_folders: set[str] = field(default_factory=set)
    report_audiences: dict[str, str | None] = field(default_factory=dict)
    source_visibility: dict[str, bool] = field(default_factory=dict)
    source_switches: dict[str, set[str]] = field(default_factory=dict)
    counterparts: dict[tuple[str, str], dict[str, Any]] = field(default_factory=dict)

    def switched_off(self, kind: str, row: Any) -> set[str]:

        policy = self.policies.get((kind, row.id))
        own = set(policy.disabled_actions or []) if policy is not None else set()
        source = getattr(row, "source_file_id", None) if kind == "report" else None
        if not source:
            return own
        if source not in self.source_switches:
            origin = self.session.get(LibraryEntry, source)

            base = (
                production_counterpart(self.session, self.principal.tenant_id, "report", origin)
                if origin is not None
                else None
            )
            switches: set[str] = set()
            if base is env_counterparts.UNMAPPED:
                switches.add("share")
            for target in (origin, None if base is env_counterparts.UNMAPPED else base):
                if target is None:
                    continue
                src_policy = self.session.get(
                    ResourcePolicy, (target.space_id, "report", target.id)
                )
                if src_policy is not None:
                    switches |= set(src_policy.disabled_actions or [])
            self.source_switches[source] = switches
        upstream = self.source_switches[source]
        if "share" in upstream:
            return own | set(RESOURCE_ACTIONS[kind])
        return own | (upstream & {"copy", "export"})

    @classmethod
    def load(
        cls, session: Session, principal: Principal, space: Space, *, include_recycled: bool = False
    ) -> Evaluation:
        return remembered(
            session,
            ("evaluation", principal, space.id, include_recycled),
            lambda: cls._load(session, principal, space, include_recycled=include_recycled),
        )

    @classmethod
    def _load(
        cls, session: Session, principal: Principal, space: Space, *, include_recycled: bool
    ) -> Evaluation:
        grants: dict[tuple[str, str], list[ResourceGrant]] = {}
        for grant in session.scalars(
            select(ResourceGrant)
            .where(ResourceGrant.space_id == space.id)
            .execution_options(populate_existing=True)
        ):
            grants.setdefault((grant.kind, grant.resource_id), []).append(grant)
        return cls(
            session,
            principal,
            space,
            operation_sources(session, principal, space),
            set(_group_ids(session, space.id, principal.actor_id)),
            {
                (p.kind, p.resource_id): p
                for p in session.scalars(
                    select(ResourcePolicy)
                    .where(ResourcePolicy.space_id == space.id)
                    .execution_options(populate_existing=True)
                )
            },
            grants,
            {
                r.id: r
                for r in session.scalars(
                    select(LibraryEntry)
                    .options(defer(LibraryEntry.document))
                    .where(LibraryEntry.space_id == space.id, LibraryEntry.kind == "folder")
                    .execution_options(populate_existing=True, include_recycled=include_recycled)
                )
            },
            {
                **{
                    f"user:{user_id}": name
                    for user_id, name in session.execute(
                        select(SpacePerson.user_id, SpacePerson.display_name).where(
                            SpacePerson.tenant_id == principal.tenant_id
                        )
                    )
                },
                **{
                    f"group:{g.id}": g.name
                    for g in session.scalars(
                        select(SpaceGroup).where(SpaceGroup.space_id == space.id)
                    )
                },
            },
            asset_folders=_asset_folder_ids(session, principal.tenant_id),
            report_audiences=load_alias_audiences(session, principal.tenant_id, space.id),
        )

    def _operation(self, kind: str, action: str) -> list[PermissionSource]:
        cap = capability(kind, action)
        sources = [
            s
            for s in self.operations
            if cap in s.actions or (action == "manage" and "access.manage" in s.actions)
        ]

        member = not acts_as_owner(self.principal, self.space)
        if member and action in {"view", "use"} and kind != "connection":
            sources.append(
                PermissionSource(kind="legacy", id="membership", name="成员默认访问", actions=[cap])
            )
        if kind == "folder" and action in {"edit", "delete"}:
            sources.extend(s for s in self.operations if "folders.manage" in s.actions)
        if kind == "report" and action in {"delete", "copy"}:
            sources.extend(
                s for s in self.operations if s.kind == "legacy" and "reports.edit" in s.actions
            )
        if self.principal.is_admin and action != "manage":
            sources.append(
                PermissionSource(
                    kind="legacy", id="platform-admin", name="原有管理员操作能力", actions=[cap]
                )
            )
        return sources

    def owns_report(self, row: Any) -> bool:
        created = getattr(row, "created_at", None)
        return (
            getattr(row, "created_by", None) == self.principal.actor_id
            and created is not None
            and created >= REPORT_OWNERSHIP_SINCE
        )

    def manages_reports(self) -> bool:
        return (
            acts_as_owner(self.principal, self.space)
            or self.principal.is_admin
            or any(
                "reports.manage" in s.actions or "access.manage" in s.actions
                for s in self.operations
            )
        )

    def chain(self, kind: str, row: Any) -> tuple[list[tuple[str, Any]], bool] | None:

        nodes: list[tuple[str, Any]] = []
        visited: set[str] = set()
        while True:
            if kind == "folder":
                if row.id in visited or len(visited) >= 32:
                    return None
                visited.add(row.id)
            nodes.append((kind, row))
            policy = self.policies.get((kind, row.id))
            if policy is not None and not policy.inherit:
                return nodes, False
            parent = _inherited_parent(kind, row, self.folders, self.asset_folders)
            if not parent:
                return nodes, True
            if parent not in self.folders:
                return None
            kind, row = "folder", self.folders[parent]

    def _scope(
        self, kind: str, rid: str, row: Any, *, descendants: bool = False
    ) -> list[PermissionSource]:
        chain = self.chain(kind, row)
        if chain is None:
            return []
        nodes, root = chain
        sources: list[PermissionSource] = []
        for depth, (source_kind, source_row) in enumerate(nodes):
            inherited = depth > 0 or descendants
            for grant in self.grants.get((source_kind, source_row.id), []):
                if (inherited and grant.apply_to == "self") or (
                    not inherited and grant.apply_to == "descendants"
                ):
                    continue
                if not (
                    (grant.subject_type == "user" and grant.subject_id == self.principal.actor_id)
                    or (grant.subject_type == "group" and grant.subject_id in self.group_ids)
                ):
                    continue
                subject_name = self.subject_names.get(
                    f"{grant.subject_type}:{grant.subject_id}", grant.subject_id
                )
                sources.append(
                    PermissionSource(
                        kind="inherited"
                        if inherited
                        else "direct"
                        if grant.subject_type == "user"
                        else "group",
                        id=source_row.id if inherited else grant.subject_id,
                        name=source_row.name if inherited else subject_name,
                        actions=grant.actions,
                        effect=cast(Any, grant.effect),
                        via=subject_name if inherited else None,
                    )
                )
        if root and self.default_scope(kind):
            sources.append(
                PermissionSource(
                    kind="inherited",
                    id=self.space.id,
                    name=self.space.name,
                    actions=list(
                        FOLDER_DESCENDANT_ACTIONS if descendants else RESOURCE_ACTIONS[kind]
                    ),
                    via="空间默认范围",
                )
            )
        return sources

    def default_scope(self, kind: str) -> bool:

        return opens_default_scope(kind, (a for s in self.operations for a in s.actions))

    def inherited_grants(
        self, kind: str, row: Any, *, source_context: Evaluation | None = None
    ) -> list[InheritedResourceGrant]:
        chain = self.chain(kind, row)
        if chain is None:
            return []
        result: list[InheritedResourceGrant] = []
        for source_kind, source in chain[0][1:]:
            for grant in self.grants.get((source_kind, source.id), []):
                if grant.apply_to == "self":
                    continue
                result.append(
                    InheritedResourceGrant(
                        subject_type=cast(Any, grant.subject_type),
                        subject_id=grant.subject_id,
                        actions=cast(Any, grant.actions),
                        effect=cast(Any, grant.effect),
                        apply_to=cast(Any, grant.apply_to),
                        source_id=source.id,
                        source_name=source.name
                        if (source_context or self).source_visible(source.id)
                        else "",
                        subject_name=self.subject_names.get(
                            f"{grant.subject_type}:{grant.subject_id}", grant.subject_id
                        ),
                    )
                )
        return result

    def source_visible(self, rid: str) -> bool:
        if rid not in self.source_visibility:
            self.source_visibility[rid] = any(
                d.allowed and d.action in {"view", "manage"}
                for d in self.explain("folder", self.folders[rid], mask_sources=False)
            )
        return self.source_visibility[rid]

    def explain(
        self,
        kind: ResourceKind,
        row: Any,
        *,
        source_context: Evaluation | None = None,
        mask_sources: bool = True,
    ) -> list[PermissionExplanation]:
        result = self._explain(kind, row)
        environment = getattr(row, "environment_id", None)
        if environment is not None and kind in env_counterparts.MODELS:
            result = self._with_production(kind, row, environment, result)
        return _private_source_names(source_context or self, result) if mask_sources else result

    def _with_production(
        self, kind: ResourceKind, row: Any, environment: str, result: list[PermissionExplanation]
    ) -> list[PermissionExplanation]:

        key = (kind, environment)
        if key not in self.counterparts:
            self.counterparts[key] = _counterparts(
                self.session, kind, environment, self.space.id, self.principal.tenant_id
            )
        base = self.counterparts[key][row.id]
        if base is None:
            return result
        if base is env_counterparts.UNMAPPED:
            return [
                d.model_copy(
                    update={
                        "allowed": False,
                        "resource_allowed": False,
                        "reason": "这个环境里的这一项和生产对不上，暂时不能使用"
                        "；请重新部署这个环境",
                        "reason_key": "resource_missing",
                    }
                )
                for d in result
            ]
        production = {d.action: d for d in self._explain(kind, base)}
        out = []
        for d in result:
            other = production.get(d.action)
            if d.allowed and (other is None or not other.allowed):
                d = d.model_copy(
                    update={
                        "allowed": False,
                        "resource_allowed": False,
                        "reason": "生产环境里对应的这一项不允许："
                        + ((other.reason if other else None) or ""),
                        "reason_key": (other.reason_key if other else None) or "resource_missing",
                    }
                )
            out.append(d)
        return out

    def _explain(self, kind: ResourceKind, row: Any) -> list[PermissionExplanation]:
        scope = self._scope(kind, row.id, row)
        source_file_id = getattr(row, "source_file_id", None) if kind == "report" else None
        audience_restricted = source_file_id is not None and not alias_audience_matches(
            source_file_id,
            self.report_audiences,
            self.principal.actor_id,
            self.space.kind,
            self.space.owner_id,
        )
        switched_off = self.switched_off(kind, row)
        result = []
        for action in RESOURCE_ACTIONS[kind]:
            operations = self._operation(kind, action)
            if kind == "report" and action == "delete" and not operations and self.owns_report(row):
                operations = self._operation(kind, "edit")
            resource_sources = [s for s in scope if action in s.actions]
            denied = any(s.effect == "deny" for s in resource_sources)
            if action == "manage" and acts_as_owner(self.principal, self.space):
                resource_sources.append(
                    PermissionSource(
                        kind="owner",
                        id=self.space.owner_id,
                        name="所有者治理恢复",
                        actions=["manage"],
                    )
                )
                denied = False
            op_allowed = bool(operations)
            shared_restricted = (
                kind == "report"
                and action == "export"
                and bool(getattr(row, "source_file_id", None))
            )
            scope_allowed = (
                any(s.effect == "allow" for s in resource_sources)
                and not denied
                and not shared_restricted
                and not audience_restricted
            )
            platform_allowed = (
                action not in PLATFORM_ACTIONS.get(kind, set()) or self.principal.is_admin
            )

            not_owner = (
                kind == "report"
                and action in OWNED_REPORT_ACTIONS
                and not getattr(row, "source_file_id", None)
                and not self.owns_report(row)
                and not self.manages_reports()
                and not any(
                    s.effect == "allow" and s.via != "空间默认范围" for s in resource_sources
                )
            )

            element_disabled = action in switched_off
            allowed = (
                op_allowed
                and scope_allowed
                and platform_allowed
                and not element_disabled
                and not not_owner
            )
            reason = (
                None
                if allowed
                else (
                    f"这个元素关闭了「{ACTION_NAMES.get(action, action)}」"
                    "：对所有人生效，有管理授权的人可以在它的设置里打开"
                    if element_disabled
                    else "存在适用的显式拒绝规则"
                    if denied
                    else "来源分享仅授权指定接收人；本地权限不能扩大接收范围"
                    if audience_restricted
                    else "来源分享未授予导出权限；共享引用不能由接收空间扩权"
                    if shared_restricted
                    else "此操作仍需平台管理员；资源授权不开放任意SQL、网络或密钥维护"
                    if not platform_allowed
                    else missing_capability(capability(kind, action))
                    if not op_allowed
                    else "这份报表不是你创建的，只能查看；可以另存一份副本再改，"
                    "或请它的负责人、报表管理员在「访问权限」里把你加上"
                    if not_owner
                    else f"这一项没有把「{capability_label(capability(kind, action))}」授权给你"
                    "（已停止继承或没有直接授权）：请空间所有者在它的「访问权限」里加上你"
                )
            )
            result.append(
                PermissionExplanation(
                    action=action,
                    allowed=allowed,
                    operation_allowed=op_allowed,
                    resource_allowed=scope_allowed,
                    platform_allowed=platform_allowed,
                    sources=[*operations, *resource_sources],
                    reason=reason,
                    reason_key=(
                        None
                        if allowed
                        else "element_disabled"
                        if element_disabled
                        else "explicit_deny"
                        if denied
                        else "shared_restriction"
                        if shared_restricted or audience_restricted
                        else "platform_required"
                        if not platform_allowed
                        else "operation_missing"
                        if not op_allowed
                        else "resource_missing"
                    ),
                )
            )
        return result


def _counterparts(
    session: Session, kind: str, environment: str, space_id: str, tenant: str
) -> dict[str, Any]:

    return remembered(
        session,
        ("env-counterparts", kind, environment, space_id, tenant),
        lambda: env_counterparts.counterparts(session, kind, environment, space_id, tenant),
    )


def production_counterpart(session: Session, tenant: str, kind: str, row: Any) -> Any:

    environment = getattr(row, "environment_id", None)
    space_id = getattr(row, "space_id", None)
    if environment is None or not space_id or kind not in env_counterparts.MODELS:
        return None
    return _counterparts(session, kind, environment, space_id, tenant)[row.id]


def explain_resource(
    session: Session,
    principal: Principal,
    kind: ResourceKind,
    rid: str,
    *,
    include_recycled: bool = False,
) -> list[PermissionExplanation]:

    return remembered(
        session,
        ("explain", principal, kind, rid, include_recycled),
        lambda: _explain_resource(session, principal, kind, rid, include_recycled=include_recycled),
    )


def _explain_resource(
    session: Session,
    principal: Principal,
    kind: ResourceKind,
    rid: str,
    *,
    include_recycled: bool,
) -> list[PermissionExplanation]:
    row = _resource(session, principal, kind, rid, include_recycled=include_recycled)
    sid = resource_space_id(row, kind)
    if not sid:
        private_variable = (
            kind == "variable_group"
            and row.scope == "personal"
            and row.owner_id == principal.actor_id
        )
        decisions = []
        for action in RESOURCE_ACTIONS[kind]:
            platform_allowed = (
                principal.is_admin
                or private_variable
                or (
                    kind == "model"
                    and action in {"view", "use", "export"}
                    and not is_signup(session, principal)
                )
                or (
                    kind == "table"
                    and action in {"view", "use", "preview", "export"}
                    and can_see_data_tables(session, principal)
                )
                or (
                    kind == "connection"
                    and action in {"view", "use", "preview"}
                    and can_query_raw(session, principal)
                )
            )
            allowed = platform_allowed
            decisions.append(
                PermissionExplanation(
                    action=action,
                    allowed=allowed,
                    operation_allowed=platform_allowed,
                    resource_allowed=True,
                    platform_allowed=platform_allowed,
                    sources=[
                        PermissionSource(
                            kind="legacy",
                            id="platform",
                            name="平台级资源既有入口",
                            actions=[action],
                        )
                    ],
                    reason=None if allowed else "平台级资源仍需平台管理员",
                    reason_key=None if allowed else "platform_required",
                )
            )
        return decisions
    space = _space(session, principal, sid)
    return Evaluation.load(session, principal, space, include_recycled=include_recycled).explain(
        kind, row
    )


def require_resource(
    session: Session,
    principal: Principal,
    kind: ResourceKind,
    resource_id: str,
    action: ResourceAction,
    *,
    write: bool = False,
    include_recycled: bool = False,
) -> Any:

    if kind not in RESOURCE_ACTIONS or action not in RESOURCE_ACTIONS[kind]:
        raise ForbiddenError("此资源不支持该操作")
    row = _resource(session, principal, kind, resource_id, include_recycled=include_recycled)
    sid = resource_space_id(row, kind)
    if sid:
        _space(session, principal, sid, write=write)
    decisions = explain_resource(
        session, principal, kind, resource_id, include_recycled=include_recycled
    )
    decision = next(d for d in decisions if d.action == action)
    if not decision.allowed:
        raise ForbiddenError(decision.reason or "没有此资源的对应操作权限")
    return row


def has_resource(
    session: Session,
    principal: Principal,
    kind: ResourceKind,
    rid: str,
    action: ResourceAction = "view",
    *,
    include_recycled: bool = False,
) -> bool:
    try:
        require_resource(session, principal, kind, rid, action, include_recycled=include_recycled)
    except AppError:
        return False
    return True


def _target(
    session: Session,
    principal: Principal,
    space: Space,
    uid: str | None,
    *,
    resource_manager: bool = False,
) -> Principal:
    if uid is None or uid == principal.actor_id:
        return principal
    if not resource_manager and not set(effective_actions(session, principal, space)).intersection(
        {"space.manage", "members.manage", "groups.manage", "roles.manage", "access.manage"}
    ):
        raise ForbiddenError("没有读取此空间成员授权解释的权限")
    if uid != space.owner_id and session.get(SpaceMember, (space.id, uid)) is None:
        raise NotFoundError("成员不存在")
    account = session.get(AppUser, uid)
    role = account.role if account and account.tenant_id == principal.tenant_id else "viewer"
    return replace(principal, actor_id=uid, role=role, scopes=())


def _grantable_scopes(
    ctx: Evaluation, kind: ResourceKind, row: Any
) -> dict[GrantScope, list[ResourceAction]]:
    if ctx.principal.actor_id == ctx.space.owner_id:
        return {
            "self": list(RESOURCE_ACTIONS[kind]),
            "self_and_descendants": list(
                FOLDER_DESCENDANT_ACTIONS if kind == "folder" else RESOURCE_ACTIONS[kind]
            ),
            "descendants": list(FOLDER_DESCENDANT_ACTIONS if kind == "folder" else []),
        }
    own = {d.action for d in ctx.explain(kind, row) if d.allowed}
    if kind != "folder":
        return {"self": sorted(own), "self_and_descendants": sorted(own), "descendants": []}

    scope = ctx._scope(kind, row.id, row, descendants=True)
    candidates: set[ResourceAction] = {
        action
        for action in FOLDER_DESCENDANT_ACTIONS
        if any(s.effect == "allow" and action in s.actions for s in scope)
        and not any(s.effect == "deny" and action in s.actions for s in scope)
        and all(
            ctx._operation(child_kind, action)
            and (action not in PLATFORM_ACTIONS.get(child_kind, set()) or ctx.principal.is_admin)
            for child_kind in FOLDER_RESOURCE_KINDS
            if action in RESOURCE_ACTIONS[child_kind]
        )
    }
    for child_kind, child in _resource_rows(ctx.session, ctx.principal, ctx.space.id):
        if child_kind not in FOLDER_RESOURCE_KINDS:
            continue
        chain = ctx.chain(child_kind, child)
        if chain is None or not any(k == "folder" and r.id == row.id for k, r in chain[0][1:]):
            continue
        for decision in ctx.explain(child_kind, child):
            if not decision.allowed:
                candidates.discard(decision.action)
    both = {a for a in candidates if a not in RESOURCE_ACTIONS["folder"] or a in own}
    return {
        "self": sorted(own),
        "self_and_descendants": sorted(both),
        "descendants": sorted(candidates),
    }


def _private_source_names(
    ctx: Evaluation, explanation: list[PermissionExplanation]
) -> list[PermissionExplanation]:

    sources = {
        s.id
        for d in explanation
        for s in d.sources
        if s.kind == "inherited" and s.id in ctx.folders
    }
    hidden = {rid for rid in sources if not ctx.source_visible(rid)}
    return [
        d.model_copy(
            update={
                "sources": [
                    s.model_copy(update={"name": ""})
                    if s.kind == "inherited" and s.id in hidden
                    else s
                    for s in d.sources
                ]
            }
        )
        for d in explanation
    ]


def _grant_subjects(ctx: Evaluation) -> list[GrantSubject]:
    member_ids = set(
        ctx.session.scalars(select(SpaceMember.user_id).where(SpaceMember.space_id == ctx.space.id))
    ) | {ctx.space.owner_id}
    people = {
        p.user_id: p.display_name
        for p in ctx.session.scalars(
            select(SpacePerson).where(
                SpacePerson.tenant_id == ctx.principal.tenant_id,
                SpacePerson.user_id.in_(member_ids),
            )
        )
    }
    subjects = [
        GrantSubject(subject_type="user", subject_id=uid, name=people.get(uid, uid))
        for uid in member_ids
    ]
    subjects.extend(
        GrantSubject(subject_type="group", subject_id=g.id, name=g.name)
        for g in ctx.session.scalars(select(SpaceGroup).where(SpaceGroup.space_id == ctx.space.id))
    )
    return sorted(
        subjects, key=lambda item: (item.subject_type != "user", item.name, item.subject_id)
    )


def resource_access(
    session: Session,
    principal: Principal,
    sid: str,
    kind: ResourceKind,
    rid: str,
    uid: str | None = None,
) -> ResourceAccess:
    space = _space(session, principal, sid)
    shared = next(
        (
            item
            for item in _shared_resources(session, principal, sid)
            if item.kind == kind and item.id == rid
        ),
        None,
    )
    if shared:
        target = _target(session, principal, space, uid)
        target_item = next(
            (
                item
                for item in _shared_resources(session, target, sid)
                if item.kind == kind and item.id == rid
            ),
            None,
        )
        if target_item is None:
            raise NotFoundError("共享报表不属于此成员的接收范围")
        explanation = _shared_explanation(target_item)
        return ResourceAccess(
            kind=kind,
            resource_id=rid,
            space_id=sid,
            inherit=True,
            revision=0,
            grants=[],
            allowed_actions=target_item.permissions,
            platform_required_actions=[],
            explanation=explanation,
        )
    row = _resource(session, principal, kind, rid)
    if resource_space_id(row, kind) != sid:
        raise NotFoundError("资源不属于此空间；共享引用按来源授权管理")

    manager = has_resource(session, principal, kind, rid, "manage")
    if not manager and uid not in {None, principal.actor_id}:
        raise ForbiddenError("没有管理此资源授权的权限")
    target = _target(session, principal, space, uid, resource_manager=manager)
    ctx = Evaluation.load(session, target, space)
    caller_ctx = (
        ctx if target.actor_id == principal.actor_id else Evaluation.load(session, principal, space)
    )
    explanation = ctx.explain(kind, row, source_context=caller_ctx)
    if not manager and not any(d.allowed for d in explanation):
        raise NotFoundError("资源不存在或不可访问")
    policy = ctx.policies.get((kind, rid))
    grants = (
        [
            GrantOut(
                subject_type=cast(Any, g.subject_type),
                subject_id=g.subject_id,
                actions=cast(Any, g.actions),
                effect=cast(Any, g.effect),
                apply_to=cast(Any, g.apply_to),
            )
            for g in ctx.grants.get((kind, rid), [])
        ]
        if manager
        else []
    )
    grantable = _grantable_scopes(caller_ctx, kind, row) if manager else {}
    return ResourceAccess(
        kind=kind,
        resource_id=rid,
        space_id=sid,
        inherit=policy.inherit if policy else True,
        revision=policy.revision if policy else 0,
        grants=grants,
        inherited_grants=ctx.inherited_grants(kind, row, source_context=caller_ctx)
        if manager
        else [],
        grantable_actions=sorted({a for actions in grantable.values() for a in actions}),
        grantable_actions_by_scope=grantable,
        grant_subjects=_grant_subjects(caller_ctx) if manager else [],
        allowed_actions=[d.action for d in explanation if d.allowed],
        platform_required_actions=[
            a for a in RESOURCE_ACTIONS[kind] if a in PLATFORM_ACTIONS.get(kind, set())
        ],
        explanation=explanation,
        switchable_actions=switchable_actions(kind),
        disabled_actions=[
            a
            for a in switchable_actions(kind)
            if policy is not None and a in (policy.disabled_actions or [])
        ],
    )


def save_switches(
    session: Session,
    principal: Principal,
    sid: str,
    kind: ResourceKind,
    rid: str,
    body: ResourceSwitchesSave,
) -> ResourceAccess:

    _space(session, principal, sid, write=True)
    row = require_resource(session, principal, kind, rid, "manage", write=True)
    if resource_space_id(row, kind) != sid:
        raise NotFoundError("不能修改共享引用来源的设置")
    allowed = switchable_actions(kind)
    if not set(body.disabled_actions).issubset(allowed):
        raise InvalidRequestError("这类元素不能开关这些操作")
    policy = session.get(ResourcePolicy, (sid, kind, rid), populate_existing=True)
    if body.expected_revision != (policy.revision if policy else 0):
        raise ConflictError("设置已被别人改过，请刷新后重试")
    before = sorted(policy.disabled_actions or []) if policy is not None else []
    if policy is None:
        policy = ResourcePolicy(space_id=sid, kind=kind, resource_id=rid, revision=0)
        session.add(policy)
    after = [a for a in allowed if a in body.disabled_actions]
    policy.disabled_actions = [str(a) for a in after]
    policy.revision += 1
    session.flush()
    record(
        session,
        actor=principal,
        action="space.resource.switches.save",
        resource=rid,
        detail={
            "tenant_id": principal.tenant_id,
            "space_id": sid,
            "kind": kind,
            "before": before,
            "after": after,
        },
    )
    session.flush()
    return resource_access(session, principal, sid, kind, rid)


def _local_resource(
    session: Session, principal: Principal, sid: str, kind: ResourceKind, rid: str
) -> tuple[Space, Any]:
    space = _space(session, principal, sid)
    row = _resource(session, principal, kind, rid)
    if resource_space_id(row, kind) != sid:
        raise NotFoundError("资源不属于此空间；共享引用按来源授权管理")
    return space, row


def check_resource_export(
    session: Session, principal: Principal, sid: str, kind: ResourceKind, rid: str
) -> None:
    _local_resource(session, principal, sid, kind, rid)
    require_resource(session, principal, kind, rid, "export")


def resource_people(
    session: Session, principal: Principal, sid: str, kind: ResourceKind, rid: str
) -> ResourcePeopleAccess:
    space, row = _local_resource(session, principal, sid, kind, rid)
    caller = Evaluation.load(session, principal, space)
    if not any(d.action == "manage" and d.allowed for d in caller.explain(kind, row)):
        raise ForbiddenError("没有管理此资源授权的权限")
    explained = people_access(session, caller, [(kind, row)])
    items = [
        ResourcePersonAccess(
            user_id=uid,
            display_name=caller.subject_names.get(f"user:{uid}", uid),
            is_owner=uid == space.owner_id,
            allowed_actions=[d.action for d in explanation[(kind, row.id)] if d.allowed],
            explanation=explanation[(kind, row.id)],
        )
        for uid, explanation in explained.items()
    ]
    policy = caller.policies.get((kind, rid))
    return ResourcePeopleAccess(
        kind=kind,
        resource_id=rid,
        space_id=sid,
        revision=policy.revision if policy else 0,
        items=items,
        total=len(items),
    )


def people_access(
    session: Session, caller: Evaluation, resources: list[tuple[ResourceKind, Any]]
) -> dict[str, dict[tuple[str, str], list[PermissionExplanation]]]:

    space, principal = caller.space, caller.principal
    sid = space.id

    members = {
        member.user_id: member
        for member in session.scalars(
            select(SpaceMember)
            .where(SpaceMember.space_id == sid)
            .execution_options(populate_existing=True)
        )
    }
    user_ids = sorted(set(members) | {space.owner_id})
    accounts = {
        account.id: account
        for account in session.scalars(
            select(AppUser)
            .where(AppUser.tenant_id == principal.tenant_id, AppUser.id.in_(user_ids))
            .execution_options(populate_existing=True)
        )
    }
    roles = {
        role.id: role
        for role in session.scalars(select(SpaceRole).where(SpaceRole.space_id == sid))
    }
    groups = {
        group.id: group
        for group in session.scalars(select(SpaceGroup).where(SpaceGroup.space_id == sid))
    }
    role_ids: dict[str, list[str]] = {}
    group_ids: dict[str, set[str]] = {}
    for assignment in session.scalars(
        select(SpaceMemberRole).where(SpaceMemberRole.space_id == sid)
    ):
        role_ids.setdefault(assignment.user_id, []).append(assignment.role_id)
    for membership in session.scalars(
        select(SpaceGroupMember).where(SpaceGroupMember.space_id == sid)
    ):
        group_ids.setdefault(membership.user_id, set()).add(membership.group_id)
    group_roles = list(
        session.scalars(select(SpaceGroupRole).where(SpaceGroupRole.space_id == sid))
    )
    targets = [
        principal
        if uid == principal.actor_id
        else replace(
            principal,
            actor_id=uid,
            role=accounts[uid].role if uid in accounts else "viewer",
            scopes=(),
        )
        for uid in user_ids
    ]
    out: dict[str, dict[tuple[str, str], list[PermissionExplanation]]] = {}
    for target in targets:
        uid, gids = target.actor_id, group_ids.get(target.actor_id, set())
        context = replace(
            caller,
            principal=target,
            operations=_operation_sources(
                target,
                space,
                members.get(uid),
                roles,
                sorted(role_ids.get(uid, [])),
                {gid: groups[gid] for gid in gids if gid in groups},
                group_roles,
            ),
            group_ids=gids,
            source_visibility={},
        )
        out[uid] = {(k, r.id): context.explain(k, r, source_context=caller) for k, r in resources}
    return out


def _validate_access(
    session: Session,
    principal: Principal,
    space: Space,
    kind: ResourceKind,
    rid: str,
    body: ResourceAccessSave,
    row: Any,
    ctx: Evaluation,
) -> ResourcePolicy | None:

    sid = space.id
    policy = session.get(ResourcePolicy, (sid, kind, rid), populate_existing=True)
    if body.expected_revision != (policy.revision if policy else 0):
        raise ConflictError("资源授权已变更，请刷新后重试")
    existing = list(
        session.scalars(
            select(ResourceGrant).where(
                ResourceGrant.space_id == sid,
                ResourceGrant.kind == kind,
                ResourceGrant.resource_id == rid,
            )
        )
    )
    for grant in body.grants:
        applicable = (
            FOLDER_DESCENDANT_ACTIONS
            if kind == "folder" and grant.apply_to != "self"
            else RESOURCE_ACTIONS[kind]
        )
        if not set(grant.actions).issubset(applicable) or (
            kind != "folder" and grant.apply_to == "descendants"
        ):
            raise InvalidRequestError("授权动作不适用于此资源类型")
        if grant.subject_type == "group":
            if session.get(SpaceGroup, (sid, grant.subject_id)) is None:
                raise InvalidRequestError("用户组不存在或不属于此空间")
        elif (
            grant.subject_id != space.owner_id
            and session.get(SpaceMember, (sid, grant.subject_id)) is None
        ):
            raise InvalidRequestError("只能向本空间成员授予资源范围")
    allowed = _grantable_scopes(ctx, kind, row)

    old_rules: dict[tuple[str, str, str, str], set[str]] = {
        (g.subject_type, g.subject_id, g.effect, g.apply_to): set(g.actions) for g in existing
    }
    new_rules: dict[tuple[str, str, str, str], set[str]] = {
        (g.subject_type, g.subject_id, g.effect, g.apply_to): set(g.actions) for g in body.grants
    }
    for key in old_rules.keys() | new_rules.keys():
        if old_rules.get(key) == new_rules.get(key):
            continue
        touched = old_rules.get(key, set()) | new_rules.get(key, set())
        if not touched.issubset(allowed[cast(GrantScope, key[3])]):
            raise ForbiddenError("不能授予或修改超出自身作用范围的动作")
    if (
        body.inherit != (policy.inherit if policy else True)
        and principal.actor_id != space.owner_id
    ):
        affected = FOLDER_DESCENDANT_ACTIONS if kind == "folder" else RESOURCE_ACTIONS[kind]
        if not set(affected).issubset(allowed["self_and_descendants"]):
            raise ForbiddenError("改变继承会改写超出自身作用范围的权限，请由所有者处理")
    return policy


def _persist_access(
    session: Session,
    principal: Principal,
    sid: str,
    kind: ResourceKind,
    rid: str,
    body: ResourceAccessSave,
    policy: ResourcePolicy | None,
) -> None:
    if policy is None:
        policy = ResourcePolicy(space_id=sid, kind=kind, resource_id=rid, revision=0)
        session.add(policy)
    policy.inherit = body.inherit
    policy.revision += 1
    session.flush()
    session.execute(
        delete(ResourceGrant).where(
            ResourceGrant.space_id == sid,
            ResourceGrant.kind == kind,
            ResourceGrant.resource_id == rid,
        )
    )
    session.add_all(
        ResourceGrant(
            space_id=sid,
            kind=kind,
            resource_id=rid,
            subject_type=g.subject_type,
            subject_id=g.subject_id,
            actions=g.actions,
            effect=g.effect,
            apply_to=g.apply_to,
        )
        for g in body.grants
    )
    record(
        session,
        actor=principal,
        action="space.resource.access.save",
        resource=rid,
        detail={
            "tenant_id": principal.tenant_id,
            "space_id": sid,
            "kind": kind,
            "inherit": body.inherit,
            "grants": [g.model_dump() for g in body.grants],
        },
    )
    session.flush()


def save_access(
    session: Session,
    principal: Principal,
    sid: str,
    kind: ResourceKind,
    rid: str,
    body: ResourceAccessSave,
) -> ResourceAccess:
    space = _space(session, principal, sid, write=True)
    row = require_resource(session, principal, kind, rid, "manage", write=True)
    if resource_space_id(row, kind) != sid:
        raise NotFoundError("不能修改共享引用来源的授权")
    ctx = Evaluation.load(session, principal, space)
    policy = _validate_access(session, principal, space, kind, rid, body, row, ctx)
    _persist_access(session, principal, sid, kind, rid, body, policy)
    return resource_access(session, principal, sid, kind, rid)


@dataclass(frozen=True)
class CatalogRow:
    id: str
    name: str
    parent_id: str | None = None
    source_file_id: str | None = None


def _resource_rows(
    session: Session, principal: Principal, sid: str
) -> list[tuple[ResourceKind, Any]]:
    result: list[tuple[ResourceKind, Any]] = []
    for kind, model in MODELS.items():
        name = (
            model.name
            if hasattr(model, "name")
            else func.coalesce(model.draft["name"].astext, model.id)
        )
        parent = (
            model.parent_id
            if kind in {"folder", "report"}
            else (
                model.folder_id
                if kind in {"table", "workflow"}
                else model.draft["folder_id"].astext
                if kind in {"model", "collection"}
                else None
            )
        )
        query = select(model.id, name, parent) if parent is not None else select(model.id, name)
        if kind == "report":
            query = query.add_columns(LibraryEntry.source_file_id)
        if kind in {"folder", "report"}:
            query = query.where(LibraryEntry.space_id == sid)
            query = query.where(
                LibraryEntry.kind == "folder" if kind == "folder" else LibraryEntry.kind != "folder"
            )
        elif kind == "variable_group":
            query = query.where(
                VariableGroup.tenant_id == principal.tenant_id,
                VariableGroup.scope == "space",
                VariableGroup.owner_id == sid,
            )
        else:
            query = query.where(model.tenant_id == principal.tenant_id, model.space_id == sid)
        if hasattr(model, "deleted_at"):
            query = query.where(model.deleted_at.is_(None))
        result.extend(
            (
                cast(ResourceKind, kind),
                CatalogRow(
                    row[0],
                    row[1],
                    row[2] if parent is not None else None,
                    row[3] if kind == "report" else None,
                ),
            )
            for row in session.execute(query)
        )
    return result


def _summary(
    ctx: Evaluation, kind: ResourceKind, row: Any, explanation: list[PermissionExplanation]
) -> ResourceSummary:
    policy = ctx.policies.get((kind, row.id))
    name = row.name if hasattr(row, "name") else (row.draft or {}).get("name", row.id)
    parent = _inherited_parent(kind, row, ctx.folders, ctx.asset_folders)
    if parent not in ctx.folders:
        parent = None
    return ResourceSummary(
        kind=kind,
        id=row.id,
        name=name,
        space_id=ctx.space.id,
        parent_kind="folder" if parent else None,
        parent_id=parent,
        inherit=policy.inherit if policy else True,
        permissions=[d.action for d in explanation if d.allowed],
        platform_required_actions=[
            a for a in RESOURCE_ACTIONS[kind] if a in PLATFORM_ACTIONS.get(kind, set())
        ],
    )


def _shared_resources(session: Session, principal: Principal, sid: str) -> list[ResourceSummary]:

    space = _space(session, principal, sid)
    actions = set(effective_actions(session, principal, space))
    result = []
    for _grant, credential in session.execute(
        select(CredentialGrant, FlowCredential)
        .join(FlowCredential, FlowCredential.id == CredentialGrant.credential_id)
        .where(CredentialGrant.space_id == sid, FlowCredential.tenant_id == principal.tenant_id)
    ):
        if credential.space_id != sid:
            result.append(
                ResourceSummary(
                    kind="credential",
                    id=credential.id,
                    name=credential.name,
                    space_id=sid,
                    permissions=["view", "use"],
                    platform_required_actions=[],
                    shared=True,
                    source_space_id=credential.space_id,
                )
            )
    for registration, source in session.execute(
        select(SpaceConnection, DataConnection)
        .outerjoin(SpaceConnectionGrant, SpaceConnectionGrant.registration_id == SpaceConnection.id)
        .join(DataConnection, DataConnection.id == SpaceConnection.connection_id)
        .where(
            or_(SpaceConnectionGrant.target_space_id == sid, SpaceConnection.space_id == sid),
            DataConnection.tenant_id == principal.tenant_id,
            DataConnection.enabled.is_(True),
            DataConnection.deleted_at.is_(None),
        )
    ):
        if source.space_id == sid:
            continue
        result.append(
            ResourceSummary(
                kind="connection",
                id=source.id,
                name=source.name,
                space_id=sid,
                permissions=["view", "use"]
                if "connections.use" in actions and principal.tenant_id == "default"
                else ["view"],
                platform_required_actions=[],
                shared=True,
                source_space_id=registration.space_id,
            )
        )
    for grant, report in session.execute(
        select(ReportShareGrant, LibraryEntry)
        .join(LibraryEntry, LibraryEntry.id == ReportShareGrant.file_id)
        .join(Space, Space.id == LibraryEntry.space_id)
        .where(
            ReportShareGrant.target_space_id == sid,
            audience_clause(principal.actor_id),
            Space.tenant_id == principal.tenant_id,
            LibraryEntry.deleted_at.is_(None),
            LibraryEntry.source_file_id.is_(None),
            LibraryEntry.kind != "folder",
            LibraryEntry.published_version.is_not(None),
        )
    ):
        result.append(
            ResourceSummary(
                kind="report",
                id=report.id,
                name=report.name,
                space_id=sid,
                permissions=["view", "copy"]
                if grant.allow_copy and ("reports.copy" in actions or "reports.edit" in actions)
                else ["view"],
                platform_required_actions=[],
                shared=True,
                source_space_id=report.space_id,
            )
        )
    return result


def _shared_explanation(item: ResourceSummary) -> list[PermissionExplanation]:
    limits = {
        "connection": "来源批准的表清单与预览开关仍生效；不开放任意SQL或连接配置",
        "credential": "仅供受控执行引用；出站目标限制仍生效，不开放密钥明文或转授权",
        "report": "仅使用源发布版本；复制取决于源批准，不能向第三方转授权",
    }
    return [
        PermissionExplanation(
            action=action,
            allowed=action in item.permissions,
            operation_allowed=action in item.permissions,
            resource_allowed=action in item.permissions,
            platform_allowed=True,
            sources=[
                PermissionSource(
                    kind="shared",
                    id=item.source_space_id or "platform",
                    name="来源空间的受控引用授权",
                    actions=item.permissions,
                )
            ],
            reason=limits.get(item.kind)
            if action in item.permissions
            else "共享引用未授予此操作；须由来源管理",
            reason_key="shared_restriction",
        )
        for action in RESOURCE_ACTIONS[item.kind]
    ]


def resource_catalog(session: Session, principal: Principal, sid: str) -> ResourceCatalog:
    space = _space(session, principal, sid)
    ctx = Evaluation.load(session, principal, space)
    items = []
    for kind, row in _resource_rows(session, principal, sid):
        explanation = ctx.explain(kind, row)
        if any(d.allowed and d.action in {"view", "manage"} for d in explanation):
            items.append(_summary(ctx, kind, row, explanation))
    items.extend(_shared_resources(session, principal, sid))
    items.sort(key=lambda i: (i.kind, i.name, i.id))
    counts = {kind: sum(i.kind == kind for i in items) for kind in RESOURCE_ACTIONS}
    return ResourceCatalog(items=items, counts=counts)


def member_access(session: Session, principal: Principal, sid: str, uid: str) -> MemberAccess:
    space = _space(session, principal, sid)
    target = _target(session, principal, space, uid)
    person = session.get(SpacePerson, (principal.tenant_id, uid))
    ctx = Evaluation.load(session, target, space)
    caller_ctx = (
        ctx if target.actor_id == principal.actor_id else Evaluation.load(session, principal, space)
    )
    rows = _resource_rows(session, principal, sid)
    caller_decisions = {(kind, row.id): caller_ctx.explain(kind, row) for kind, row in rows}
    visible_folders = {
        row.id
        for kind, row in rows
        if kind == "folder"
        and any(
            d.allowed and d.action in {"view", "manage"} for d in caller_decisions[(kind, row.id)]
        )
    }
    resources = []
    for kind, row in rows:
        decisions = caller_decisions[(kind, row.id)]
        if not any(d.allowed and d.action in {"view", "manage"} for d in decisions):
            continue
        explanation = ctx.explain(kind, row, source_context=caller_ctx)
        summary = _summary(ctx, kind, row, explanation)

        if summary.parent_id not in visible_folders:
            summary.parent_kind, summary.parent_id = None, None
        manager = any(d.action == "manage" and d.allowed for d in decisions)
        policy = caller_ctx.policies.get((kind, row.id))
        resources.append(
            MemberResourceAccess(
                **summary.model_dump(),
                explanation=explanation,
                revision=policy.revision if policy else 0,
                direct_grants=[
                    _grant_out(g)
                    for g in caller_ctx.grants.get((kind, row.id), [])
                    if g.subject_type == "user" and g.subject_id == uid
                ]
                if manager
                else [],
                grantable_actions_by_scope=_grantable_scopes(caller_ctx, kind, row)
                if manager and not space.archived
                else {},
                can_manage=manager and not space.archived,
            )
        )
    caller_shared = {(item.kind, item.id) for item in _shared_resources(session, principal, sid)}
    resources.extend(
        MemberResourceAccess(**item.model_dump(), explanation=_shared_explanation(item))
        for item in _shared_resources(session, target, sid)
        if (item.kind, item.id) in caller_shared
    )
    return MemberAccess(
        user_id=uid,
        display_name=person.display_name if person else uid,
        actions=effective_actions(session, target, space),
        role_ids=_role_ids(session, sid, uid),
        group_ids=_group_ids(session, sid, uid),
        resources=resources,
    )


def _grant_out(grant: ResourceGrant) -> GrantOut:
    return GrantOut(
        subject_type=cast(Any, grant.subject_type),
        subject_id=grant.subject_id,
        actions=cast(Any, grant.actions),
        effect=cast(Any, grant.effect),
        apply_to=cast(Any, grant.apply_to),
    )


def _patch_member_grants(
    grants: list[ResourceGrant],
    uid: str,
    item: MemberResourceAccessPatch,
) -> list[GrantOut]:

    scope = item.apply_to if item.kind == "folder" else "self"

    def applies(grant: GrantOut) -> bool:
        return (
            grant.subject_type == "user"
            and grant.subject_id == uid
            and (
                grant.apply_to == scope
                if item.kind == "folder"
                else grant.apply_to in {"self", "self_and_descendants"}
            )
        )

    result = [_grant_out(grant) for grant in grants]
    for action, state in item.patch.items():
        if state == "keep":
            continue
        next_rules = []
        for grant in result:
            if not applies(grant) or (state != "remove" and grant.effect == state):
                next_rules.append(grant)
                continue
            remaining = [right for right in grant.actions if right != action]
            if remaining:
                next_rules.append(grant.model_copy(update={"actions": remaining}))
        result = next_rules
        if state == "remove" or any(
            applies(grant) and grant.effect == state and action in grant.actions for grant in result
        ):
            continue
        existing = next(
            (
                grant
                for grant in result
                if grant.subject_type == "user"
                and grant.subject_id == uid
                and grant.effect == state
                and grant.apply_to == scope
            ),
            None,
        )
        if existing:
            existing.actions = sorted([*existing.actions, action])
        else:
            result.append(
                GrantOut(
                    subject_type="user",
                    subject_id=uid,
                    actions=[action],
                    effect=cast(Any, state),
                    apply_to=scope,
                )
            )
    if len(result) > 500:
        raise InvalidRequestError("每个资源最多配置500条直接授权规则")
    return result


def save_member_access_batch(
    session: Session,
    principal: Principal,
    sid: str,
    uid: str,
    body: MemberAccessBatchSave,
) -> MemberAccess:

    space = _space(session, principal, sid, write=True)
    _target(session, principal, space, uid)
    if uid == space.owner_id:
        raise ForbiddenError("成员权限树只读展示空间所有者的权限")
    ctx = Evaluation.load(session, principal, space)
    pending = []
    for item in body.items:
        kind, rid = item.kind, item.resource_id
        row = _resource(session, principal, kind, rid)
        if resource_space_id(row, kind) != sid:
            raise NotFoundError("不能修改共享引用来源或其他空间的授权")
        if not any(d.allowed and d.action == "manage" for d in ctx.explain(kind, row)):
            raise ForbiddenError("没有管理此资源授权的权限")
        applicable = (
            FOLDER_DESCENDANT_ACTIONS
            if kind == "folder" and item.apply_to != "self"
            else RESOURCE_ACTIONS[kind]
        )
        if not set(item.patch).issubset(applicable) or (
            kind != "folder" and item.apply_to == "descendants"
        ):
            raise InvalidRequestError("授权动作或作用范围不适用于此资源类型")
        allowed = _grantable_scopes(ctx, kind, row)
        changes = {action for action, state in item.patch.items() if state != "keep"}
        target_scope = item.apply_to if kind == "folder" else "self"
        if not changes.issubset(allowed[target_scope]):
            raise ForbiddenError("不能修改超出自身作用范围的动作")
        current = ctx.policies.get((kind, rid))
        saved = ResourceAccessSave(
            expected_revision=item.expected_revision,
            inherit=current.inherit if current else True,
            grants=_patch_member_grants(ctx.grants.get((kind, rid), []), uid, item),
        )
        policy = _validate_access(session, principal, space, kind, rid, saved, row, ctx)
        pending.append((kind, rid, saved, policy))
    for kind, rid, saved, policy in pending:
        _persist_access(session, principal, sid, kind, rid, saved, policy)
    return member_access(session, principal, sid, uid)


def permission_catalog(session: Session, principal: Principal, sid: str) -> PermissionCatalog:
    _space(session, principal, sid)
    by_module = {module: cast(ResourceKind, kind) for kind, module in RESOURCE_MODULES.items()}
    rows = []

    for cap in sorted(CAPABILITIES - {"connections.share"}):
        module, action = cap.split(".")
        kind = by_module.get(module)
        platform = action in PLATFORM_ACTIONS.get(kind or "", set()) or (
            action == "create" and kind == "variable_group"
        )
        rows.append(
            PermissionCapability(
                id=cap,
                label=f"{MODULE_NAMES.get(module, module)} · {ACTION_NAMES.get(action, action)}",
                module=module,
                resource_kind=kind,
                action=action,
                platform_required=platform,
                description="需平台管理员，并受现有安全执行/凭证限制；授予角色不会放开该门槛"
                if platform
                else "语义查询结果导出；模型包导出/导入与原始预览另需平台管理员"
                if kind == "model" and action == "export"
                else "操作能力与资源范围分别判断；数据范围始终生效",
            )
        )
    return PermissionCatalog(capabilities=rows, resource_actions=RESOURCE_ACTIONS)


def space_counts(session: Session, principal: Principal, space: Space) -> tuple[int, int]:
    members = (
        session.scalar(
            select(func.count())
            .select_from(SpaceMember)
            .where(SpaceMember.space_id == space.id, SpaceMember.user_id != space.owner_id)
        )
        or 0
    )
    return members + 1, len(resource_catalog(session, principal, space.id).items)


def cleanup_resource_access(
    session: Session, tenant_id: str, kind: ResourceKind, resource_id: str
) -> None:

    session.execute(
        delete(ResourcePolicy).where(
            ResourcePolicy.kind == kind,
            ResourcePolicy.resource_id == resource_id,
            ResourcePolicy.space_id.in_(select(Space.id).where(Space.tenant_id == tenant_id)),
        )
    )


def holders(session: Session, principal: Principal, space: Space, action: str) -> list[str]:

    members = {
        m.user_id: m
        for m in session.scalars(select(SpaceMember).where(SpaceMember.space_id == space.id))
    }
    user_ids = sorted(set(members) | {space.owner_id})
    accounts = {
        a.id: a
        for a in session.scalars(
            select(AppUser).where(
                AppUser.tenant_id == principal.tenant_id, AppUser.id.in_(user_ids)
            )
        )
    }
    roles = {
        r.id: r for r in session.scalars(select(SpaceRole).where(SpaceRole.space_id == space.id))
    }
    groups = {
        g.id: g for g in session.scalars(select(SpaceGroup).where(SpaceGroup.space_id == space.id))
    }
    role_ids: dict[str, list[str]] = {}
    group_ids: dict[str, set[str]] = {}
    for row in session.scalars(select(SpaceMemberRole).where(SpaceMemberRole.space_id == space.id)):
        role_ids.setdefault(row.user_id, []).append(row.role_id)
    for membership in session.scalars(
        select(SpaceGroupMember).where(SpaceGroupMember.space_id == space.id)
    ):
        group_ids.setdefault(membership.user_id, set()).add(membership.group_id)
    group_roles = list(
        session.scalars(select(SpaceGroupRole).where(SpaceGroupRole.space_id == space.id))
    )
    found = []
    for uid in user_ids:
        account = accounts.get(uid)
        if account is not None and not account.enabled:
            continue
        target = replace(
            principal, actor_id=uid, role=account.role if account else "viewer", scopes=()
        )
        sources = _operation_sources(
            target,
            space,
            members.get(uid),
            roles,
            sorted(role_ids.get(uid, [])),
            {g: groups[g] for g in group_ids.get(uid, set()) if g in groups},
            group_roles,
        )
        if any(action in s.actions for s in sources):
            found.append((account.display_name if account else None) or uid)
    return sorted(found)
