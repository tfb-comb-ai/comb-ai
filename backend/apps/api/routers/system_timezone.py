from fastapi import APIRouter

from apps.api.deps import AdminDep, PrincipalDep, SessionDep
from contracts.system_timezone import SystemTimezoneOut, SystemTimezoneSave
from db.models import SystemTimezone
from modules.governance import system_timezone
from modules.governance.audit import record as audit_record

router = APIRouter(prefix="/system-timezone", tags=["system"])


@router.get("", response_model=SystemTimezoneOut)
def get_timezone(session: SessionDep, principal: PrincipalDep) -> SystemTimezoneOut:

    return system_timezone.to_out(session.get(SystemTimezone, 1))


@router.put("", response_model=SystemTimezoneOut)
def put_timezone(
    payload: SystemTimezoneSave, session: SessionDep, admin: AdminDep
) -> SystemTimezoneOut:
    row = system_timezone.save(session, payload, actor=admin.actor_id or "")
    audit_record(
        session,
        actor=admin,
        action="system_timezone.update",
        resource="global",
        detail={"timezone": row.timezone},
    )
    return system_timezone.to_out(row)
