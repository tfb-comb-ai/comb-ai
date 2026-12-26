from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone

from sqlalchemy.orm import Session

from contracts.session_policy import SessionPolicyOut, SessionPolicySave
from core.settings import get_settings
from db.models import SystemSessionPolicy

DAY = 86_400


@dataclass(frozen=True)
class Limits:
    idle_seconds: int
    max_seconds: int | None

    def expires_at(self, *, now: int, started: int) -> int:

        exp = now + self.idle_seconds
        if self.max_seconds is not None:
            exp = min(exp, started + self.max_seconds)
        return exp

    def still_valid(self, *, now: int, started: int, issued: int) -> bool:

        if now >= issued + self.idle_seconds:
            return False
        return self.max_seconds is None or now < started + self.max_seconds


def get(session: Session) -> SessionPolicyOut:
    row = session.get(SystemSessionPolicy, 1)
    if row is None:
        return SessionPolicyOut(
            session_idle_days=max(1, min(180, get_settings().jwt_refresh_ttl_seconds // DAY))
        )
    return SessionPolicyOut(
        session_idle_days=row.session_idle_days,
        session_max_days=row.session_max_days,
        updated_by=row.updated_by,
        updated_at=row.updated_at,
    )


def limits(session: Session) -> Limits:
    row = session.get(SystemSessionPolicy, 1)
    if row is None:
        return Limits(get_settings().jwt_refresh_ttl_seconds, None)
    return Limits(
        row.session_idle_days * DAY,
        row.session_max_days * DAY if row.session_max_days is not None else None,
    )


def save(
    session: Session, payload: SessionPolicySave, *, actor: str
) -> tuple[SessionPolicyOut, SessionPolicyOut]:

    before = get(session)
    row = session.get(SystemSessionPolicy, 1)
    if row is None:
        row = SystemSessionPolicy(id=1)
        session.add(row)
    row.session_idle_days = payload.session_idle_days
    row.session_max_days = payload.session_max_days
    row.updated_by = actor
    row.updated_at = datetime.now(timezone.utc)
    session.flush()
    return before, get(session)
