from __future__ import annotations

import base64
import binascii
import uuid
from collections.abc import Sequence
from datetime import datetime
from typing import Any

from sqlalchemy import insert, literal, select, tuple_
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session

from contracts.errors import InvalidRequestError
from contracts.task import TaskRun as TaskRunOut
from contracts.task import TaskRunDetail, TaskRunPage
from contracts.task import TaskRunEvent as TaskRunEventOut
from contracts.task import TaskRunNode as TaskRunNodeOut
from core.logging import get_logger
from db.task_models import EVENTS, NODES, RUNS, TaskRun, TaskRunEvent, TaskRunNode

logger = get_logger(__name__)

PAGE_MAX = 200


def event(
    session: Session,
    run_id: str,
    node_key: str | None,
    level: str,
    message: str,
    *,
    tenant_id: str | None = None,
    **detail: Any,
) -> None:

    tenant = tenant_id or str(session.info.get("tenant_id") or "default")
    session.execute(
        insert(EVENTS).values(
            run_id=run_id,
            tenant_id=tenant,
            node_key=node_key,
            level=level,
            message=message,
            detail=detail,
        )
    )
    log = {"info": logger.info, "warning": logger.warning, "error": logger.error}[level]
    log("task_run_event", task_run_id=run_id, node=node_key, message=message, **detail)


def create_run(
    session: Session,
    schedule: Any,
    *,
    trigger: str,
    status: str,
    plan: dict[str, Any],
    scheduled_for: datetime | None = None,
    reason: str | None = None,
    actor_id: str = "",
    retry_of: str | None = None,
    now: datetime,
) -> str | None:

    run_id = str(uuid.uuid4())
    statement = pg_insert(RUNS).values(
        id=run_id,
        tenant_id=schedule.tenant_id,
        space_id=schedule.space_id,
        schedule_id=schedule.id,
        kind=schedule.kind,
        target_id=schedule.target_id,
        scheduled_for=scheduled_for,
        trigger_type=trigger,
        status=status,
        reason=reason,
        plan=plan,
        retry_max=schedule.retry_max,
        retry_interval_seconds=schedule.retry_interval_seconds,
        timeout_seconds=schedule.timeout_seconds,
        actor_id=actor_id or "",
        retry_of=retry_of,
        created_at=now,
        finished_at=None if status in ("queued", "running") else now,
    )
    if scheduled_for is not None:
        statement = statement.on_conflict_do_nothing(
            index_elements=["schedule_id", "scheduled_for"],
            index_where=RUNS.c.scheduled_for.is_not(None),
        )
    inserted = session.execute(statement.returning(RUNS.c.id)).scalar()
    if inserted is None:
        return None
    if status == "queued":
        for position, node in enumerate(plan.get("nodes") or []):
            session.execute(
                insert(NODES).values(
                    run_id=run_id,
                    key=node["key"],
                    tenant_id=schedule.tenant_id,
                    position=position,
                    kind=node["kind"],
                    target_id=node.get("target_id"),
                    after=list(node.get("after") or []),
                    status="pending",
                    attempt=0,
                    detail=dict(node.get("detail") or {}),
                )
            )
    return run_id


def run_out(row: TaskRun) -> TaskRunOut:
    return TaskRunOut(
        id=row.id,
        schedule_id=row.schedule_id,
        space_id=row.space_id,
        kind=row.kind,
        target_id=row.target_id,
        scheduled_for=row.scheduled_for,
        trigger=row.trigger,
        status=row.status,
        reason=row.reason,
        actor_id=row.actor_id,
        retry_of=row.retry_of,
        cancel_requested=row.cancel_requested,
        retry_max=row.retry_max,
        retry_interval_seconds=row.retry_interval_seconds,
        timeout_seconds=row.timeout_seconds,
        created_at=row.created_at,
        started_at=row.started_at,
        finished_at=row.finished_at,
    )


