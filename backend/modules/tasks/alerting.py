from __future__ import annotations

import math
import re
import socket
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import and_, func, or_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session, sessionmaker

from core.error_text import redact
from core.logging import get_logger
from core.settings import Settings
from db.alert_models import HEARTBEATS, ServiceHeartbeat
from db.models import DatasetCollection
from db.space_models import Space
from db.task_models import (
    ACTIVE_RUN,
    RUNS,
    SCHEDULES,
    TaskRun,
    TaskRunEvent,
    TaskRunNode,
    TaskSchedule,
)
from modules.tasks import alerts, records

logger = get_logger(__name__)

REPEAT_EVERY = timedelta(hours=6)

SKIP_STREAK = 2

HEARTBEAT_SECONDS = 30
HEARTBEAT_STALE = timedelta(minutes=3)

OUTAGE_SETTLE = timedelta(minutes=5)

_OMITTED = re.compile(r"还有 (\d+) 次错过")
ERROR_CHARS = 500

NODE_ERROR_CHARS = 2000
LOG_LINES = 12
LOG_LINE_CHARS = 300
BATCH = 200
FINISHED = ("succeeded", "failed", "skipped", "missed", "cancelled")
STATE_OF = {"failure": "failing", "skipping": "skipping", "stale": "stale"}

SEVERITY = {"ok": 0, "skipping": 1, "stale": 2, "failing": 3}


def link(settings: Settings, run_id: str | None) -> str:
    path = f"/tasks?run={run_id}" if run_id else "/tasks"
    base = settings.console_base_url.rstrip("/")
    return f"{base}{path}" if base else path


def _names(session: Session, schedule: TaskSchedule) -> tuple[str, str]:
    space = session.get(Space, schedule.space_id) if schedule.space_id else None
    space_name = space.name if space is not None else (schedule.space_id or "平台级")
    if schedule.kind == "dataset":
        row = session.get(DatasetCollection, schedule.target_id)

        name = (row.draft or {}).get("name") if row is not None else None
        label = f"数据集「{name}」" if name else f"数据集 {schedule.target_id}"
    else:
        label = f"环境 {schedule.target_id} 的定时刷新"
    return space_name, label


def _failed_node(session: Session, run: TaskRun) -> tuple[str | None, str]:
    nodes = session.scalars(
        select(TaskRunNode).where(TaskRunNode.run_id == run.id).order_by(TaskRunNode.position)
    ).all()
    bad = next((n for n in nodes if n.status == "failed"), None) or next(
        (n for n in nodes if n.status == "blocked"), None
    )
    if bad is not None:
        return bad.key, bad.error or run.reason or ""
    return None, run.reason or ""


def _error(text: str, limit: int = ERROR_CHARS) -> str:

    return redact(text or "")[:limit]


def _fenced(text: str) -> str:

    return "```\n" + text.replace("```", "ʼʼʼ").strip("\n") + "\n```"


def _logs(session: Session, run: TaskRun) -> str:

    rows = session.scalars(
        select(TaskRunEvent)
        .where(TaskRunEvent.run_id == run.id)
        .order_by(TaskRunEvent.id.desc())
        .limit(LOG_LINES)
    ).all()
    lines = []
    for row in reversed(rows):
        at = row.created_at.astimezone(timezone.utc) if row.created_at else None
        stamp = f"{at:%H:%M:%S}" if at else ""
        node = f" {row.node_key}" if row.node_key else ""
        text = redact(row.message or "").replace("\n", " ")[:LOG_LINE_CHARS]
        lines.append(f"{stamp} {row.level}{node} {text}".strip())
    return "\n".join(lines)


