from __future__ import annotations

import json
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import desc, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from contracts.errors import ConflictError, ErrorCode, InvalidRequestError, not_found
from contracts.flow import FlowRunResult, FlowSpec
from core.logging import get_logger
from db.models import Workflow, WorkflowNodeRun, WorkflowRun, WorkflowVersion
from modules.data_platform import job_slots

logger = get_logger(__name__)

DRAFT = 0


def list_workflows(session: Session) -> list[Workflow]:
    return list(session.execute(select(Workflow).order_by(Workflow.name)).scalars())


def get_workflow(session: Session, workflow_id: str) -> Workflow:
    record = session.get(Workflow, workflow_id)
    if record is None:
        raise not_found(ErrorCode.SOURCE_NOT_FOUND, f"工作流不存在: {workflow_id}")
    return record


def exists(session: Session, workflow_id: str) -> bool:
    return session.get(Workflow, workflow_id) is not None


def save_workflow(
    session: Session,
    *,
    workflow_id: str,
    name: str,
    description: str = "",
    enabled: bool = True,
    schedule: str | None = None,
    error_handlers: list[dict] | None = None,
    space_id: str | None = None,
    folder_id: str | None = None,
    create_only: bool = False,
) -> Workflow:

    record = None if create_only else session.get(Workflow, workflow_id)
    if record is None:
        record = Workflow(id=workflow_id)
    record.name = name
    record.description = description
    record.enabled = enabled
    record.schedule = schedule or None
    record.space_id = space_id or None
    record.folder_id = folder_id
    if error_handlers is not None:
        record.error_handlers = error_handlers
    record.updated_at = datetime.now(timezone.utc)
    if create_only:
        try:
            with session.begin_nested():
                session.add(record)
                session.flush()
        except IntegrityError as exc:
            if getattr(exc.orig, "sqlstate", None) != "23505":
                raise
            raise ConflictError("工作流标识已被使用，请选择其他标识") from exc
    else:
        session.add(record)
        session.flush()
    return record


def delete_workflow(session: Session, workflow_id: str) -> None:
    session.delete(get_workflow(session, workflow_id))


def save_draft(
    session: Session, workflow_id: str, spec: FlowSpec, *, actor_id: str = ""
) -> WorkflowVersion:

    get_workflow(session, workflow_id)
    draft = session.execute(
        select(WorkflowVersion).where(
            WorkflowVersion.workflow_id == workflow_id, WorkflowVersion.version == DRAFT
        )
    ).scalar_one_or_none()
    if draft is None:
        draft = WorkflowVersion(id=str(uuid.uuid4()), workflow_id=workflow_id, version=DRAFT)
        session.add(draft)
    draft.graph = spec.model_dump(mode="json")
    draft.actor_id = actor_id
    draft.created_at = datetime.now(timezone.utc)
    session.flush()
    return draft


def publish(
    session: Session, workflow_id: str, *, actor_id: str, note: str = ""
) -> WorkflowVersion:

    workflow = get_workflow(session, workflow_id)
    draft = get_version(session, workflow_id, DRAFT)

    highest = session.execute(
        select(func.max(WorkflowVersion.version)).where(WorkflowVersion.workflow_id == workflow_id)
    ).scalar()
    next_version = (highest or 0) + 1

    published = WorkflowVersion(
        id=str(uuid.uuid4()),
        workflow_id=workflow_id,
        version=next_version,
        graph=draft.graph,
        note=note,
        actor_id=actor_id,
    )
    session.add(published)
    workflow.published_version = next_version
    workflow.updated_at = datetime.now(timezone.utc)
    session.flush()
    logger.info("workflow_published", workflow_id=workflow_id, version=next_version)
    return published


def get_version(session: Session, workflow_id: str, version: int) -> WorkflowVersion:
    record = session.execute(
        select(WorkflowVersion).where(
            WorkflowVersion.workflow_id == workflow_id, WorkflowVersion.version == version
        )
    ).scalar_one_or_none()
    if record is None:
        label = "草稿" if version == DRAFT else f"版本 {version}"
        raise not_found(ErrorCode.VERSION_NOT_FOUND, f"{workflow_id} 没有{label}")
    return record


