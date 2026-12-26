from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any

import structlog
from sqlalchemy import Select, select
from sqlalchemy.orm import Session, sessionmaker

from contracts.errors import AppError
from core.logging import get_logger
from core.settings import Settings
from db.code_models import CodeDeployment
from db.models import CollectionJob, CollectionSnapshot, DatasetCollection
from db.task_models import ACTIVE_RUN, RUNS, TaskRun, TaskRunNode, TaskSchedule
from modules.data_platform import job_slots
from modules.tasks import records, schedules

logger = get_logger(__name__)

TERMINAL = ("succeeded", "failed", "blocked", "skipped")


MAX_CRASHES = 5


STOP_WAIT_SECONDS = 600
NOT_OK = ("failed", "blocked", "skipped")

SCHEDULED = ("schedule", "catchup", "upstream")

FLOW_ACTIVE = ("queued", "running", "waiting")


def plan_for(session: Session, schedule: Any) -> dict[str, Any]:

    from modules.tasks import graph

    return graph.plan(session, schedule)


@dataclass
class _Step:
    session: Session
    settings: Settings
    run: TaskRun
    nodes: dict[str, TaskRunNode]
    now: datetime
    changed: bool = False

    def event(self, node: TaskRunNode | None, level: str, message: str, **detail: Any) -> None:
        records.event(
            self.session,
            self.run.id,
            node.key if node is not None else None,
            level,
            message,
            tenant_id=self.run.tenant_id,
            **detail,
        )
        self.changed = True

    def start(self, node: TaskRunNode) -> None:
        node.started_at = node.started_at or self.now

    def succeed(self, node: TaskRunNode, message: str, **detail: Any) -> None:
        node.status, node.finished_at, node.error = "succeeded", self.now, None
        node.next_attempt_at = None
        node.detail = {**(node.detail or {}), **detail}
        self.event(node, "info", message)

    def fail(self, node: TaskRunNode, error: str, *, retryable: bool) -> None:

        history = list((node.detail or {}).get("attempts") or [])
        history.append({"attempt": node.attempt, "job_id": node.job_id, "error": error[:2000]})
        node.detail = {**(node.detail or {}), "attempts": history}
        node.error = error
        if retryable and node.attempt <= self.run.retry_max and not self.run.cancel_requested:
            wait = self.run.retry_interval_seconds
            node.status = "waiting"
            node.next_attempt_at = self.now + timedelta(seconds=wait)
            self.event(
                node,
                "warning",
                f"第 {node.attempt} 次失败：{error}；{wait} 秒后重试"
                f"（第 {node.attempt + 1} 次，最多 {self.run.retry_max + 1} 次）",
            )
            return
        node.status, node.finished_at = "failed", self.now
        suffix = f"（已试 {node.attempt} 次）" if retryable and node.attempt > 1 else ""
        self.event(node, "error", f"失败{suffix}：{error}")

    def wait(self, node: TaskRunNode, reason: str) -> None:

        if node.status != "waiting" or (node.detail or {}).get("waiting") != reason:
            node.status = "waiting"
            node.detail = {**(node.detail or {}), "waiting": reason}
            self.event(node, "info", f"等待：{reason}")


def _schedule_of(step: _Step) -> TaskSchedule | None:
    return step.session.get(TaskSchedule, step.run.schedule_id) if step.run.schedule_id else None


def _dataset(step: _Step, node: TaskRunNode) -> None:
    if node.status in ("pending", "waiting"):
        if node.next_attempt_at is not None and step.now < node.next_attempt_at:
            return
        _enqueue_dataset(step, node)
        return
    job = step.session.get(CollectionJob, node.job_id) if node.job_id else None
    if job is None:
        step.fail(node, "构建作业不见了", retryable=True)
        return
    if job.status in ("queued", "running"):
        return
    if job.status == "success":
        snapshot = (
            step.session.get(CollectionSnapshot, job.snapshot_id) if job.snapshot_id else None
        )
        rows = {
            table_id: int((table or {}).get("rows") or 0)
            for table_id, table in ((snapshot.tables if snapshot else {}) or {}).items()
        }
        number = snapshot.number if snapshot else None
        recomputed = _recomputed(node, snapshot)
        step.succeed(
            node,
            f"构建成功：第 {number} 版数据可用" if number else "构建成功",
            snapshot_id=job.snapshot_id,
            snapshot_number=number,
            rows=rows,
            inputs=dict(job.input_versions or {}),
            **({"recomputed": recomputed} if recomputed else {}),
        )
        if recomputed:
            step.event(
                node,
                "info",
                "没选的表里一起重算了："
                + "；".join(f"{t}（{why}）" for t, why in recomputed.items()),
            )
        return
    if job.status == "cancelled" and not step.run.cancel_requested:
        step.fail(node, f"构建作业被取消了（{job.error or '已取消'}）", retryable=False)
        return
    step.fail(node, f"构建失败：{job.error or job.status}", retryable=True)


