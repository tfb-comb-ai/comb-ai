from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy.orm import Session

from contracts.outbound_policy import OutboundPolicyOut, OutboundPolicyRules, OutboundPolicySave
from db.models import SystemOutboundPolicy


def rules(session: Session) -> OutboundPolicyRules:
    row = session.get(SystemOutboundPolicy, 1)
    if row is None:
        return OutboundPolicyRules()
    return OutboundPolicyRules(site_rules=row.site_rules, ip_rules=row.ip_rules)


def changed_at(session: Session) -> datetime | None:

    row = session.get(SystemOutboundPolicy, 1)
    return row.updated_at if row else None


def save(session: Session, payload: OutboundPolicySave, *, actor: str) -> SystemOutboundPolicy:
    row = session.get(SystemOutboundPolicy, 1)
    if row is None:
        row = SystemOutboundPolicy(id=1)
        session.add(row)
    row.site_rules = payload.site_rules
    row.ip_rules = payload.ip_rules
    row.updated_by = actor
    row.updated_at = datetime.now(timezone.utc)
    session.flush()
    session.refresh(row)
    return row


def to_out(row: SystemOutboundPolicy | None) -> OutboundPolicyOut:
    if row is None:
        return OutboundPolicyOut()
    return OutboundPolicyOut(
        site_rules=row.site_rules,
        ip_rules=row.ip_rules,
        updated_by=row.updated_by,
        updated_at=row.updated_at,
    )
