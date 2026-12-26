from __future__ import annotations

import asyncio
import json
import re
import time
from collections.abc import AsyncIterator
from datetime import datetime, timezone
from ipaddress import ip_address
from typing import Any

from fastapi import APIRouter, Depends, Query, Request, Response
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session, sessionmaker
from starlette.concurrency import run_in_threadpool

from apps.api.deps import AdminDep, PrincipalDep, TenantSessionDep, parse_filters
from apps.api.routers.downloads import item_of, owner_of
from apps.api.routers.recycle import DeleteDep
from contracts.authorization import ResourceAction
from contracts.download import DownloadItem
from contracts.errors import (
    AppError,
    ConflictError,
    ErrorCode,
    ForbiddenError,
    InvalidRequestError,
    not_found,
)
from contracts.flow import (
    CompiledSteps,
    DebugPage,
    DebugRequest,
    DebugStats,
    ErrorHandler,
    FlowCheck,
    FlowSpec,
    LandPreview,
    LandPreviewRequest,
    NodeDescription,
    NodeIssue,
    NodeRunRecord,
    RunInputs,
    RunRecord,
    RunRequest,
    ShapeEntry,
    TransformConfig,
    WorkflowEnabled,
    WorkflowSummary,
    WorkflowVersionNodeSummary,
    WorkflowVersionSummary,
)
from core.logging import get_logger
from db.models import AppUser, Workflow, WorkflowRun
from db.session import get_engine
from modules.data_platform import downloads
from modules.flow import checks, preview, registry, repository
from modules.flow import debug as debug_cache
from modules.flow import graph as graph_module
from modules.flow.repository import TERMINAL_RUN_STATUSES
from modules.flow.transform_steps import compile_steps
from modules.governance import recycle
from modules.governance.audit import record as audit_record
from modules.governance.authorization import has_resource, require_resource
from modules.governance.spaces import reachable_ids, require_space, require_user

logger = get_logger(__name__)


def _request_ip(request: Request) -> str | None:

    try:
        return str(ip_address(request.client.host)) if request.client else None
    except ValueError:
        return None


def _in_reach(session: Session, workflow_id: str, reachable: set[str]) -> bool:

    workflow = session.get(Workflow, workflow_id)
    return workflow is None or not workflow.space_id or workflow.space_id in reachable


def guard_flow(request: Request, session: TenantSessionDep, principal: PrincipalDep) -> None:

    require_user(principal)
    workflow_id = request.path_params.get("workflow_id")
    if not workflow_id:
        run_id = request.path_params.get("run_id")
        run = session.get(WorkflowRun, run_id) if run_id else None

        if run is not None and run.tenant_id != principal.tenant_id:
            raise not_found(ErrorCode.SOURCE_NOT_FOUND, f"执行记录不存在: {run_id}")
        workflow_id = run.workflow_id if run is not None else ""
        if not workflow_id:
            return
    workflow = session.get(Workflow, workflow_id)
    if workflow is None:
        return
    if not workflow.space_id:
        if not principal.is_admin:
            raise ForbiddenError("平台工作流需要管理员权限")
        return
    try:
        space = require_space(session, principal, workflow.space_id)
    except AppError:
        raise not_found(
            ErrorCode.SOURCE_NOT_FOUND, f"工作流不存在或不可访问: {workflow_id}"
        ) from None

    action: ResourceAction = "view"
    path = request.url.path
    if "/debug" in path or "/error-handlers/test" in path:
        action = "run"
    elif path.endswith("/enabled"):
        action = "schedule"
    elif path.endswith("/run") or path.endswith("/cancel"):
        action = "run"
    elif request.method == "DELETE":
        action = "delete"
    elif request.method in {"PUT", "PATCH", "POST"}:
        action = "edit"
    if action == "run" and space.archived:
        raise ConflictError("空间已归档，请先恢复空间")

    require_resource(
        session,
        principal,
        "workflow",
        workflow_id,
        action,
        write=request.method != "GET" and action != "run",
    )


router = APIRouter(prefix="/flows", tags=["flows"], dependencies=[Depends(guard_flow)])


STREAM_POLL_SECONDS = 0.25

STREAM_TIMEOUT_SECONDS = 600


def SessionLocal() -> Session:  # noqa: N802

    return sessionmaker(bind=get_engine(), expire_on_commit=False)()


