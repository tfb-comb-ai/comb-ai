from fastapi import APIRouter

from apps.api.deps import AdminDep, SessionDep
from contracts.outbound_policy import OutboundPolicyOut, OutboundPolicySave
from db.models import SystemOutboundPolicy
from modules.data_platform import outbound_policy
from modules.governance.audit import record as audit_record

router = APIRouter(prefix="/admin/outbound-policy", tags=["admin"])


@router.get("", response_model=OutboundPolicyOut)
def get_policy(session: SessionDep, admin: AdminDep) -> OutboundPolicyOut:
    return outbound_policy.to_out(session.get(SystemOutboundPolicy, 1))


@router.put("", response_model=OutboundPolicyOut)
def put_policy(
    payload: OutboundPolicySave, session: SessionDep, admin: AdminDep
) -> OutboundPolicyOut:
    row = outbound_policy.save(session, payload, actor=admin.actor_id or "")
    audit_record(
        session,
        actor=admin,
        action="outbound_policy.update",
        resource="global",
        detail={"site_rules": row.site_rules, "ip_rules": row.ip_rules},
    )
    return outbound_policy.to_out(row)