def compose(
    session: Session,
    settings: Settings,
    event: str,
    schedule: TaskSchedule,
    run: TaskRun | None,
    now: datetime,
) -> tuple[str, str]:
    space_name, label = _names(session, schedule)
    head = {
        "failure": "❌ 定时任务执行失败",
        "recovery": "✅ 定时任务恢复成功",
        "skipping": "⚠️ 定时任务连续没有执行",
        "stale": "⚠️ 数据过期",
    }[event]

    lines = [f"**空间**：{space_name}", f"**对象**：{label}"]
    if run is not None:
        moment = run.scheduled_for or run.created_at
        lines.append(f"**计划时间**：{moment.astimezone(timezone.utc):%Y-%m-%d %H:%M} UTC")
        lines.append(f"**执行编号**：{run.id}")
    if event == "failure" and run is not None:
        node, error = _failed_node(session, run)
        if node:
            lines.append(f"**失败的节点**：{node}")
        if error:
            lines.append("**报错**：\n" + _fenced(_error(error, NODE_ERROR_CHARS)))
        logs = _logs(session, run)
        if logs:
            lines.append("**最近的步骤日志**（UTC）：\n" + _fenced(logs))
    elif event == "skipping" and run is not None:
        lines.append(f"**原因**：{_error(run.reason or '')}")
    elif event == "stale":
        lines.append(f"已超过 {schedule.stale_after_hours} 小时没有成功的执行，数据可能是旧的")
    elif event == "recovery":
        lines.append("之前的问题已经恢复，数据已更新")
    lines.append(f"**查看**：{link(settings, run.id if run is not None else None)}")
    return f"{head}：{space_name} · {label}", "\n".join(lines)


def _targets(session: Session, schedule: TaskSchedule, event: str, previous: str) -> list[str]:

    chosen = list(schedule.channel_ids or [])
    if event == "failure" or (event == "recovery" and previous == "failing"):
        chosen += alerts.global_channels(session, schedule.tenant_id, platform=False)
    return chosen


def _notify(
    session: Session,
    settings: Settings,
    schedule: TaskSchedule,
    event: str,
    run: TaskRun | None,
    now: datetime,
) -> bool:

    previous = schedule.alert_state or "ok"
    if event == "recovery":
        if previous == "ok":
            return False
        schedule.alert_state, schedule.alert_sent_at = "ok", None
    else:
        state = STATE_OF[event]
        if SEVERITY.get(previous, 0) > SEVERITY[state]:
            return False
        last = schedule.alert_sent_at
        if last is not None and last.tzinfo is None:
            last = last.replace(tzinfo=timezone.utc)
        if previous == state and last is not None and now - last < REPEAT_EVERY:
            if run is not None:
                records.event(
                    session,
                    run.id,
                    None,
                    "info",
                    "同样的告警 6 小时内已经发过，这次不再重复发",
                    tenant_id=run.tenant_id,
                )
            return False
        schedule.alert_state, schedule.alert_sent_at = state, now
    title, body = compose(session, settings, event, schedule, run, now)
    sent = alerts.enqueue(
        session,
        tenant_id=schedule.tenant_id,
        channel_ids=_targets(session, schedule, event, previous),
        event=event,
        title=title,
        body=body,
        schedule_id=schedule.id,
        run_id=run.id if run is not None else None,
        now=now,
    )
    if run is not None and sent:
        records.event(
            session,
            run.id,
            None,
            "info",
            f"已发告警到 {len(sent)} 个渠道（{event}）",
            tenant_id=run.tenant_id,
            channels=sent,
        )
    return bool(sent)


def nothing_to_do(run: TaskRun) -> bool:

    return bool((run.plan or {}).get("nothing_to_do"))


def _skip_streak(session: Session, schedule: TaskSchedule) -> int:

    rows = session.execute(
        select(TaskRun.status, TaskRun.plan)
        .where(TaskRun.schedule_id == schedule.id, TaskRun.status.in_(FINISHED))
        .order_by(
            func.coalesce(TaskRun.scheduled_for, TaskRun.created_at).desc(),
            TaskRun.created_at.desc(),
            TaskRun.id.desc(),
        )
        .limit(50)
    ).all()
    streak = 0
    for status, plan in rows:
        if (plan or {}).get("nothing_to_do"):
            continue
        if status == "skipped":
            streak += 1
        elif status in ("cancelled", "missed"):
            continue
        else:
            break
    return streak


