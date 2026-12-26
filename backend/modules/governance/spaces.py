from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import Any
from uuid import NAMESPACE_URL, uuid4, uuid5

from sqlalchemy import func, or_, select, text, true
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from contracts.authorization import CAPABILITIES, missing_capability
from contracts.errors import ConflictError, ForbiddenError, InvalidRequestError, NotFoundError
from contracts.space import (
    PersonHit as PersonOut,
)
from contracts.space import (
    SpaceCreate,
    SpaceMemberOut,
    SpaceMembersAdd,
    SpaceMembersAdded,
    SpaceMemberUpdate,
    SpacePatch,
    SpaceSummary,
    SpaceTransfer,
)
from db.models import AppUser
from db.space_models import Space, SpaceMember, SpacePerson
from modules.demo import en as demo_en
from modules.governance import directory_sync, preset_roles, space_codes
from modules.governance import people as directory_people
from modules.governance.audit import record
from modules.governance.tokens import Principal
from modules.governance.users import require_enabled

OWNER_ACTIONS = ("space.manage", *sorted(CAPABILITIES))


def require_user(principal: Principal) -> None:
    if principal.actor_type != "user":
        raise ForbiddenError("空间管理仅向登录用户开放")
    if not principal.actor_id or len(principal.actor_id) > 64 or len(principal.tenant_id) > 64:
        raise ForbiddenError("用户或租户身份无效")


def can_create_team(principal: Principal) -> bool:
    require_user(principal)
    return principal.is_admin or "spaces.create" in principal.scopes


def remember_person(session: Session, tenant_id: str, user_id: str, display_name: str) -> None:

    values = {
        "tenant_id": tenant_id,
        "user_id": user_id,
        "display_name": (display_name or user_id)[:200],
    }
    session.execute(
        insert(SpacePerson)
        .values(**values)
        .on_conflict_do_update(
            index_elements=[SpacePerson.tenant_id, SpacePerson.user_id],
            set_={"display_name": values["display_name"]},
        )
    )


def ensure_personal(session: Session, principal: Principal) -> None:

    require_user(principal)
    remember_person(session, principal.tenant_id, principal.actor_id, principal.display_name or "")
    identifier = str(
        uuid5(NAMESPACE_URL, json.dumps(["workspace", principal.tenant_id, principal.actor_id]))
    )
    if _personal_exists(session, principal):
        return
    user = session.get(AppUser, principal.actor_id)
    login = user.code if user is not None and user.tenant_id == principal.tenant_id else ""
    for attempt in range(3):
        code = space_codes.for_personal(session, principal.tenant_id, login, principal.actor_id)
        try:
            with session.begin_nested():
                created = session.execute(
                    insert(Space)
                    .values(
                        id=identifier,
                        tenant_id=principal.tenant_id,
                        name="个人空间",
                        code=code,
                        kind="personal",
                        owner_id=principal.actor_id,
                    )
                    .on_conflict_do_nothing(
                        index_elements=[Space.tenant_id, Space.owner_id],
                        index_where=text("kind = 'personal'"),
                    )
                    .returning(Space.id)
                ).scalar_one_or_none()
        except IntegrityError:
            if _personal_exists(session, principal):
                return
            if attempt == 2:
                raise
            continue
        if created is not None:
            preset_roles.seed(session, identifier)
        return


def _personal_exists(session: Session, principal: Principal) -> bool:
    return bool(
        session.scalar(
            select(Space.id).where(
                Space.tenant_id == principal.tenant_id,
                Space.owner_id == principal.actor_id,
                Space.kind == "personal",
            )
        )
    )


def permissions(session: Session, principal: Principal, space: Space) -> list[str]:
    from modules.governance.authorization import effective_actions

    return effective_actions(session, principal, space)


