from __future__ import annotations

from collections import deque
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from core.logging import get_logger
from db.task_models import ACTIVE_RUN, RUNS, SCHEDULES
from modules.tasks import records
from modules.tasks.graph import NothingToRefreshError
from modules.tasks.schedules import next_fire

logger = get_logger(__name__)


SCAN_LIMIT = 100

MISSED_RECORDED = 20

CATCHUP_GRACE = timedelta(minutes=5)

_COUNT_LIMIT = 100_000

UPSTREAM_POLL = timedelta(seconds=60)


class _AlreadyFiredError(Exception): ...


@dataclass(frozen=True)
class Fired:
    run_id: str
    schedule_id: str
    status: str
    trigger: str
    scheduled_for: datetime


def _due_times(
    cron: str, zone: str, first: datetime, now: datetime
) -> tuple[list[datetime], int, datetime]:

    recent: deque[datetime] = deque(maxlen=MISSED_RECORDED + 1)
    total, current = 0, first
    while current <= now:
        recent.append(current)
        total += 1
        if total >= _COUNT_LIMIT:
            recent.clear()
            current = next_fire(cron, zone, now - timedelta(days=7))
            while current <= now:
                recent.append(current)
                total += 1
                current = next_fire(cron, zone, current)
            break
        current = next_fire(cron, zone, current)
    return list(recent), total, current


def _plan(session: Session, schedule: Any) -> dict:
    from modules.tasks.executor import plan_for

    return plan_for(session, schedule)


def _fire_one(session: Session, row: Any, now: datetime) -> list[Fired]:
    schedule_id = str(row.id)
    cron, zone = row.cron, row.timezone
    times, total, upcoming = _due_times(cron, zone, row.next_fire_at, now)
    latest = times[-1]
    on_time = now - latest <= CATCHUP_GRACE

    missed = times[:-1] if on_time else times
    omitted = total - len(times)
    fired: list[Fired] = []
    runs = RUNS
    for index, slot in enumerate(missed):
        reason = (
            "错过：这个计划时间点调度器没有在运行，没有执行（错过的不补跑，等下一个计划时间点）"
        )
        if index == 0 and omitted:
            reason += f"；在这之前还有 {omitted} 次错过，没有逐条记录"
        run_id = records.create_run(
            session,
            row,
            trigger="schedule",
            status="missed",
            plan={},
            scheduled_for=slot,
            reason=reason,
            now=now,
        )
        if run_id is not None:
            records.event(
                session,
                run_id,
                None,
                "warning",
                reason,
                tenant_id=row.tenant_id,
            )
            fired.append(Fired(run_id, schedule_id, "missed", "schedule", slot))
    schedules = SCHEDULES
    if not on_time:
        if not any(f.scheduled_for == latest for f in fired):
            raise _AlreadyFiredError(schedule_id)
        session.execute(
            update(schedules).where(schedules.c.id == schedule_id).values(next_fire_at=upcoming)
        )
        return fired
    late = bool(missed) or bool(omitted)
    trigger = "schedule"
    active = session.scalar(
        select(runs.c.id)
        .where(
            runs.c.tenant_id == row.tenant_id,
            runs.c.kind == row.kind,
            runs.c.target_id == row.target_id,
            runs.c.status.in_(ACTIVE_RUN),
        )
        .order_by(runs.c.created_at)
        .limit(1)
    )
    if active is not None:
        skips = int(row.consecutive_skips or 0) + 1
        reason = f"跳过：上一次执行（{active}）仍在运行，这一次不叠加；已连续跳过 {skips} 次"
        run_id = records.create_run(
            session,
            row,
            trigger=trigger,
            status="skipped",
            plan={},
            scheduled_for=latest,
            reason=reason,
            now=now,
        )
        if run_id is not None:
            records.event(session, run_id, None, "warning", reason, tenant_id=row.tenant_id)
            fired.append(Fired(run_id, schedule_id, "skipped", trigger, latest))
    else:
        skips = 0
        try:
            with session.begin_nested():
                plan = _plan(session, row)
        except NothingToRefreshError as exc:
            fired += _nothing_to_do(session, row, trigger, latest, exc.message, now)
        else:
            fired += _queue(session, row, trigger, latest, plan, total, late, now)
    if not any(f.scheduled_for == latest for f in fired):
        raise _AlreadyFiredError(schedule_id)
    session.execute(
        update(schedules)
        .where(schedules.c.id == schedule_id)
        .values(next_fire_at=upcoming, consecutive_skips=skips)
    )
    return fired