def evaluate(
    session: Session, settings: Settings, run: TaskRun, schedule: TaskSchedule, now: datetime
) -> str | None:

    if nothing_to_do(run):
        return None
    if run.status == "failed":
        _notify(session, settings, schedule, "failure", run, now)
        return "failure"
    if run.status == "succeeded":
        return "recovery" if _notify(session, settings, schedule, "recovery", run, now) else None
    if run.status == "skipped" and _skip_streak(session, schedule) >= SKIP_STREAK:
        if SEVERITY.get(schedule.alert_state or "ok", 0) > SEVERITY["skipping"]:
            return None
        _notify(session, settings, schedule, "skipping", run, now)
        return "skipping"
    return None


def collect(
    factory: sessionmaker[Session],
    settings: Settings,
    now: datetime | None = None,
    *,
    only: set[str] | None = None,
) -> int:

    moment = now or datetime.now(timezone.utc)

    query = (
        select(RUNS.c.id, RUNS.c.tenant_id, RUNS.c.schedule_id)
        .where(~RUNS.c.alert_checked, RUNS.c.status.not_in(ACTIVE_RUN), RUNS.c.status != "missed")
        .order_by(RUNS.c.created_at, RUNS.c.id)
        .limit(BATCH)
    )
    if only is not None:
        query = query.where(RUNS.c.id.in_(sorted(only)))
    with factory() as session:
        pending = list(session.execute(query))
    seen = 0
    held: set[str] = set()
    for run_id, tenant, schedule_id in pending:
        if schedule_id is not None and schedule_id in held:
            continue
        try:
            with factory() as session:
                session.info["tenant_id"] = tenant
                run = session.scalar(
                    select(TaskRun)
                    .where(
                        TaskRun.id == run_id,
                        TaskRun.alert_checked.is_(False),
                        TaskRun.status != "missed",
                    )
                    .with_for_update(skip_locked=True)
                )
                if run is None:
                    continue
                schedule = None
                if run.schedule_id is not None:
                    schedule = session.scalar(
                        select(TaskSchedule)
                        .where(TaskSchedule.id == run.schedule_id)
                        .with_for_update(skip_locked=True)
                    )
                    if schedule is None and session.get(TaskSchedule, run.schedule_id) is not None:
                        held.add(run.schedule_id)
                        continue
                if schedule is not None:
                    evaluate(session, settings, run, schedule, moment)
                run.alert_checked = True
                session.commit()
                seen += 1
        except Exception:  # noqa: BLE001
            logger.exception("task_alert_collect_failed", task_run_id=run_id)
            if schedule_id is not None:
                held.add(schedule_id)
            _give_up(factory, run_id, tenant)
    return seen


def _give_up(factory: sessionmaker[Session], run_id: str, tenant: str) -> None:

    try:
        with factory() as session:
            session.info["tenant_id"] = tenant
            run = session.scalar(
                select(TaskRun)
                .where(TaskRun.id == run_id, TaskRun.alert_checked.is_(False))
                .with_for_update(skip_locked=True)
            )
            if run is None:
                return
            run.alert_checked = True
            records.event(
                session,
                run.id,
                None,
                "warning",
                "检查这次执行要不要发告警时出错，这次没有发告警",
                tenant_id=run.tenant_id,
            )
            session.commit()
    except Exception:  # noqa: BLE001
        logger.exception("task_alert_collect_give_up_failed", task_run_id=run_id)


def _fresh(runs: Any) -> Any:

    return or_(
        runs.status == "succeeded",
        and_(runs.status == "skipped", runs.plan["nothing_to_do"].as_boolean().is_(True)),
    )


