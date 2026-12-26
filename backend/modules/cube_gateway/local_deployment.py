from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from contracts.cube_cluster import (
    DeploymentPhase,
    LocalDeployment,
    LocalDeploymentLog,
    LocalDeploymentResult,
)
from contracts.errors import ConflictError, NotFoundError
from db.models import CubeCluster, CubeInstance, CubeNode, CubeRollingJob
from modules.cube_gateway import cluster, job_log, releases
from modules.cube_gateway.redact import scrub

LOCAL_API = f"{cluster.LOCAL_NODE}:cube"


def _phase(session: Session, job: CubeRollingJob) -> DeploymentPhase | None:
    if (
        not job.automatic
        or job.kind != "upgrade"
        or job.status != "running"
        or not job.target_version
    ):
        return None
    if LOCAL_API not in job.instances:
        return None
    if job.position < 0 or job.position >= len(job.instances):
        return None
    if job.instances[job.position] != LOCAL_API:
        return None
    row = session.get(CubeInstance, LOCAL_API, populate_existing=True)
    if row is None or row.target_version != job.target_version:
        return None
    if job.step == "waiting_dependencies":
        return "dependencies"
    return "api" if job.step == "waiting_pipeline" else None


def _rollback_phase(
    session: Session, job: CubeRollingJob, now: datetime
) -> tuple[DeploymentPhase, str] | None:
    if (
        not job.automatic
        or job.kind != "upgrade"
        or job.status != "failed"
        or not job.target_version
        or LOCAL_API not in job.instances
    ):
        return None
    node = session.get(CubeNode, cluster.LOCAL_NODE, populate_existing=True)
    old = session.get(CubeCluster, cluster.DEFAULT_CLUSTER, populate_existing=True)
    if (
        node is None
        or node.removed
        or node.cluster_id != cluster.DEFAULT_CLUSTER
        or node.last_seen_at is None
        or now - node.last_seen_at > cluster.OFFLINE_AFTER
        or old is None
    ):
        return None

    def confirmed(row: CubeInstance) -> bool:

        return row.target_version in (None, old.target_version)

    def recovered(row: CubeInstance) -> bool:
        return (
            row.version == old.target_version
            and row.reported_at is not None
            and now - row.reported_at <= cluster.OFFLINE_AFTER
        )

    api = session.get(CubeInstance, LOCAL_API, populate_existing=True)
    if api is None or not api.drained or not confirmed(api):
        return None
    dependencies = list(
        session.scalars(
            select(CubeInstance)
            .where(
                CubeInstance.node_id == cluster.LOCAL_NODE,
                CubeInstance.service.in_(("cube-refresh-worker", "cubestore")),
            )
            .execution_options(populate_existing=True)
        )
    )
    if len(dependencies) != 2 or not all(confirmed(row) for row in dependencies):
        return None
    if not recovered(api):
        return "api", old.target_version
    if not all(recovered(row) for row in dependencies):
        return "dependencies", old.target_version
    return None


def pending(session: Session) -> LocalDeployment | None:
    job = session.scalar(
        select(CubeRollingJob)
        .where(CubeRollingJob.cluster_id == cluster.DEFAULT_CLUSTER)
        .order_by(CubeRollingJob.created_at.desc(), CubeRollingJob.id.desc())
        .limit(1)
        .execution_options(populate_existing=True)
    )
    if job is None:
        return None
    phase = _phase(session, job)
    rollback = False
    target = job.target_version
    if phase is None:
        fallback = _rollback_phase(session, job, datetime.now(timezone.utc))
        if fallback is None:
            return None
        phase, target = fallback
        rollback = True
    if not target:
        return None
    version = releases.version(session, target)
    cube = cluster._mirrored(version.cube_image)
    return LocalDeployment(
        job_id=job.id,
        version=version.version,
        phase=phase,
        rollback=rollback,
        images={
            "cube": cube,
            "cube-refresh-worker": cube,
            "cubestore": cluster._mirrored(version.cubestore_image),
        },
    )


def _error(error: str) -> str:

    return scrub(job_log.redact(error), limit=2000) or "本机部署失败"


def record_result(session: Session, body: LocalDeploymentResult, *, now: datetime) -> None:
    job = session.get(CubeRollingJob, body.job_id, with_for_update=True, populate_existing=True)
    if job is None:
        raise NotFoundError("部署任务不存在")
    if (
        not job.automatic
        or job.cluster_id != cluster.DEFAULT_CLUSTER
        or job.kind != "upgrade"
        or LOCAL_API not in job.instances
    ):
        raise ConflictError("这个任务不属于本机部署")

    if job.status != "running":
        return

    if body.phase == "api" and job.step in (
        "waiting",
        "validating",
        "waiting_dependencies",
        "dependencies_applied",
    ):
        return
    if body.phase == "dependencies" and job.step == "dependencies_applied":
        return
    if _phase(session, job) != body.phase:
        raise ConflictError("部署阶段已变化，重新获取当前任务")
    phase_name = "API" if body.phase == "api" else "刷新进程与 Cube Store"
    if body.status == "failed":
        job.status = "failed"
        job.error = _error(body.error)
        job_log.append(job, now, f"宿主部署执行器：{phase_name}阶段失败：{job.error}", "error")

        for row in session.scalars(
            select(CubeInstance).where(
                CubeInstance.node_id == cluster.LOCAL_NODE,
                CubeInstance.target_version == job.target_version,
            )
        ):
            row.target_version = None
    else:
        job.step = "waiting" if body.phase == "api" else "dependencies_applied"
        job.step_started_at = now
        job_log.append(
            job,
            now,
            f"宿主部署执行器：{phase_name}阶段已换上新镜像，"
            f"等它们回报 Cube {job.target_version} 且就绪",
        )
    job.updated_at = now
    session.flush()
    cluster.clear_cache()


def record_log(session: Session, body: LocalDeploymentLog, *, now: datetime) -> None:

    job = session.get(CubeRollingJob, body.job_id, with_for_update=True, populate_existing=True)
    if job is None:
        raise NotFoundError("部署任务不存在")
    if (
        not job.automatic
        or job.cluster_id != cluster.DEFAULT_CLUSTER
        or job.kind != "upgrade"
        or LOCAL_API not in job.instances
    ):
        raise ConflictError("这个任务不属于本机部署")
    job_log.append(job, now, f"宿主部署执行器：{body.message}", body.level)
    job.updated_at = now
    session.flush()