def _enqueue_dataset(step: _Step, node: TaskRunNode) -> None:

    from modules.data_platform import collection_jobs

    session, run, collection_id = step.session, step.run, str(node.target_id)
    collections = DatasetCollection.__table__
    record = session.execute(
        select(collections.c.deleted_at, collections.c.environment_id).where(
            collections.c.id == collection_id
        )
    ).first()
    if record is None:
        if run.schedule_id:
            schedules.remove_by_id(session, run.schedule_id)
        reason = "数据集已不存在，定时刷新已删除"
        logger.warning(
            "dataset_schedule_removed",
            collection_id=collection_id,
            tenant=run.tenant_id,
            task_run_id=run.id,
            reason=reason,
        )
        step.fail(node, reason, retryable=False)
        return
    failure = None
    if record.deleted_at is not None:
        failure = "数据集在回收站里，这次没有刷新；定时保留着，数据集恢复后照常"
    elif record.environment_id is not None:
        failure = "只在生产环境的数据集上跑定时刷新"
    elif session.get(DatasetCollection, collection_id) is None:
        failure = "定时任务看不到这个数据集，这次没有刷新；定时保留着"
    chosen = list((node.detail or {}).get("tables") or [])
    planned = dict((node.detail or {}).get("added") or {})
    published = _published(session, collection_id)
    if published is not None:
        generated = {t.id for t in published.tables if t.storage_mode == "materialized"}
        planned = {t: r for t, r in planned.items() if t in generated}
    added: dict[str, str] = {}
    if failure is None:
        try:
            with session.begin_nested():
                job = collection_jobs.enqueue_refresh(
                    session,
                    collection_id=collection_id,
                    actor_id=run.actor_id,
                    trigger="schedule" if run.trigger in SCHEDULED else "manual",
                    tables=_tables(chosen, planned) or None,
                    task_run_id=run.id,
                    pins=_landed_pins(step, node, published) or None,
                )
                added = _consistent(session, job, chosen, planned)
        except AppError as exc:
            failure = exc.message
    if failure is not None:
        logger.error(
            "dataset_schedule_failed",
            collection_id=collection_id,
            tenant=run.tenant_id,
            task_run_id=run.id,
            reason=failure,
        )
        step.fail(node, failure, retryable=False)
        return
    node.attempt += 1
    node.job_id, node.status, node.next_attempt_at = job.id, "running", None
    step.start(node)
    if added:
        node.detail = {**(node.detail or {}), "added": added}
        step.event(
            node,
            "info",
            "只选了部分表，为保证同一版数据一致，一起重算："
            + "；".join(f"{t}（{why}）" for t, why in added.items()),
        )
    step.event(node, "info", f"已入队构建作业 {job.id}（第 {node.attempt} 次）", job_id=job.id)


def _tables(chosen: list[str], added: dict[str, str]) -> list[str]:
    if not chosen:
        return []
    return sorted({*chosen, *added})


def _consistent(
    session: Session, job: CollectionJob, chosen: list[str], planned: dict[str, str]
) -> dict[str, str]:

    from contracts.dataset_collection import DatasetCollectionDraft
    from modules.data_platform import collection_snapshots
    from modules.tasks import graph

    if not chosen:
        return {}
    assert job.definition_revision is not None
    draft = DatasetCollectionDraft.model_validate(job.definition)
    base = collection_snapshots.base_for(
        session, job.collection_id, kind="refresh", revision=job.definition_revision
    )
    pinned = {k: v for k, v in (job.input_versions or {}).items() if v}
    moved = {
        t: "读的表资产已经出了新版本（和上一版构建时读的不同）"
        for t in collection_snapshots.moved_inputs(session, job.collection_id, base, draft, pinned)
    }
    _grown, found = graph.expand_tables(draft, sorted({*chosen, *planned}), set(), moved)
    added = {**{t: r for t, r in found.items() if t not in chosen}, **planned}
    wanted = _tables(chosen, added)
    if sorted(job.requested_tables or []) != wanted:
        job.requested_tables = wanted
        session.flush()
    return {t: added[t] for t in wanted if t in added}


def _recomputed(node: TaskRunNode, snapshot: CollectionSnapshot | None) -> dict[str, str]:

    chosen = set((node.detail or {}).get("tables") or [])
    if not chosen or snapshot is None:
        return {}
    added = dict((node.detail or {}).get("added") or {})
    return {
        table_id: added.get(table_id)
        or "构建时发现它读的数据换了版本（或读了这次重算的表），一起重算"
        for table_id, item in sorted((snapshot.tables or {}).items())
        if table_id not in chosen and (item or {}).get("origin") in ("built", "cascade")
    }


def _published(session: Session, collection_id: str) -> Any:

    from contracts.dataset_collection import DatasetCollectionDraft
    from db.models import CollectionRevision

    collections = DatasetCollection.__table__
    revision = session.scalar(
        select(collections.c.published_revision).where(collections.c.id == collection_id)
    )
    stored = session.get(CollectionRevision, (collection_id, revision)) if revision else None
    if stored is None:
        return None
    try:
        return DatasetCollectionDraft.model_validate(stored.definition)
    except ValueError:
        return None