def _node_count(graph: dict) -> int:
    nodes = graph.get("nodes") if isinstance(graph, dict) else None
    return len(nodes) if isinstance(nodes, list) else 0


def _node_summaries(graph: dict) -> list[WorkflowVersionNodeSummary]:
    nodes = graph.get("nodes") if isinstance(graph, dict) else None
    if not isinstance(nodes, list):
        return []
    return [
        WorkflowVersionNodeSummary(kind=n["kind"], label=n.get("label") or n["kind"])
        for n in nodes
        if isinstance(n, dict) and "kind" in n
    ]


@router.get("/node-types", response_model=list[NodeDescription], summary="节点版本与配置描述")
def node_types(principal: PrincipalDep) -> list[NodeDescription]:
    return registry.describe_nodes()


@router.post(
    "/transform/compile", response_model=CompiledSteps, summary="把转换的步骤流水线编译成 SQL"
)
def compile_transform(config: TransformConfig, principal: PrincipalDep) -> CompiledSteps:
    """只编译，**不执行、不碰数据**。

    编辑器靠它做到"配的和跑的是同一条路"：界面上改一步，底下的 SQL 立刻跟着变。
    在前端另写一份编译器是这里唯一不能做的事——两份实现会慢慢长出不一样的语义
    （空值怎么排、转不动的值怎么办），而这类差异最后都表现为"预览和跑出来的数
    对不上"。

    配到一半照样回 200，缺配写在 `error` 里：那是编辑中的正常状态，不是故障。
    """
    try:
        return CompiledSteps(sql=compile_steps(config.steps))
    except InvalidRequestError as exc:
        return CompiledSteps(error=exc.message)


@router.post("/check", response_model=FlowCheck, summary="运行前体检：该填的填了没有")
def check_spec(spec: FlowSpec, principal: PrincipalDep) -> FlowCheck:
    """跑之前先问一遍"这张图能跑吗"，**一次说完所有问题**。

    只报第一条的话，人改一个跑一次，一条五节点的流程要跑五轮才配得完——
    而每一轮都在上游真建一次任务、真拉一次数据，那些副作用撤不回来。

    逐节点返回，画布据此直接标出是哪几个节点、各缺什么。
    """
    try:
        graph = graph_module.build(graph_module.normalize(spec))
    except InvalidRequestError as exc:
        return FlowCheck(ok=False, blocking=exc.message)

    issues = [
        NodeIssue(node_id=node.id, label=node.label, kind=node.kind, problems=problems)
        for node in graph.nodes.values()
        if (problems := checks.problems_of(node))
    ]
    return FlowCheck(ok=not issues, issues=issues)


def _summary(session: Session, workflow: Workflow) -> WorkflowSummary:
    last = repository.last_run_of(session, workflow.id)

    try:
        count = _node_count(repository.get_version(session, workflow.id, repository.DRAFT).graph)
    except Exception:
        count = 0
    return WorkflowSummary(
        id=workflow.id,
        name=workflow.name,
        description=workflow.description,
        enabled=workflow.enabled,
        schedule=workflow.schedule,
        published_version=workflow.published_version,
        space_id=workflow.space_id,
        folder_id=workflow.folder_id,
        node_count=count,
        last_run_status=last.status if last else None,
        last_run_at=last.started_at if last else None,
        updated_at=workflow.updated_at,
        error_handlers=[ErrorHandler.model_validate(h) for h in (workflow.error_handlers or [])],
        lane=workflow.lane,
        timeout_seconds=workflow.timeout_seconds,
        code_managed=workflow.code_managed,
    )


@router.get("", response_model=list[WorkflowSummary], summary="列出全部工作流")
def list_workflows(session: TenantSessionDep, principal: PrincipalDep) -> list[WorkflowSummary]:

    reachable = reachable_ids(session, principal)
    summaries: list[WorkflowSummary] = []
    for workflow in repository.list_workflows(session):
        if workflow.space_id and workflow.space_id not in reachable:
            continue
        if not has_resource(session, principal, "workflow", workflow.id, "view"):
            continue
        summaries.append(_summary(session, workflow))
    return summaries


