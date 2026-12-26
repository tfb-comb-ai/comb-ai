from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from contracts.errors import RateLimitedError
from db.models import AppUser, CollectionJob, ExportJobRecord, LandingJob, WorkflowRun
from db.task_models import ACTIVE_RUN, TaskRun

MAX_JOBS = 2
FULL = f"同时最多运行 {MAX_JOBS} 个任务，请等前面的完成"

NO_HEARTBEAT = timedelta(hours=6)
_ONCE = "signup_jobs_once"


def active_jobs(session: Session, actor_id: str) -> int:

    since = datetime.now(timezone.utc) - NO_HEARTBEAT
    counts = (
        select(func.count())
        .select_from(CollectionJob)
        .where(
            CollectionJob.actor_id == actor_id,
            CollectionJob.status.in_(("queued", "running")),
            CollectionJob.deployment_id.is_(None),
            CollectionJob.task_run_id.is_(None),
            CollectionJob.follow.is_(None),
        ),
        select(func.count())
        .select_from(LandingJob)
        .where(
            LandingJob.actor_id == actor_id,
            LandingJob.status.in_(("queued", "running")),
            or_(LandingJob.status == "queued", LandingJob.created_at > since),
        ),
        select(func.count())
        .select_from(ExportJobRecord)
        .where(
            ExportJobRecord.requested_by == actor_id,
            ExportJobRecord.actor_type == "user",
            ExportJobRecord.status.in_(("pending", "running")),
            or_(ExportJobRecord.status == "pending", ExportJobRecord.started_at > since),
        ),
        select(func.count())
        .select_from(WorkflowRun)
        .where(
            WorkflowRun.actor_id == actor_id,
            WorkflowRun.status.in_(("queued", "running")),
            WorkflowRun.trigger_type == "manual",
        ),
        select(func.count())
        .select_from(TaskRun)
        .where(
            TaskRun.actor_id == actor_id,
            TaskRun.status.in_(ACTIVE_RUN),
            TaskRun.trigger.in_(("manual", "retry")),
        ),
    )
    return sum(int(session.scalar(q) or 0) for q in counts)


def require_slot(session: Session, actor_id: str) -> None:

    user = session.execute(
        select(AppUser.self_signup, AppUser.role).where(AppUser.id == actor_id)
    ).first()
    if user is None or not user.self_signup or user.role == "admin":
        return
    session.execute(select(func.pg_advisory_xact_lock(func.hashtext(f"signup-jobs:{actor_id}"))))
    once = session.info.get(_ONCE)
    if once is not None and actor_id in once:
        return
    if active_jobs(session, actor_id) >= MAX_JOBS:
        raise RateLimitedError(FULL, params={"reason": "signup_jobs"})
    if once is not None:
        once.add(actor_id)


@contextmanager
def as_one(session: Session) -> Iterator[None]:

    session.info[_ONCE] = set()
    try:
        yield
    finally:
        session.info.pop(_ONCE, None)
