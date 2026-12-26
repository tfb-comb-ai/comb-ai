from __future__ import annotations

from collections.abc import Iterable
from typing import NoReturn

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from contracts.authorization import SsoGroupRef
from contracts.errors import LicenseRequiredError
from contracts.space import DirectoryPick
from db.authorization_models import DirectoryGroup, DirectoryGroupMember
from db.models import AppUser, OidcProvider
from modules.governance.tokens import Principal


def _unavailable() -> NoReturn:
    raise LicenseRequiredError(
        "目录同步是商业版功能，需要有效的激活码", params={"feature": "directory_sync"}
    )


class Hooks:
    def after_claim(self, session: Session, user: AppUser) -> None: ...

    def after_login(self, session: Session, user: AppUser, provider_id: str | None) -> None: ...

    def require_link(self, session: Session, principal: Principal, group_id: str) -> None:

        _unavailable()

    def group_saved(
        self, session: Session, principal: Principal, space_id: str, linked: str | None
    ) -> dict[str, object]:

        return {}

    def people_in(
        self, session: Session, tenant_id: str, group_ids: Iterable[str]
    ) -> tuple[list[str], int]:

        _unavailable()

    def provision(
        self, session: Session, principal: Principal, space_id: str, pick: DirectoryPick
    ) -> tuple[str, str | None]:

        _unavailable()


_hooks = Hooks()


def set_hooks(hooks: Hooks) -> None:
    global _hooks
    _hooks = hooks


def hooks() -> Hooks:
    return _hooks


def refs(session: Session, rows: list[DirectoryGroup]) -> list[SsoGroupRef]:
    if not rows:
        return []
    labels = {
        r.id: r.display_name or r.id
        for r in session.scalars(
            select(OidcProvider).where(OidcProvider.tenant_id == rows[0].tenant_id)
        )
    }
    counts: dict[str, int] = {
        gid: int(n)
        for gid, n in session.execute(
            select(DirectoryGroupMember.group_id, func.count())
            .where(DirectoryGroupMember.group_id.in_([r.id for r in rows]))
            .group_by(DirectoryGroupMember.group_id)
        ).all()
    }
    return [
        SsoGroupRef(
            id=r.id,
            name=r.name,
            description=r.description,
            provider_id=r.provider_id,
            provider_label=labels.get(r.provider_id, r.provider_id),
            member_count=int(counts.get(r.id, 0)),
            members_synced_at=r.members_synced_at.isoformat() if r.members_synced_at else None,
        )
        for r in rows
    ]


def ref(session: Session, group_id: str | None) -> SsoGroupRef | None:
    row = session.get(DirectoryGroup, group_id) if group_id else None
    return refs(session, [row])[0] if row else None


def names_of_user(session: Session, user: AppUser) -> list[str]:
    if not user.external_id or not user.source_provider_id:
        return []
    return sorted(
        session.scalars(
            select(DirectoryGroup.name)
            .join(DirectoryGroupMember, DirectoryGroupMember.group_id == DirectoryGroup.id)
            .where(
                DirectoryGroup.tenant_id == user.tenant_id,
                DirectoryGroup.provider_id == user.source_provider_id,
                DirectoryGroupMember.member_id == user.external_id,
            )
        )
    )