def _landed_pins(step: _Step, node: TaskRunNode, published: Any) -> dict[str, str]:

    from db.models import DataVersion
    from modules.tasks import graph

    landed: dict[str, set[str]] = {}
    for key in node.after:
        upstream = step.nodes.get(key)
        if upstream is not None and upstream.kind == "workflow" and upstream.status == "succeeded":
            for asset, version in ((upstream.detail or {}).get("landed") or {}).items():
                landed.setdefault(asset, set()).add(str(version))
    if not landed or published is None:
        return {}
    reads = graph.reads(published)
    versions = DataVersion.__table__
    pins: dict[str, str] = {}
    for asset, candidates in landed.items():
        if asset not in reads:
            continue
        rows = step.session.execute(
            select(versions.c.version_id, versions.c.created_at, versions.c.is_current).where(
                versions.c.source_id == asset,
                versions.c.status == "ready",
                (versions.c.version_id.in_(sorted(candidates))) | versions.c.is_current.is_(True),
            )
        ).all()
        mine = [r for r in rows if r.version_id in candidates]
        if not mine:
            continue
        newest = max(mine, key=lambda r: r.created_at)
        current = next((r for r in rows if r.is_current), None)
        if current is not None and current.created_at > newest.created_at:
            continue
        pins[asset] = newest.version_id
    return pins


def _models(step: _Step, node: TaskRunNode) -> None:

    from modules.data_platform import collection_jobs, collection_snapshots
    from modules.semantic_models import service

    session = step.session
    if node.status == "pending":
        node.status = "running"
        step.start(node)
        step.event(node, "info", "开始切换模型")
    upstream = [step.nodes[k] for k in node.after if step.nodes[k].kind == "dataset"]

    failed = {
        str(item.target_id): item.error or item.status
        for item in upstream
        if item.status != "succeeded"
    }
    upstream = [item for item in upstream if item.status == "succeeded"]
    snapshots: list[CollectionSnapshot] = []
    for item in upstream:
        sid = (item.detail or {}).get("snapshot_id")
        snapshot = session.get(CollectionSnapshot, sid) if sid else None
        number = (item.detail or {}).get("snapshot_number")
        if snapshot is None or snapshot.status != "ready":
            step.fail(
                node,
                f"数据集 {item.target_id} 的第 {number} 版已不可用（被回收或作废），模型没有切换",
                retryable=False,
            )
            return
        missing = collection_snapshots.unpublished_tables(session, snapshot)
        if missing:
            step.wait(
                node,
                f"发布到查询库：数据集 {item.target_id} 第 {snapshot.number} 版的表 "
                + "、".join(missing)
                + " 的副本还没发布",
            )
            return
        snapshots.append(snapshot)
    deploying = collection_jobs.deploying_collections(session)
    busy = [s.collection_id for s in snapshots if s.collection_id in deploying]
    if busy:
        step.wait(node, "模型切换在等环境里进行中的部署结束（数据集 " + "、".join(busy) + "）")
        return
    results: list[dict[str, Any]] = []
    blocked: list[str] = []
    numbers = {s.collection_id: s.number for s in snapshots}

    for collection_id, outcome in service.follow_datasets(
        session, step.settings, snapshots, failed
    ):
        results.append({"collection_id": collection_id, **outcome.model_dump()})
        if outcome.status == "blocked":
            line = f"模型 {outcome.model_id}：{outcome.reason}"
            if line not in blocked:
                blocked.append(line)
        elif outcome.status == "advanced":
            step.event(
                node,
                "info",
                f"模型 {outcome.model_id} 切到了数据集 {collection_id} "
                f"第 {numbers[collection_id]} 版",
            )
    node.detail = {**(node.detail or {}), "models": results, "waiting": ""}
    moved = any(r["status"] != "blocked" for r in results)
    if failed and not moved:
        node.status, node.finished_at = "blocked", step.now
        node.error = "上游没有成功，未执行：" + "、".join(f"dataset:{c}" for c in sorted(failed))
        if blocked:
            node.error += "；" + "；".join(blocked)
        step.event(node, "warning", node.error)
        return
    if blocked:
        step.fail(node, "模型切换失败：" + "；".join(blocked), retryable=False)
        return
    step.succeed(
        node,
        "模型已切到新数据" if results else "没有已发布模型绑着这些数据集，不用切换",
    )