def _reach(
    session: Session, principal: Principal, space_id: str, *, lock: bool
) -> tuple[Space | None, bool]:

    from modules.governance.authorization import acts_as_owner

    query = select(Space).where(Space.id == space_id, Space.tenant_id == principal.tenant_id)
    if lock:
        query = query.with_for_update()
    space = session.scalar(query.execution_options(populate_existing=True))
    if space is None or acts_as_owner(principal, space):
        return space, space is not None
    member = session.get(SpaceMember, (space.id, principal.actor_id), populate_existing=True)
    return space, member is not None


def require_space(
    session: Session,
    principal: Principal,
    space_id: str,
    action: str | None = None,
    *,
    write: bool = False,
    lock: bool = False,
) -> Space:
    from modules.governance.authorization import remembered

    require_user(principal)
    if write or lock:
        space, reachable = _reach(session, principal, space_id, lock=True)
    else:
        space, reachable = remembered(
            session,
            ("space", principal, space_id),
            lambda: _reach(session, principal, space_id, lock=False),
        )
    if space is None or not reachable:
        raise NotFoundError("空间不存在或不可访问")
    allowed = permissions(session, principal, space)
    if action and action not in allowed:
        raise ForbiddenError(missing_capability(action))
    if write and space.archived:
        raise ConflictError("空间已归档，请先恢复空间")
    return space


def summary(space: Space, actions: list[str], *, owner_name: str = "") -> SpaceSummary:
    return SpaceSummary(
        id=space.id,
        tenant_id=space.tenant_id,
        name=space.name,
        code=space.code,
        kind=space.kind,
        owner_id=space.owner_id,
        owner_name=owner_name or space.owner_id,
        archived=space.archived,
        revision=space.revision,
        permissions=actions,
        demo=space.demo,
        localizations=(
            demo_en.text(name=space.name)
            if space.demo or (space.kind == "personal" and space.name == "个人空间")
            else {}
        ),
    )


def _reachable(principal: Principal) -> Any:

    if principal.actor_type == "user" and principal.is_admin:
        return true()
    return or_(Space.owner_id == principal.actor_id, SpaceMember.user_id.is_not(None))


def list_spaces(
    session: Session, principal: Principal, *, counts: bool = False
) -> list[SpaceSummary]:
    ensure_personal(session, principal)
    rows = session.execute(
        select(Space, SpaceMember.actions)
        .outerjoin(
            SpaceMember,
            (SpaceMember.space_id == Space.id) & (SpaceMember.user_id == principal.actor_id),
        )
        .where(Space.tenant_id == principal.tenant_id, _reachable(principal))
        .order_by(Space.kind, Space.name, Space.id)
    ).all()
    from modules.governance.authorization import space_counts

    owner_names = {
        person.user_id: person.display_name
        for person in session.scalars(
            select(SpacePerson).where(
                SpacePerson.tenant_id == principal.tenant_id,
                SpacePerson.user_id.in_({space.owner_id for space, _ in rows}),
            )
        )
    }
    result = []
    for space, member_actions in rows:
        item = summary(
            space,
            permissions(session, principal, space),
            owner_name=owner_names.get(space.owner_id, ""),
        )
        item.via_admin = space.owner_id != principal.actor_id and member_actions is None
        if counts:
            item.member_count, item.resource_count = space_counts(session, principal, space)
        result.append(item)
    return result


def reachable_ids(session: Session, principal: Principal) -> set[str]:

    return set(
        session.scalars(
            select(Space.id)
            .outerjoin(
                SpaceMember,
                (SpaceMember.space_id == Space.id) & (SpaceMember.user_id == principal.actor_id),
            )
            .where(Space.tenant_id == principal.tenant_id, _reachable(principal))
        )
    )


def create_space(session: Session, principal: Principal, body: SpaceCreate) -> SpaceSummary:
    if not can_create_team(principal):
        raise ForbiddenError("没有创建团队空间的权限")
    ensure_personal(session, principal)
    identifier = str(body.request_id or uuid4())
    if (made := _made_before(session, principal, identifier, body)) is not None:
        return made
    space = Space(
        id=identifier,
        tenant_id=principal.tenant_id,
        name=body.name,
        kind="team",
        owner_id=principal.actor_id,
    )
    if (made := _add_with_code(session, principal, space, body)) is not None:
        return made
    preset_roles.seed(session, space.id)
    record(
        session,
        actor=principal,
        action="space.create",
        resource=space.id,
        detail={"tenant_id": principal.tenant_id, "kind": "team"},
    )
    return summary(space, sorted(OWNER_ACTIONS))


