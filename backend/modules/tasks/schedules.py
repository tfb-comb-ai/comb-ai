from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone
from typing import cast
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from apscheduler.triggers.base import BaseTrigger
from sqlalchemy import Table, delete, select, text
from sqlalchemy.orm import Session

from contracts.dataset_collection import CollectionSchedule, CollectionScheduleSave
from contracts.errors import InvalidRequestError
from contracts.task import TaskSchedule as TaskScheduleOut
from contracts.task import TaskScheduleSave
from core.cron import trigger as cron_trigger
from core.logging import get_logger
from db.models import DatasetCollection
from db.task_models import TaskRun, TaskSchedule

UTC = "UTC"

logger = get_logger(__name__)


def _trigger(cron: str, zone: str) -> BaseTrigger:

    return cron_trigger(cron, zone)


def next_fire(cron: str, zone: str, after: datetime) -> datetime:

    if after.tzinfo is None:
        after = after.replace(tzinfo=timezone.utc)
    start = after.replace(microsecond=0) + timedelta(seconds=1)
    found: datetime | None = _trigger(cron, zone).get_next_fire_time(None, start)
    if found is None:  # pragma: no cover - 五段 cron 总有下一次
        raise InvalidRequestError("这个 cron 表达式算不出下一次时间")
    return found.astimezone(timezone.utc)


def validate(cron: str, zone: str) -> None:
    try:
        ZoneInfo(zone)
    except (ZoneInfoNotFoundError, ValueError):
        raise InvalidRequestError(f"不认识的时区：{zone}") from None
    try:
        _trigger(cron, zone)
    except ValueError:
        raise InvalidRequestError(f"定时刷新的 cron 表达式不合法（五段，按 {zone}）") from None


def find(session: Session, kind: str, target_id: str) -> TaskSchedule | None:
    return session.scalar(
        select(TaskSchedule).where(TaskSchedule.kind == kind, TaskSchedule.target_id == target_id)
    )


def save(
    session: Session,
    *,
    kind: str,
    target_id: str,
    tenant_id: str,
    space_id: str | None,
    body: TaskScheduleSave,
    actor_id: str,
    owner: dict | None = None,
    now: datetime | None = None,
) -> TaskSchedule:

    now = now or datetime.now(timezone.utc)
    upstream = body.trigger_mode == "upstream"
    if upstream and kind != "dataset":
        raise InvalidRequestError("只有数据集的定时任务能选「上游更新后」")
    cron = "" if upstream else body.cron.strip()
    validate("0 * * * *" if upstream else cron, body.timezone)
    if kind == "dataset":
        from modules.tasks import graph

        graph.for_dataset(
            session,
            tenant_id=tenant_id,
            space_id=space_id,
            collection_id=target_id,
            tables=list(body.tables),
            with_upstream=body.with_upstream,
            after=list(body.after),
        )
        if upstream:
            collection = session.get(DatasetCollection, target_id)
            draft = (collection.draft or {}) if collection is not None else {}
            if not _watchable(draft, target_id, list(body.tables)):
                raise InvalidRequestError(
                    "这个数据集（选的表）不读任何共享表，没有上游可等，不能选「上游更新后」"
                )

    from modules.tasks import alerts

    alerts.validate_choice(
        session, tenant_id=tenant_id, space_id=space_id, ids=body.channel_ids, actor_id=actor_id
    )
    row = find(session, kind, target_id)
    reschedule = (
        row is None
        or row.trigger_mode != body.trigger_mode
        or row.cron != cron
        or row.timezone != body.timezone
        or (body.enabled and not row.enabled)
        or row.next_fire_at is None
    )
    if row is None:
        row = TaskSchedule(
            id=str(uuid.uuid4()),
            tenant_id=tenant_id,
            kind=kind,
            target_id=target_id,
            created_by=actor_id,
            consecutive_skips=0,
        )
        session.add(row)
    row.space_id = space_id
    row.cron, row.timezone, row.enabled = cron, body.timezone, body.enabled
    row.tables = sorted(set(body.tables))
    row.retry_max = body.retry_max
    row.retry_interval_seconds = body.retry_interval_seconds
    row.timeout_seconds = body.timeout_seconds
    row.with_upstream, row.after = body.with_upstream, list(body.after)
    row.channel_ids, row.stale_after_hours = list(body.channel_ids), body.stale_after_hours
    if owner is not None:
        row.owner = owner
    row.updated_by, row.updated_at = actor_id, now
    if row.trigger_mode != body.trigger_mode:
        row.upstream_seen, row.upstream_fired_at = None, None
    row.trigger_mode, row.min_interval_seconds = body.trigger_mode, body.min_interval_seconds
    if reschedule:
        row.next_fire_at = now if upstream else next_fire(cron, body.timezone, now)
    session.flush()
    return row


def _watchable(draft: dict, collection_id: str, tables: list[str]) -> bool:
    from contracts.dataset_collection import DatasetCollectionDraft
    from modules.tasks import graph

    try:
        parsed = DatasetCollectionDraft.model_validate(draft)
    except ValueError:
        return True
    return bool(graph.watch(parsed, collection_id, tables or None))