def _environment(step: _Step, node: TaskRunNode) -> None:

    from modules.codebase import deploy

    session, run = step.session, step.run
    if node.status in ("pending", "waiting"):
        if node.next_attempt_at is not None and step.now < node.next_attempt_at:
            return
        schedule = _schedule_of(step)
        owner = (
            dict(schedule.owner or {})
            if run.trigger in SCHEDULED and schedule is not None
            else {"actor_type": "user", "actor_id": run.actor_id, "tenant_id": run.tenant_id}
        )
        result = deploy.enqueue_scheduled_refresh(session, str(node.target_id), owner)
        if result.outcome == "gone":
            if run.schedule_id:
                schedules.remove_by_id(session, run.schedule_id)
            step.fail(node, "环境已不存在，定时刷新已删除", retryable=False)
            return
        if result.deployment_id is None:
            node.status, node.finished_at, node.error = "skipped", step.now, result.reason
            step.event(node, "warning", f"跳过：{result.reason}")
            return
        node.attempt += 1
        node.job_id, node.status, node.next_attempt_at = result.deployment_id, "running", None
        step.start(node)
        step.event(
            node, "info", f"已排部署 {result.deployment_id}（只刷新数据，第 {node.attempt} 次）"
        )
        return
    row = session.get(CodeDeployment, node.job_id) if node.job_id else None
    if row is None:
        step.fail(node, "部署记录不见了", retryable=True)
        return
    if row.status in ("pending", "queued", "running"):
        return
    if row.status == "succeeded":
        step.succeed(node, "环境刷新完成", deployment_id=row.id)
        return
    step.fail(node, f"环境刷新失败：{row.error or row.status}", retryable=True)


def _check(step: _Step, node: TaskRunNode) -> None:

    if node.status == "pending":
        node.status = "running"
        step.start(node)
    if (node.detail or {}).get("schedule"):
        _check_schedule(step, node)
    elif (node.detail or {}).get("workflow"):
        _check_workflow(step, node)
    else:
        _check_dataset(step, node)


def _flow_runs(workflow_id: str, tenant_id: str) -> Select:

    from db.models import WorkflowRun

    runs = WorkflowRun.__table__
    return select(runs.c.id, runs.c.status, runs.c.error, runs.c.version).where(
        runs.c.workflow_id == workflow_id,
        runs.c.tenant_id == tenant_id,
        runs.c.version > 0,
        runs.c.until_node.is_(None),
        runs.c.request["kind"].astext == "workflow",
    )


def _check_workflow(step: _Step, node: TaskRunNode) -> None:

    from db.models import Workflow, WorkflowRun

    if node.status == "pending":
        node.status = "running"
        step.start(node)
    session, workflow_id = step.session, str(node.target_id)
    runs = WorkflowRun.__table__
    active = session.execute(
        _flow_runs(workflow_id, step.run.tenant_id).where(runs.c.status.in_(FLOW_ACTIVE)).limit(1)
    ).first()
    if active is not None:
        step.wait(node, f"等上游工作流 {workflow_id} 正在跑的运行（{active.id}）结束")
        return
    from modules.flow.repository import TERMINAL_RUN_STATUSES

    finished = tuple(s for s in TERMINAL_RUN_STATUSES if s != "cancelled")
    last = session.execute(
        _flow_runs(workflow_id, step.run.tenant_id)
        .where(runs.c.status.in_(finished))
        .order_by(runs.c.started_at.desc())
        .limit(1)
    ).first()
    if last is not None and last.status == "failed":
        flows = Workflow.__table__
        owner = session.execute(select(flows.c.space_id).where(flows.c.id == workflow_id)).first()
        foreign = owner is None or owner.space_id != step.run.space_id
        why = "（报错在它所在的空间里看）" if foreign else f"（{(last.error or '失败')[:500]}）"
        step.fail(
            node,
            f"上游工作流 {workflow_id} 最近一次运行失败{why}，之后还没有成功过",
            retryable=False,
        )
        return
    step.succeed(node, f"上游工作流 {workflow_id} 照它落地的当前版本读")


def _workflow(step: _Step, node: TaskRunNode) -> None:

    from db.models import WorkflowRun

    session, run = step.session, step.run
    if (node.detail or {}).get("demoted"):
        _check_workflow(step, node)
        return
    if node.status in ("pending", "waiting"):
        if node.next_attempt_at is not None and step.now < node.next_attempt_at:
            return
        _enqueue_workflow(step, node)
        return
    row = session.get(WorkflowRun, node.job_id) if node.job_id else None
    if row is None:
        step.fail(node, "工作流运行记录不见了", retryable=True)
        return
    session.refresh(row)
    if row.status in FLOW_ACTIVE:
        return
    if row.status == "success":
        landed, stale = _landed(session, node, row)
        step.succeed(
            node,
            f"工作流运行成功（{row.id}，写入 {row.rows_written} 行）"
            + (f"；这次没有给 {'、'.join(stale)} 落地新版本，下游照当前版本读" if stale else ""),
            workflow_run_id=row.id,
            rows_written=row.rows_written,
            landed=landed,
        )
        return
    if row.status == "cancelled" and not run.cancel_requested:
        step.fail(node, f"工作流运行被停止了（{row.id}）", retryable=False)
        return
    error = (row.error or row.status)[:1000]
    step.fail(node, f"工作流运行失败（{row.id}）：{error}", retryable=True)