def _nothing_to_do(
    session: Session, row: Any, trigger: str, latest: datetime, why: str, now: datetime
) -> list[Fired]:
    reason = f"跳过：{why}，这一次没有要做的"
    run_id = records.create_run(
        session,
        row,
        trigger=trigger,
        status="skipped",
        plan={
            "nodes": [],
            "edges": [],
            "notes": [reason],
            "unchecked_upstreams": [],
            "nothing_to_do": True,
        },
        scheduled_for=latest,
        reason=reason,
        now=now,
    )
    if run_id is None:
        return []
    records.event(session, run_id, None, "info", reason, tenant_id=row.tenant_id)
    return [Fired(run_id, str(row.id), "skipped", trigger, latest)]


def _queue(
    session: Session,
    row: Any,
    trigger: str,
    latest: datetime,
    plan: dict,
    total: int,
    late: bool,
    now: datetime,
) -> list[Fired]:
    note = (
        f"定时触发（计划时间 {latest.isoformat()}）；之前错过的 {total - 1} 次没有补跑"
        if total > 1
        else None
    )
    run_id = records.create_run(
        session,
        row,
        trigger=trigger,
        status="queued",
        plan=plan,
        scheduled_for=latest,
        reason=note,
        actor_id=row.updated_by or row.created_by,
        now=now,
    )
    if run_id is None:
        return []
    records.event(
        session,
        run_id,
        None,
        "info",
        note or f"定时触发（计划时间 {latest.isoformat()}）",
        tenant_id=row.tenant_id,
    )
    return [Fired(run_id, str(row.id), "queued", trigger, latest)]


def _fill_missing_next(session: Session, now: datetime) -> None:

    rows = session.execute(
        select(SCHEDULES.c.id, SCHEDULES.c.cron, SCHEDULES.c.timezone, SCHEDULES.c.trigger_mode)
        .where(SCHEDULES.c.enabled.is_(True), SCHEDULES.c.next_fire_at.is_(None))
        .with_for_update(skip_locked=True)
    ).all()
    for row in rows:
        if row.trigger_mode == "upstream":
            session.execute(
                update(SCHEDULES).where(SCHEDULES.c.id == row.id).values(next_fire_at=now)
            )
            continue
        try:
            upcoming = next_fire(row.cron, row.timezone, now)
        except Exception as exc:  # noqa: BLE001
            logger.error("task_schedule_fire_failed", schedule_id=row.id, error=str(exc))
            continue
        session.execute(
            update(SCHEDULES).where(SCHEDULES.c.id == row.id).values(next_fire_at=upcoming)
        )


def fire_due(session: Session, now: datetime) -> list[Fired]:

    schedules = SCHEDULES
    _fill_missing_next(session, now)
    due = session.execute(
        select(schedules)
        .where(schedules.c.enabled.is_(True), schedules.c.next_fire_at <= now)
        .order_by(schedules.c.next_fire_at)
        .limit(SCAN_LIMIT)
        .with_for_update(skip_locked=True)
    ).all()
    fired: list[Fired] = []
    for row in due:
        if row.trigger_mode == "upstream":
            try:
                with session.begin_nested():
                    fired += _fire_upstream(session, row, now)
            except Exception as exc:  # noqa: BLE001
                logger.error(
                    "task_schedule_fire_failed",
                    schedule_id=row.id,
                    tenant=row.tenant_id,
                    error=f"{type(exc).__name__}: {exc}",
                )
                session.execute(
                    update(schedules)
                    .where(schedules.c.id == row.id)
                    .values(next_fire_at=now + UPSTREAM_POLL)
                )
            continue
        try:
            with session.begin_nested():
                fired += _fire_one(session, row, now)
        except _AlreadyFiredError:
            logger.info("task_schedule_already_fired", schedule_id=row.id)
            _move_on(session, row, now)
        except Exception as exc:  # noqa: BLE001
            error = f"{type(exc).__name__}: {exc}"
            logger.error(
                "task_schedule_fire_failed",
                schedule_id=row.id,
                tenant=row.tenant_id,
                error=error,
            )
            fired += _record_failure(session, row, now, error)
    return fired


