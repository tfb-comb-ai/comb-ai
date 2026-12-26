from __future__ import annotations

import hashlib
from datetime import datetime, timezone
from typing import Any

from sqlalchemy.orm import Session

from contracts.analytics import AnalyticsOut, AnalyticsPublic, AnalyticsSave
from db.models import SystemAnalytics

TOOLS = ("cnzz", "baidu", "ga4", "umami", "plausible", "custom")


def get(session: Session) -> AnalyticsOut:
    row = session.get(SystemAnalytics, 1)
    if row is None:
        return AnalyticsOut()
    return AnalyticsOut(**(row.config or {}), updated_by=row.updated_by, updated_at=row.updated_at)


def public(session: Session) -> AnalyticsPublic:
    cfg = get(session)
    if not cfg.enabled:
        return AnalyticsPublic()
    return AnalyticsPublic(
        exclude_paths=cfg.exclude_paths,
        **{name: getattr(cfg, name) for name in TOOLS if getattr(cfg, name).enabled},
    )


def save(
    session: Session, payload: AnalyticsSave, *, actor: str
) -> tuple[AnalyticsOut, AnalyticsOut]:

    before = get(session)
    row = session.get(SystemAnalytics, 1)
    if row is None:
        row = SystemAnalytics(id=1)
        session.add(row)
    row.config = payload.model_dump()
    row.updated_by = actor
    row.updated_at = datetime.now(timezone.utc)
    session.flush()
    return before, get(session)


def audit_view(cfg: AnalyticsSave) -> dict[str, Any]:

    data = cfg.model_dump(include=set(AnalyticsSave.model_fields))
    head = data["custom"].pop("head")
    data["custom"]["head_length"] = len(head)
    data["custom"]["head_sha256"] = hashlib.sha256(head.encode()).hexdigest() if head else ""
    return data
