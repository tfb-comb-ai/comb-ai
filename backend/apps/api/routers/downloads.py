from __future__ import annotations

import re
from typing import Annotated, Literal

from fastapi import APIRouter, File, Form, Query, UploadFile
from fastapi.responses import FileResponse

from apps.api.deps import PrincipalDep, SessionDep
from contracts.download import DownloadItem, DownloadKind, DownloadPage
from core.settings import get_settings
from modules.cube_gateway import export
from modules.data_platform import downloads
from modules.governance.cube_context import authorize_export
from modules.governance.tokens import Principal

router = APIRouter(prefix="/downloads", tags=["downloads"])


def owner_of(principal: Principal) -> downloads.Owner:
    return downloads.Owner(
        tenant_id=principal.tenant_id,
        actor_type=principal.actor_type,
        actor_id=principal.actor_id,
        auth_version=principal.auth_version,
    )


def item_of(record: object) -> DownloadItem:
    return downloads.to_item(record, get_settings().export_ttl_hours)  # type: ignore[arg-type]


@router.get("", response_model=DownloadPage, summary="我的下载记录")
def list_downloads(
    session: SessionDep,
    principal: PrincipalDep,
    status: Annotated[
        Literal["active", "pending", "running", "done", "failed", "cancelled", "expired"] | None,
        Query(),
    ] = None,
    kind: DownloadKind | None = None,
    q: Annotated[str, Query(max_length=200)] = "",
    offset: Annotated[int, Query(ge=0)] = 0,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
) -> DownloadPage:
    return downloads.page(
        session,
        owner_of(principal),
        status=status,
        kind=kind,
        search=q,
        offset=offset,
        limit=limit,
    )


@router.get("/{download_id}/file", response_class=FileResponse, summary="下载文件")
def download_file(download_id: str, session: SessionDep, principal: PrincipalDep) -> FileResponse:
    record = downloads.owned(session, owner_of(principal), download_id)
    if record.kind == "query":
        authorize_export(session, principal, record)
    path = downloads.file_of(record, get_settings().export_root)
    return FileResponse(path, media_type=downloads.media_type(record.format), filename=record.title)


@router.delete("/{download_id}", status_code=204, summary="从下载中心删除")
def delete_download(download_id: str, session: SessionDep, principal: PrincipalDep) -> None:
    record = downloads.request_delete(session, owner_of(principal), download_id)
    if record.kind == "query" and record.status in downloads.ACTIVE:
        export.request_cancel(session, record.id)
    session.commit()


@router.post("/{download_id}/cancel", response_model=DownloadItem, summary="取消生成")
def cancel_download(download_id: str, session: SessionDep, principal: PrincipalDep) -> DownloadItem:
    record = downloads.owned(session, owner_of(principal), download_id)
    if record.kind == "query":
        record = export.request_cancel(session, record.id)
    else:
        downloads.cancel(session, record)
    session.commit()
    return item_of(record)


@router.post(
    "/files", response_model=DownloadItem, status_code=202, summary="存一份浏览器生成的文件"
)
def upload_file(
    session: SessionDep,
    principal: PrincipalDep,
    title: Annotated[str, Form(min_length=1, max_length=300)],
    file: Annotated[UploadFile, File()],
) -> DownloadItem:
    """页面上现算出来的文件（成员 CSV、预览数据、AI 生成的 HTML……）也进下载中心：
    浏览器先上传，调度器落盘后才能下——和别的下载走同一条路，历史里查得到、事后还能再下。"""
    content = file.file.read(downloads.MAX_INLINE_BYTES + 1)
    suffix = re.search(r"\.([A-Za-z0-9]{1,8})$", title.strip())
    record = downloads.submit(
        session,
        owner=owner_of(principal),
        kind="client_file",
        title=title,
        fmt=suffix.group(1).lower() if suffix else "bin",
        content=content,
    )
    session.commit()
    return item_of(record)
