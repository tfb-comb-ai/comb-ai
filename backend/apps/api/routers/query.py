from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Query, Request, Response
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, ConfigDict

from apps.api.deps import PrincipalDep, QueryServiceDep, SessionDep, TenantSessionDep
from apps.api.errors import remember_query
from contracts.common import Identifier, QualifiedName
from contracts.errors import ConflictError, ErrorCode, UpstreamError, not_found
from contracts.query import (
    CompiledQuery,
    ExportJob,
    ExportRequest,
    NativeQueryRequest,
    NativeQueryResult,
)
from core.settings import get_settings
from db.models import ExportJobRecord
from modules.cube_gateway import export, perf_monitor, shapes
from modules.cube_gateway.timing import StageTimer, current_timer
from modules.governance.authorization import require_resource
from modules.governance.cube_context import authorize_export

router = APIRouter(tags=["query"])


@router.post("/query", response_model=NativeQueryResult, summary="执行一次语义查询")
def run_query(
    request: NativeQueryRequest,
    response: Response,
    http: Request,
    session: TenantSessionDep,
    service: QueryServiceDep,
    principal: PrincipalDep,
) -> NativeQueryResult | JSONResponse:
    """只接受已发布语义视图的结构化查询；金额保持字符串。

    `query.responseFormat` 照 Cube：compact 回 `data = {members, dataset}`，columnar 回
    `data = {members, columns}`；`timeDimensions[].compareDateRange` 多段对比缺省回一张表、每段一列
    （带 `periods` 和能重跑的 `request`），`query.compareShape = "cube"` 回 Cube 的多段结果。

    分段耗时经 `Server-Timing` 回给浏览器（查询性能分析），失败的请求没有这个头。
    请求头 `X-Shuzi-Query-Source` / `X-Shuzi-Report` / `X-Shuzi-Tile` 只告诉性能监控这次取数
    是哪张图、哪个看板发的——**仅作归属，不做任何权限判断**，形状不对的当没带。
    被性能监控记下的取数回 `X-Shuzi-Perf-Record: 1`，浏览器据此补报自己量到的几段。"""
    remember_query(http, request)
    timer = StageTimer()
    token = current_timer.set(timer)
    try:
        with perf_monitor.attributed_from(http.headers):
            expansion = shapes.expand(session, service, request)
            executed = expansion.compiled if expansion is not None else request
            result = service.run_native(session, executed)
            recorded = perf_monitor.last_recorded.get() is not None
    finally:
        current_timer.reset(token)
    headers = {"Server-Timing": timer.header()}
    if recorded:
        headers["X-Shuzi-Perf-Record"] = "1"
    response.headers.update(headers)
    if shapes.needs_shaping(request):
        return JSONResponse(shapes.render(result, request, expansion), headers=headers)
    return result


@router.post(
    "/query/sql",
    response_model=CompiledQuery,
    summary="编译一次查询对应的 SQL，不执行",
)
def compile_query(
    request: NativeQueryRequest,
    http: Request,
    session: TenantSessionDep,
    service: QueryServiceDep,
    principal: PrincipalDep,
) -> CompiledQuery:
    """只做编译，不落地跑数——SQL 预览卡片用，不消耗查询引擎的执行配额。

    只支持已发布语义模型的查询（`semantic_model` 必填）；直接绑数据快照
    的查询没有单个视图，编译不出唯一一份 SQL。
    """
    remember_query(http, request)
    return service.compile_native(session, request)


class FacetValuesOut(BaseModel):
    """筛选字段的可选值。"""

    model_config = ConfigDict(extra="forbid")

    member: str
    values: list[str]

    truncated: bool


