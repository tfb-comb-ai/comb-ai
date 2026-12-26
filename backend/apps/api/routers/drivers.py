from __future__ import annotations

from datetime import datetime, timezone
from typing import Annotated
from urllib.parse import quote

from fastapi import APIRouter, File, Path, UploadFile
from fastapi.responses import Response
from sqlalchemy.orm import Session, undefer

from apps.api.deps import AdminDep, SessionDep
from contracts.drivers import DriversOverview, JdbcDriverOut
from contracts.errors import NotFoundError
from db.models import JdbcDriver
from modules.cube_gateway import drivers
from modules.data_platform import jdbc_bundled, jdbc_drivers
from modules.governance.audit import record as audit_record

router = APIRouter(prefix="/admin/drivers", tags=["admin"])

DriverId = Path(max_length=36)


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _committed_driver_out(session: Session, row: JdbcDriver) -> JdbcDriverOut:

    result = drivers.driver_out(row)
    session.commit()
    return result


@router.get("", response_model=DriversOverview, summary="驱动概览")
def get_overview(session: SessionDep, admin: AdminDep) -> DriversOverview:
    return drivers.overview(session, now=_now())


@router.post("/jdbc", response_model=JdbcDriverOut, status_code=201, summary="上传直连驱动")
def upload(
    session: SessionDep, admin: AdminDep, file: Annotated[UploadFile, File()]
) -> JdbcDriverOut:

    content = file.file.read(jdbc_drivers.MAX_JAR_BYTES + 1)
    row = jdbc_drivers.upload(
        session, content, file.filename or "driver.jar", actor=admin.actor_id or "", now=_now()
    )
    audit_record(
        session,
        actor=admin,
        action="driver.upload",
        resource=row.driver,
        detail={"sha256": row.sha256, "version": row.version, "filename": row.filename},
    )
    return _committed_driver_out(session, row)


@router.post(
    "/jdbc/{driver}/download",
    response_model=JdbcDriverOut,
    status_code=202,
    summary="一键下载直连驱动（调度器去拉，轮询概览看结果）",
)
def download(
    session: SessionDep,
    admin: AdminDep,
    driver: Annotated[str, Path(pattern=r"^[a-z0-9-]{1,32}$")],
) -> JdbcDriverOut:
    row = jdbc_drivers.request_download(session, driver, actor=admin.actor_id or "", now=_now())
    audit_record(session, actor=admin, action="driver.download", resource=driver, detail={})
    return _committed_driver_out(session, row)


@router.post(
    "/jdbc/{driver}/default", response_model=JdbcDriverOut, summary="使用代码提供的默认直连驱动"
)
def use_default(
    session: SessionDep,
    admin: AdminDep,
    driver: Annotated[str, Path(pattern=r"^[a-z0-9-]{1,32}$")],
) -> JdbcDriverOut:
    row = jdbc_bundled.restore(session, driver, actor=admin.actor_id or "", now=_now())
    audit_record(
        session,
        actor=admin,
        action="driver.default",
        resource=row.driver,
        detail={"sha256": row.sha256, "version": row.version, "filename": row.filename},
    )
    return _committed_driver_out(session, row)


@router.post(
    "/jdbc/{driver_id}/activate", response_model=JdbcDriverOut, summary="切换到已保存的直连驱动版本"
)
def activate(
    session: SessionDep, admin: AdminDep, driver_id: Annotated[str, DriverId]
) -> JdbcDriverOut:
    row = jdbc_drivers.activate(session, driver_id, actor=admin.actor_id or "", now=_now())
    audit_record(
        session,
        actor=admin,
        action="driver.activate",
        resource=row.driver,
        detail={"sha256": row.sha256, "version": row.version, "filename": row.filename},
    )
    return _committed_driver_out(session, row)


@router.get("/jdbc/{driver_id}/file", summary="把驱动文件下载到本地（带到离线机器用）")
def download_file(
    session: SessionDep, admin: AdminDep, driver_id: Annotated[str, DriverId]
) -> Response:
    row = session.get(JdbcDriver, driver_id, options=[undefer(JdbcDriver.content)])
    if row is None or row.content is None:
        raise NotFoundError("驱动不存在或还没下载完")
    audit_record(
        session,
        actor=admin,
        action="driver.export",
        resource=row.driver,
        detail={"sha256": row.sha256, "version": row.version},
    )
    disposition = f"attachment; filename*=UTF-8''{quote(row.filename or 'driver.jar')}"
    return Response(
        content=row.content,
        media_type="application/java-archive",
        headers={"Content-Disposition": disposition},
    )


@router.delete("/jdbc/{driver_id}", response_model=JdbcDriverOut, summary="删除直连驱动")
def remove(
    session: SessionDep, admin: AdminDep, driver_id: Annotated[str, DriverId]
) -> JdbcDriverOut:
    row = jdbc_drivers.delete(session, driver_id)
    audit_record(
        session,
        actor=admin,
        action="driver.delete",
        resource=row.driver,
        detail={"sha256": row.sha256, "version": row.version},
    )
    return _committed_driver_out(session, row)