def _node_out(row: TaskRunNode) -> TaskRunNodeOut:
    return TaskRunNodeOut(
        key=row.key,
        kind=row.kind,
        target_id=row.target_id,
        after=list(row.after or []),
        status=row.status,
        attempt=row.attempt,
        job_id=row.job_id,
        next_attempt_at=row.next_attempt_at,
        started_at=row.started_at,
        finished_at=row.finished_at,
        error=row.error,
        detail=dict(row.detail or {}),
    )


def detail(session: Session, row: TaskRun) -> TaskRunDetail:
    nodes = session.scalars(
        select(TaskRunNode).where(TaskRunNode.run_id == row.id).order_by(TaskRunNode.position)
    ).all()
    events = session.scalars(
        select(TaskRunEvent).where(TaskRunEvent.run_id == row.id).order_by(TaskRunEvent.id)
    ).all()
    return TaskRunDetail(
        **run_out(row).model_dump(),
        plan=dict(row.plan or {}),
        nodes=[_node_out(n) for n in nodes],
        events=[
            TaskRunEventOut(
                id=e.id,
                node_key=e.node_key,
                level=e.level,
                message=e.message,
                detail=dict(e.detail or {}),
                created_at=e.created_at,
            )
            for e in events
        ],
    )


def encode_cursor(row: TaskRun) -> str:
    raw = f"{row.created_at.isoformat()}|{row.id}".encode()
    return base64.urlsafe_b64encode(raw).decode()


def decode_cursor(cursor: str) -> tuple[datetime, str]:
    try:
        created, run_id = base64.urlsafe_b64decode(cursor.encode()).decode().split("|", 1)
        return datetime.fromisoformat(created), run_id
    except (ValueError, binascii.Error, UnicodeDecodeError):
        raise InvalidRequestError("游标不合法") from None


FLOW_STATUS = {
    "queued": "queued",
    "running": "running",
    "waiting": "running",
    "success": "succeeded",
    "failed": "failed",
    "cancelled": "cancelled",
}
FLOW_TRIGGER = {"schedule": "schedule", "manual": "manual", "api": "manual"}


def _flow_out(row: Any) -> TaskRunOut:
    return TaskRunOut(
        id=row.id,
        schedule_id=None,
        space_id=row.space_id,
        kind="workflow",
        target_id=row.workflow_id,
        scheduled_for=None,
        trigger=FLOW_TRIGGER.get(row.trigger_type, "manual"),
        status=FLOW_STATUS.get(row.status, "failed"),
        reason=row.error[:500] if row.error else None,
        actor_id=row.actor_id or "",
        retry_of=None,
        cancel_requested=bool(row.cancel_requested),
        retry_max=0,
        retry_interval_seconds=0,
        timeout_seconds=0,
        created_at=row.started_at,
        started_at=row.started_at,
        finished_at=row.finished_at,
    )


def _flow_rows(
    session: Session,
    *,
    space_id: str | None,
    since: datetime | None,
    until: datetime | None,
    statuses: Sequence[str],
    triggers: Sequence[str],
    target_id: str | None,
    position: tuple[datetime, str] | None,
    limit: int,
) -> list[Any]:

    from db.models import Workflow, WorkflowRun

    wanted = [k for k, v in FLOW_STATUS.items() if not statuses or v in statuses]
    kinds = [k for k, v in FLOW_TRIGGER.items() if not triggers or v in triggers]
    if not wanted or not kinds:
        return []
    runs, flows = WorkflowRun.__table__, Workflow.__table__
    tenant = str(session.info.get("tenant_id") or "default")
    query = (
        select(
            runs.c.id,
            runs.c.workflow_id,
            runs.c.trigger_type,
            runs.c.status,
            runs.c.error,
            runs.c.actor_id,
            runs.c.cancel_requested,
            runs.c.started_at,
            runs.c.finished_at,
            flows.c.space_id,
        )
        .join(flows, flows.c.id == runs.c.workflow_id)
        .where(
            runs.c.tenant_id == tenant,
            flows.c.tenant_id == tenant,
            flows.c.environment_id.is_(None),
            runs.c.version > 0,
            runs.c.until_node.is_(None),
            runs.c.request["kind"].astext == "workflow",
            runs.c.status.in_(wanted),
            runs.c.trigger_type.in_(kinds),
        )
    )
    if space_id is not None:
        query = query.where(flows.c.space_id == space_id)
    if since is not None:
        query = query.where(runs.c.started_at >= since)
    if until is not None:
        query = query.where(runs.c.started_at < until)
    if target_id:
        query = query.where(runs.c.workflow_id == target_id)
    if position is not None:
        query = query.where(
            tuple_(runs.c.started_at, runs.c.id)
            < tuple_(literal(position[0]), literal(position[1]))
        )
    return list(
        session.execute(query.order_by(runs.c.started_at.desc(), runs.c.id.desc()).limit(limit + 1))
    )