@router.post("/{workflow_id}/error-handlers/test", summary="给全局异常处理器发一条测试消息")
def test_error_handler(
    workflow_id: str, payload: ErrorHandler, session: TenantSessionDep, admin: AdminDep
) -> dict[str, str]:
    """发一条**看起来就是测试**的消息。

    配完 webhook 之后唯一能确认"它真的通"的办法就是让它响一次——
    否则要等到第一次真失败，而那时候没响，你分不清是没失败还是没通。
    """
    from modules.flow import alerts

    repository.get_workflow(session, workflow_id)
    sent = alerts.send_test(session, workflow_id, payload)
    audit_record(
        session,
        actor=admin,
        action="workflow.alert.test",
        resource=workflow_id,
        detail={"channel": payload.channel, "name": payload.name, "sent": sent},
    )
    return {"status": "sent" if sent else "skipped"}


@router.delete("/{workflow_id}", status_code=204, summary="删除还没纳入代码仓库的老工作流")
def delete_workflow(
    workflow_id: str, session: TenantSessionDep, principal: PrincipalDep, options: DeleteDep
) -> None:
    """仓库管的工作流经代码变更删除（部署时下线）；这里只给 3c 之前就有、还没纳入仓库的老工作流。"""
    if repository.get_workflow(session, workflow_id).code_managed:
        raise InvalidRequestError("工作流由空间代码仓库管理：在代码变更里删除它，部署后下线")
    recycle.remove(session, principal, "workflow", workflow_id, options)


@router.put("/{workflow_id}/enabled", response_model=WorkflowSummary, summary="暂停或恢复调度")
def set_enabled(
    workflow_id: str, body: WorkflowEnabled, session: TenantSessionDep, principal: PrincipalDep
) -> WorkflowSummary:
    """运维动作：不改定义、不进仓库，部署也不覆盖它（代码管理阶段 3c）。

    定义（含 cron）只经代码变更写入；"这条流程先停一停"是运维的事，等不了评审和部署。
    """
    workflow = repository.get_workflow(session, workflow_id)
    workflow.enabled = body.enabled
    session.flush()
    audit_record(
        session,
        actor=principal,
        action="workflow.enable" if body.enabled else "workflow.pause",
        resource=workflow_id,
    )
    return _summary(session, workflow)


@router.get("/{workflow_id}/draft", response_model=FlowSpec, summary="取线上的图")
def get_draft(workflow_id: str, session: TenantSessionDep, principal: PrincipalDep) -> FlowSpec:

    repository.get_workflow(session, workflow_id)
    return repository.spec_of(session, workflow_id, repository.DRAFT)