def _move_on(session: Session, row: Any, now: datetime) -> None:

    try:
        upcoming = next_fire(row.cron, row.timezone, now)
    except Exception as exc:  # noqa: BLE001
        logger.error("task_schedule_disabled", schedule_id=row.id, error=str(exc))
        session.execute(update(SCHEDULES).where(SCHEDULES.c.id == row.id).values(enabled=False))
        return
    session.execute(update(SCHEDULES).where(SCHEDULES.c.id == row.id).values(next_fire_at=upcoming))


def _record_failure(session: Session, row: Any, now: datetime, error: str) -> list[Fired]:

    fired: list[Fired] = []
    try:
        with session.begin_nested():
            times, _, _ = _due_times(row.cron, row.timezone, row.next_fire_at, now)
            slot = times[-1]
            reason = f"触发时出错，这一次没有执行：{error[:500]}"
            run_id = records.create_run(
                session,
                row,
                trigger="schedule",
                status="failed",
                plan={},
                scheduled_for=slot,
                reason=reason,
                now=now,
            )
            if run_id is not None:
                records.event(session, run_id, None, "error", reason, tenant_id=row.tenant_id)
                fired.append(Fired(run_id, str(row.id), "failed", "schedule", slot))
    except Exception:  # noqa: BLE001
        logger.exception("task_schedule_failure_not_recorded", schedule_id=row.id)
    _move_on(session, row, now)
    return fired


def _watched(session: Session, row: Any) -> set[str] | None:

    from contracts.dataset_collection import DatasetCollectionDraft
    from db.models import DatasetCollection
    from modules.tasks import graph

    table = DatasetCollection.__table__
    record = session.execute(
        select(table.c.draft).where(
            table.c.id == row.target_id,
            table.c.tenant_id == row.tenant_id,
            table.c.deleted_at.is_(None),
        )
    ).first()
    if record is None:
        return None
    try:
        draft = DatasetCollectionDraft.model_validate(record.draft)
    except ValueError:
        return None
    return graph.watch(draft, str(row.target_id), list(row.tables or []) or None)


def _current(session: Session, assets: set[str]) -> dict[str, tuple[str, datetime] | None]:

    from db.models import DataVersion

    found: dict[str, tuple[str, datetime] | None] = {asset: None for asset in assets}
    if not assets:
        return found
    versions = DataVersion.__table__
    for r in session.execute(
        select(versions.c.source_id, versions.c.version_id, versions.c.created_at).where(
            versions.c.source_id.in_(sorted(assets)),
            versions.c.is_current.is_(True),
            versions.c.status == "ready",
        )
    ):
        found[r.source_id] = (r.version_id, r.created_at)
    return found


def _consumed(session: Session, collection_id: str, asset: str, version: str) -> bool:

    from db.models import CollectionJob

    jobs = CollectionJob.__table__
    used = session.execute(
        select(jobs.c.input_versions)
        .where(
            jobs.c.collection_id == collection_id,
            jobs.c.kind.in_(("refresh", "publish")),
            jobs.c.status == "success",
            jobs.c.change_id.is_(None),
        )
        .order_by(jobs.c.finished_at.desc().nulls_last(), jobs.c.created_at.desc())
        .limit(1)
    ).first()
    return used is not None and (used.input_versions or {}).get(asset) == version


def _chain_of(session: Session, asset: str, version: str) -> tuple[str | None, list[str]]:

    from db.models import CollectionJob, CollectionOutput

    outputs, jobs = CollectionOutput.__table__, CollectionJob.__table__
    run_id = session.scalar(
        select(jobs.c.task_run_id)
        .join(outputs, outputs.c.job_id == jobs.c.id)
        .where(outputs.c.asset_id == asset, outputs.c.version_id == version)
        .limit(1)
    )
    producer = (
        session.execute(select(RUNS.c.schedule_id, RUNS.c.plan).where(RUNS.c.id == run_id)).first()
        if run_id is not None
        else None
    )
    if producer is None:
        return None, []
    return producer.schedule_id, list((producer.plan or {}).get("upstream_chain") or [])


