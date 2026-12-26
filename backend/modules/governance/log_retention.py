from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import Table, delete, select
from sqlalchemy.orm import Session

from contracts.log_retention import MIN_LOG_DAYS, LogRetentionOut, LogRetentionSave
from db.alert_models import DELIVERIES
from db.models import (
    CubeLog,
    ErrorLog,
    McpCallLog,
    PerfRecord,
    QueryLog,
    SystemLogRetention,
    SystemTimezone,
)
from db.notices import NOTICES
from db.task_models import ACTIVE_RUN, RUNS

BATCH = 5000
ERROR_LOG_DAYS = MIN_LOG_DAYS
NOTICE_DAYS = MIN_LOG_DAYS


def get(session: Session) -> SystemLogRetention | None:
    return session.get(SystemLogRetention, 1)


def to_out(row: SystemLogRetention | None) -> LogRetentionOut:
    if row is None:
        return LogRetentionOut()

    def days(value: int) -> int:
        return max(value, MIN_LOG_DAYS)

    return LogRetentionOut(
        query_log_days=days(row.query_log_days),
        cube_log_days=days(row.cube_log_days),
        perf_record_days=days(row.perf_record_days),
        task_run_days=days(row.task_run_days),
        mcp_log_days=days(row.mcp_log_days),
        cleanup_hour=row.cleanup_hour,
        last_cleanup_at=row.last_cleanup_at,
        updated_by=row.updated_by,
        updated_at=row.updated_at,
    )


def save(session: Session, payload: LogRetentionSave, *, actor: str) -> SystemLogRetention:
    row = get(session)
    if row is None:
        row = SystemLogRetention(id=1)
        session.add(row)
    row.query_log_days = payload.query_log_days
    row.cube_log_days = payload.cube_log_days

    if "perf_record_days" in payload.model_fields_set:
        row.perf_record_days = payload.perf_record_days
    if "task_run_days" in payload.model_fields_set:
        row.task_run_days = payload.task_run_days
    if "mcp_log_days" in payload.model_fields_set:
        row.mcp_log_days = payload.mcp_log_days
    row.cleanup_hour = payload.cleanup_hour
    row.updated_by = actor
    row.updated_at = datetime.now(timezone.utc)
    session.flush()
    session.refresh(row)
    return row


def _purge(session: Session, model: Any, column: Any, cutoff: datetime) -> int:
    total = 0
    while True:
        ids = list(session.scalars(select(model.id).where(column < cutoff).limit(BATCH)))
        if not ids:
            return total
        session.execute(delete(model).where(model.id.in_(ids)))
        session.commit()
        total += len(ids)


def purge_mcp_calls(session: Session, cutoff: datetime) -> int:

    table = McpCallLog.__table__
    assert isinstance(table, Table)
    total = 0
    while True:
        ids = list(
            session.scalars(select(table.c.id).where(table.c.occurred_at < cutoff).limit(BATCH))
        )
        if not ids:
            return total
        session.execute(delete(table).where(table.c.id.in_(ids)))
        session.commit()
        total += len(ids)


def purge_task_runs(session: Session, cutoff: datetime) -> int:

    table = RUNS
    total = 0
    while True:
        ids = list(
            session.scalars(
                select(table.c.id)
                .where(table.c.created_at < cutoff, table.c.status.not_in(ACTIVE_RUN))
                .limit(BATCH)
            )
        )
        if not ids:
            return total
        session.execute(delete(table).where(table.c.id.in_(ids)))
        session.commit()
        total += len(ids)


def purge_notices(session: Session, now: datetime) -> None:

    session.execute(
        NOTICES.delete().where(NOTICES.c.created_at < now - timedelta(days=NOTICE_DAYS))
    )


def maybe_cleanup(session: Session, now: datetime) -> bool:

    row = get(session)
    settings = to_out(row)
    tz_row = session.get(SystemTimezone, 1)
    zone = ZoneInfo(tz_row.timezone if tz_row else "Asia/Shanghai")
    local = now.astimezone(zone)
    if local.hour != settings.cleanup_hour:
        return False
    if (
        row is not None
        and row.last_cleanup_at is not None
        and row.last_cleanup_at.astimezone(zone).date() == local.date()
    ):
        return False
    _purge(session, QueryLog, QueryLog.occurred_at, now - timedelta(days=settings.query_log_days))
    _purge(session, CubeLog, CubeLog.occurred_at, now - timedelta(days=settings.cube_log_days))

    purge_mcp_calls(session, now - timedelta(days=settings.mcp_log_days))
    _purge(
        session, PerfRecord, PerfRecord.occurred_at, now - timedelta(days=settings.perf_record_days)
    )

    _purge(session, ErrorLog, ErrorLog.occurred_at, now - timedelta(days=ERROR_LOG_DAYS))
    purge_task_runs(session, now - timedelta(days=settings.task_run_days))

    session.execute(
        DELIVERIES.delete().where(
            DELIVERIES.c.created_at < now - timedelta(days=settings.task_run_days),
            DELIVERIES.c.status != "pending",
        )
    )
    purge_notices(session, now)
    if row is None:
        row = SystemLogRetention(id=1)
        session.add(row)
    row.last_cleanup_at = now
    session.commit()
    return True
