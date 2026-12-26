from __future__ import annotations

from dataclasses import dataclass
from typing import Annotated

from fastapi import APIRouter, Depends, Header, Query, Request, Response
from sqlalchemy.orm import Session

from apps.api.deps import PrincipalDep, SessionDep, TenantSessionDep, client_ip
from contracts.errors import (
    AppError,
    ForbiddenError,
    InvalidQueryError,
    InvalidRequestError,
    NotFoundError,
    RateLimitedError,
)
from contracts.query import NativeQueryRequest, NativeQueryResult
from contracts.report_access import (
    AccessReport,
    EmbedReport,
    EmbedShare,
    EmbedShareCreate,
    EmbedShareCreated,
    ReportViewIn,
)
from db.report_access_models import ReportEmbedShare
from modules.cube_gateway import perf_monitor
from modules.cube_gateway.timing import StageTimer, current_timer
from modules.governance import report_access as service
from modules.governance.tokens import Principal

router = APIRouter(tags=["report-access"])
QUERY_MISTAKES = (InvalidQueryError, InvalidRequestError, NotFoundError, ForbiddenError)
FILE = "/spaces/{space_id}/files/{file_id}"


def _client(request: Request) -> tuple[str, str]:
    return client_ip(request), request.headers.get("user-agent", "")


@router.post(
    FILE + "/embeds", response_model=EmbedShareCreated, summary="建一条分享（iframe 嵌入）"
)
def create_share(
    space_id: str,
    file_id: str,
    body: EmbedShareCreate,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> EmbedShareCreated:
    return service.create_share(session, principal, space_id, file_id, body)


@router.get(FILE + "/embeds", response_model=list[EmbedShare], summary="这份报表的分享")
def list_shares(
    space_id: str, file_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> list[EmbedShare]:
    return service.list_shares(session, principal, space_id, file_id)


@router.delete(FILE + "/embeds/{share_id}", status_code=204, summary="撤销一条分享")
def revoke_share(
    space_id: str, file_id: str, share_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> None:
    service.revoke_share(session, principal, space_id, file_id, share_id)


@router.post(FILE + "/views", status_code=204, summary="报表打开时报一次访问")
def record_view(
    space_id: str,
    file_id: str,
    body: ReportViewIn,
    request: Request,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> None:
    ip, ua = _client(request)
    service.record_app_view(session, principal, space_id, file_id, body, ip=ip, user_agent=ua)


@router.get(FILE + "/access-log", response_model=AccessReport, summary="报表的访问日志")
def access_log(
    space_id: str,
    file_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    days: Annotated[int, Query(ge=1, le=365)] = 30,
) -> AccessReport:
    return service.access_report(session, principal, space_id, file_id, days)


@router.get("/embed/shares/{share_id}", response_model=EmbedReport, summary="按访问者权限的分享")
def viewer_embed(
    share_id: str,
    request: Request,
    session: TenantSessionDep,
    principal: PrincipalDep,
    x_shuzi_embed_parent: Annotated[str, Header()] = "",
    x_shuzi_embed_referrer: Annotated[str, Header()] = "",
) -> EmbedReport:
    share = service.viewer_share(session, principal, share_id)
    report = service.embed_report(session, share, principal)
    ip, ua = _client(request)
    service.record_view(
        session,
        tenant_id=principal.tenant_id,
        space_id=share.space_id,
        file_id=share.file_id,
        body=ReportViewIn(
            channel="embed", parent_origin=x_shuzi_embed_parent, referrer=x_shuzi_embed_referrer
        ),
        actor=principal,
        share=share,
        ip=ip,
        user_agent=ua,
    )
    return report


@dataclass
class EmbedContext:
    share: ReportEmbedShare
    sharer: Principal
    session: Session


def embed_context(
    session: SessionDep,
    x_shuzi_embed_token: Annotated[str, Header()] = "",
    x_shuzi_embed_parent: Annotated[str, Header()] = "",
) -> EmbedContext:

    from modules.governance.cube_context import bind
    from modules.governance.execution import bind_credential_use

    session.info["environment"] = None
    share, sharer = service.resolve_token(session, x_shuzi_embed_token)
    service.check_origin(share, x_shuzi_embed_parent)
    session.info["tenant_id"] = sharer.tenant_id
    bind_credential_use(session, sharer)
    bind(session, sharer)
    return EmbedContext(share=share, sharer=sharer, session=session)


EmbedDep = Annotated[EmbedContext, Depends(embed_context)]


@router.get("/embed/report", response_model=EmbedReport, summary="免登录嵌入：报表本体")
def sharer_embed(
    ctx: EmbedDep,
    request: Request,
    x_shuzi_embed_parent: Annotated[str, Header()] = "",
    x_shuzi_embed_referrer: Annotated[str, Header()] = "",
) -> EmbedReport:
    report = service.embed_report(ctx.session, ctx.share, ctx.sharer)
    ip, ua = _client(request)
    service.record_view(
        ctx.session,
        tenant_id=ctx.share.tenant_id,
        space_id=ctx.share.space_id,
        file_id=ctx.share.file_id,
        body=ReportViewIn(
            channel="embed", parent_origin=x_shuzi_embed_parent, referrer=x_shuzi_embed_referrer
        ),
        actor=None,
        share=ctx.share,
        ip=ip,
        user_agent=ua,
    )
    return report


@router.post("/embed/query", response_model=NativeQueryResult, summary="免登录嵌入：取数")
def sharer_query(
    body: NativeQueryRequest, ctx: EmbedDep, http: Request, response: Response
) -> NativeQueryResult:
    from apps.api.runtime import get_query_service

    if not service.embed_throttle.allow(ctx.share.id):
        raise RateLimitedError("查询太频繁，请稍后再试")

    report = service.embed_report(ctx.session, ctx.share, ctx.sharer)
    service.check_embed_query(service.embed_scope(report.html), body, can_export=report.can_export)

    body = body.model_copy(update={"release_id": None, "snapshot_set_id": None})
    timer = StageTimer()
    token = current_timer.set(timer)
    try:
        with perf_monitor.attributed_from(http.headers):
            result = get_query_service().run_native(ctx.session, body)
    except AppError as exc:
        if body.join is not None or isinstance(exc, QUERY_MISTAKES):
            exc.message, exc.message_key, exc.params = service.EMBED_QUERY_FAILED, None, None
        raise
    finally:
        current_timer.reset(token)
    response.headers["Server-Timing"] = timer.header()
    return result