def check_stale(
    factory: sessionmaker[Session],
    settings: Settings,
    now: datetime | None = None,
    *,
    only: set[str] | None = None,
) -> int:

    moment = now or datetime.now(timezone.utc)
    last_ok = (
        select(func.max(RUNS.c.finished_at))
        .where(RUNS.c.schedule_id == SCHEDULES.c.id, _fresh(RUNS.c))
        .scalar_subquery()
    )
    query = select(
        SCHEDULES.c.id,
        SCHEDULES.c.tenant_id,
        SCHEDULES.c.stale_after_hours,
        SCHEDULES.c.created_at,
        last_ok.label("last_ok"),
    ).where(SCHEDULES.c.enabled, SCHEDULES.c.stale_after_hours.is_not(None))
    if only is not None:
        query = query.where(SCHEDULES.c.id.in_(sorted(only)))
    with factory() as session:
        candidates = [
            r
            for r in session.execute(query)
            if moment - (r.last_ok or r.created_at) > timedelta(hours=r.stale_after_hours)
        ]
    sent = 0
    for row in candidates:
        try:
            with factory() as session:
                session.info["tenant_id"] = row.tenant_id
                schedule = session.scalar(
                    select(TaskSchedule)
                    .where(TaskSchedule.id == row.id)
                    .with_for_update(skip_locked=True)
                )
                if schedule is None or not schedule.enabled or schedule.stale_after_hours is None:
                    continue

                again = session.scalar(
                    select(func.max(TaskRun.finished_at)).where(
                        TaskRun.schedule_id == schedule.id, _fresh(RUNS.c)
                    )
                )
                if moment - (again or schedule.created_at) <= timedelta(
                    hours=schedule.stale_after_hours
                ):
                    continue
                if _notify(session, settings, schedule, "stale", None, moment):
                    sent += 1
                session.commit()
        except Exception:  # noqa: BLE001
            logger.exception("task_alert_stale_failed", schedule_id=row.id)
    return sent


def beat(session: Session, now: datetime | None = None, service: str = "scheduler") -> None:

    moment: Any = now if now is not None else func.now()
    statement = insert(HEARTBEATS).values(
        service=service, host=socket.gethostname()[:200], beat_at=moment
    )
    session.execute(
        statement.on_conflict_do_update(
            index_elements=[HEARTBEATS.c.service],
            set_={"beat_at": moment, "host": statement.excluded.host},
        )
    )


def check_heartbeat(
    factory: sessionmaker[Session],
    settings: Settings,
    now: datetime | None = None,
    service: str = "scheduler",
) -> str | None:

    with factory() as session:
        moment = now if now is not None else session.execute(select(func.now())).scalar_one()
        row = session.scalar(
            select(ServiceHeartbeat)
            .where(ServiceHeartbeat.service == service)
            .with_for_update(skip_locked=True)
        )
        if row is None:
            return None
        stopped = moment - row.beat_at > HEARTBEAT_STALE
        event: str | None = None
        if stopped and row.alerted_at is None:
            event = "heartbeat"
            row.alerted_at = moment
        elif not stopped and row.alerted_at is not None:
            event = "heartbeat_ok"
            row.alerted_at = None
        if event is not None:
            _broadcast(session, settings, event, row, moment)
        session.commit()
        return event


def _broadcast(
    session: Session, settings: Settings, event: str, row: ServiceHeartbeat, now: datetime
) -> None:
    stamp = f"{row.beat_at.astimezone(timezone.utc):%Y-%m-%d %H:%M:%S} UTC"
    if event == "heartbeat":
        title = "【调度器停了】定时任务不会触发"
        body = (
            f"🛑 调度器（{row.host or row.service}）从 {stamp} 起没有心跳，"
            f"已超过 {int(HEARTBEAT_STALE.total_seconds() // 60)} 分钟。\n"
            "定时任务不会触发、构建不会被领走、告警也只剩这一条通道。请检查调度器进程 / 容器。"
        )
    else:
        title = "【调度器恢复】"
        body = (
            f"✅ 调度器（{row.host or row.service}）又有心跳了（{stamp}）。"
            "停的这段时间里错过的定时任务只补最近一次。"
        )
    by_tenant: dict[str, list[str]] = {}
    for channel in session.execute(
        select(alerts.CHANNELS.c.id, alerts.CHANNELS.c.tenant_id).where(
            alerts.CHANNELS.c.space_id.is_(None), alerts.CHANNELS.c.enabled
        )
    ):
        by_tenant.setdefault(channel.tenant_id, []).append(channel.id)
    for tenant, ids in by_tenant.items():
        alerts.enqueue(
            session, tenant_id=tenant, channel_ids=ids, event=event, title=title, body=body, now=now
        )


def _missed_pending() -> tuple[Any, ...]:

    return (~RUNS.c.alert_checked, RUNS.c.status.not_in(ACTIVE_RUN), RUNS.c.status == "missed")