@router.get(
    "/{workflow_id}/versions", response_model=list[WorkflowVersionSummary], summary="版本历史"
)
def list_versions(
    workflow_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> list[WorkflowVersionSummary]:
    repository.get_workflow(session, workflow_id)
    return [
        WorkflowVersionSummary(
            version=v.version,
            note=v.note,
            actor_id=v.actor_id,
            node_count=_node_count(v.graph),
            nodes=_node_summaries(v.graph),
            created_at=v.created_at,
        )
        for v in repository.list_versions(session, workflow_id)
    ]


@router.post("/run", response_model=RunRecord, status_code=202, summary="试运行一份未保存的图")
def run_adhoc(
    spec: FlowSpec,
    request: Request,
    session: TenantSessionDep,
    admin: AdminDep,
    until: str | None = Query(default=None, description="只跑到这个节点为止（含它）"),
) -> RunRecord:
    """把画布上当前的图放进队列，不要求先保存。

    **api 只入队，不自己跑。** 工作流会往数据平面写文件，而 api 的 data 卷是
    只读挂载的（唯一写者是 scheduler）。在这里直接跑，开发环境一切正常，
    一上生产就 `Read-only file system`——那是部署当天才会发现的问题。

    仅管理员：工作流能向白名单内的地址发请求、能跑 SQL、能落库。
    """
    normalized = graph_module.normalize(spec)

    graph_module.build(graph_module.truncate_to(normalized, until) if until else normalized)

    run = repository.enqueue_run(
        session,
        workflow_id="(未保存)",
        version=repository.DRAFT,
        trigger_type="manual",
        tenant_id=admin.tenant_id,
        actor_type=admin.actor_type,
        actor_id=admin.actor_id,
        actor_role=admin.role,
        request_ip=_request_ip(request),
        request_user_agent=request.headers.get("user-agent", "").strip()[:512] or None,
        request={"kind": "adhoc", "spec": normalized.model_dump(mode="json"), "params": {}},
        until_node=until,
    )
    audit_record(
        session,
        actor=admin,
        action="flow.run_adhoc",
        resource=",".join(n.label for n in normalized.nodes)[:200],
        detail={"run_id": run.id, "until": until},
    )
    return _to_run_record(run)


@router.post(
    "/{workflow_id}/run", response_model=RunRecord, status_code=202, summary="运行已保存的工作流"
)
def run_workflow(
    workflow_id: str,
    payload: RunRequest,
    request: Request,
    session: TenantSessionDep,
    admin: AdminDep,
) -> RunRecord:
    """入队一次执行，立刻返回 run_id。进度用 `/flows/runs/{id}/stream` 看。"""
    version = repository.resolve_runnable_version(session, workflow_id, prefer_draft=payload.draft)
    spec = repository.spec_of(session, workflow_id, version)
    graph_module.build(graph_module.truncate_to(spec, payload.until) if payload.until else spec)

    run = repository.enqueue_run(
        session,
        workflow_id=workflow_id,
        version=version,
        trigger_type="manual",
        tenant_id=admin.tenant_id,
        actor_type=admin.actor_type,
        actor_id=admin.actor_id,
        actor_role=admin.role,
        request_ip=_request_ip(request),
        request_user_agent=request.headers.get("user-agent", "").strip()[:512] or None,
        request={"kind": "workflow", "draft": payload.draft, "params": payload.params},
        until_node=payload.until,
    )
    audit_record(
        session,
        actor=admin,
        action="workflow.run",
        resource=f"{workflow_id}@v{version}",
        detail={"run_id": run.id, "until": payload.until},
    )
    return _to_run_record(run)


@router.post(
    "/{workflow_id}/debug", response_model=RunRecord, status_code=202, summary="只跑一个节点"
)
def debug_node(
    workflow_id: str,
    payload: DebugRequest,
    request: Request,
    session: TenantSessionDep,
    admin: AdminDep,
) -> RunRecord:
    """拿上一次的产出当输入，只跑这一个节点。同样是入队。

    调一条管道的实际动作是"改一句 SQL 再看一眼结果"。每改一次都整条重跑的话，
    上游会被反复打——APM 那条链每跑一次就在对方系统里真建一个任务。
    """
    version = repository.resolve_runnable_version(session, workflow_id, prefer_draft=payload.draft)
    spec = repository.spec_of(session, workflow_id, version)
    graph = graph_module.build(spec)
    if payload.node_id not in graph.nodes:
        raise not_found(ErrorCode.SOURCE_NOT_FOUND, f"节点不在图里: {payload.node_id}")
    node = graph.nodes[payload.node_id]

    pool, unavailable = debug_cache.load(session, workflow_id, admin.actor_id)
    debug_cache.require_inputs(
        pool,
        unavailable,
        node_label=node.label,
        inputs=graph_module.input_nodes(graph, payload.node_id),
        labels={nid: n.label for nid, n in graph.nodes.items()},
    )

    run = repository.enqueue_run(
        session,
        workflow_id=workflow_id,
        version=version,
        trigger_type="manual",
        tenant_id=admin.tenant_id,
        actor_type=admin.actor_type,
        actor_id=admin.actor_id,
        actor_role=admin.role,
        request_ip=_request_ip(request),
        request_user_agent=request.headers.get("user-agent", "").strip()[:512] or None,
        request={
            "kind": "debug",
            "node_id": payload.node_id,
            "draft": payload.draft,
            "params": payload.params,
        },
    )
    audit_record(
        session,
        actor=admin,
        action="workflow.debug_node",
        resource=f"{workflow_id}#{node.label}",
        detail={"run_id": run.id},
    )
    return _to_run_record(run)


@router.get("/{workflow_id}/debug", response_model=list[str], summary="缓存里有哪些节点的产出")
def debug_cached(workflow_id: str, session: TenantSessionDep, admin: AdminDep) -> list[str]:
    pool, _unavailable = debug_cache.load(session, workflow_id, admin.actor_id)
    return sorted(pool.known())


@router.delete("/{workflow_id}/debug", status_code=204, summary="清掉调试缓存")
def clear_debug_cache(workflow_id: str, session: TenantSessionDep, admin: AdminDep) -> None:
    debug_cache.clear(session, workflow_id, admin.actor_id)


@router.get(
    "/{workflow_id}/debug/{node_id}/data",
    response_model=DebugPage,
    summary="翻某个节点跑出来的数据",
)
def debug_data(
    workflow_id: str,
    node_id: str,
    session: TenantSessionDep,
    admin: AdminDep,
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=100, ge=1, le=1000),
    search: str = Query(default="", max_length=200),
    filters: str = Query(default="", max_length=4000),
    sort: str = Query(default="", max_length=128),
    direction: str = Query(default="asc", pattern="^(asc|desc)$"),
) -> DebugPage:
    """分页返回缓存里的行，支持筛选和排序。

    **在服务端切页而不是把整份丢给前端**：一次取数几万行是常态，整份塞进
    浏览器会让画布卡住，而人一次只看得了一屏。

    筛选和排序同样在服务端、并且**在切页之前**做——只排当前这一页的话，
    翻到第 2 页会得到另一套顺序，而"按金额倒序看最大的那几行"恰恰要求跨页有序。
    """
    cached = debug_cache.rows_of(session, workflow_id, admin.actor_id, node_id)
    rows, label, reason = cached.rows, cached.label, cached.reason
    columns = preview.columns_of(rows)
    matched = preview.refine(
        rows,
        columns,
        search=search,
        filters=parse_filters(filters),
        sort=sort,
        descending=direction == "desc",
    )
    return DebugPage(
        node_id=node_id,
        label=label,
        columns=columns,
        rows=preview.page(matched, offset=offset, limit=limit),
        total=len(matched),
        offset=offset,
        oversized=reason == debug_cache.OVERSIZED,
        expired=reason == debug_cache.EXPIRED,
        value=cached.value,
        shape=[ShapeEntry.model_validate(item) for item in cached.shape],
    )