def _landed(session: Session, node: TaskRunNode, flow_run: Any) -> tuple[dict[str, str], list[str]]:

    from db.models import DataVersion

    versions = DataVersion.__table__
    landed: dict[str, str] = {}
    stale: list[str] = []
    started = flow_run.started_at
    for asset in (node.detail or {}).get("assets") or []:
        exact = (
            session.scalar(
                select(versions.c.version_id).where(
                    versions.c.source_id == asset,
                    versions.c.version_id == flow_run.version_id,
                    versions.c.status == "ready",
                )
            )
            if flow_run.version_id
            else None
        )
        if exact is not None:
            landed[asset] = exact
            continue
        current = session.execute(
            select(versions.c.version_id, versions.c.created_at).where(
                versions.c.source_id == asset,
                versions.c.is_current.is_(True),
                versions.c.status == "ready",
            )
        ).first()
        if current is not None and started is not None and current.created_at >= started:
            landed[asset] = current.version_id
        else:
            stale.append(asset)
    return landed, stale


def _enqueue_workflow(step: _Step, node: TaskRunNode) -> None:

    from db.models import AppUser, Workflow
    from modules.flow import repository as flow_repository
    from modules.tasks import graph

    session, run, workflow_id = step.session, step.run, str(node.target_id)
    flows = Workflow.__table__

    flow = session.execute(
        select(
            flows.c.published_version, flows.c.enabled, flows.c.environment_id, flows.c.deleted_at
        )
        .where(flows.c.id == workflow_id, flows.c.tenant_id == run.tenant_id)
        .with_for_update()
    ).first()
    failure = None
    if flow is None or flow.deleted_at is not None:
        failure = "工作流已不存在或在回收站里"
    elif flow.environment_id is not None:
        failure = "只替生产环境的工作流运行"
    elif flow.published_version is None:
        failure = "工作流还没发布过，不替它运行"
    elif not flow.enabled:
        failure = "工作流已停用，不替它运行"
    if failure is not None:
        step.fail(node, failure, retryable=False)
        return
    scheduled = run.trigger in SCHEDULED
    if not scheduled:
        person = graph.actor_principal(session, run.tenant_id, run.actor_id)
        if not graph.runner(session, person)(workflow_id):
            node.detail = {**(node.detail or {}), "demoted": True}
            step.event(
                node,
                "info",
                "发起人不能运行这条工作流（要平台管理员和它的「运行」权限），这次只检查它",
            )
            _check_workflow(step, node)
            return
    from db.models import WorkflowRun

    assert flow is not None
    version = int(flow.published_version)
    runs = WorkflowRun.__table__

    adopted = session.execute(
        _flow_runs(workflow_id, run.tenant_id)
        .where(runs.c.status.in_(FLOW_ACTIVE))
        .where(runs.c.version == version)
        .order_by(runs.c.started_at)
        .limit(1)
    ).first()
    if adopted is not None:
        job_id, text = str(adopted.id), f"这条工作流已有一次运行没结束，等它（{adopted.id}）"
    else:
        account = None if scheduled else session.get(AppUser, run.actor_id)
        try:
            with session.begin_nested():
                created = flow_repository.enqueue_run(
                    session,
                    workflow_id=workflow_id,
                    version=version,
                    trigger_type="schedule" if scheduled else "manual",
                    tenant_id=run.tenant_id,
                    actor_id="scheduler" if scheduled else run.actor_id,
                    actor_role="" if account is None else str(account.role or ""),
                    request={"kind": "workflow", "draft": False, "params": {}},
                )
        except AppError as exc:
            step.fail(node, exc.message, retryable=False)
            return
        job_id, text = created.id, f"已触发工作流运行 {created.id}"
    node.attempt += 1
    node.job_id, node.status, node.next_attempt_at = job_id, "running", None
    step.start(node)
    step.event(node, "info", f"{text}（第 {node.attempt} 次）", workflow_run_id=job_id)


def _check_dataset(step: _Step, node: TaskRunNode) -> None:
    session, collection_id = step.session, str(node.target_id)
    jobs = CollectionJob.__table__
    building = session.scalar(
        select(jobs.c.id).where(
            jobs.c.collection_id == collection_id,
            jobs.c.kind.in_(("refresh", "publish")),
            jobs.c.status.in_(("queued", "running")),
            jobs.c.deployment_id.is_(None),
            jobs.c.change_id.is_(None),
        )
    )
    if building is not None:
        step.wait(node, f"等上游数据集 {collection_id} 正在跑的构建（{building}）结束")
        return
    last = session.execute(
        select(jobs.c.id, jobs.c.status, jobs.c.error)
        .where(
            jobs.c.collection_id == collection_id,
            jobs.c.kind.in_(("refresh", "publish")),
            jobs.c.status.in_(("failed", "success")),
            jobs.c.deployment_id.is_(None),
            jobs.c.change_id.is_(None),
        )
        .order_by(jobs.c.created_at.desc())
        .limit(1)
    ).first()
    if last is not None and last.status == "failed":
        collections = DatasetCollection.__table__
        owner = session.execute(
            select(collections.c.space_id).where(collections.c.id == collection_id)
        ).first()

        foreign = owner is None or owner.space_id != step.run.space_id
        why = "（报错在它所在的空间里看）" if foreign else f"（{last.error or '失败'}）"
        step.fail(
            node,
            f"上游数据集 {collection_id} 最近一次构建失败{why}，之后还没有成功过",
            retryable=False,
        )
        return
    from modules.data_platform import collection_snapshots

    current = collection_snapshots.latest_ready(session, collection_id)
    number = current.number if current is not None else None
    step.succeed(
        node,
        f"上游数据集 {collection_id} 照当前版本读" + (f"（第 {number} 版）" if number else ""),
        snapshot_number=number,
    )


