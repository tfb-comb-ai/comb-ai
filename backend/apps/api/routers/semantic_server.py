from datetime import datetime, timezone
from typing import Annotated, Any

from fastapi import APIRouter, Path
from sqlalchemy.orm import Session

from apps.api.deps import AdminDep, SessionDep
from contracts.cube_cluster import (
    ClusterOverview,
    ClusterSettings,
    InstanceRestartOut,
    JoinTokenOut,
    ReleaseNotesOut,
    RollingJobOut,
    TargetVersionSet,
    VersionsOut,
)
from contracts.semantic_server import (
    SemanticServerOut,
    SemanticServerRestart,
    SemanticServerRestartOut,
    SemanticServerSave,
    SemanticServerStatus,
)
from core.settings import get_settings as app_settings
from db.models import CubeJoinToken, CubeRollingJob
from modules.cube_gateway import cluster, releases, rolling, runtime_config
from modules.cube_gateway import status as cube_status
from modules.governance.audit import record as audit_record
from modules.governance.tokens import Principal

router = APIRouter(prefix="/admin/semantic-server", tags=["admin"])


@router.get("/settings", response_model=SemanticServerOut)
def get_settings(session: SessionDep, admin: AdminDep) -> SemanticServerOut:
    return runtime_config.get(session)


@router.put("/settings", response_model=SemanticServerOut)
def put_settings(
    payload: SemanticServerSave, session: SessionDep, admin: AdminDep
) -> SemanticServerOut:
    result = runtime_config.save(session, payload, actor=admin.actor_id or "")
    audit_record(
        session,
        actor=admin,
        action="semantic_server.update",
        resource="global",
        detail={"values": result.values, "revision": result.revision},
    )
    return result


@router.post("/restart", response_model=SemanticServerRestartOut)
def restart(
    payload: SemanticServerRestart, session: SessionDep, admin: AdminDep
) -> SemanticServerRestartOut:
    generations = cluster.request_restart(session, list(payload.services))
    audit_record(
        session,
        actor=admin,
        action="semantic_server.restart",
        resource="global",
        detail={"generations": generations},
    )
    return SemanticServerRestartOut(generations=generations)


@router.get("/status", response_model=SemanticServerStatus)
def status(session: SessionDep, admin: AdminDep) -> SemanticServerStatus:
    settings = app_settings()
    urls = cluster.query_urls(session, settings.cube_urls)
    ready = cube_status.all_ready(urls, settings.cube_api_secret)
    return runtime_config.status(session, now=datetime.now(timezone.utc), cube_ready=ready)


InstanceId = Path(max_length=96, pattern=r"^[a-z0-9][a-z0-9-]*:[a-z-]+$")


def _audit(session: Session, admin: Principal, action: str, resource: str, **detail: Any) -> None:
    audit_record(
        session, actor=admin, action=f"cube_cluster.{action}", resource=resource, detail=detail
    )


@router.get("/cluster", response_model=ClusterOverview)
def get_cluster(session: SessionDep, admin: AdminDep) -> ClusterOverview:
    overview = cluster.overview(session, now=datetime.now(timezone.utc))
    overview.job = rolling.latest(session)
    return overview


@router.put("/cluster/settings", response_model=ClusterOverview)
def put_cluster_settings(
    payload: ClusterSettings, session: SessionDep, admin: AdminDep
) -> ClusterOverview:
    """远程机器回调平台的地址：部署推不出来（取决于网络），在页面上设。"""
    cluster.set_public_api_url(session, payload.public_api_url)
    _audit(session, admin, "settings", "default", public_api_url=payload.public_api_url)
    return get_cluster(session, admin)


@router.get("/versions", response_model=VersionsOut)
def list_versions(session: SessionDep, admin: AdminDep) -> VersionsOut:
    """可选的目标版本：版本清单里验证过的 + 已同步的 Cube 官方正式发布（只读库，不访问 GitHub）。"""
    return releases.listing(session)


@router.post("/versions/refresh", response_model=VersionsOut)
def refresh_versions(
    session: SessionDep, admin: AdminDep, only_if_due: bool = False
) -> VersionsOut:
    """从 GitHub 拉官方正式发布。不定时拉，只在页面上触发：

    - 打开页面时带 `only_if_due=true`：离上一次尝试不到 1 小时就不拉，直接返回已同步的
      （`releases.due`），几个人反复进出这个页面也最多每小时问一次 GitHub；
    - 点「刷新官方版本」不带：明确要拉就拉。
    """
    now = datetime.now(timezone.utc)
    if not only_if_due or releases.due(session, now=now):
        releases.refresh(session, now=now)
    return releases.listing(session)