@router.get(
    "/{workflow_id}/debug/{node_id}/stats",
    response_model=DebugStats,
    summary="某个节点产出的逐列统计",
)
def debug_stats(
    workflow_id: str,
    node_id: str,
    session: TenantSessionDep,
    admin: AdminDep,
    search: str = Query(default="", max_length=200),
    filters: str = Query(default="", max_length=4000),
) -> DebugStats:
    """扫行算统计。

    **在后端算，不在前端算**：金额在缓存里是字符串，在 JS 里求和/平均要先转
    成 number，那一步就是 float，精度回不来。这里全程 Decimal，结果仍以字符串返回。

    统计跟着筛选走——**看的是哪些行，算的就该是哪些行**。筛完之后合计还是
    全量的数，人会拿它去对界面上的表格，怎么也对不上。
    """
    cached = debug_cache.rows_of(session, workflow_id, admin.actor_id, node_id)
    rows, reason = cached.rows, cached.reason
    columns = preview.columns_of(rows)
    matched = preview.refine(rows, columns, search=search, filters=parse_filters(filters))
    return DebugStats(
        node_id=node_id,
        rows=len(matched),
        columns=preview.stats(matched, columns),
        oversized=reason == debug_cache.OVERSIZED,
        expired=reason == debug_cache.EXPIRED,
    )