def _made_before(
    session: Session, principal: Principal, identifier: str, body: SpaceCreate
) -> SpaceSummary | None:

    space = session.get(Space, identifier) if body.request_id else None
    if space is None:
        return None
    if (space.tenant_id, space.owner_id, space.name, space.kind) != (
        principal.tenant_id,
        principal.actor_id,
        body.name,
        body.kind,
    ):
        raise ConflictError("这次新建的编号已经用过了，请重新新建一次")
    return summary(space, sorted(OWNER_ACTIONS))


def _code_taken(code: str) -> ConflictError:
    return ConflictError(f"空间编码 {code} 已被使用")


def _add_with_code(
    session: Session, principal: Principal, space: Space, body: SpaceCreate
) -> SpaceSummary | None:

    for attempt in range(3):
        if body.code is not None:
            if space_codes.taken(session, space.tenant_id, body.code):
                if (made := _made_before(session, principal, space.id, body)) is not None:
                    return made
                raise _code_taken(body.code)
            space.code = body.code
        else:
            space.code = space_codes.for_team(session, space.tenant_id, space.name)
        try:
            with session.begin_nested():
                session.add(space)
                session.flush()
            return None
        except IntegrityError:
            if (made := _made_before(session, principal, space.id, body)) is not None:
                return made
            if body.code is not None:
                raise _code_taken(body.code) from None
            if attempt == 2:
                raise
    raise AssertionError("unreachable")


def patch_space(
    session: Session,
    principal: Principal,
    space_id: str,
    body: SpacePatch,
) -> SpaceSummary:

    space = require_space(session, principal, space_id, "space.manage", lock=True)
    if space.revision != body.expected_revision:
        raise ConflictError("空间已被其他操作更新，请刷新后重试")
    if body.code is not None and body.code != space.code:
        raise ConflictError("空间编码建好后不能修改，要换说法改名称")
    if body.name is not None:
        space.name = body.name
    if body.archived is not None:
        if space.kind == "personal":
            raise InvalidRequestError("个人空间不支持归档")
        space.archived = body.archived
    space.revision += 1
    space.updated_at = datetime.now(timezone.utc)
    record(
        session,
        actor=principal,
        action="space.update",
        resource=space.id,
        detail={
            "tenant_id": principal.tenant_id,
            "revision": space.revision,
            "archived": space.archived,
            "code": space.code,
        },
    )
    session.flush()
    return summary(space, sorted(OWNER_ACTIONS))


def people(
    session: Session, principal: Principal, space_id: str, q: str = "", limit: int = 50
) -> list[PersonOut]:

    require_space(session, principal, space_id, "members.manage")
    among = directory_people.visible_to(session, principal.actor_id)
    return directory_people.search(session, principal.tenant_id, q, limit=limit, among=among)


ROSTER_ACTIONS = frozenset(
    {"members.manage", "groups.manage", "roles.manage", "access.manage", "space.manage"}
)


def require_roster(session: Session, principal: Principal, space_id: str) -> Space:

    space = require_space(session, principal, space_id)
    if not ROSTER_ACTIONS.intersection(permissions(session, principal, space)):
        raise ForbiddenError("没有读取此空间成员名册的权限")
    return space


