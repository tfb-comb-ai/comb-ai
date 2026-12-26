from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Query
from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session
from sqlalchemy.sql.elements import ColumnElement

from apps.api.deps import PrincipalDep, SessionDep
from apps.api.routers.dataset_guards import LANDING_JOB_HIDDEN
from contracts.authorization import ResourceKind
from contracts.errors import AppError, ErrorCode, ForbiddenError, InvalidRequestError, not_found
from contracts.job import ACTIVE_STATUSES, Job, JobBucket, JobKind, JobPage, JobStatus
from db.models import (
    CollectionJob,
    DatasetCollection,
    ExportJobRecord,
    LandingJob,
    TableAsset,
    Workflow,
    WorkflowRun,
)
from modules.cube_gateway import export
from modules.data_platform import collection_jobs, landing
from modules.flow import repository as flow_repository
from modules.governance.audit import record as audit_record
from modules.governance.authorization import Evaluation, has_resource, require_resource
from modules.governance.spaces import reachable_ids, require_space
from modules.governance.tokens import Principal

router = APIRouter(prefix="/jobs", tags=["jobs"])


_WORKFLOW_STATUS: dict[str, JobStatus] = {
    "queued": "queued",
    "running": "running",
    "waiting": "running",
    "success": "success",
    "failed": "failed",
    "cancelled": "cancelled",
}
_EXPORT_STATUS: dict[str, JobStatus] = {
    "pending": "queued",
    "running": "running",
    "done": "success",
    "failed": "failed",
    "cancelled": "cancelled",
}
_LANDING_STATUS: dict[str, JobStatus] = {
    "queued": "queued",
    "running": "running",
    "success": "success",
    "failed": "failed",
    "skipped": "skipped",
    "cancelled": "cancelled",
}

_COLLECTION_STATUS: dict[str, JobStatus] = {
    "queued": "queued",
    "running": "running",
    "success": "success",
    "failed": "failed",
    "cancelled": "cancelled",
}

_COLLECTION_KINDS = ("publish", "refresh")


_ACTIVE_COLLECTION_KINDS = (*_COLLECTION_KINDS, "preview")


def _collection_kinds(wanted: tuple[JobStatus, ...] | None) -> tuple[str, ...]:
    return _ACTIVE_COLLECTION_KINDS if wanted else _COLLECTION_KINDS


_DONE_LIMIT = 200


def _resource_filters(
    session: SessionDep, principal: PrincipalDep
) -> dict[Any, ColumnElement[bool]]:

    contexts: dict[str, Evaluation | None] = {}

    def visible(kind: ResourceKind, row: Any) -> bool:
        if not row.space_id:
            return has_resource(session, principal, kind, row.id, "view")
        if row.space_id not in contexts:
            try:
                space = require_space(session, principal, row.space_id)
                contexts[row.space_id] = Evaluation.load(session, principal, space)
            except AppError:
                contexts[row.space_id] = None
        context = contexts[row.space_id]
        return context is not None and any(
            item.action == "view" and item.allowed for item in context.explain(kind, row)
        )

    workflows = [
        row.id
        for row in session.scalars(
            select(Workflow).where(
                Workflow.tenant_id == principal.tenant_id,
                Workflow.id.in_(select(WorkflowRun.workflow_id).distinct()),
            )
        )
        if visible("workflow", row)
    ]
    tables = [
        row.id
        for row in session.scalars(
            select(TableAsset).where(
                TableAsset.tenant_id == principal.tenant_id,
                TableAsset.id.in_(select(LandingJob.dataset_id).distinct()),
            )
        )
        if visible("table", row)
    ]
    collections = [
        row.id
        for row in session.scalars(
            select(DatasetCollection).where(
                DatasetCollection.tenant_id == principal.tenant_id,
                DatasetCollection.id.in_(select(CollectionJob.collection_id).distinct()),
            )
        )
        if visible("collection", row)
    ]
    adhoc = WorkflowRun.workflow_id == "(未保存)"
    if not principal.is_admin:
        adhoc = and_(adhoc, WorkflowRun.actor_id == principal.actor_id)
    return {
        WorkflowRun: and_(
            WorkflowRun.tenant_id == principal.tenant_id,
            or_(WorkflowRun.workflow_id.in_(workflows), adhoc),
        ),
        LandingJob: LandingJob.dataset_id.in_(tables),
        ExportJobRecord: ExportJobRecord.tenant_id == principal.tenant_id,
        CollectionJob: and_(
            CollectionJob.tenant_id == principal.tenant_id,
            or_(
                CollectionJob.collection_id.in_(collections),
                and_(
                    CollectionJob.kind == "preview",
                    CollectionJob.actor_id == principal.actor_id,
                    CollectionJob.definition["space_id"].astext.in_(
                        reachable_ids(session, principal)
                    ),
                ),
            ),
        ),
    }