def _debug_file(
    workflow_id: str,
    node_id: str,
    session: Session,
    admin: Any,
    *,
    format: str,
    search: str,
    filters: str,
    sort: str,
    direction: str,
) -> tuple[bytes, str, str]:

    require_resource(session, admin, "workflow", workflow_id, "export")
    cached = debug_cache.rows_of(session, workflow_id, admin.actor_id, node_id)
    rows, label, reason = cached.rows, cached.label, cached.reason
    if reason == debug_cache.OVERSIZED:
        raise InvalidRequestError(
            f"「{label or node_id}」上次的产出超过 "
            f"{debug_cache.MAX_ROWS_BYTES // 1024 // 1024}MB，没有缓存下来，"
            f"下载不了。落地之后从 SQL 控制台查。",
            code=ErrorCode.INVALID_REQUEST,
        )
    if reason == debug_cache.EXPIRED:
        raise InvalidRequestError(
            f"「{label or node_id}」上次的产出已经超过 "
            f"{debug_cache.TTL_SECONDS // 60} 分钟，缓存清掉了。重新跑一次整条再下载。",
            code=ErrorCode.INVALID_REQUEST,
        )

    columns = preview.columns_of(rows)
    matched = preview.refine(
        rows,
        columns,
        search=search,
        filters=parse_filters(filters),
        sort=sort,
        descending=direction == "desc",
    )
    if format == "xlsx":
        payload = preview.to_xlsx(matched, columns)
        media = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    else:
        payload = preview.to_csv(matched, columns)
        media = "text/csv; charset=utf-8"

    file_name = _download_name(workflow_id, node_id, format)

    logger.info(
        "flow_download",
        workflow_id=workflow_id,
        node_id=node_id,
        actor=admin.actor_id,
        format=format,
        rows=len(matched),
        of_total=len(rows),
        bytes=len(payload),
        file=file_name,
    )
    audit_record(
        session,
        actor=admin,
        action="workflow.download",
        resource=f"{workflow_id}#{node_id}",
        detail={
            "label": label,
            "format": format,
            "rows": len(matched),
            "of_total": len(rows),
            "columns": len(columns),
            "bytes": len(payload),
            "file": file_name,
        },
    )
    return payload, file_name, media


_DEBUG_FORMAT = Query(default="csv", pattern="^(csv|xlsx)$")
_DEBUG_SEARCH = Query(default="", max_length=200)
_DEBUG_FILTERS = Query(default="", max_length=4000)
_DEBUG_SORT = Query(default="", max_length=128)
_DEBUG_DIRECTION = Query(default="asc", pattern="^(asc|desc)$")


@router.get("/{workflow_id}/debug/{node_id}/download", summary="下载某个节点的产出")
def debug_download(
    workflow_id: str,
    node_id: str,
    session: TenantSessionDep,
    admin: AdminDep,
    format: str = _DEBUG_FORMAT,
    search: str = _DEBUG_SEARCH,
    filters: str = _DEBUG_FILTERS,
    sort: str = _DEBUG_SORT,
    direction: str = _DEBUG_DIRECTION,
) -> Response:
    """直接回文件，留给脚本和接口调用方；页面走 POST 版本进下载中心。"""
    payload, file_name, media = _debug_file(
        workflow_id,
        node_id,
        session,
        admin,
        format=format,
        search=search,
        filters=filters,
        sort=sort,
        direction=direction,
    )
    return Response(
        content=payload,
        media_type=media,
        headers={"Content-Disposition": f'attachment; filename="{file_name}"'},
    )


@router.post(
    "/{workflow_id}/debug/{node_id}/download",
    response_model=DownloadItem,
    status_code=202,
    summary="下载某个节点的产出（进下载中心）",
)
def debug_download_to_center(
    workflow_id: str,
    node_id: str,
    session: TenantSessionDep,
    admin: AdminDep,
    format: str = _DEBUG_FORMAT,
    search: str = _DEBUG_SEARCH,
    filters: str = _DEBUG_FILTERS,
    sort: str = _DEBUG_SORT,
    direction: str = _DEBUG_DIRECTION,
) -> DownloadItem:
    """产出缓存在库里（上限 32MB），这里就生成好，随提交带进下载中心——缓存几分钟就过期，
    不能等调度器再去读。以前为"点一下就拿到"特意不走队列；现在所有下载一律先进下载中心。"""
    payload, file_name, _ = _debug_file(
        workflow_id,
        node_id,
        session,
        admin,
        format=format,
        search=search,
        filters=filters,
        sort=sort,
        direction=direction,
    )
    record = downloads.submit(
        session,
        owner=owner_of(admin),
        kind="debug_output",
        title=file_name,
        fmt=format,
        content=payload,
        request={"workflow_id": workflow_id, "node_id": node_id},
    )
    session.commit()
    return item_of(record)


def _download_name(workflow_id: str, node_id: str, suffix: str) -> str:

    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S")
    prefix = f"{_slug(workflow_id)}_{_slug(node_id)}".strip("_") or "flow"
    return f"{prefix}_{stamp}.{suffix}"


def _slug(text: str) -> str:

    cleaned = "".join(ch if ch.isascii() and (ch.isalnum() or ch == "_") else "_" for ch in text)
    return re.sub(r"_+", "_", cleaned).strip("_")