def report_outages(
    factory: sessionmaker[Session],
    settings: Settings,
    now: datetime | None = None,
    *,
    tenants: set[str] | None = None,
) -> int:

    moment = now or datetime.now(timezone.utc)
    query = select(RUNS.c.tenant_id).where(*_missed_pending()).distinct()
    if tenants is not None:
        query = query.where(RUNS.c.tenant_id.in_(sorted(tenants)))
    with factory() as session:
        found = list(session.scalars(query))
    reported = 0
    for tenant in found:
        try:
            with factory() as session:
                session.info["tenant_id"] = tenant
                if _report_outage(session, settings, tenant, moment):
                    reported += 1
                session.commit()
        except Exception:  # noqa: BLE001
            logger.exception("task_outage_report_failed", tenant=tenant)
    return reported


def _report_outage(session: Session, settings: Settings, tenant: str, now: datetime) -> bool:

    session.execute(select(func.pg_advisory_xact_lock(func.hashtext(f"task_outage:{tenant}"))))
    rows = session.execute(
        select(
            RUNS.c.id,
            RUNS.c.schedule_id,
            RUNS.c.target_id,
            RUNS.c.scheduled_for,
            RUNS.c.reason,
            RUNS.c.created_at,
        ).where(RUNS.c.tenant_id == tenant, *_missed_pending())
    ).all()
    if not rows:
        return False
    behind = session.scalar(
        select(SCHEDULES.c.id)
        .where(
            SCHEDULES.c.tenant_id == tenant,
            SCHEDULES.c.enabled.is_(True),
            SCHEDULES.c.next_fire_at <= now,
        )
        .limit(1)
    )
    if behind is not None and now - min(r.created_at for r in rows) < OUTAGE_SETTLE:
        return False

    last = session.scalar(
        select(func.max(RUNS.c.created_at)).where(
            RUNS.c.tenant_id == tenant, RUNS.c.status == "missed", RUNS.c.alert_checked
        )
    )
    fresh = [r for r in rows if last is None or r.scheduled_for is None or r.scheduled_for > last]
    session.execute(
        RUNS.update().where(RUNS.c.id.in_([r.id for r in rows])).values(alert_checked=True)
    )
    if not fresh:
        return False
    start = min(r.scheduled_for or r.created_at for r in fresh)
    back = min(r.created_at for r in fresh)
    minutes = max(1, math.ceil((back - start).total_seconds() / 60))
    plans = len({r.schedule_id or r.target_id for r in fresh})
    times = len(fresh) + sum(
        int(m.group(1)) for r in fresh if (m := _OMITTED.search(r.reason or "")) is not None
    )
    stamp = "%Y-%m-%d %H:%M"
    title = "⚠️ 调度器停过，错过的定时任务没有补跑"
    body = (
        f"⚠️ 调度器停过约 {minutes} 分钟（从 {start.astimezone(timezone.utc):{stamp}} UTC "
        f"到 {back.astimezone(timezone.utc):{stamp}} UTC），{plans} 个计划错过了 {times} 次执行，"
        "错过的都没有执行，也不会自动补跑，等各自下一个计划时间点照常跑。\n"
        "要现在补上，请到任务中心对相应的计划「立即运行」。\n"
        f"查看：{link(settings, None)}"
    )
    return bool(
        alerts.enqueue(
            session,
            tenant_id=tenant,
            channel_ids=alerts.global_channels(session, tenant, platform=True),
            event="heartbeat",
            title=title,
            body=body,
            now=now,
        )
    )


def scheduler_tick(
    factory: sessionmaker[Session], settings: Settings, now: datetime | None = None
) -> dict[str, Any]:

    return {
        "outages": report_outages(factory, settings, now),
        "collected": collect(factory, settings, now),
        "sent": alerts.deliver(factory, settings, now),
    }


def watch_tick(
    factory: sessionmaker[Session], settings: Settings, now: datetime | None = None
) -> dict[str, Any]:

    return {
        "heartbeat": check_heartbeat(factory, settings, now),
        "stale": check_stale(factory, settings, now),
        "sent": alerts.deliver(factory, settings, now),
    }