def _check_schedule(step: _Step, node: TaskRunNode) -> None:
    session, run = step.session, step.run
    other = session.get(TaskSchedule, str(node.target_id))
    if other is None:
        step.fail(node, f"声明在它之后运行的计划 {node.target_id} 已不存在", retryable=False)
        return

    previous = session.scalar(
        select(TaskRun.created_at)
        .where(
            TaskRun.schedule_id == run.schedule_id,
            TaskRun.created_at < run.created_at,
            TaskRun.status.not_in(("missed", "skipped")),
            TaskRun.trigger.in_(("schedule", "catchup")),
        )
        .order_by(TaskRun.created_at.desc())
        .limit(1)
    )
    since = previous or (run.created_at - timedelta(days=1))
    latest = session.execute(
        select(TaskRun.id, TaskRun.status)
        .where(TaskRun.schedule_id == other.id, TaskRun.created_at > since)
        .where(TaskRun.status.not_in(("missed",)))
        .order_by(TaskRun.created_at.desc())
        .limit(1)
    ).first()
    if latest is None:
        step.wait(node, f"等计划 {other.id}（{other.kind} {other.target_id}）这一轮执行")
        return
    if latest.status in ACTIVE_RUN:
        step.wait(node, f"等计划 {other.id} 正在跑的执行（{latest.id}）结束")
        return
    if latest.status == "succeeded":
        step.succeed(node, f"计划 {other.id} 这一轮已成功（{latest.id}）", run_id=latest.id)
        return
    step.fail(
        node,
        f"声明在它之后运行的计划 {other.id} 这一轮没有成功（{latest.status}）",
        retryable=False,
    )


HANDLERS: dict[str, Callable[[_Step, TaskRunNode], None]] = {
    "dataset": _dataset,
    "models": _models,
    "environment": _environment,
    "check": _check,
    "workflow": _workflow,
}


def _cancel_jobs(step: _Step) -> bool:

    from modules.data_platform import collection_jobs

    pending = False
    for node in step.nodes.values():
        if node.status != "running" or not node.job_id or node.kind != "dataset":
            continue
        job = step.session.get(CollectionJob, node.job_id)
        if job is None or job.status not in ("queued", "running"):
            continue
        if not job.cancel_requested:
            collection_jobs.request_cancel(step.session, job.id)
            step.event(node, "info", f"已请求取消构建作业 {job.id}")
        step.session.refresh(job)
        if job.status in ("queued", "running"):
            pending = True
    return pending


def _stop(step: _Step, *, timed_out: bool) -> None:

    still_running = False
    if _cancel_jobs(step):
        run = step.run
        since_text = (run.plan or {}).get("stop_since")
        if since_text is None:
            run.plan = {**(run.plan or {}), "stop_since": step.now.isoformat()}
            run.waiting = "等在跑的构建作业停下"
            return
        since = datetime.fromisoformat(since_text)
        if (step.now - since).total_seconds() <= STOP_WAIT_SECONDS:
            run.waiting = "等在跑的构建作业停下"
            return
        still_running = True
    cancelled = step.run.cancel_requested and not timed_out
    minutes = step.run.timeout_seconds // 60
    why = "已取消" if cancelled else f"整次执行超时（{minutes} 分钟）"
    if still_running:
        why += (
            f"；等了 {STOP_WAIT_SECONDS // 60} 分钟构建作业仍在运行，"
            "它结束后的结果不会被这次执行采用"
        )
    for node in step.nodes.values():
        if node.status in TERMINAL:
            continue
        if node.status == "running" and node.kind == "dataset" and node.job_id:
            job = step.session.get(CollectionJob, node.job_id)
            if job is not None and job.status == "success":
                _dataset(step, node)
                continue
        if node.status == "running" and node.kind == "environment":
            why_node = f"{why}；部署 {node.job_id} 不能中途取消，照常进行"
        elif node.status == "running" and node.kind == "workflow" and node.job_id:
            why_node = f"{why}；工作流运行 {node.job_id} 照常进行"
        elif node.status in ("running", "waiting"):
            why_node = why
        else:
            node.status, node.finished_at, node.error = "skipped", step.now, f"{why}，未执行"
            step.event(node, "info", node.error)
            continue
        node.status, node.finished_at, node.error = "failed", step.now, why_node
        step.event(node, "error", why_node)
    _finish(step, "cancelled" if cancelled else "failed", why)