@router.get("/runs/{run_id}/stream", summary="盯着一次执行的进度")
async def stream_run(run_id: str, session: TenantSessionDep, admin: AdminDep) -> StreamingResponse:
    """边跑边推进度（NDJSON）。

    执行在 scheduler 进程里，api 拿不到内存里的事件流——只能盯着
    `workflow_node_run` 这张表。scheduler 每完成一个节点就提交一次，
    这里轮询出增量再推给前端。

    轮询而不是 LISTEN/NOTIFY：多一条常驻连接、加一层投递语义，
    换来的只是几百毫秒。这个页面上人是盯着看的，不是机器在等。

    **必须是 async 的。** 同步生成器由 Starlette 丢进线程池跑，谁也取消不了它：
    人关掉页签之后它照样每 250ms 查一次库，直到那 10 分钟的超时走完；更糟的是
    进程关停时 uvicorn 要等它自己结束——一次热重载能把接口冻住十分钟，表现是
    "点了运行，页面一直转圈，什么都没有"。真踩过。改成 async 之后，它绝大部分
    时间停在 `await`，断开和关停都能当场把它收掉。库还是同步的，扔线程池里查。
    """

    async def generate() -> AsyncIterator[str]:
        seen: dict[str, str] = {}
        deadline = time.monotonic() + STREAM_TIMEOUT_SECONDS
        while time.monotonic() < deadline:
            events, finished = await run_in_threadpool(_poll_run, run_id, seen)
            for event in events:
                yield json.dumps(event, ensure_ascii=False) + "\n"
            if finished:
                return
            await asyncio.sleep(STREAM_POLL_SECONDS)

        yield (
            json.dumps(
                {
                    "type": "done",
                    "result": {
                        "status": "failed",
                        "steps": [],
                        "rows_written": 0,
                        "error": f"盯了 {STREAM_TIMEOUT_SECONDS} 秒还没跑完，去运行记录里看结果",
                    },
                },
                ensure_ascii=False,
            )
            + "\n"
        )

    return StreamingResponse(
        generate(),
        media_type="application/x-ndjson",
        headers={"Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no"},
    )


def _poll_run(run_id: str, seen: dict[str, str]) -> tuple[list[dict[str, Any]], bool]:

    events: list[dict[str, Any]] = []
    with SessionLocal() as watch:
        run = watch.get(WorkflowRun, run_id)
        if run is None:
            return [{"type": "done", "result": None}], True
        for node in repository.node_runs_of(watch, run_id):
            fingerprint = f"{node.status}:{node.duration_ms}"
            if seen.get(node.node_id) == fingerprint:
                continue
            seen[node.node_id] = fingerprint
            events.append(
                {"type": "node_started", "node_id": node.node_id, "label": node.label}
                if node.status == "running"
                else {"type": "node_finished", "step": _to_step(node)}
            )

        if run.status in TERMINAL_RUN_STATUSES or run.status == "waiting":
            events.append(
                {
                    "type": "done",
                    "result": {
                        "status": run.status,
                        "steps": [_to_step(n) for n in repository.node_runs_of(watch, run_id)],
                        "version_id": run.version_id,
                        "rows_written": run.rows_written,
                        "error": run.error,
                        "resume_at": run.next_check_at.isoformat() if run.next_check_at else None,
                    },
                }
            )
            return events, True
    return events, False


def _to_step(node: object) -> dict[str, Any]:
    return {
        "node_id": node.node_id,  # type: ignore[attr-defined]
        "label": node.label,  # type: ignore[attr-defined]
        "kind": node.kind or "http",  # type: ignore[attr-defined]
        "status": node.status,  # type: ignore[attr-defined]
        "row_count": node.row_count,  # type: ignore[attr-defined]
        "duration_ms": node.duration_ms,  # type: ignore[attr-defined]
        "note": node.note,  # type: ignore[attr-defined]
        "error": node.error,  # type: ignore[attr-defined]
        "sample": list(node.sample or []),  # type: ignore[attr-defined]
    }