def _job_of_workflow(run: WorkflowRun, name: str | None = None) -> Job:
    status = _WORKFLOW_STATUS.get(run.status, "failed")
    active = status in ACTIVE_STATUSES
    return Job(
        id=run.id,
        kind="workflow",
        title=name or run.workflow_id,
        status=status,
        raw_status=run.status,
        actor_id=run.actor_id,
        queued_at=run.started_at,
        started_at=run.claimed_at,
        finished_at=run.finished_at,
        error=run.error,
        note=(
            f"等待上游任务完成，下次检查 {run.next_check_at:%H:%M:%S} UTC"
            if run.status == "waiting" and run.next_check_at
            else f"写入 {run.rows_written} 行"
            if run.rows_written
            else ""
        ),
        workflow_id=run.workflow_id,
        version=run.version,
        trigger_type=run.trigger_type,
        rows_written=run.rows_written,
        version_id=run.version_id,
        lane=run.lane,
        worker_id=run.worker_id,
        heartbeat_at=run.heartbeat_at,
        cancellable=active and not run.cancel_requested,
        cancel_requested=bool(run.cancel_requested),
        uncancellable_reason="已经请求停止了，跑到下一个检查点就收尾"
        if active and run.cancel_requested
        else "",
        detail_href=f"/workflows/runs?run={run.id}",
    )


def _job_of_export(record: ExportJobRecord) -> Job:
    status = _EXPORT_STATUS.get(record.status, "failed")
    active = status in ACTIVE_STATUSES
    return Job(
        id=record.id,
        kind="export",
        title=record.title or f"导出 {record.format}",
        status=status,
        raw_status=record.status,
        actor_id=record.requested_by or "",
        queued_at=record.created_at,
        started_at=record.started_at,
        finished_at=record.finished_at,
        error=record.error,
        note=f"{record.row_count} 行" if record.row_count is not None else "",
        cancellable=active and not record.cancel_requested,
        cancel_requested=bool(record.cancel_requested),
        uncancellable_reason="已经请求停止了，最多两秒后收尾"
        if active and record.cancel_requested
        else "",
    )


def _job_of_landing(job: LandingJob) -> Job:
    status = _LANDING_STATUS.get(job.status, "failed")
    return Job(
        id=job.id,
        kind="landing",
        title=job.dataset_id,
        status=status,
        raw_status=job.status,
        actor_id=job.actor_id,
        queued_at=job.created_at,
        finished_at=job.finished_at,
        error=job.error,
        note=job.file_name or job.mode,
        cancellable=status == "queued",
        uncancellable_reason="落地跑起来之后不能中途停——它正在往数据平面写，"
        "掉在一半会留下半个版本目录。等它结束之后再删那个版本。"
        if status == "running"
        else "",
        detail_href="/admin/runs",
    )


def _job_of_collection(job: CollectionJob, name: str | None = None) -> Job:
    status = _COLLECTION_STATUS.get(job.status, "failed")
    active = status in ACTIVE_STATUSES
    progress = job.progress or {}
    definition = job.definition or {}
    table = next(
        (t.get("name") for t in definition.get("tables") or [] if t.get("id") == job.table_id),
        job.table_id,
    )
    title = f"{name or definition.get('name') or job.collection_id} · " + (
        f"预览「{table}」"
        if job.kind == "preview"
        else f"发布 r{job.definition_revision}"
        if job.kind == "publish"
        else "定时刷新"
        if job.trigger == "schedule"
        else "手动刷新"
    )
    note = (
        f"{progress.get('done', 0)}/{progress.get('total', 0)} 张表 · "
        f"正在生成：{progress['current_table']}"
        if status == "running" and progress.get("current_table")
        else f"{progress.get('total', 0)} 张表 · {progress.get('rows', 0)} 行"
        if status == "success"
        else ""
    )
    return Job(
        id=job.id,
        kind="dataset",
        title=title,
        status=status,
        raw_status=job.status,
        actor_id=job.actor_id,
        queued_at=job.created_at,
        started_at=job.started_at,
        finished_at=job.finished_at,
        error=job.error,
        note=note,
        heartbeat_at=job.heartbeat_at,
        cancellable=active and not job.cancel_requested,
        cancel_requested=bool(job.cancel_requested),
        uncancellable_reason="已经请求停止了，当前这张表会立刻中断"
        if active and job.cancel_requested
        else "",
        detail_href=f"/admin/collections/edit?id={job.collection_id}",
        progress_done=progress.get("done"),
        progress_total=progress.get("total"),
        collection_id=job.collection_id,
    )