def remove(session: Session, kind: str, target_id: str) -> None:

    row = find(session, kind, target_id)
    if row is not None:
        tenant_id, schedule_id = row.tenant_id, row.id
        session.delete(row)
        session.flush()
        _forget(session, tenant_id, schedule_id)


def remove_by_id(session: Session, schedule_id: str) -> None:

    table = cast("Table", TaskSchedule.__table__)
    tenant_id = session.scalar(select(table.c.tenant_id).where(table.c.id == schedule_id))
    if tenant_id is None:
        return
    session.execute(delete(table).where(table.c.id == schedule_id))
    _forget(session, tenant_id, schedule_id)


def _forget(session: Session, tenant_id: str, schedule_id: str) -> None:

    changed = list(
        session.execute(
            text(
                'UPDATE task_schedule SET "after" = "after" - CAST(:sid AS text) '
                'WHERE tenant_id = :tenant AND "after" @> jsonb_build_array(CAST(:sid AS text)) '
                "RETURNING id"
            ),
            {"sid": schedule_id, "tenant": tenant_id},
        ).scalars()
    )
    if changed:
        logger.warning(
            "task_schedule_after_removed",
            removed=schedule_id,
            schedules=sorted(changed),
            tenant=tenant_id,
        )
        for row in session.identity_map.values():
            if isinstance(row, TaskSchedule) and row.id in changed:
                session.expire(row, ["after"])


def _last_runs(session: Session, ids: list[str]) -> dict[str, TaskRun]:
    if not ids:
        return {}
    rows = session.scalars(
        select(TaskRun)
        .where(TaskRun.schedule_id.in_(ids), TaskRun.status.not_in(("missed",)))
        .distinct(TaskRun.schedule_id)
        .order_by(TaskRun.schedule_id, TaskRun.created_at.desc(), TaskRun.id.desc())
    ).all()
    return {str(r.schedule_id): r for r in rows}


def to_out(
    row: TaskSchedule, last: TaskRun | None = None, as_of: datetime | None = None
) -> TaskScheduleOut:
    return TaskScheduleOut(
        id=row.id,
        space_id=row.space_id,
        kind=row.kind,
        target_id=row.target_id,
        cron=row.cron,
        timezone=row.timezone,
        tables=list(row.tables or []),
        enabled=row.enabled,
        next_fire_at=row.next_fire_at,
        retry_max=row.retry_max,
        retry_interval_seconds=row.retry_interval_seconds,
        timeout_seconds=row.timeout_seconds,
        with_upstream=row.with_upstream,
        after=list(row.after or []),
        channel_ids=list(row.channel_ids or []),
        stale_after_hours=row.stale_after_hours,
        consecutive_skips=row.consecutive_skips,
        trigger_mode=row.trigger_mode,
        min_interval_seconds=row.min_interval_seconds,
        created_by=row.created_by,
        updated_by=row.updated_by,
        created_at=row.created_at,
        updated_at=row.updated_at,
        last_run_id=last.id if last else None,
        last_status=last.status if last else None,
        last_finished_at=last.finished_at if last else None,
        data_as_of=as_of,
    )


def list_space(session: Session, space_id: str | None) -> list[TaskScheduleOut]:

    from modules.tasks.freshness import datasets_as_of

    query = select(TaskSchedule)
    if space_id is not None:
        query = query.where(TaskSchedule.space_id == space_id)
    rows = session.scalars(
        query.order_by(TaskSchedule.space_id, TaskSchedule.kind, TaskSchedule.target_id)
    ).all()
    last = _last_runs(session, [r.id for r in rows])
    as_of = datasets_as_of(session, [r.target_id for r in rows if r.kind == "dataset"])
    return [
        to_out(r, last.get(r.id), as_of.get(r.target_id) if r.kind == "dataset" else None)
        for r in rows
    ]


def dataset_out(row: TaskSchedule | None) -> CollectionSchedule:
    if row is None:
        return CollectionSchedule(cron=None, tables=[])
    return CollectionSchedule(
        cron=row.cron,
        tables=list(row.tables or []),
        set_by=row.updated_by,
        updated_at=row.updated_at,
        timezone=row.timezone,
        schedule_id=row.id,
        next_fire_at=row.next_fire_at,
    )


def dataset_get(session: Session, collection_id: str) -> CollectionSchedule:
    return dataset_out(find(session, "dataset", collection_id))


def _kept(current: TaskSchedule | None) -> dict:

    if current is None:
        return {}
    return {
        "retry_max": current.retry_max,
        "retry_interval_seconds": current.retry_interval_seconds,
        "timeout_seconds": current.timeout_seconds,
        "with_upstream": current.with_upstream,
        "after": list(current.after or []),
        "channel_ids": list(current.channel_ids or []),
        "stale_after_hours": current.stale_after_hours,
        "enabled": current.enabled,
        "min_interval_seconds": current.min_interval_seconds,
    }