@router.post("/runs/{run_id}/cancel", response_model=RunRecord, summary="停止一次执行")
def cancel_run(run_id: str, session: TenantSessionDep, admin: AdminDep) -> RunRecord:
    """请求停止。**只立一个旗，不强杀。**

    执行器在每个节点之间、以及轮询/翻页/逐项这些内部循环里检查它，看到就收尾。
    强杀线程会把 DuckDB 连接、临时文件、半写的 parquet 留在原地，而那些东西
    没人收——下一次运行会踩在这堆残骸上，且症状和这次毫无关系。

    还在排队的直接判掉，不用等它起来再停。
    """
    run = repository.request_cancel(session, run_id)
    audit_record(
        session,
        actor=admin,
        action="workflow.cancel",
        resource=run.workflow_id,
        detail={"run_id": run_id, "status": run.status},
    )
    return _to_run_record(run)


@router.get("/runs", response_model=list[RunRecord], summary="运行历史")
def list_runs(
    session: TenantSessionDep,
    admin: AdminDep,
    workflow_id: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
) -> list[RunRecord]:
    reachable = reachable_ids(session, admin)
    return [
        _to_run_record(run)
        for run in repository.list_runs(session, workflow_id, limit)
        if _in_reach(session, run.workflow_id, reachable)
        and (
            session.get(Workflow, run.workflow_id) is None
            or has_resource(session, admin, "workflow", run.workflow_id, "view")
        )
    ]


@router.get("/runs/{run_id}", response_model=RunRecord, summary="某次执行的详情")
def get_run(run_id: str, session: TenantSessionDep, admin: AdminDep) -> RunRecord:
    run = session.get(WorkflowRun, run_id)
    if run is None:
        raise not_found(ErrorCode.SOURCE_NOT_FOUND, f"执行记录不存在: {run_id}")
    record = _to_run_record(run)
    actor = session.get(AppUser, run.actor_id) if run.actor_type == "user" else None
    record.actor_name = (actor.display_name or actor.code) if actor else ""
    record.nodes = [
        NodeRunRecord(
            node_id=n.node_id,
            label=n.label,
            kind=n.kind,
            status=n.status,
            row_count=n.row_count,
            duration_ms=n.duration_ms,
            note=n.note,
            error=n.error,
            sample=list(n.sample or []),
        )
        for n in repository.node_runs_of(session, run_id)
    ]
    return record


def _to_run_record(run: object) -> RunRecord:
    return RunRecord(
        id=run.id,  # type: ignore[attr-defined]
        workflow_id=run.workflow_id,  # type: ignore[attr-defined]
        version=run.version,  # type: ignore[attr-defined]
        trigger_type=run.trigger_type,  # type: ignore[attr-defined]
        status=run.status,  # type: ignore[attr-defined]
        actor_id=run.actor_id,  # type: ignore[attr-defined]
        request_ip=run.request_ip,  # type: ignore[attr-defined]
        request_user_agent=run.request_user_agent,  # type: ignore[attr-defined]
        started_at=run.started_at,  # type: ignore[attr-defined]
        finished_at=run.finished_at,  # type: ignore[attr-defined]
        rows_written=run.rows_written,  # type: ignore[attr-defined]
        version_id=run.version_id,  # type: ignore[attr-defined]
        error=run.error,  # type: ignore[attr-defined]
        until_node=run.until_node,  # type: ignore[attr-defined]
        lane=run.lane,  # type: ignore[attr-defined]
        cancel_requested=run.cancel_requested,  # type: ignore[attr-defined]
        worker_id=run.worker_id,  # type: ignore[attr-defined]
        claimed_at=run.claimed_at,  # type: ignore[attr-defined]
        heartbeat_at=run.heartbeat_at,  # type: ignore[attr-defined]
        deadline_at=run.deadline_at,  # type: ignore[attr-defined]
        next_check_at=getattr(run, "next_check_at", None),
        inputs=RunInputs.model_validate(run.inputs or {}),  # type: ignore[attr-defined]
    )


@router.post(
    "/{workflow_id}/land-preview", response_model=LandPreview, summary="检查落地目标与上游缓存结构"
)
def preview_landing(
    workflow_id: str, payload: LandPreviewRequest, session: TenantSessionDep, admin: AdminDep
) -> LandPreview:
    from modules.flow import landing

    if session.get(Workflow, workflow_id) is None:
        raise not_found(ErrorCode.SOURCE_NOT_FOUND, "请先保存工作流再检查落地目标")
    return landing.preview(
        session,
        payload.config,
        workflow_id=workflow_id,
        node_id=payload.node_id,
        input_nodes=payload.input_nodes,
        actor_id=admin.actor_id,
    )
