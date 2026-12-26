from __future__ import annotations

import unicodedata
import uuid
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from db.models import Metric, MetricRevision


def name_key(text: str) -> str:

    return "".join(unicodedata.normalize("NFKC", text).split()).casefold()


def snapshot(row: Metric) -> dict[str, Any]:
    keys = (
        "name",
        "alias",
        "description",
        "definition",
        "usage_notes",
        "unit",
        "sensitivity",
        "domain_id",
        "tags",
        "owner_id",
        "tech_owner_id",
        "additivity",
        "name_en",
        "featured",
        "compare_type",
        "base_metric_id",
        "value_type",
        "model_id",
        "member_lineage",
        "status",
        "certified_by",
        "certified_fingerprint",
        "replaced_by",
    )
    return {key: getattr(row, key) for key in keys}


def record(
    session: Session,
    row: Metric,
    *,
    action: str,
    actor_id: str,
    reason: str = "",
    extra: dict[str, Any] | None = None,
) -> None:

    session.add(
        MetricRevision(
            id=str(uuid.uuid4()),
            tenant_id=row.tenant_id,
            metric_id=row.id,
            action=action,
            actor_id=actor_id,
            snapshot={**snapshot(row), **(extra or {})},
            reason=reason,
        )
    )


def list_revisions(session: Session, metric_id: str, *, tenant_id: str) -> list[MetricRevision]:
    return list(
        session.scalars(
            select(MetricRevision)
            .where(MetricRevision.metric_id == metric_id, MetricRevision.tenant_id == tenant_id)
            .order_by(MetricRevision.occurred_at.desc())
            .limit(50)
        )
    )


def last_certification(session: Session, metric_id: str, tenant_id: str) -> MetricRevision | None:
    return session.scalars(
        select(MetricRevision)
        .where(
            MetricRevision.metric_id == metric_id,
            MetricRevision.tenant_id == tenant_id,
            MetricRevision.action == "status",
            MetricRevision.snapshot["status"].astext == "certified",
        )
        .order_by(MetricRevision.occurred_at.desc())
        .limit(1)
    ).first()


def by_model(session: Session, tenant_id: str, model_id: str) -> list[Metric]:
    return list(
        session.scalars(
            select(Metric).where(
                Metric.tenant_id == tenant_id,
                Metric.model_id == model_id,
                Metric.deleted_at.is_(None),
            )
        )
    )