@router.get(
    "/filter-values",
    response_model=FacetValuesOut,
    summary="取某个筛选字段的可选值",
)
def filter_values(
    session: TenantSessionDep,
    service: QueryServiceDep,
    principal: PrincipalDep,
    model_id: Annotated[Identifier, Query(description="已发布语义模型")],
    view: Annotated[Identifier, Query(description="语义视图")],
    member: Annotated[QualifiedName, Query(description="维度成员全名")],
    release_id: Annotated[str | None, Query(min_length=1, max_length=64)] = None,
    snapshot_set_id: Annotated[str | None, Query(pattern=r"^[a-f0-9]{64}$")] = None,
    limit: Annotated[int, Query(ge=1, le=1000)] = 200,
    search: Annotated[str | None, Query(description="子串过滤，不区分大小写")] = None,
) -> FacetValuesOut:
    filters: list[dict[str, object]] = [{"member": member, "operator": "set"}]
    if search:
        filters.append({"member": member, "operator": "contains", "values": [search]})

    with perf_monitor.attributed(perf_monitor.NOT_RECORDED):
        result = service.run_native(
            session,
            NativeQueryRequest(
                model_id=model_id,
                release_id=release_id,
                snapshot_set_id=snapshot_set_id,
                view=view,
                query={
                    "dimensions": [member],
                    "filters": filters,
                    "order": [[member, "asc"]],
                    "limit": limit,
                },
            ),
        )
    try:
        values = [str(row[member]) for row in result.data]
    except KeyError as exc:
        raise UpstreamError("查询结果缺少请求的筛选成员") from exc
    return FacetValuesOut(member=member, values=values, truncated=result.next_cursor is not None)


@router.get("/query/export/check", status_code=204, summary="检查当前结果导出权限")
def check_model_export(
    model_id: Identifier, session: TenantSessionDep, principal: PrincipalDep
) -> None:

    require_resource(session, principal, "model", model_id, "use")
    require_resource(session, principal, "model", model_id, "export")


@router.post(
    "/query/export",
    response_model=ExportJob,
    status_code=202,
    summary="提交全量导出任务",
)
def submit_export(
    request: ExportRequest,
    session: SessionDep,
    principal: PrincipalDep,
    service: QueryServiceDep,
) -> ExportJob:
    """把一次查询的**全量**结果导出成文件。

    同步接口按游标分页、默认 10 万行一页；要把几百万行整体拉走就走这里：
    拿到 `job_id` 后轮询状态，`done` 之后按 `download_url` 下载。

    传 `idempotency_key` 时，同一个 key 只会跑一次——重试网络失败的提交不会
    又起一个几分钟的大导出。

    **api 只入队**，执行在 scheduler 里：长任务占住 api 的 worker 会拖垮
    正常查询，而且 api 重启会让在跑的任务凭空消失。
    """
    require_resource(session, principal, "model", request.query.model_id, "use")
    require_resource(session, principal, "model", request.query.model_id, "export")
    job = export.submit(
        session,
        request,
        tenant_id=principal.tenant_id,
        actor_type=principal.actor_type,
        requested_by=principal.actor_id,
        auth_version=principal.auth_version,
        freeze=service.freeze_native,
        pin=service.pin_native_export,
        freeze_headers=service.freeze_export_headers,
    )
    session.commit()
    return job


@router.get(
    "/query/export/{job_id}",
    response_model=ExportJob,
    summary="查导出任务状态",
)
def export_status(job_id: str, session: SessionDep, principal: PrincipalDep) -> ExportJob:
    return export.get_job(
        session,
        job_id,
        tenant_id=principal.tenant_id,
        actor_type=principal.actor_type,
        actor_id=principal.actor_id,
    )


@router.get(
    "/query/export/{job_id}/download",
    summary="下载导出产物（支持 HTTP Range 断点续传）",
    response_class=FileResponse,
)
def download_export(job_id: str, session: SessionDep, principal: PrincipalDep) -> FileResponse:
    """下载文件。

    用 FileResponse 而不是自己读进内存再返回：导出的量级正是"大到不该一次装进
    内存"的，而且 Starlette 的 FileResponse 原生处理 `Range` 头——
    断点续传由标准 HTTP 语义负责，不用自己实现协议（12 文档 §6）。
    """
    job = export.get_job(
        session,
        job_id,
        tenant_id=principal.tenant_id,
        actor_type=principal.actor_type,
        actor_id=principal.actor_id,
    )
    if job.status != "done":
        raise ConflictError(
            f"导出任务还没完成（当前状态 {job.status}），暂时没有可下载的文件",
            code=ErrorCode.CONFLICT,
        )

    record = session.get(ExportJobRecord, job_id)
    assert record is not None and record.file_name is not None
    authorize_export(session, principal, record)
    path = get_settings().export_root / record.file_name
    if not path.is_file():
        raise not_found(
            ErrorCode.EXPORT_JOB_NOT_FOUND,
            f"导出产物已过期或被清理（任务 {job_id} 仍在，但文件不在了）",
        )

    media = "application/octet-stream" if record.format == "parquet" else "text/csv"
    return FileResponse(path, media_type=media, filename=record.file_name)