def _check_dataset(collection: DatasetCollection, tables: list[str]) -> None:
    if collection.environment_id is not None:
        raise InvalidRequestError("定时刷新只在生产环境的数据集上跑")

    known = {
        t.get("id")
        for t in (collection.draft or {}).get("tables") or []
        if t.get("storage_mode") == "materialized"
    }
    unknown = sorted(set(tables) - known)
    if unknown:
        raise InvalidRequestError("这些表不需要生成数据或不在数据集里：" + "、".join(unknown))


def _check_after_cycle(session: Session, collection_id: str, after: list[str]) -> None:

    seen: set[str] = set()
    path: dict[str, list[str]] = {s: [s] for s in after}
    frontier = list(after)
    while frontier:
        schedule_id = frontier.pop()
        if schedule_id in seen:
            continue
        seen.add(schedule_id)
        row = session.get(TaskSchedule, schedule_id)
        if row is None:
            continue
        if row.kind == "dataset" and row.target_id == collection_id:
            names = " → ".join(path[schedule_id])
            raise InvalidRequestError(
                f"「在…之后」成环：这个数据集的计划 → {names} → 又回到这个数据集的计划；"
                "两边会互相等到超时"
            )
        for upstream in row.after or []:
            if upstream not in path:
                path[upstream] = [*path[schedule_id], upstream]
            frontier.append(upstream)


def dataset_save_full(
    session: Session, collection: DatasetCollection, actor_id: str, body: TaskScheduleSave
) -> TaskSchedule:

    _check_dataset(collection, body.tables)
    for schedule_id in body.after:
        other = session.get(TaskSchedule, schedule_id)

        if (
            other is None
            or other.tenant_id != collection.tenant_id
            or other.space_id != collection.space_id
        ):
            raise InvalidRequestError(f"「在…之后」里的定时任务不存在：{schedule_id}")
        if other.kind == "dataset" and other.target_id == collection.id:
            raise InvalidRequestError("不能声明在自己之后运行")
        if other.trigger_mode == "upstream":
            raise InvalidRequestError(
                "「在…之后」不能选「上游更新后」触发的定时任务（它没有固定的一轮可等）："
                + schedule_id
            )
    _check_after_cycle(session, collection.id, list(body.after))
    return save(
        session,
        kind="dataset",
        target_id=collection.id,
        tenant_id=collection.tenant_id,
        space_id=collection.space_id,
        body=body,
        actor_id=actor_id,
    )


def dataset_save(
    session: Session, collection: DatasetCollection, actor_id: str, body: CollectionScheduleSave
) -> CollectionSchedule:

    cron = (body.cron or "").strip()
    if not cron:
        remove(session, "dataset", collection.id)
        return dataset_out(None)
    _check_dataset(collection, body.tables)
    current = find(session, "dataset", collection.id)
    if current is not None and current.trigger_mode == "upstream":
        raise InvalidRequestError(
            "这个定时任务按「上游更新后」触发，这里只能设按时间的；请到任务中心修改"
        )
    keep = _kept(current)
    row = save(
        session,
        kind="dataset",
        target_id=collection.id,
        tenant_id=collection.tenant_id,
        space_id=collection.space_id,
        body=TaskScheduleSave(
            cron=cron,
            timezone=body.timezone or (current.timezone if current is not None else UTC),
            tables=body.tables,
            **keep,
        ),
        actor_id=actor_id,
    )
    return dataset_out(row)


def environment_cron(session: Session, environment_id: str) -> str | None:
    row = find(session, "environment", environment_id)
    return row.cron if row is not None else None


def environment_save(
    session: Session,
    *,
    environment_id: str,
    tenant_id: str,
    space_id: str,
    cron: str | None,
    actor_id: str,
    owner: dict | None,
) -> None:

    if not cron:
        remove(session, "environment", environment_id)
        return
    current = find(session, "environment", environment_id)

    save(
        session,
        kind="environment",
        target_id=environment_id,
        tenant_id=tenant_id,
        space_id=space_id,
        body=TaskScheduleSave(cron=cron, timezone=UTC, **_kept(current)),
        actor_id=actor_id,
        owner=owner,
    )


def environment_save_full(
    session: Session,
    *,
    environment_id: str,
    tenant_id: str,
    space_id: str,
    body: TaskScheduleSave,
    actor_id: str,
    owner: dict | None,
) -> TaskSchedule:

    if body.tables:
        raise InvalidRequestError("环境级定时任务刷新空间里全部数据集，不能只选几张表")
    keep = _kept(find(session, "environment", environment_id))
    merged = body.model_copy(
        update={
            "tables": [],
            "with_upstream": keep.get("with_upstream", True),
            "after": keep.get("after", []),
        }
    )
    return save(
        session,
        kind="environment",
        target_id=environment_id,
        tenant_id=tenant_id,
        space_id=space_id,
        body=merged,
        actor_id=actor_id,
        owner=owner,
    )
