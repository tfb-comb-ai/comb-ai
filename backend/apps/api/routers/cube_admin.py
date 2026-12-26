import time
from typing import Annotated

from fastapi import APIRouter, Query

from apps.api.deps import AdminDep, QueryServiceDep, SessionDep, TenantSessionDep
from contracts.cube_ops import (
    CubeInspectRequest,
    CubeInspectResult,
    CubeInstanceStatus,
    CubeUsage,
    EngineLogPage,
    QueryLogPage,
)
from contracts.errors import InvalidRequestError
from core.settings import get_settings
from modules.cube_gateway import cluster, execution, status

router = APIRouter(prefix="/admin/cube", tags=["admin"])


@router.get("/instances", response_model=list[CubeInstanceStatus])
def instances(session: SessionDep, admin: AdminDep) -> list[CubeInstanceStatus]:
    settings = get_settings()
    urls = cluster.query_urls(session, settings.cube_urls)
    return status.instances(session, admin.tenant_id, urls, settings.cube_api_secret)


@router.get("/usage", response_model=CubeUsage)
def usage(session: SessionDep, admin: AdminDep, days: int = 7) -> CubeUsage:
    if days not in (1, 7, 30):
        raise InvalidRequestError("days 只能是 1、7、30")
    return status.usage(session, admin.tenant_id, days)


@router.get("/query-log", response_model=QueryLogPage)
def query_log(
    session: SessionDep,
    admin: AdminDep,
    status_: Annotated[str | None, Query(alias="status")] = None,
    model_id: str | None = None,
    before_id: int | None = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
) -> QueryLogPage:
    return status.query_log(
        session,
        admin.tenant_id,
        status=status_,
        model_id=model_id,
        before_id=before_id,
        limit=limit,
    )


@router.get("/engine-log", response_model=EngineLogPage)
def engine_log(
    session: SessionDep,
    admin: AdminDep,
    level: str | None = None,
    before_id: int | None = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
) -> EngineLogPage:
    return status.engine_log(
        session, admin.tenant_id, level=level, before_id=before_id, limit=limit
    )


@router.post("/inspect", response_model=CubeInspectResult)
def inspect(
    body: CubeInspectRequest,
    session: TenantSessionDep,
    service: QueryServiceDep,
    admin: AdminDep,
) -> CubeInspectResult:
    """与取数走同一个网关（授权、行列策略、快照都照常，管理员也不绕过），只多钉实例。"""
    started = time.monotonic()
    compiled, cube_query, instance = execution.inspect(
        service, session, body.request, pin=body.instance
    )
    result = (
        None
        if body.compile_only
        else execution.run(service, session, body.request, pin=body.instance)
    )
    return CubeInspectResult(
        cube_query=cube_query,
        sql=compiled.sql,
        params=list(compiled.params),
        instance=instance,
        duration_ms=int((time.monotonic() - started) * 1000),
        result=result,
    )
