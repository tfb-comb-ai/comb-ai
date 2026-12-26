from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any

import structlog
from sqlalchemy import select, text
from sqlalchemy.orm import Session, defer

from contracts.query import NativeQueryRequest
from db.models import QueryLog, SemanticModel, SemanticModelRelease
from modules.cube_gateway import query_log, registry

logger = structlog.get_logger(__name__)

WINDOW_DAYS = 7

_MAX_ROWS = 500

_SLOW_RATIO = 0.8


@dataclass(frozen=True)
class _Sample:
    seconds: float
    timed_out: bool
    rows: int
    members: frozenset[str]


def members_of(request: NativeQueryRequest) -> tuple[list[str], list[str]]:

    q = request.query
    return [*q.measures], [*q.dimensions, *(t.dimension for t in q.time_dimensions)]


def estimate(session: Any, request: NativeQueryRequest, *, budget_seconds: float) -> dict[str, Any]:

    out: dict[str, Any] = {
        "level": "unknown",
        "hints": hints(session, request),
        "window_days": WINDOW_DAYS,
        "budget_seconds": budget_seconds,
    }
    samples = _samples(session, request)
    if not samples:
        return out
    measures, dimensions = members_of(request)
    mine = frozenset([*measures, *dimensions])
    same = [s for s in samples if s.members == mine]
    out["view"] = _stats(samples)
    if same:
        out["same_query"] = _stats(same)
    basis = "same_query" if same else "view"
    out["basis"] = basis
    out["level"] = _level(out[basis], budget_seconds)
    return out


def hints(session: Any, request: NativeQueryRequest) -> list[str]:

    q = request.query
    out: list[str] = []
    if not q.filters and not q.segments and not any(t.date_range for t in q.time_dimensions):
        out.append("no_time_range_or_filter")
    if "limit" not in q.model_fields_set:
        out.append("no_limit")
    if _warehouse_direct(session, request.model_id):
        out.append("warehouse_direct")
    return out


def _warehouse_direct(session: Any, model_id: str) -> bool:

    try:
        with session.begin_nested():
            model = session.get(SemanticModel, model_id, options=[defer(SemanticModel.draft)])
            if model is None or model.published_release_id is None:
                return False
            artifact_id = session.scalar(
                select(SemanticModelRelease.artifact_id).where(
                    SemanticModelRelease.id == model.published_release_id
                )
            )
            if artifact_id is None:
                return False
            bindings = registry.fetch(session, artifact_id).definition.get("bindings") or {}
    except Exception:  # noqa: BLE001
        return False
    return any(isinstance(b, dict) and b.get("registration_id") for b in bindings.values())


def _samples(session: Any, request: NativeQueryRequest) -> list[_Sample]:
    try:
        identity = session.info.get("cube_identity") or {}
        tenant = identity.get("tenant")
        url = session.get_bind().url.render_as_string(hide_password=False)
        since = datetime.now(timezone.utc) - timedelta(days=WINDOW_DAYS)
        stmt = (
            select(
                QueryLog.metrics,
                QueryLog.dimensions,
                QueryLog.duration_ms,
                QueryLog.row_count,
                QueryLog.status,
            )  # fmt: skip
            .where(
                QueryLog.tenant_id.is_(None) if tenant is None else QueryLog.tenant_id == tenant,
                QueryLog.model_id == request.model_id[:64],
                QueryLog.kind == "query",
                QueryLog.status.in_(("ok", "timeout")),
                QueryLog.occurred_at >= since,
            )
            .order_by(QueryLog.occurred_at.desc())
            .limit(_MAX_ROWS)
        )

        with Session(query_log._engine(url)) as own, own.begin():
            own.execute(text("SET LOCAL statement_timeout = '1s'"))
            rows = own.execute(stmt).all()
    except Exception as exc:  # noqa: BLE001
        logger.warning("cube_estimate_failed", error=str(exc))
        return []
    prefix = f"{request.view}."
    out: list[_Sample] = []
    for metrics, dimensions, ms, row_count, status in rows:
        members = [*(metrics or []), *(dimensions or [])]
        if not members or not all(isinstance(m, str) and m.startswith(prefix) for m in members):
            continue
        out.append(_Sample(ms / 1000, status == "timeout", row_count or 0, frozenset(members)))
    return out


def _stats(samples: list[_Sample]) -> dict[str, Any]:

    ordered = sorted(samples, key=lambda s: (s.timed_out, s.seconds))
    out: dict[str, Any] = {
        "samples": len(samples),
        "timeouts": sum(s.timed_out for s in samples),
    }
    for name, q in (("p50", 0.5), ("p90", 0.9)):
        pick = ordered[max(0, math.ceil(q * len(ordered)) - 1)]
        out[f"{name}_seconds"] = round(pick.seconds, 1)
        if pick.timed_out:
            out[f"{name}_at_least"] = True
    finished = sorted(s.rows for s in samples if not s.timed_out)
    if finished:
        out["typical_rows"] = finished[(len(finished) - 1) // 2]
    return out


def _level(stats: dict[str, Any], budget_seconds: float) -> str:

    if stats["timeouts"] >= 2 and stats["timeouts"] * 2 > stats["samples"]:
        return "likely_timeout"
    if stats.get("p90_at_least") or stats["p90_seconds"] >= budget_seconds * _SLOW_RATIO:
        return "slow"
    return "fast"