def _task_rows(
    session: Session,
    *,
    space_id: str | None,
    since: datetime | None,
    until: datetime | None,
    statuses: Sequence[str],
    triggers: Sequence[str],
    kind: str | None,
    target_id: str | None,
    position: tuple[datetime, str] | None,
    limit: int,
) -> list[TaskRun]:
    query = select(TaskRun)
    if space_id is not None:
        query = query.where(TaskRun.space_id == space_id)
    if since is not None:
        query = query.where(TaskRun.created_at >= since)
    if until is not None:
        query = query.where(TaskRun.created_at < until)
    if statuses:
        query = query.where(TaskRun.status.in_(list(statuses)))
    if triggers:
        query = query.where(TaskRun.trigger.in_(list(triggers)))
    if kind:
        query = query.where(TaskRun.kind == kind)
    if target_id:
        query = query.where(TaskRun.target_id == target_id)
    if position is not None:
        created, run_id = position
        query = query.where(
            tuple_(TaskRun.created_at, TaskRun.id) < tuple_(literal(created), literal(run_id))
        )
    return list(
        session.scalars(
            query.order_by(TaskRun.created_at.desc(), TaskRun.id.desc()).limit(limit + 1)
        ).all()
    )


def page(
    session: Session,
    *,
    space_id: str | None,
    since: datetime | None = None,
    until: datetime | None = None,
    statuses: Sequence[str] = (),
    triggers: Sequence[str] = (),
    kind: str | None = None,
    target_id: str | None = None,
    cursor: str | None = None,
    limit: int = 50,
    visible: Any = None,
    flow_visible: Any = None,
) -> TaskRunPage:

    limit = max(1, min(limit, PAGE_MAX))
    position = decode_cursor(cursor) if cursor else None
    flows = (
        _flow_rows(
            session,
            space_id=space_id,
            since=since,
            until=until,
            statuses=statuses,
            triggers=triggers,
            target_id=target_id,
            position=position,
            limit=limit,
        )
        if kind in (None, "", "workflow") and flow_visible is not None
        else []
    )
    tasks = (
        []
        if kind == "workflow"
        else _task_rows(
            session,
            space_id=space_id,
            since=since,
            until=until,
            statuses=statuses,
            triggers=triggers,
            kind=kind,
            target_id=target_id,
            position=position,
            limit=limit,
        )
    )
    merged: list[tuple[datetime, str, Any]] = [(r.created_at, r.id, r) for r in tasks]
    merged += [(r.started_at, r.id, r) for r in flows]
    merged.sort(key=lambda item: (item[0], item[1]), reverse=True)
    more = len(merged) > limit
    merged = merged[:limit]
    items: list[TaskRunOut] = []
    for _at, _id, row in merged:
        if isinstance(row, TaskRun):
            if visible is None or visible(row):
                items.append(run_out(row))
        elif flow_visible(row.workflow_id):
            items.append(_flow_out(row))
    next_cursor = None
    if more and merged:
        at, last_id, _row = merged[-1]
        next_cursor = base64.urlsafe_b64encode(f"{at.isoformat()}|{last_id}".encode()).decode()
    return TaskRunPage(items=items, next_cursor=next_cursor)