def list_versions(session: Session, workflow_id: str) -> list[WorkflowVersion]:
    return list(
        session.execute(
            select(WorkflowVersion)
            .where(WorkflowVersion.workflow_id == workflow_id)
            .order_by(desc(WorkflowVersion.version))
        ).scalars()
    )


def spec_of(session: Session, workflow_id: str, version: int) -> FlowSpec:

    from modules.flow import graph as graph_module

    return graph_module.migrate_configs(
        graph_module.normalize(
            FlowSpec.model_validate(get_version(session, workflow_id, version).graph)
        )
    )


def resolve_runnable_version(session: Session, workflow_id: str, *, prefer_draft: bool) -> int:

    workflow = get_workflow(session, workflow_id)
    if prefer_draft:
        return DRAFT
    if workflow.published_version is None:
        raise InvalidRequestError(
            f"「{workflow.name}」还没有发布过版本，调度无从跑起。先发布一版。",
            code=ErrorCode.INVALID_CONFIG,
        )
    return workflow.published_version


def enqueue_run(
    session: Session,
    *,
    workflow_id: str,
    version: int,
    trigger_type: str,
    actor_id: str,
    request: dict[str, Any],
    until_node: str | None = None,
    tenant_id: str = "default",
    actor_type: str = "user",
    actor_role: str = "",
    request_ip: str | None = None,
    request_user_agent: str | None = None,
    require_workflow: bool = True,
) -> WorkflowRun:

    workflow = session.scalar(
        select(Workflow)
        .where(Workflow.id == workflow_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if workflow is None and require_workflow:
        raise not_found(ErrorCode.SOURCE_NOT_FOUND, "工作流不存在或已移入回收站")
    if trigger_type == "manual":
        for queued in session.scalars(
            select(WorkflowRun).where(
                WorkflowRun.workflow_id == workflow_id,
                WorkflowRun.tenant_id == tenant_id,
                WorkflowRun.status == "queued",
                WorkflowRun.trigger_type == "manual",
                WorkflowRun.actor_id == actor_id,
                WorkflowRun.version == version,
            )
        ):
            if queued.request == request and queued.until_node == until_node:
                return queued
        job_slots.require_slot(session, actor_id)
    run = WorkflowRun(
        id=str(uuid.uuid4()),
        workflow_id=workflow_id,
        version=version,
        trigger_type=trigger_type,
        status="queued",
        tenant_id=tenant_id,
        actor_type=actor_type,
        actor_id=actor_id,
        request_ip=request_ip,
        request_user_agent=request_user_agent,
        actor_role=actor_role,
        started_at=datetime.now(timezone.utc),
        request=request,
        until_node=until_node,
        lane=lane_of(session, workflow_id),
    )
    session.add(run)
    session.flush()
    return run


TERMINAL_RUN_STATUSES: tuple[str, ...] = ("success", "failed", "cancelled")

HEARTBEAT_SECONDS = 5.0
STALE_AFTER_SECONDS = 45.0


def claim_next_run(
    session: Session,
    *,
    worker_id: str = "",
    busy_lanes: set[str] | None = None,
    tenant_limit: int = 0,
) -> WorkflowRun | None:

    now = datetime.now(timezone.utc)

    due = select(WorkflowRun).where(
        WorkflowRun.status == "waiting", WorkflowRun.next_check_at <= now
    )

    waiting_lanes = select(WorkflowRun.lane).where(WorkflowRun.status == "waiting")
    queued = select(WorkflowRun).where(
        WorkflowRun.status == "queued", WorkflowRun.lane.not_in(waiting_lanes)
    )
    full = (
        select(WorkflowRun.tenant_id)
        .where(WorkflowRun.status == "running")
        .group_by(WorkflowRun.tenant_id)
        .having(func.count() >= tenant_limit)
    )
    run = None
    for statement in (due, queued):
        if busy_lanes:
            statement = statement.where(WorkflowRun.lane.not_in(busy_lanes))
        if tenant_limit > 0:
            statement = statement.where(WorkflowRun.tenant_id.not_in(full))
        run = session.execute(
            statement.order_by(WorkflowRun.started_at).limit(1).with_for_update(skip_locked=True)
        ).scalar_one_or_none()
        if run is not None:
            break
    if run is None:
        return None

    if run.cancel_requested:
        run.status = "cancelled"
        run.finished_at = now
        run.error = "排队时被取消"
        session.flush()
        return None

    run.status = "running"
    run.worker_id = worker_id
    run.claimed_at = now
    run.heartbeat_at = now
    run.next_check_at = None

    timeout = _timeout_of(session, run.workflow_id, run.tenant_id)
    run.deadline_at = now + timedelta(seconds=timeout) if timeout > 0 else None
    session.flush()
    return run


def _timeout_of(session: Session, workflow_id: str, tenant_id: str) -> int:

    table = Workflow.__table__
    value = session.scalar(
        select(table.c.timeout_seconds).where(
            table.c.id == workflow_id, table.c.tenant_id == tenant_id
        )
    )
    return value or 0


def lane_of(session: Session, workflow_id: str) -> str:

    workflow = session.get(Workflow, workflow_id)
    return (workflow.lane if workflow and workflow.lane else workflow_id) or workflow_id


def beat(session: Session, run_id: str) -> tuple[bool, str]:

    run = session.get(WorkflowRun, run_id)
    if run is None:
        return True, "这次执行的记录没了"
    now = datetime.now(timezone.utc)
    run.heartbeat_at = now
    session.flush()
    if run.cancel_requested:
        return True, "已停止（有人按了停止）"
    if run.deadline_at is not None and now >= run.deadline_at:
        seconds = int((run.deadline_at - (run.claimed_at or run.started_at)).total_seconds())
        return True, f"超过这条流程配的 {seconds} 秒上限，已停止"
    return False, ""


def request_cancel(session: Session, run_id: str) -> WorkflowRun:

    run = session.get(WorkflowRun, run_id, with_for_update=True, populate_existing=True)
    if run is None:
        raise not_found(ErrorCode.SOURCE_NOT_FOUND, f"没有这次执行：{run_id}")
    if run.status in TERMINAL_RUN_STATUSES:
        raise ConflictError(
            f"这次执行已经{'成功' if run.status == 'success' else '结束'}了，停不了"
        )
    run.cancel_requested = True
    if run.status == "queued":
        run.status = "cancelled"
        run.finished_at = datetime.now(timezone.utc)
        run.error = "排队时被取消"
    elif run.status == "waiting":
        run.status = "cancelled"
        run.finished_at = datetime.now(timezone.utc)
        run.error = "等待上游时被取消（上游已提交的任务不会被撤回）"
        run.checkpoint = None
        run.next_check_at = None

        for node in session.scalars(
            select(WorkflowNodeRun).where(
                WorkflowNodeRun.run_id == run_id, WorkflowNodeRun.status == "waiting"
            )
        ):
            node.status = "cancelled"
            node.note = f"已停止（{node.note}）" if node.note else "已停止"
    session.flush()
    return run


def reclaim_stale_runs(session: Session) -> list[WorkflowRun]:

    cutoff = datetime.now(timezone.utc) - timedelta(seconds=STALE_AFTER_SECONDS)
    stale = list(
        session.scalars(
            select(WorkflowRun).where(
                WorkflowRun.status == "running",
                func.coalesce(WorkflowRun.heartbeat_at, WorkflowRun.claimed_at) < cutoff,
            )
        )
    )
    for run in stale:
        run.status = "failed"
        run.finished_at = datetime.now(timezone.utc)
        run.error = "执行进程没了（心跳中断），这次执行没有结果——重新跑一次"
        logger.warning("flow_run_reclaimed", run=run.id, workflow=run.workflow_id)
    session.flush()
    return stale


SAMPLE_MAX_ROWS = 3
SAMPLE_MAX_BYTES = 32 * 1024

SAMPLE_MAX_CHARS = 400


def trim_sample(sample: list[dict[str, Any]] | None) -> list[dict[str, Any]]:

    rows = list(sample or [])[:SAMPLE_MAX_ROWS]
    trimmed: list[dict[str, Any]] = []
    budget = SAMPLE_MAX_BYTES
    for row in rows:
        if not isinstance(row, dict):
            continue
        cut = {str(k): _shorten(v) for k, v in row.items()}
        size = len(json.dumps(cut, ensure_ascii=False, default=str).encode())
        if size > budget:
            break
        budget -= size
        trimmed.append(cut)
    return trimmed


def _shorten(value: Any) -> Any:
    if isinstance(value, (str, bytes)):
        text = value.decode("utf-8", "replace") if isinstance(value, bytes) else value
    elif isinstance(value, (dict, list)):
        text = json.dumps(value, ensure_ascii=False, default=str)
    else:
        return value
    if len(text) <= SAMPLE_MAX_CHARS:
        return value if isinstance(value, str) else text
    return f"{text[:SAMPLE_MAX_CHARS]}…（共 {len(text)} 字符）"


def mark_node(
    session: Session,
    *,
    run_id: str,
    node_id: str,
    label: str,
    kind: str,
    status: str,
    row_count: int | None = None,
    duration_ms: int = 0,
    note: str = "",
    error: str | None = None,
    sample: list[dict[str, Any]] | None = None,
    seq: int | None = None,
) -> None:

    record = session.execute(
        select(WorkflowNodeRun).where(
            WorkflowNodeRun.run_id == run_id, WorkflowNodeRun.node_id == node_id
        )
    ).scalar_one_or_none()
    if record is None:
        record = WorkflowNodeRun(id=str(uuid.uuid4()), run_id=run_id, node_id=node_id)
        session.add(record)
    record.label = label
    record.kind = kind
    record.status = status
    record.row_count = row_count
    record.duration_ms = duration_ms
    record.note = note
    record.error = error
    record.sample = trim_sample(sample)
    if seq is not None:
        record.seq = seq
    session.flush()


def finish_run(session: Session, *, run_id: str, result: FlowRunResult) -> None:

    run = session.get(WorkflowRun, run_id)
    if run is None:
        return
    run.status = result.status
    run.finished_at = datetime.now(timezone.utc)
    run.checkpoint = None
    run.next_check_at = None
    run.inputs = result.inputs.model_dump(mode="json")
    run.rows_written = result.rows_written
    run.version_id = result.version_id
    run.error = result.error
    for index, step in enumerate(result.steps):
        mark_node(
            session,
            seq=index,
            run_id=run_id,
            node_id=step.node_id,
            label=step.label,
            kind=step.kind,
            status=step.status,
            row_count=step.row_count,
            duration_ms=step.duration_ms,
            note=step.note,
            error=step.error,
            sample=list(step.sample or []),
        )
    session.flush()


def suspend_run(
    session: Session, *, run_id: str, result: FlowRunResult, checkpoint: dict[str, Any]
) -> None:

    run = session.get(WorkflowRun, run_id)
    if run is None:
        return
    run.status = "waiting"
    run.next_check_at = result.resume_at
    run.checkpoint = checkpoint
    run.worker_id = None
    run.inputs = result.inputs.model_dump(mode="json")
    for index, step in enumerate(result.steps):
        mark_node(
            session,
            seq=index,
            run_id=run_id,
            node_id=step.node_id,
            label=step.label,
            kind=step.kind,
            status=step.status,
            row_count=step.row_count,
            duration_ms=step.duration_ms,
            note=step.note,
            error=step.error,
            sample=list(step.sample or []),
        )
    session.flush()


def record_run(
    session: Session,
    *,
    workflow_id: str,
    version: int,
    trigger_type: str,
    actor_id: str,
    result: FlowRunResult,
    started_at: datetime,
    until_node: str | None = None,
) -> WorkflowRun:

    run = WorkflowRun(
        id=str(uuid.uuid4()),
        workflow_id=workflow_id,
        version=version,
        trigger_type=trigger_type,
        status=result.status,
        actor_id=actor_id,
        started_at=started_at,
        finished_at=datetime.now(timezone.utc),
        rows_written=result.rows_written,
        version_id=result.version_id,
        error=result.error,
        until_node=until_node,
    )
    session.add(run)

    session.flush()

    for step in result.steps:
        session.add(
            WorkflowNodeRun(
                id=str(uuid.uuid4()),
                run_id=run.id,
                node_id=step.node_id,
                label=step.label,
                kind=step.kind,
                status=step.status,
                row_count=step.row_count,
                duration_ms=step.duration_ms,
                note=step.note,
                error=step.error,
                sample=trim_sample(step.sample),
            )
        )
    session.flush()
    return run


def list_runs(
    session: Session, workflow_id: str | None = None, limit: int = 50
) -> list[WorkflowRun]:
    statement = select(WorkflowRun).order_by(desc(WorkflowRun.started_at))

    if (tenant := session.info.get("tenant_id")) is not None:
        statement = statement.where(WorkflowRun.tenant_id == tenant)
    if workflow_id:
        statement = statement.where(WorkflowRun.workflow_id == workflow_id)
    statement = statement.limit(limit)
    return list(session.execute(statement).scalars())


def node_runs_of(session: Session, run_id: str) -> list[WorkflowNodeRun]:
    return list(
        session.execute(
            select(WorkflowNodeRun)
            .where(WorkflowNodeRun.run_id == run_id)
            .order_by(WorkflowNodeRun.seq, WorkflowNodeRun.occurred_at)
        ).scalars()
    )


def last_run_of(session: Session, workflow_id: str) -> WorkflowRun | None:
    return session.execute(
        select(WorkflowRun)
        .where(WorkflowRun.workflow_id == workflow_id)
        .order_by(desc(WorkflowRun.started_at))
        .limit(1)
    ).scalar_one_or_none()


__all__ = [
    "DRAFT",
    "delete_workflow",
    "exists",
    "get_version",
    "get_workflow",
    "last_run_of",
    "list_runs",
    "list_versions",
    "list_workflows",
    "node_runs_of",
    "publish",
    "record_run",
    "resolve_runnable_version",
    "save_draft",
    "save_workflow",
    "spec_of",
]


def capability_usages(session: Session, provider_id: str) -> list[dict[str, Any]]:

    rows = session.execute(
        select(
            Workflow.id,
            Workflow.name,
            WorkflowVersion.version,
            WorkflowVersion.graph,
        )
        .join(WorkflowVersion, WorkflowVersion.workflow_id == Workflow.id)
        .where(
            or_(
                WorkflowVersion.version == 0,
                WorkflowVersion.version == Workflow.published_version,
            )
        )
    ).all()

    out: list[dict[str, Any]] = []
    for workflow_id, name, version, graph in rows:
        for node in (graph or {}).get("nodes") or []:
            if not isinstance(node, dict) or node.get("kind") != "tool":
                continue
            config = node.get("config") or {}
            if config.get("provider_id") != provider_id:
                continue
            out.append(
                {
                    "workflow_id": workflow_id,
                    "workflow_name": name,
                    "flow_version": version,
                    "node_id": str(node.get("id") or ""),
                    "node_label": str(node.get("label") or ""),
                    "tool_name": str(config.get("tool_name") or ""),
                    "pinned_version": int(config.get("provider_version") or 0),
                }
            )
    out.sort(key=lambda item: (item["workflow_name"], item["flow_version"], item["node_label"]))
    return out
