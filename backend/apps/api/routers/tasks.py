from __future__ import annotations

from collections.abc import Callable
from datetime import datetime, timezone
from typing import Annotated

from fastapi import APIRouter, Query
from sqlalchemy import select, text
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from apps.api.deps import AdminDep, PrincipalDep, TenantSessionDep
from apps.api.routers.dataset_guards import require_builder_resource
from contracts.errors import AppError, ConflictError, InvalidRequestError, NotFoundError
from contracts.task import (
    TaskPlanNode,
    TaskPlanPreview,
    TaskPlanRequest,
    TaskRunDetail,
    TaskRunPage,
    TaskRunStatus,
    TaskRunTrigger,
    TaskScheduleSave,
)
from contracts.task import TaskRun as TaskRunOut
from contracts.task import TaskSchedule as TaskScheduleOut
from db.code_models import CodeEnvironment, CodeRepo
from db.models import DatasetCollection
from db.space_models import Space
from db.task_models import TaskRun, TaskSchedule
from modules.codebase import service as code_service
from modules.codebase import visibility
from modules.governance.audit import record as audit_record
from modules.governance.authorization import has_resource
from modules.governance.collection_execution import identity_proof, require_dataset_action
from modules.governance.spaces import require_space
from modules.governance.tokens import Principal
from modules.tasks import executor, graph, records, schedules

router = APIRouter(prefix="/spaces/{space_id}/tasks", tags=["tasks"])


overview = APIRouter(prefix="/tasks", tags=["tasks"])

HIDDEN = "定时任务不存在或不可访问"


def _space(session: Session, principal: Principal, space_id: str) -> None:
    try:
        require_space(session, principal, space_id)
    except AppError:
        raise NotFoundError(HIDDEN) from None


class _Visible:
    def __init__(self, session: Session, principal: Principal, space_id: str) -> None:
        self.session, self.principal, self.space_id = session, principal, space_id
        self._seen: dict[tuple[str, str], bool] = {}

    def __call__(self, row: TaskRun | TaskSchedule) -> bool:
        key = (row.kind, row.target_id)
        if key not in self._seen:
            self._seen[key] = self._check(*key)
        return self._seen[key]

    def _check(self, kind: str, target_id: str) -> bool:
        if kind == "environment":
            space, _repo, level = code_service._peek(self.session, self.principal, self.space_id)
            return level != "none" and "dataset" not in visibility.closed_kinds(
                self.session, self.principal, space
            )
        table = DatasetCollection.__table__
        exists = self.session.execute(select(table.c.id).where(table.c.id == target_id)).first()
        if exists is None:
            return True
        return has_resource(
            self.session, self.principal, "collection", target_id, "view", include_recycled=True
        )


def _flow_visible(session: Session, principal: Principal) -> Callable[[str], bool]:

    seen: dict[str, bool] = {}

    def check(workflow_id: str) -> bool:
        if workflow_id not in seen:
            seen[workflow_id] = has_resource(session, principal, "workflow", workflow_id, "view")
        return seen[workflow_id]

    return check


def _require_run(session: Session, principal: Principal, row: TaskRun | TaskSchedule) -> None:
    if row.kind == "dataset":
        require_builder_resource(session, principal, "collection", row.target_id, "run")
    else:
        require_dataset_action(session, principal, row.space_id, "run")


def _schedule(
    session: Session, principal: Principal, space_id: str, schedule_id: str
) -> TaskSchedule:
    row = session.get(TaskSchedule, schedule_id)
    if row is None or row.space_id != space_id or not _Visible(session, principal, space_id)(row):
        raise NotFoundError(HIDDEN)
    return row


def _run(session: Session, principal: Principal, space_id: str, run_id: str) -> TaskRun:
    row = session.get(TaskRun, run_id)
    if row is None or row.space_id != space_id or not _Visible(session, principal, space_id)(row):
        raise NotFoundError(HIDDEN)
    return row