def _fire_upstream(session: Session, row: Any, now: datetime) -> list[Fired]:

    schedule_id = str(row.id)
    values: dict[str, Any] = {"next_fire_at": now + UPSTREAM_POLL}
    fired: list[Fired] = []
    assets = _watched(session, row)
    current = _current(session, assets or set())
    observed = {asset: (item[0] if item else None) for asset, item in current.items()}
    seen = dict(row.upstream_seen) if row.upstream_seen is not None else None
    changed = sorted(
        asset
        for asset, version in observed.items()
        if seen is not None and asset in seen and version is not None and seen[asset] != version
    )
    real: dict[str, list[str]] = {}
    for asset in changed:
        version = str(observed[asset])
        if _consumed(session, str(row.target_id), asset, version):
            continue
        producer, chain = _chain_of(session, asset, version)
        if producer is not None and producer != schedule_id and schedule_id in chain:
            continue
        real[asset] = chain + ([producer] if producer else [])
    if seen is None or not real:
        values["upstream_seen"] = observed
    else:
        interval = timedelta(seconds=int(row.min_interval_seconds or 600))
        last = row.upstream_fired_at
        if last is not None and now < last + interval:
            values["next_fire_at"] = last + interval
        elif _active(session, row) is not None:
            pass
        else:
            made = _fire_changes(session, row, now, current, real)
            if made:
                fired += made
                values.update(upstream_seen=observed, upstream_fired_at=now, consecutive_skips=0)

    session.execute(update(SCHEDULES).where(SCHEDULES.c.id == row.id).values(**values))
    return fired


def _active(session: Session, row: Any) -> str | None:
    return session.scalar(
        select(RUNS.c.id)
        .where(
            RUNS.c.tenant_id == row.tenant_id,
            RUNS.c.kind == row.kind,
            RUNS.c.target_id == row.target_id,
            RUNS.c.status.in_(ACTIVE_RUN),
        )
        .order_by(RUNS.c.created_at)
        .limit(1)
    )


def _fire_changes(
    session: Session,
    row: Any,
    now: datetime,
    current: dict[str, tuple[str, datetime] | None],
    real: dict[str, list[str]],
) -> list[Fired]:

    from modules.tasks import graph

    slot = now
    versions = {a: (current[a] or ("", now))[0] for a in real}
    names = "、".join(f"{a}（{versions[a]}）" for a in sorted(real)[:5])
    more = f" 等 {len(real)} 张" if len(real) > 5 else ""
    reason = f"上游更新后触发：{names}{more} 出了新版本"
    chain = sorted({*(s for c in real.values() for s in c), str(row.id)})
    try:
        with session.begin_nested():
            plan = graph.plan(session, row, fresh=set(real))
    except Exception as exc:  # noqa: BLE001
        error = f"{type(exc).__name__}: {exc}"
        logger.error("task_schedule_fire_failed", schedule_id=row.id, error=error)
        run_id = records.create_run(
            session,
            row,
            trigger="upstream",
            status="failed",
            plan={},
            scheduled_for=slot,
            reason=f"{reason}；触发时出错，这一次没有执行：{error[:500]}",
            now=now,
        )
        return [Fired(run_id, str(row.id), "failed", "upstream", slot)] if run_id else []
    plan = {**plan, "upstream_chain": chain, "upstream_changes": versions}
    run_id = records.create_run(
        session,
        row,
        trigger="upstream",
        status="queued",
        plan=plan,
        scheduled_for=slot,
        reason=reason,
        actor_id=row.updated_by or row.created_by,
        now=now,
    )
    if run_id is None:
        return []
    records.event(session, run_id, None, "info", reason, tenant_id=row.tenant_id)
    return [Fired(run_id, str(row.id), "queued", "upstream", slot)]