def _finish(step: _Step, status: str, reason: str | None) -> None:
    run = step.run
    built = any(n.kind == "dataset" and n.status == "succeeded" for n in step.nodes.values())
    switched = any(n.kind == "models" and n.status == "succeeded" for n in step.nodes.values())
    partly = any(
        r.get("status") == "advanced"
        for n in step.nodes.values()
        if n.kind == "models"
        for r in (n.detail or {}).get("models") or []
    )
    if status in ("failed", "cancelled") and built and not switched:
        note = (
            "部分模型没有切换（绑了这次没成功的数据集），仍在用上一版；"
            "下一次成功执行（或一次普通刷新）后切换"
            if partly
            else "模型没有切换，仍在用上一版；下一次成功执行（或一次普通刷新）后切换"
        )
        reason = f"{reason}；{note}" if reason else note
    if reason is None and status == "succeeded":
        reason = run.reason
    run.status, run.finished_at, run.reason, run.waiting = status, step.now, reason, None
    level = "info" if status in ("succeeded", "skipped") else "error"
    text = {"succeeded": "执行成功", "skipped": "执行跳过", "cancelled": "执行已取消"}.get(
        status, "执行失败"
    )
    step.event(None, level, f"{text}：{reason}" if reason else text)
    if status in ("failed",):
        logger.error(
            "task_run_failed",
            task_run_id=run.id,
            kind=run.kind,
            target_id=run.target_id,
            reason=reason,
        )


def _step_run(session: Session, settings: Settings, run: TaskRun, now: datetime) -> bool:
    nodes = {
        n.key: n
        for n in session.scalars(
            select(TaskRunNode)
            .where(TaskRunNode.run_id == run.id)
            .order_by(TaskRunNode.position)
            .execution_options(populate_existing=True)
        )
    }
    step = _Step(session, settings, run, nodes, now)
    if run.status == "queued":
        run.status, run.started_at = "running", now
        step.event(None, "info", "开始执行")

    started = run.started_at or run.created_at or now
    if started.tzinfo is None:
        started = started.replace(tzinfo=timezone.utc)
    timed_out = (now - started).total_seconds() > run.timeout_seconds
    if run.cancel_requested or timed_out:
        _stop(step, timed_out=timed_out)
        return step.changed
    for node in nodes.values():
        if node.status in TERMINAL:
            continue
        ups = [nodes[k] for k in node.after if k in nodes]
        if node.kind == "models" and ups:
            if any(u.status not in TERMINAL for u in ups):
                continue
            if any(u.status == "succeeded" for u in ups):
                _handle(step, node)
                continue
        if any(u.status in NOT_OK for u in ups):
            node.status, node.finished_at = "blocked", now
            node.error = "上游没有成功，未执行：" + "、".join(
                u.key for u in ups if u.status in NOT_OK
            )
            step.event(node, "warning", node.error)
            continue
        if all(u.status == "succeeded" for u in ups):
            _handle(step, node)
    if all(n.status in TERMINAL for n in nodes.values()):
        failed = [n for n in nodes.values() if n.status in ("failed", "blocked")]
        if failed:
            first = next((n for n in failed if n.status == "failed"), failed[0])
            _finish(step, "failed", f"{first.key}：{first.error}")
        elif nodes and all(n.status == "skipped" for n in nodes.values()):
            _finish(step, "skipped", next(iter(nodes.values())).error)
        else:
            _finish(step, "succeeded", None)
    return step.changed


def _handle(step: _Step, node: TaskRunNode) -> None:

    try:
        with step.session.begin_nested():
            HANDLERS[node.kind](step, node)
    except Exception as exc:  # noqa: BLE001
        logger.exception("task_run_node_crashed", task_run_id=step.run.id, node=node.key)
        step.session.refresh(node)
        node.attempt += 1
        step.start(node)
        step.fail(node, f"意外错误：{type(exc).__name__}: {str(exc)[:500]}", retryable=True)


def _active(factory: sessionmaker[Session], only: set[str] | None) -> list[tuple[str, str]]:
    runs = RUNS
    query = select(runs.c.id, runs.c.tenant_id).where(runs.c.status.in_(ACTIVE_RUN))
    if only is not None:
        query = query.where(runs.c.id.in_(sorted(only)))
    with factory() as session:
        return [
            (str(r.id), str(r.tenant_id))
            for r in session.execute(query.order_by(runs.c.created_at))
        ]


def advance(
    factory: sessionmaker[Session],
    settings: Settings,
    now: datetime | None = None,
    *,
    only: set[str] | None = None,
) -> int:

    changed = 0
    for run_id, tenant in _active(factory, only):
        with structlog.contextvars.bound_contextvars(task_run_id=run_id):
            try:
                with factory() as session:
                    session.info["tenant_id"] = tenant
                    run = session.scalar(
                        select(TaskRun)
                        .where(TaskRun.id == run_id)
                        .with_for_update(skip_locked=True)
                        .execution_options(populate_existing=True)
                    )
                    if run is None or run.status not in ACTIVE_RUN:
                        continue
                    if _step_run(session, settings, run, now or datetime.now(timezone.utc)):
                        changed += 1
                    if (run.plan or {}).get("crashes"):
                        run.plan = {**run.plan, "crashes": 0}
                    session.commit()
            except Exception as exc:  # noqa: BLE001
                logger.exception("task_run_advance_crashed", task_run_id=run_id)
                _note_crash(
                    factory,
                    settings,
                    run_id,
                    tenant,
                    f"{type(exc).__name__}: {exc}",
                    now or datetime.now(timezone.utc),
                )
    return changed