def members(session: Session, principal: Principal, space_id: str) -> list[SpaceMemberOut]:
    space = require_roster(session, principal, space_id)
    from modules.governance.authorization import member_extra

    rows = session.execute(
        select(SpaceMember, SpacePerson.display_name)
        .join(
            SpacePerson,
            (SpacePerson.tenant_id == principal.tenant_id)
            & (SpacePerson.user_id == SpaceMember.user_id),
        )
        .where(SpaceMember.space_id == space.id, SpaceMember.user_id != space.owner_id)
        .order_by(SpaceMember.user_id)
    ).all()
    owner = session.get(SpacePerson, (principal.tenant_id, space.owner_id))
    known = directory_people.describe(
        session, principal.tenant_id, [space.owner_id, *(row.user_id for row, _ in rows)]
    )

    def detail(user_id: str) -> dict[str, Any]:
        person = known.get(user_id)
        return person.model_dump(include={"code", "email", "sources", "enabled"}) if person else {}

    return [
        SpaceMemberOut(
            user_id=space.owner_id,
            display_name=owner.display_name if owner else space.owner_id,
            **detail(space.owner_id),
            **member_extra(session, principal, space, space.owner_id),
        )
    ] + [
        SpaceMemberOut(
            user_id=row.user_id,
            display_name=name,
            **detail(row.user_id),
            **member_extra(session, principal, space, row.user_id),
        )
        for row, name in rows
    ]


def save_member(
    session: Session,
    principal: Principal,
    space_id: str,
    user_id: str,
    body: SpaceMemberUpdate,
) -> SpaceMemberOut:
    space = require_space(session, principal, space_id, "members.manage", write=True)
    if user_id == space.owner_id:
        raise ConflictError("不能通过成员编辑修改所有者权限")
    person = session.get(SpacePerson, (principal.tenant_id, user_id))
    if person is None:
        account = session.scalar(
            select(AppUser).where(AppUser.tenant_id == principal.tenant_id, AppUser.id == user_id)
        )
        if account is not None:
            remember_person(
                session, principal.tenant_id, account.id, account.display_name or account.code
            )
            person = session.get(SpacePerson, (principal.tenant_id, user_id))
    if person is None:
        raise InvalidRequestError("用户尚未在本租户访问空间，请先登录后访问空间页面")
    old = session.get(SpaceMember, (space_id, user_id))

    allowed = set(permissions(session, principal, space))
    if not (set(body.actions) | set(old.actions if old else [])).issubset(allowed):
        raise ForbiddenError("不能更改超出自身授权范围的成员权限")
    if old is None:
        old = SpaceMember(space_id=space_id, user_id=user_id)
        session.add(old)
    old.actions = list(body.actions)
    session.flush()
    from modules.governance.authorization import member_extra, set_member_roles

    if body.role_ids is not None:
        set_member_roles(session, principal, space, user_id, body.role_ids)
    record(
        session,
        actor=principal,
        action="space.member.save",
        resource=space_id,
        detail={
            "tenant_id": principal.tenant_id,
            "user_id": user_id,
            "actions": body.actions,
            "role_ids": body.role_ids,
        },
    )
    session.flush()
    return SpaceMemberOut(
        user_id=user_id,
        display_name=person.display_name,
        **member_extra(session, principal, space, user_id),
    )


def add_members(
    session: Session, principal: Principal, space_id: str, body: SpaceMembersAdd
) -> SpaceMembersAdded:

    space = require_space(session, principal, space_id, "members.manage", write=True)
    wanted = list(dict.fromkeys(p for p in body.people if p))
    resolved: dict[str, str] = {}
    not_found: list[str] = []
    ambiguous: list[str] = []
    for raw in wanted:
        matches = _match_people(session, principal.tenant_id, raw)
        if len(matches) == 1:
            resolved.setdefault(matches[0], raw)
        elif matches:
            ambiguous.append(raw)
        else:
            not_found.append(raw)
    without_account = 0
    if body.directory_groups:
        from_groups, without_account = directory_sync.hooks().people_in(
            session, principal.tenant_id, body.directory_groups
        )
        for uid in from_groups:
            resolved.setdefault(uid, uid)
    provisioned: list[str] = []
    if body.directory_people:
        for pick in body.directory_people:
            uid, code = directory_sync.hooks().provision(session, principal, space_id, pick)
            resolved.setdefault(uid, uid)
            if code:
                provisioned.append(code)
    existing = [
        uid
        for uid in resolved
        if uid == space.owner_id or session.get(SpaceMember, (space_id, uid)) is not None
    ]
    update = SpaceMemberUpdate(actions=body.actions, role_ids=body.role_ids)
    added = [
        save_member(session, principal, space_id, uid, update)
        for uid in resolved
        if uid not in existing
    ]
    return SpaceMembersAdded(
        added=added,
        existing=existing,
        not_found=not_found,
        ambiguous=ambiguous,
        without_account=without_account,
        provisioned=provisioned,
    )