@router.get("/versions/{version}/notes", response_model=ReleaseNotesOut)
def version_notes(
    version: Annotated[str, Path(pattern=r"^\d+\.\d+\.\d+$")],
    session: SessionDep,
    admin: AdminDep,
) -> ReleaseNotesOut:
    """选中某个版本时显示的官方更新内容（Markdown 原文）。"""
    return releases.notes(session, version)


@router.post("/versions/{version}/check", response_model=VersionsOut)
def check_version_params(
    version: Annotated[str, Path(pattern=r"^\d+\.\d+\.\d+$")],
    session: SessionDep,
    admin: AdminDep,
) -> VersionsOut:
    """按官方源码核对这个版本的参数（下载源码包，十几 MB）。拿不到只记原因，页面显示。"""
    releases.check_params(session, version, now=datetime.now(timezone.utc))
    return releases.listing(session)


def _token_out(row: CubeJoinToken) -> JoinTokenOut:
    return JoinTokenOut.model_validate(row, from_attributes=True)


@router.get("/tokens", response_model=list[JoinTokenOut])
def list_tokens(session: SessionDep, admin: AdminDep) -> list[JoinTokenOut]:
    return [_token_out(row) for row in cluster.list_tokens(session)]


@router.delete("/tokens/{token_id}", response_model=JoinTokenOut)
def revoke_token(
    token_id: Annotated[str, Path(max_length=36)], session: SessionDep, admin: AdminDep
) -> JoinTokenOut:
    row = cluster.revoke_token(session, token_id, now=datetime.now(timezone.utc))
    _audit(session, admin, "token_revoke", row.id, prefix=row.prefix)
    return _token_out(row)


@router.post("/instances/{instance_id}/drain", status_code=200)
def drain(instance_id: Annotated[str, InstanceId], session: SessionDep, admin: AdminDep) -> None:
    cluster.drain(session, instance_id, True)
    _audit(session, admin, "drain", instance_id)


@router.post("/instances/{instance_id}/undrain", status_code=200)
def undrain(instance_id: Annotated[str, InstanceId], session: SessionDep, admin: AdminDep) -> None:
    cluster.drain(session, instance_id, False)
    _audit(session, admin, "undrain", instance_id)


@router.post("/instances/{instance_id}/restart", response_model=InstanceRestartOut)
def restart_instance(
    instance_id: Annotated[str, InstanceId], session: SessionDep, admin: AdminDep
) -> InstanceRestartOut:
    generation = cluster.restart_instance(session, instance_id)
    _audit(session, admin, "restart_instance", instance_id, generation=generation)
    return InstanceRestartOut(generation=generation)


@router.delete("/nodes/{node_id}", status_code=204)
def remove_node(
    node_id: Annotated[str, Path(max_length=64)], session: SessionDep, admin: AdminDep
) -> None:
    cluster.remove_node(session, node_id)
    _audit(session, admin, "remove_node", node_id)


def _job_out(job: CubeRollingJob) -> RollingJobOut:
    return RollingJobOut.model_validate(job, from_attributes=True)


@router.post("/rolling-restart", response_model=RollingJobOut)
def rolling_restart(session: SessionDep, admin: AdminDep) -> RollingJobOut:
    """逐台重启在线的 Cube API（主节点的 Cube Store 与刷新进程不参与）。调度器推进。"""
    job = rolling.start(
        session,
        kind="restart",
        target_version=None,
        actor=admin.actor_id or "",
        now=datetime.now(timezone.utc),
    )
    _audit(session, admin, "rolling_restart", job.id, instances=job.instances)
    return _job_out(job)


@router.put("/target-version", response_model=RollingJobOut)
def set_target_version(
    payload: TargetVersionSet, session: SessionDep, admin: AdminDep
) -> RollingJobOut:
    """选目标版本即发起带试点的滚动升级；回滚是选回旧版本，走同一流程（设计 §5.4）。"""
    job = rolling.start(
        session,
        kind="upgrade",
        target_version=payload.version,
        automatic=payload.deploy,
        actor=admin.actor_id or "",
        now=datetime.now(timezone.utc),
    )
    _audit(
        session,
        admin,
        "upgrade",
        job.id,
        version=payload.version,
        instances=job.instances,
        automatic=payload.deploy,
    )
    result = _job_out(job)
    session.commit()
    return result


@router.post("/jobs/{job_id}/cancel", response_model=RollingJobOut)
def cancel_job(
    job_id: Annotated[str, Path(max_length=36)], session: SessionDep, admin: AdminDep
) -> RollingJobOut:
    """取消运行中的滚动任务：停在当前这台（保持摘除，升级中的这台退回集群版本），其余不动。"""
    job = rolling.cancel(session, job_id, now=datetime.now(timezone.utc))
    _audit(session, admin, "cancel_job", job.id)
    return _job_out(job)