def _note_crash(
    factory: sessionmaker[Session],
    settings: Settings,
    run_id: str,
    tenant: str,
    error: str,
    now: datetime,
) -> None:

    try:
        with factory() as session:
            session.info["tenant_id"] = tenant
            run = session.scalar(
                select(TaskRun).where(TaskRun.id == run_id).with_for_update(skip_locked=True)
            )
            if run is None or run.status not in ACTIVE_RUN:
                return
            crashes = int((run.plan or {}).get("crashes") or 0) + 1
            run.plan = {**(run.plan or {}), "crashes": crashes}
            run.started_at = run.started_at or run.created_at or now
            started = run.started_at
            if started.tzinfo is None:
                started = started.replace(tzinfo=timezone.utc)
            timed_out = (now - started).total_seconds() > run.timeout_seconds
            run.waiting = f"推进时出错（{error[:300]}），调度器每轮重试（连续第 {crashes} 次）"
            if crashes >= MAX_CRASHES or timed_out:
                nodes = {
                    n.key: n
                    for n in session.scalars(
                        select(TaskRunNode)
                        .where(TaskRunNode.run_id == run.id)
                        .order_by(TaskRunNode.position)
                    )
                }
                step = _Step(session, settings, run, nodes, now)
                why = (
                    f"整次执行超时（{run.timeout_seconds // 60} 分钟），"
                    f"推进时一直出错：{error[:300]}"
                    if timed_out
                    else f"推进时连续 {crashes} 次出错：{error[:300]}"
                )
                _give_up(step, why)
            session.commit()
    except Exception:  # noqa: BLE001
        logger.exception("task_run_note_failed", task_run_id=run_id)


def _give_up(step: _Step, why: str) -> None:

    from modules.data_platform import collection_jobs

    for node in step.nodes.values():
        if node.status in TERMINAL:
            continue
        if node.status == "running" and node.kind == "dataset" and node.job_id:
            job = step.session.get(CollectionJob, node.job_id)
            if job is not None and job.status in ("queued", "running") and not job.cancel_requested:
                try:
                    with step.session.begin_nested():
                        collection_jobs.request_cancel(step.session, job.id)
                except Exception:  # noqa: BLE001
                    logger.exception("task_run_cancel_job_failed", job_id=job.id)
        if node.status in ("running", "waiting"):
            node.status, node.finished_at, node.error = "failed", step.now, why
        else:
            node.status, node.finished_at, node.error = "skipped", step.now, f"{why}，未执行"
        step.event(node, "error" if node.status == "failed" else "info", node.error)
    _finish(step, "failed", why)


def active_run(session: Session, schedule: TaskSchedule) -> TaskRun | None:

    return session.scalar(
        select(TaskRun)
        .where(
            TaskRun.tenant_id == schedule.tenant_id,
            TaskRun.kind == schedule.kind,
            TaskRun.target_id == schedule.target_id,
            TaskRun.status.in_(ACTIVE_RUN),
        )
        .order_by(TaskRun.created_at)
        .limit(1)
    )


def start(
    session: Session,
    schedule: TaskSchedule,
    *,
    trigger: str,
    actor_id: str,
    retry_of: str | None = None,
    now: datetime | None = None,
) -> TaskRun:

    session.execute(select(TaskSchedule.id).where(TaskSchedule.id == schedule.id).with_for_update())
    current = active_run(session, schedule)
    if current is not None:
        return current
    job_slots.require_slot(session, actor_id)
    moment = now or datetime.now(timezone.utc)
    run_id = records.create_run(
        session,
        schedule,
        trigger=trigger,
        status="queued",
        plan=plan_for(session, schedule),
        actor_id=actor_id,
        retry_of=retry_of,
        now=moment,
    )
    assert run_id is not None
    word = "重试" if trigger == "retry" else "立即运行"
    from db.models import AppUser

    person = session.get(AppUser, actor_id)
    who = (person.display_name or person.code) if person is not None else None
    records.event(
        session,
        run_id,
        None,
        "info",
        f"{who or actor_id} 点了「{word}」" + (f"（重试 {retry_of}）" if retry_of else ""),
        tenant_id=schedule.tenant_id,
    )
    session.flush()
    row = session.get(TaskRun, run_id)
    assert row is not None
    return row


def request_cancel(session: Session, run: TaskRun) -> TaskRun:

    if run.status in ACTIVE_RUN and not run.cancel_requested:
        run.cancel_requested = True
        records.event(session, run.id, None, "info", "请求取消", tenant_id=run.tenant_id)
        session.flush()
    return run