@router.get("/schedules", response_model=list[TaskScheduleOut], summary="这个空间里配了的定时任务")
def list_schedules(
    space_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> list[TaskScheduleOut]:
    _space(session, principal, space_id)
    visible = _Visible(session, principal, space_id)
    rows = session.scalars(select(TaskSchedule).where(TaskSchedule.space_id == space_id)).all()
    shown = {r.id for r in rows if visible(r)}
    return [item for item in schedules.list_space(session, space_id) if item.id in shown]


@router.get("/runs", response_model=TaskRunPage, summary="执行记录（按时间倒序，游标翻页）")
def list_runs(
    space_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    since: Annotated[datetime | None, Query(description="建立时间不早于")] = None,
    until: Annotated[datetime | None, Query(description="建立时间早于")] = None,
    status: Annotated[list[TaskRunStatus] | None, Query()] = None,
    trigger: Annotated[list[TaskRunTrigger] | None, Query()] = None,
    kind: Annotated[str | None, Query(max_length=16)] = None,
    target_id: Annotated[str | None, Query(max_length=128)] = None,
    cursor: Annotated[str | None, Query(max_length=400)] = None,
    limit: Annotated[int, Query(ge=1, le=records.PAGE_MAX)] = 50,
) -> TaskRunPage:
    _space(session, principal, space_id)
    return records.page(
        session,
        space_id=space_id,
        since=since,
        until=until,
        statuses=status or (),
        triggers=trigger or (),
        kind=kind,
        target_id=target_id,
        cursor=cursor,
        limit=limit,
        visible=_Visible(session, principal, space_id),
        flow_visible=_flow_visible(session, principal),
    )


@router.get("/runs/{run_id}", response_model=TaskRunDetail, summary="一次执行：节点和步骤日志")
def get_run(
    space_id: str, run_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> TaskRunDetail:
    _space(session, principal, space_id)
    return records.detail(session, _run(session, principal, space_id, run_id))


@router.post(
    "/schedules/{schedule_id}/run",
    response_model=TaskRunOut,
    status_code=202,
    summary="立即运行（这个计划还有没结束的执行时返回那一条）",
)
def run_now(
    space_id: str, schedule_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> TaskRunOut:
    _space(session, principal, space_id)
    row = _schedule(session, principal, space_id, schedule_id)
    _require_run(session, principal, row)
    run = executor.start(session, row, trigger="manual", actor_id=principal.actor_id)
    audit_record(
        session,
        actor=principal,
        action="task.run",
        resource=row.id,
        detail={"run_id": run.id, "kind": row.kind, "target_id": row.target_id},
    )
    session.commit()
    return records.run_out(run)


@router.post(
    "/runs/{run_id}/retry",
    response_model=TaskRunOut,
    status_code=202,
    summary="重试一次已结束的执行（计划还有没结束的执行时返回那一条）",
)
def retry_run(
    space_id: str, run_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> TaskRunOut:
    _space(session, principal, space_id)
    run = _run(session, principal, space_id, run_id)
    _require_run(session, principal, run)
    if run.status in ("queued", "running"):
        raise ConflictError("这次执行还没结束，结束之后才能重试")
    schedule = session.get(TaskSchedule, run.schedule_id) if run.schedule_id else None
    if schedule is None:
        raise ConflictError("这次执行的定时任务已经删掉了，不能重试")
    retried = executor.start(
        session, schedule, trigger="retry", actor_id=principal.actor_id, retry_of=run.id
    )
    audit_record(
        session,
        actor=principal,
        action="task.retry",
        resource=schedule.id,
        detail={"run_id": retried.id, "retry_of": run.id},
    )
    session.commit()
    return records.run_out(retried)


@router.post("/runs/{run_id}/cancel", response_model=TaskRunOut, summary="取消一次执行")
def cancel_run(
    space_id: str, run_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> TaskRunOut:
    _space(session, principal, space_id)
    run = _run(session, principal, space_id, run_id)
    _require_run(session, principal, run)

    session.execute(text("SET LOCAL lock_timeout = '2s'"))
    try:
        executor.request_cancel(session, run)
    except OperationalError as exc:
        if getattr(exc.orig, "sqlstate", None) != "55P03":
            raise
        session.rollback()
        raise ConflictError("执行器正在处理这次执行，请几秒后再点取消") from exc
    audit_record(session, actor=principal, action="task.cancel", resource=run.id, detail={})
    session.commit()
    return records.run_out(run)


def _dataset(
    session: Session, principal: Principal, space_id: str, collection_id: str
) -> DatasetCollection:
    row = session.get(DatasetCollection, collection_id)
    if row is None or row.space_id != space_id:
        raise NotFoundError(HIDDEN)
    if not has_resource(session, principal, "collection", collection_id, "view"):
        raise NotFoundError(HIDDEN)
    return row


@router.put(
    "/datasets/{collection_id}/schedule",
    response_model=TaskScheduleOut,
    summary="设 / 改一个数据集的定时任务（全部选项）",
)
def save_dataset_schedule(
    space_id: str,
    collection_id: str,
    body: TaskScheduleSave,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> TaskScheduleOut:
    _space(session, principal, space_id)
    collection = _dataset(session, principal, space_id, collection_id)
    require_builder_resource(session, principal, "collection", collection_id, "schedule")
    row = schedules.dataset_save_full(session, collection, principal.actor_id, body)
    audit_record(
        session,
        actor=principal,
        action="task.schedule",
        resource=row.id,
        detail={"target_id": collection_id, **body.model_dump(mode="json")},
    )
    session.commit()
    return schedules.to_out(row)


@router.delete(
    "/datasets/{collection_id}/schedule", status_code=204, summary="删掉一个数据集的定时任务"
)
def delete_dataset_schedule(
    space_id: str, collection_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> None:
    _space(session, principal, space_id)
    _dataset(session, principal, space_id, collection_id)
    require_builder_resource(session, principal, "collection", collection_id, "schedule")
    schedules.remove(session, "dataset", collection_id)
    audit_record(
        session, actor=principal, action="task.schedule_delete", resource=collection_id, detail={}
    )
    session.commit()


def _environment(
    session: Session, principal: Principal, space_id: str, environment_id: str
) -> CodeEnvironment:

    env = session.get(CodeEnvironment, environment_id)
    repo = session.get(CodeRepo, env.repo_id) if env is not None else None
    if (
        env is None
        or repo is None
        or repo.space_id != space_id
        or env.change_id is not None
        or not _Visible(session, principal, space_id)._check("environment", environment_id)
    ):
        raise NotFoundError(HIDDEN)
    require_dataset_action(session, principal, space_id, "schedule")
    session.execute(text("SET LOCAL lock_timeout = '5s'"))
    try:
        session.execute(
            select(Space.id).where(Space.id == repo.space_id).with_for_update(key_share=True)
        )
        session.execute(
            select(CodeEnvironment.id).where(CodeEnvironment.id == env.id).with_for_update()
        )
    except OperationalError as exc:
        if getattr(exc.orig, "sqlstate", None) != "55P03":
            raise
        session.rollback()
        raise ConflictError("环境正在部署，请稍后再保存") from exc
    session.refresh(env)
    return env


def _touch(env: CodeEnvironment) -> None:

    env.revision += 1
    env.updated_at = datetime.now(timezone.utc)


@router.put(
    "/environments/{environment_id}/schedule",
    response_model=TaskScheduleOut,
    summary="设 / 改环境级定时任务（cron、时区、重试、超时、告警渠道、过期提醒）",
)
def save_environment_schedule(
    space_id: str,
    environment_id: str,
    body: TaskScheduleSave,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> TaskScheduleOut:
    _space(session, principal, space_id)
    env = _environment(session, principal, space_id, environment_id)
    row = schedules.environment_save_full(
        session,
        environment_id=env.id,
        tenant_id=env.tenant_id,
        space_id=space_id,
        body=body,
        actor_id=principal.actor_id,
        owner=identity_proof(principal),
    )
    _touch(env)
    audit_record(
        session,
        actor=principal,
        action="task.schedule",
        resource=row.id,
        detail={"target_id": environment_id, **body.model_dump(mode="json")},
    )
    session.commit()
    return schedules.to_out(row)


@router.delete(
    "/environments/{environment_id}/schedule", status_code=204, summary="删掉环境级定时任务"
)
def delete_environment_schedule(
    space_id: str, environment_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> None:
    _space(session, principal, space_id)
    env = _environment(session, principal, space_id, environment_id)
    schedules.remove(session, "environment", environment_id)
    _touch(env)
    audit_record(
        session, actor=principal, action="task.schedule_delete", resource=environment_id, detail={}
    )
    session.commit()


@router.post("/preview", response_model=TaskPlanPreview, summary="预览执行图（保存计划之前看）")
def preview_plan(
    space_id: str, body: TaskPlanRequest, session: TenantSessionDep, principal: PrincipalDep
) -> TaskPlanPreview:
    """只读。依赖成环时不报错，`cycle` 里给出环上的对象。"""
    _space(session, principal, space_id)
    collection = _dataset(session, principal, space_id, body.collection_id)
    try:
        planned = graph.for_dataset(
            session,
            tenant_id=collection.tenant_id,
            space_id=space_id,
            collection_id=body.collection_id,
            tables=body.tables,
            with_upstream=body.with_upstream,
            after=body.after,
            may_refresh=graph.refresher(session, principal),
            may_run=graph.runner(session, principal),
        )
    except InvalidRequestError as exc:
        text_ = exc.message
        cycle = text_.split("：", 1)[1].split(" → ") if "成环" in text_ else []
        return TaskPlanPreview(nodes=[], cycle=cycle, notes=[text_])
    draft = graph.parsed(collection)
    return TaskPlanPreview(
        nodes=[
            TaskPlanNode(
                key=n["key"],
                kind=n["kind"],
                target_id=n["target_id"],
                after=n["after"],
                tables=list(n["detail"].get("tables") or []),
                added=dict(n["detail"].get("added") or {}),
                reason=n["detail"].get("reason"),
            )
            for n in planned["nodes"]
        ],
        unchecked_upstreams=planned.get("unchecked_upstreams", []),
        notes=planned.get("notes", []),
        watch=sorted(graph.watch(draft, collection.id, body.tables or None)) if draft else [],
    )


@overview.get(
    "/schedules", response_model=list[TaskScheduleOut], summary="全部空间的定时任务（管理员只读）"
)
def all_schedules(session: TenantSessionDep, admin: AdminDep) -> list[TaskScheduleOut]:
    return schedules.list_space(session, None)


@overview.get("/runs", response_model=TaskRunPage, summary="全部空间的执行记录（平台管理员只读）")
def all_runs(
    session: TenantSessionDep,
    admin: AdminDep,
    since: Annotated[datetime | None, Query(description="建立时间不早于")] = None,
    until: Annotated[datetime | None, Query(description="建立时间早于")] = None,
    status: Annotated[list[TaskRunStatus] | None, Query()] = None,
    trigger: Annotated[list[TaskRunTrigger] | None, Query()] = None,
    kind: Annotated[str | None, Query(max_length=16)] = None,
    space_id: Annotated[str | None, Query(max_length=64)] = None,
    cursor: Annotated[str | None, Query(max_length=400)] = None,
    limit: Annotated[int, Query(ge=1, le=records.PAGE_MAX)] = 50,
) -> TaskRunPage:
    return records.page(
        session,
        space_id=space_id,
        since=since,
        until=until,
        statuses=status or (),
        triggers=trigger or (),
        kind=kind,
        cursor=cursor,
        limit=limit,
        flow_visible=lambda _workflow_id: True,
    )
