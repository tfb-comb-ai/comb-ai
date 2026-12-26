from __future__ import annotations

import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from contracts.cube_ops import (
    CubeInstanceStatus,
    CubeUsage,
    CubeUsageDay,
    CubeUsageModel,
    EngineLogItem,
    EngineLogPage,
    QueryLogItem,
    QueryLogPage,
)
from db.models import CubeLog, QueryLog, SystemTimezone
from modules.cube_gateway.client import CubeClient

PROBE_TIMEOUT = 3.0


def _ms(value: Any) -> int | None:
    return None if value is None else int(round(float(value)))


def _probe(urls: list[str], url: str, secret: str) -> tuple[bool, int]:
    started = time.monotonic()
    with CubeClient(urls, secret, timeout=PROBE_TIMEOUT) as client:
        ok = client.ready(url)
    return ok, int((time.monotonic() - started) * 1000)


def all_ready(urls: list[str], secret: str) -> bool:

    return bool(urls) and all(_probe(urls, url, secret)[0] for url in urls)


def instances(
    session: Session, tenant: str, urls: list[str], secret: str
) -> list[CubeInstanceStatus]:
    with ThreadPoolExecutor(max_workers=max(1, len(urls))) as pool:
        probes = list(pool.map(lambda u: _probe(urls, u, secret), urls))
    since = datetime.now(timezone.utc) - timedelta(hours=24)
    stats = {
        row.instance: row
        for row in session.execute(
            select(
                QueryLog.instance,
                func.count().label("calls"),
                func.count().filter(QueryLog.status != "ok").label("errors"),
                func.percentile_cont(0.95).within_group(QueryLog.duration_ms).label("p95"),
            )
            .where(QueryLog.tenant_id == tenant, QueryLog.occurred_at >= since)
            .group_by(QueryLog.instance)
        )
    }
    out = []
    for url, (ok, latency) in zip(urls, probes, strict=True):
        row = stats.get(url)
        out.append(
            CubeInstanceStatus(
                instance=url,
                ready=ok,
                latency_ms=latency if ok else None,
                calls_24h=row.calls if row else 0,
                errors_24h=row.errors if row else 0,
                p95_ms=_ms(row.p95) if row else None,
            )
        )
    return out


def usage(session: Session, tenant: str, days: int) -> CubeUsage:
    tz_row = session.get(SystemTimezone, 1)
    zone = ZoneInfo(tz_row.timezone if tz_row else "Asia/Shanghai")
    since = datetime.now(timezone.utc) - timedelta(days=days)
    day = func.to_char(func.timezone(zone.key, QueryLog.occurred_at), "YYYY-MM-DD")
    base = (QueryLog.tenant_id == tenant, QueryLog.occurred_at >= since)
    daily = [
        CubeUsageDay(day=r.day, calls=r.calls, errors=r.errors)
        for r in session.execute(
            select(
                day.label("day"),
                func.count().label("calls"),
                func.count().filter(QueryLog.status != "ok").label("errors"),
            )
            .where(*base)
            .group_by(day)
            .order_by(day)
        )
    ]
    models = [
        CubeUsageModel(
            model_id=r.model_id,
            calls=r.calls,
            errors=r.errors,
            p50_ms=_ms(r.p50),
            p95_ms=_ms(r.p95),
        )
        for r in session.execute(
            select(
                QueryLog.model_id,
                func.count().label("calls"),
                func.count().filter(QueryLog.status != "ok").label("errors"),
                func.percentile_cont(0.5).within_group(QueryLog.duration_ms).label("p50"),
                func.percentile_cont(0.95).within_group(QueryLog.duration_ms).label("p95"),
            )
            .where(*base, QueryLog.kind == "query")
            .group_by(QueryLog.model_id)
            .order_by(func.count().desc())
        )
    ]
    return CubeUsage(daily=daily, models=models)


def query_log(
    session: Session,
    tenant: str,
    *,
    status: str | None,
    model_id: str | None,
    before_id: int | None,
    limit: int,
) -> QueryLogPage:
    stmt = select(QueryLog).where(QueryLog.tenant_id == tenant)
    if status:
        stmt = stmt.where(QueryLog.status == status)
    if model_id:
        stmt = stmt.where(QueryLog.model_id == model_id)
    if before_id:
        stmt = stmt.where(QueryLog.id < before_id)
    rows = list(session.scalars(stmt.order_by(QueryLog.id.desc()).limit(limit + 1)))
    return QueryLogPage(
        items=[
            QueryLogItem(
                id=r.id,
                occurred_at=r.occurred_at,
                kind=r.kind,
                status=r.status,
                model_id=r.model_id,
                instance=r.instance,
                actor_id=r.actor_id,
                metrics=r.metrics,
                dimensions=r.dimensions,
                row_count=r.row_count,
                duration_ms=r.duration_ms,
                error=r.error,
            )
            for r in rows[:limit]
        ],
        next_before_id=rows[limit - 1].id if len(rows) > limit else None,
    )


def engine_log(
    session: Session, tenant: str, *, level: str | None, before_id: int | None, limit: int
) -> EngineLogPage:

    stmt = select(CubeLog).where(CubeLog.tenant_id == tenant)
    if level:
        stmt = stmt.where(CubeLog.level == level)
    if before_id:
        stmt = stmt.where(CubeLog.id < before_id)
    rows = list(session.scalars(stmt.order_by(CubeLog.id.desc()).limit(limit + 1)))
    return EngineLogPage(
        items=[
            EngineLogItem(
                id=r.id,
                occurred_at=r.occurred_at,
                instance=r.instance,
                level=r.level,
                message=r.message,
                request_id=r.request_id,
                model_key=r.model_key,
                duration_ms=r.duration_ms,
                detail=r.detail,
            )
            for r in rows[:limit]
        ],
        next_before_id=rows[limit - 1].id if len(rows) > limit else None,
    )
