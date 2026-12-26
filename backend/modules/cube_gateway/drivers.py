from __future__ import annotations

from datetime import datetime
from typing import Literal

from sqlalchemy import select
from sqlalchemy.orm import Session

from contracts.drivers import (
    DriverInstanceState,
    DriverInstanceStatus,
    DriversOverview,
    JdbcCatalogOut,
    JdbcDefaultOut,
    JdbcDriverOut,
)
from contracts.errors import InvalidRequestError
from core import edition
from db.models import CubeInstance, CubeNode, JdbcDriver
from modules.cube_gateway import cluster
from modules.data_platform import connection, jdbc_bundled, jdbc_drivers

JAR_DIR = "/runtime/jars"

JDBC_SERVICES = ("cube", "cube-refresh-worker")

JDBC_SYNC_IN_PROGRESS = "JDBC_SYNC_IN_PROGRESS"


def driver_out(row: JdbcDriver) -> JdbcDriverOut:
    return JdbcDriverOut(
        id=row.id,
        driver=row.driver,
        sha256=row.sha256,
        filename=row.filename,
        version=row.version,
        driver_class=row.driver_class,
        size=row.size,
        source=row.source,
        status=row.status,
        error=row.error,
        active=row.active,
        created_at=row.created_at,
        created_by=row.created_by,
        path=f"{JAR_DIR}/{jdbc_drivers.jar_name(row.driver, row.sha256)}" if row.sha256 else "",
    )


def _instances(session: Session, now: datetime) -> list[tuple[CubeNode, CubeInstance, bool]]:
    revoked = cluster._revoked(session)
    rows = session.execute(
        select(CubeNode, CubeInstance)
        .join(CubeInstance, CubeInstance.node_id == CubeNode.id)
        .where(CubeNode.removed.is_(False), CubeInstance.service.in_(JDBC_SERVICES))
        .order_by(CubeInstance.id)
    ).all()
    return [
        (
            node,
            instance,
            cluster._state(instance, cluster._stale(node, now, revoked), now) == "offline",
        )
        for node, instance in rows
    ]


def _loaded(instance: CubeInstance, driver: str) -> str:
    for name in instance.jars or []:
        parsed = jdbc_drivers.parse_jar_name(name)
        if parsed is not None and parsed[0] == driver:
            return name
    return ""


def _status(
    node: CubeNode, instance: CubeInstance, offline: bool, driver: str, current: JdbcDriver | None
) -> DriverInstanceStatus:
    loaded = _loaded(instance, driver)
    state: DriverInstanceState
    message = ""
    if offline:
        state = "offline"
    elif instance.jars is None:
        state = "unknown"
    elif node.jars_error and (current is not None or loaded):
        if node.jars_error == JDBC_SYNC_IN_PROGRESS:
            state = "syncing"
        else:
            state, message = "sync_failed", node.jars_error
    elif current is None or not current.sha256:
        state = "pending_restart" if loaded else "missing"
    elif loaded == jdbc_drivers.jar_name(driver, current.sha256):
        state = "active"
    elif jdbc_drivers.jar_name(driver, current.sha256) in (node.jars or []):
        state = "pending_restart"
    else:
        state = "syncing"
    return DriverInstanceStatus(
        instance=instance.id,
        node=node.id,
        service=instance.service,
        state=state,
        loaded=loaded,
        message=message,
    )


def overview(session: Session, *, now: datetime) -> DriversOverview:
    rows = jdbc_drivers.rows(session)
    instances = _instances(session, now)
    default_error = ""
    try:
        defaults = jdbc_bundled.defaults()
    except InvalidRequestError as exc:
        defaults = {}
        default_error = str(exc)
    community = edition.status(session).edition == "community"
    entries: list[JdbcCatalogOut] = []
    for entry in jdbc_drivers.CATALOG.values():
        bundle = defaults.get(entry.id)
        resource_error = ""
        if entry.id in jdbc_bundled.BUNDLED_SHA256 and bundle is None:
            missing = "" if community else "平台默认驱动资源缺失，请检查部署镜像中的 JDBC 资源"
            resource_error = default_error or missing
        current = next(
            (r for r in rows if r.driver == entry.id and r.active and r.status == "ready"), None
        )
        pending = next(
            (r for r in rows if r.driver == entry.id and r.status in ("downloading", "failed")),
            None,
        )
        statuses = (
            []
            if entry.builtin
            else [_status(node, inst, off, entry.id, current) for node, inst, off in instances]
        )
        entries.append(
            JdbcCatalogOut(
                id=entry.id,
                label=entry.label,
                kinds=list(entry.kinds),
                driver_class=entry.driver_class,
                builtin=entry.builtin,
                downloadable=bool(entry.download_url),
                download_url=entry.download_url,
                download_version=entry.download_version,
                help_url=entry.help_url,
                current=driver_out(current) if current else None,
                default_driver=JdbcDefaultOut(
                    filename=bundle.filename,
                    version=bundle.info.version,
                    driver_class=bundle.info.driver_class,
                    size=bundle.info.size,
                    sha256=bundle.info.sha256,
                )
                if bundle is not None
                else None,
                default_error=resource_error,
                available_versions=[
                    driver_out(row)
                    for row in rows
                    if row.driver == entry.id and row.status == "ready"
                ],
                pending=driver_out(pending) if pending else None,
                instances=statuses,
                needs_restart=any(s.state == "pending_restart" for s in statuses),
            )
        )
    return DriversOverview(
        jdbc=entries,
        jar_dir=JAR_DIR,
        platform=connection.platform_drivers(),
        oracle=connection.oracle_client(),
    )


def direct_status(
    session: Session, kind: str, *, now: datetime
) -> tuple[Literal["ok", "warning"], str]:

    order = jdbc_drivers.PREFERENCE[kind]
    if jdbc_drivers.CATALOG[order[0]].builtin:
        return "ok", jdbc_drivers.CATALOG[order[0]].label
    labels = " 或 ".join(jdbc_drivers.CATALOG[driver].label for driver in order)
    online = [inst for _, inst, off in _instances(session, now) if not off]
    if not any(row.driver in order for row in jdbc_drivers.active(session)):
        return "warning", f"平台上还没有 {labels} 驱动：到 设置 → 驱动 一键下载或上传"
    reporting = [inst for inst in online if inst.jars is not None]
    if not online:
        return "warning", "没有能回报驱动的在线 Cube 实例，无法确认直连驱动"
    unreported = [inst.id for inst in online if inst.jars is None]
    if unreported:
        return "warning", (
            f"这些在线 Cube 实例尚未回报已加载的驱动：{'、'.join(unreported)}；无法确认直连驱动"
        )
    missing = [inst.id for inst in reporting if not any(_loaded(inst, driver) for driver in order)]
    if missing:
        return "warning", (
            f"这些 Cube 实例还没加载 {labels} 驱动：{'、'.join(missing)}；"
            "驱动已在平台上的，滚动重启后生效"
        )
    return "ok", f"在线的 Cube 实例都已加载 {labels} 驱动"
