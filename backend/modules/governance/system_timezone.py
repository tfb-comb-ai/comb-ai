from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy.orm import Session

from contracts.system_timezone import SystemTimezoneOut, SystemTimezoneRules, SystemTimezoneSave
from db.models import SystemTimezone


def rules(session: Session) -> SystemTimezoneRules:
    row = session.get(SystemTimezone, 1)
    if row is None:
        return SystemTimezoneRules()
    return SystemTimezoneRules(timezone=row.timezone)


def save(session: Session, payload: SystemTimezoneSave, *, actor: str) -> SystemTimezone:
    row = session.get(SystemTimezone, 1)
    if row is None:
        row = SystemTimezone(id=1)
        session.add(row)
    row.timezone = payload.timezone
    row.updated_by = actor
    row.updated_at = datetime.now(timezone.utc)
    session.flush()
    session.refresh(row)
    return row


def to_out(row: SystemTimezone | None) -> SystemTimezoneOut:
    if row is None:
        return SystemTimezoneOut()
    return SystemTimezoneOut(
        timezone=row.timezone,
        updated_by=row.updated_by,
        updated_at=row.updated_at,
    )