def _match_people(session: Session, tenant_id: str, raw: str) -> list[str]:

    if session.get(SpacePerson, (tenant_id, raw)) is not None:
        return [raw]
    lowered = raw.lower()
    rows = session.scalars(
        select(AppUser.id).where(
            AppUser.tenant_id == tenant_id,
            (AppUser.id == raw)
            | (func.lower(AppUser.code) == lowered)
            | (func.lower(AppUser.email) == lowered),
        )
    ).all()
    return sorted(set(rows))


def delete_member(session: Session, principal: Principal, space_id: str, user_id: str) -> None:
    space = require_space(session, principal, space_id, "members.manage", write=True)
    if user_id == space.owner_id:
        raise ConflictError("不能删除空间所有者，须使用归属移交流程")
    member = session.get(SpaceMember, (space_id, user_id))
    if member is not None:
        from modules.governance.authorization import revoke_member

        revoke_member(session, principal, space, user_id)
        if not set(member.actions).issubset(permissions(session, principal, space)):
            raise ForbiddenError("不能删除超出自身授权范围的成员")
        session.delete(member)
        record(
            session,
            actor=principal,
            action="space.member.delete",
            resource=space_id,
            detail={"tenant_id": principal.tenant_id, "user_id": user_id},
        )


def transfer_space(
    session: Session, principal: Principal, space_id: str, body: SpaceTransfer
) -> SpaceSummary:

    require_user(principal)
    space = session.scalar(
        select(Space)
        .where(Space.id == space_id, Space.tenant_id == principal.tenant_id)
        .with_for_update()
    )
    if space is None:
        raise NotFoundError("空间不存在或不可访问")
    recovery = space.owner_id != principal.actor_id
    if recovery and not (principal.is_admin and "spaces.transfer" in principal.scopes):
        raise ForbiddenError("仅所有者或获专门移交权限的租户管理员可移交")
    if space.kind != "team":
        raise InvalidRequestError("个人空间不能通过团队移交接口接管")
    if space.revision != body.expected_revision:
        raise ConflictError("空间已被其他操作更新，请刷新后重试")
    member = session.get(SpaceMember, (space.id, body.new_owner_id))
    person = session.get(SpacePerson, (principal.tenant_id, body.new_owner_id))
    if body.new_owner_id == space.owner_id or person is None:
        raise InvalidRequestError("新所有者必须是本租户已登记的其他用户")
    if member is None and not recovery:
        raise InvalidRequestError("普通移交的新所有者必须是本空间成员")
    require_enabled(session, body.new_owner_id)
    previous = space.owner_id
    old_member = session.get(SpaceMember, (space.id, previous))
    if old_member is None:
        old_member = SpaceMember(space_id=space.id, user_id=previous)
        session.add(old_member)
    old_member.actions = []
    if member is not None:
        session.delete(member)
    space.owner_id = body.new_owner_id
    space.revision += 1
    space.updated_at = datetime.now(timezone.utc)
    record(
        session,
        actor=principal,
        action="space.transfer",
        resource=space.id,
        detail={
            "tenant_id": principal.tenant_id,
            "previous_owner_id": previous,
            "new_owner_id": space.owner_id,
            "reason": body.reason,
            "recovery": recovery,
            "revision": space.revision,
        },
    )
    session.flush()
    return summary(space, permissions(session, principal, space))
