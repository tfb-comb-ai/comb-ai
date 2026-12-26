from __future__ import annotations

from collections.abc import Iterable

from sqlalchemy import select
from sqlalchemy.orm import Session

from contracts.errors import NotFoundError
from contracts.space import (
    NamedRef,
    PersonKeyValue,
    SpacePersonData,
    SpacePersonProfile,
)
from db.authorization_models import SpaceGroup, SpaceGroupMember, SpaceMemberRole, SpaceRole
from db.models import AppUser
from db.row_policy_models import DataAccessGroup, RowPolicy
from db.space_models import SpaceMember
from modules.governance import access_groups, directory_sync, identity_keys, spaces
from modules.governance.tokens import Principal


def _refs(rows: Iterable[tuple[str, str]]) -> list[NamedRef]:
    return [NamedRef(id=i, name=n) for i, n in sorted(rows, key=lambda r: (r[1], r[0]))]


def _keys(session: Session, user: AppUser) -> list[PersonKeyValue]:
    return [
        PersonKeyValue(key="code", name="登录码", value=user.code or None),
        PersonKeyValue(key="email", name="邮箱", value=user.email or None),
        *(
            PersonKeyValue(key=k.key_id, name=k.name, value=k.value)
            for k in identity_keys.user_keys(session, user)
        ),
    ]


def _data(
    session: Session, tenant: str, space_id: str, user: AppUser, *, member: bool
) -> SpacePersonData:
    mine = access_groups.user_groups(session, space_id, user.id)
    groups = session.scalars(
        select(DataAccessGroup).where(
            DataAccessGroup.tenant_id == tenant, DataAccessGroup.space_id == space_id
        )
    )
    rules = session.scalars(
        select(RowPolicy).where(RowPolicy.tenant_id == tenant, RowPolicy.space_id == space_id)
    )
    return SpacePersonData(
        access_groups=_refs(
            (g.id, g.name) for g in groups if access_groups.contains(g.members, user.id, mine)
        ),
        unrestricted_rules=_refs(
            (r.id, r.name)
            for r in rules
            if access_groups.contains(r.unrestricted_members or [], user.id, mine)
        ),
        keys=_keys(session, user) if member else [],
    )


def build(
    session: Session, principal: Principal, space_id: str, user_id: str
) -> SpacePersonProfile:
    space = spaces.require_roster(session, principal, space_id)
    user = session.get(AppUser, user_id)
    if user is None or user.tenant_id != principal.tenant_id:
        raise NotFoundError("账号不存在")
    owner = user_id == space.owner_id
    member = owner or session.get(SpaceMember, (space.id, user_id)) is not None
    roles = (
        session.execute(
            select(SpaceRole.id, SpaceRole.name)
            .join(
                SpaceMemberRole,
                (SpaceMemberRole.space_id == SpaceRole.space_id)
                & (SpaceMemberRole.role_id == SpaceRole.id),
            )
            .where(SpaceMemberRole.space_id == space.id, SpaceMemberRole.user_id == user_id)
        )
        .tuples()
        .all()
    )
    groups = (
        session.execute(
            select(SpaceGroup.id, SpaceGroup.name)
            .join(
                SpaceGroupMember,
                (SpaceGroupMember.space_id == SpaceGroup.space_id)
                & (SpaceGroupMember.group_id == SpaceGroup.id),
            )
            .where(SpaceGroupMember.space_id == space.id, SpaceGroupMember.user_id == user_id)
        )
        .tuples()
        .all()
    )
    can_manage_data = "rowpolicy.manage" in spaces.permissions(session, principal, space)
    return SpacePersonProfile(
        member=member,
        owner=owner,
        email=(user.email or "") if member else "",
        roles=_refs(roles),
        groups=_refs(groups),
        sso_groups=directory_sync.names_of_user(session, user) if member else [],
        data=(
            _data(session, principal.tenant_id, space.id, user, member=member)
            if can_manage_data
            else None
        ),
    )