@router.get("", response_model=JobPage, summary="队列里有什么在跑、跑完了什么")
def list_jobs(
    session: SessionDep,
    principal: PrincipalDep,
    bucket: JobBucket = Query(default="active"),
    kind: JobKind | None = Query(default=None),
    limit: int = Query(default=_DONE_LIMIT, ge=1, le=500),
) -> JobPage:
    """三条队列合成一张表。

    **分两个桶**：`active`（排队中 + 运行中）和 `done`。它们回答的是两个不同的
    问题——前者是"现在卡住没有、要不要掐掉"，后者是"昨天那次为什么失败"。
    混在一张表里翻页，急事永远在第二屏。

    计数两个桶都给，不管现在看的是哪一个：没人愿意为了知道"还有几个在排队"
    去切一次标签页。

    **非管理员只看自己发起的任务**：按 `actor_id`/`requested_by` 过滤到本人，
    列表和两个计数一起收窄——顶栏的任务队列铃图标要用这个当"我的活跃任务数"，
    数字和列表必须是同一个过滤口径，不然点开铃铃看到的和角标数字对不上。
    管理员看本租户、自己够得着的空间里的全部任务（空间那一层见 `_scope`）。
    """
    wanted = ACTIVE_STATUSES if bucket == "active" else None
    scope = _scope(session, principal)
    rows: list[Job] = []

    if kind in (None, "workflow"):
        runs = _pick(session, WorkflowRun, wanted, _WORKFLOW_STATUS, scope["workflow"])
        names: dict[str, str] = (
            {
                workflow_id: name
                for workflow_id, name in session.execute(
                    select(Workflow.id, Workflow.name).where(
                        Workflow.id.in_({run.workflow_id for run in runs})
                    )
                )
            }
            if runs
            else {}
        )
        rows += [_job_of_workflow(r, names.get(r.workflow_id)) for r in runs]
    if kind in (None, "export"):
        rows += [
            _job_of_export(r)
            for r in _pick(session, ExportJobRecord, wanted, _EXPORT_STATUS, scope["export"])
        ]
    if kind in (None, "landing"):
        rows += [
            _job_of_landing(r)
            for r in _pick(session, LandingJob, wanted, _LANDING_STATUS, scope["landing"])
        ]
    if kind in (None, "dataset"):
        builds = _pick(
            session,
            CollectionJob,
            wanted,
            _COLLECTION_STATUS,
            [*scope["dataset"], CollectionJob.kind.in_(_collection_kinds(wanted))],
        )

        dataset_names: dict[str, str] = (
            {
                collection_id: str(name)
                for collection_id, name in session.execute(
                    select(DatasetCollection.id, DatasetCollection.draft["name"].astext).where(
                        DatasetCollection.id.in_({j.collection_id for j in builds})
                    )
                )
            }
            if builds
            else {}
        )
        rows += [_job_of_collection(j, dataset_names.get(j.collection_id)) for j in builds]

    rows.sort(key=lambda j: j.queued_at, reverse=bucket != "active")
    return JobPage(
        items=rows[:limit],
        active_count=_count(session, ACTIVE_STATUSES, scope),
        done_count=_count(session, None, scope),
    )


def _scope(session: Session, principal: Principal) -> dict[JobKind, list[Any]]:

    filters = _resource_filters(session, principal)
    scope: dict[JobKind, list[Any]] = {
        kind: [filters[model]] for kind, (model, _field) in _OWNER_COLUMN.items()
    }
    if not principal.is_admin:
        for kind, (model, field) in _OWNER_COLUMN.items():
            scope[kind].append(getattr(model, field) == principal.actor_id)
    return scope


def _pick(
    session: SessionDep,
    model: Any,
    wanted: tuple[JobStatus, ...] | None,
    mapping: dict[str, JobStatus],
    where: list[Any],
) -> list[Any]:

    raw_active = [raw for raw, unified in mapping.items() if unified in ACTIVE_STATUSES]
    order = model.created_at if hasattr(model, "created_at") else model.started_at
    statement = select(model)
    statement = (
        statement.where(model.status.in_(raw_active))
        if wanted
        else statement.where(model.status.not_in(raw_active))
    )
    return list(session.scalars(statement.where(*where).order_by(order.desc()).limit(_DONE_LIMIT)))


