from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from contracts.errors import InvalidRequestError
from db.models import AppUser

MAX_DEPTH = 20


def set_manual(session: Session, user: AppUser, manager_id: str | None) -> None:

    if manager_id is None:
        user.manager_manual = False
        user.manager_id = None
        if user.manager_external_id and user.source_provider_id:
            user.manager_id = session.scalar(
                select(AppUser.id).where(
                    AppUser.tenant_id == user.tenant_id,
                    AppUser.source_provider_id == user.source_provider_id,
                    AppUser.external_id == user.manager_external_id,
                    AppUser.id != user.id,
                )
            )
        session.flush()
        return
    target = session.get(AppUser, manager_id)
    if target is None or target.tenant_id != user.tenant_id:
        raise InvalidRequestError(f"直属上级不是本租户的账号：{manager_id}")

    cursor: AppUser | None = target
    seen = {user.id}
    for _ in range(MAX_DEPTH + 1):
        if cursor is None:
            break
        if cursor.id in seen:
            raise InvalidRequestError("这样设会让上级关系成环（他是这个人的下属）")
        seen.add(cursor.id)
        cursor = session.get(AppUser, cursor.manager_id) if cursor.manager_id else None
    user.manager_id = target.id
    user.manager_manual = True
    session.flush()


def chain(managers: dict[str, str | None], user_id: str | None) -> list[str]:

    out: list[str] = []
    seen = {user_id}
    current = managers.get(user_id or "")
    while current and current not in seen and len(out) < MAX_DEPTH:
        out.append(current)
        seen.add(current)
        current = managers.get(current)
    return out