def _count(
    session: SessionDep,
    wanted: tuple[JobStatus, ...] | None,
    scope: dict[JobKind, list[Any]],
) -> int:
    total = 0
    for model, mapping, extra in (
        (WorkflowRun, _WORKFLOW_STATUS, scope["workflow"]),
        (ExportJobRecord, _EXPORT_STATUS, scope["export"]),
        (LandingJob, _LANDING_STATUS, scope["landing"]),
        (
            CollectionJob,
            _COLLECTION_STATUS,
            [*scope["dataset"], CollectionJob.kind.in_(_collection_kinds(wanted))],
        ),
    ):
        raw_active = [raw for raw, unified in mapping.items() if unified in ACTIVE_STATUSES]
        statement = select(func.count()).select_from(model)
        statement = (
            statement.where(model.status.in_(raw_active))
            if wanted
            else statement.where(model.status.not_in(raw_active))
        )
        total += int(session.execute(statement.where(*extra)).scalar() or 0)
    return total


_OWNER_COLUMN: dict[JobKind, tuple[Any, str]] = {
    "workflow": (WorkflowRun, "actor_id"),
    "export": (ExportJobRecord, "requested_by"),
    "landing": (LandingJob, "actor_id"),
    "dataset": (CollectionJob, "actor_id"),
}


_UNREACHABLE: dict[JobKind, tuple[ErrorCode, str]] = {
    "workflow": (ErrorCode.SOURCE_NOT_FOUND, "执行记录不存在或不可访问"),
    "dataset": (ErrorCode.DATASET_NOT_FOUND, "数据集作业不存在或不可访问"),
    "landing": LANDING_JOB_HIDDEN,
    "export": (ErrorCode.EXPORT_JOB_NOT_FOUND, "导出任务不存在"),
}


@router.post("/{kind}/{job_id}/cancel", response_model=Job, summary="停止一个作业")
def cancel_job(kind: JobKind, job_id: str, session: SessionDep, principal: PrincipalDep) -> Job:
    """按队列分派到各自的取消实现。

    **每条队列自己决定什么时候能停**，那是它自己的知识：工作流和导出跑着也能停，
    落地只在还排着队时能停（跑起来之后它正在往数据平面写）。

    **非管理员只能停自己发起的任务。** 查不到这条记录、或者归属人不是本人，
    一律回 403，不区分"没这个任务"和"这不是你的任务"——顶栏面板不该让一个
    普通用户靠猜 job_id 探测别人任务是否存在。管理员不查归属，跟以前一样。

    **归属之外还要过空间**（谁都一样，管理员不豁免）：条件和列表是同一份
    `_scope`，列表里看不见的就停不了，回的是资源自己路由的那个 404。
    """
    if kind not in _OWNER_COLUMN:
        raise InvalidRequestError(f"不认识的队列：{kind}", code=ErrorCode.INVALID_REQUEST)

    model, owner_field = _OWNER_COLUMN[kind]
    record = session.get(model, job_id)
    if not principal.is_admin and getattr(record, owner_field, None) != principal.actor_id:
        raise ForbiddenError("只能停止自己发起的任务")
    visible = select(model.id).where(model.id == job_id, *_scope(session, principal)[kind])
    if record is None or session.scalar(visible) is None:
        raise not_found(*_UNREACHABLE[kind])

    if getattr(record, owner_field, None) != principal.actor_id:
        if kind == "workflow" and record.workflow_id != "(未保存)":
            require_resource(session, principal, "workflow", record.workflow_id, "run")
        elif kind == "landing":
            require_resource(session, principal, "table", record.dataset_id, "edit")
        elif kind == "dataset":
            require_resource(session, principal, "collection", record.collection_id, "run")

    if kind == "workflow":
        job = _job_of_workflow(flow_repository.request_cancel(session, job_id))
    elif kind == "export":
        job = _job_of_export(export.request_cancel(session, job_id))
    elif kind == "dataset":
        job = _job_of_collection(collection_jobs.request_cancel(session, job_id))
    else:
        job = _job_of_landing(landing.request_cancel(session, job_id))

    audit_record(
        session,
        actor=principal,
        action="job.cancel",
        resource=f"{kind}:{job_id}",
        detail={"status": job.status},
    )
    return job


__all__ = ["router"]
