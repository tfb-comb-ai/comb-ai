from __future__ import annotations

import time
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from contracts.cube_cluster import RollingJobOut
from contracts.errors import ConflictError, InvalidQueryError, InvalidRequestError
from core.settings import get_settings
from db.models import CubeCluster, CubeInstance, CubeNode, CubeRollingJob
from modules.cube_gateway import cluster, job_log, registry, releases
from modules.cube_gateway.client import (
    CubeClient,
    CubeTimeoutError,
    CubeTransportError,
    load_rows,
)
from modules.cube_gateway.time_values import normalize_plain_times, shifted_by_cube

DRAIN_SECONDS = 30

NOTE_EVERY = 30
TIMEOUT = timedelta(seconds=120)

UPGRADE_TIMEOUT = timedelta(seconds=600)


PILOT_TIMEOUT = 300.0


Validate = Callable[[str, "str | Samples | None"], list[str]]

Capture = Callable[[str], "Samples"]
Samples = dict[str, "Sample"]


_BEFORE: dict[str, Samples] = {}


def _online(session: Session, now: datetime) -> list[CubeInstance]:

    rows = session.execute(
        select(CubeInstance, CubeNode)
        .join(CubeNode, CubeNode.id == CubeInstance.node_id)
        .where(
            CubeNode.cluster_id == cluster.DEFAULT_CLUSTER,
            CubeNode.removed.is_(False),
            CubeInstance.service == "cube",
            CubeInstance.ready.is_(True),
            CubeInstance.drained.is_(False),
            CubeNode.last_seen_at >= now - cluster.OFFLINE_AFTER,
            CubeInstance.reported_at >= now - cluster.OFFLINE_AFTER,
        )
    ).all()
    ordered = sorted(rows, key=lambda r: (r.CubeNode.id == cluster.LOCAL_NODE, r.CubeInstance.id))
    return [r.CubeInstance for r in ordered]


def start(
    session: Session,
    *,
    kind: str,
    target_version: str | None,
    actor: str,
    now: datetime,
    automatic: bool = False,
) -> CubeRollingJob:
    online = _online(session, now)
    if not online:
        raise InvalidRequestError("没有在线的 Cube API 实例可以滚动，请先检查配置代理")
    if automatic:
        for instance in online:
            node = session.get(CubeNode, instance.node_id)
            expected = "host" if instance.node_id == cluster.LOCAL_NODE else "agent"
            if node is None or node.deployment_mode != expected:
                raise InvalidRequestError(
                    f"{instance.node_id} 的部署执行器未在线，无法从页面部署发布"
                )
    if kind == "upgrade":
        if target_version is None:
            raise InvalidRequestError("升级要指定目标版本")

        releases.prepare(session, target_version, now=now)
    instances = [row.id for row in online]
    job = CubeRollingJob(
        cluster_id=cluster.DEFAULT_CLUSTER,
        kind=kind,
        automatic=automatic,
        target_version=target_version if kind == "upgrade" else None,
        instances=instances,
        step="drain",
        step_started_at=now,
        status="running",
        created_by=actor,
        created_at=now,
        updated_at=now,
    )
    what = f"升级到 Cube {target_version}" if kind == "upgrade" else "滚动重启"
    how = "由页面部署" if automatic else "等待部署流水线"
    if kind == "restart":
        how = "逐台重启"
    job_log.append(
        job,
        now,
        f"任务创建（{actor or '系统'}）：{what}，{len(instances)} 台 Cube API："
        f"{'、'.join(instances)}；{how}",
    )
    try:
        with session.begin_nested():
            session.add(job)
    except IntegrityError as exc:
        raise ConflictError("已有滚动任务在进行，等它结束再发起") from exc
    return job


def latest(session: Session) -> RollingJobOut | None:
    job = session.scalars(
        select(CubeRollingJob)
        .where(CubeRollingJob.cluster_id == cluster.DEFAULT_CLUSTER)
        .order_by(CubeRollingJob.created_at.desc())
        .limit(1)
        .execution_options(populate_existing=True)
    ).first()
    return RollingJobOut.model_validate(job, from_attributes=True) if job else None


def _baseline(session: Session, now: datetime, pilot: CubeInstance, target: str) -> str | None:
    for row in _online(session, now):
        if row.id != pilot.id and row.version != target:
            return row.url
    return None


def _finish(session: Session, job: CubeRollingJob, now: datetime) -> None:
    job.status = "done"
    if job.kind == "upgrade":
        job_log.append(job, now, f"升级完成：集群目标版本已是 Cube {job.target_version}")
    else:
        job_log.append(job, now, "滚动重启完成")
    if job.kind == "upgrade" and job.target_version:
        target = session.get(CubeCluster, job.cluster_id, with_for_update=True)
        if target is not None:
            target.target_version = job.target_version
            target.revision += 1

        for row in session.scalars(
            select(CubeInstance).where(CubeInstance.target_version == job.target_version)
        ):
            row.target_version = None


def _fail(job: CubeRollingJob, row: CubeInstance | None, error: str, now: datetime) -> None:

    job.status = "failed"
    job.error = error
    lines = error.splitlines() or [error]
    job_log.append(job, now, f"任务停止：{lines[0]}", "error")
    for line in lines[1:11]:
        job_log.append(job, now, line, "error")
    if row is not None and job.kind == "upgrade" and row.target_version == job.target_version:
        row.target_version = None
        job_log.append(
            job, now, f"已撤回 {row.id} 的目标版本，请求它退回旧版本（保持摘除）", "warn"
        )


def cancel(session: Session, job_id: str, *, now: datetime) -> CubeRollingJob:
    job = session.get(CubeRollingJob, job_id, with_for_update=True, populate_existing=True)
    if job is None or job.status != "running":
        raise InvalidRequestError("任务不存在或已经结束")
    current = job.instances[job.position] if job.position < len(job.instances) else None
    row = session.get(CubeInstance, current) if current else None
    _fail(
        job,
        row,
        f"已取消，停在 {current}（保持摘除），其余实例未动" if current else "已取消",
        now,
    )
    if job.automatic and job.kind == "upgrade":
        for item in session.scalars(
            select(CubeInstance).where(
                CubeInstance.node_id == cluster.LOCAL_NODE,
                CubeInstance.target_version == job.target_version,
            )
        ):
            item.target_version = None
    job.updated_at = now
    session.flush()
    cluster.clear_cache()
    return job


def _step(job: CubeRollingJob, step: str, now: datetime) -> None:
    job.step = step
    job.step_started_at = now


def _swap_message(job: CubeRollingJob, row: CubeInstance) -> str:
    target = f"请求把 {row.id} 换成 Cube {job.target_version}"
    if row.node_id != cluster.LOCAL_NODE:
        return f"{target}，等待 {row.node_id} 的配置代理拉取镜像并重启（首次拉取镜像可能要几分钟）"
    if job.automatic:
        return (
            f"{target}，由宿主部署执行器拉取镜像并启动"
            "（首次拉取镜像可能要几分钟，下面会显示它的进度）"
        )
    return f"{target}，等待部署流水线读取目标版本后部署"


def _note_waiting(job: CubeRollingJob, row: CubeInstance, now: datetime, started: datetime) -> None:

    if row.error:
        message = f"{row.id} 回报错误：{row.error}"
        if not job_log.recent(job, message):
            job_log.append(job, now, message, "error")
            return
    if not job_log.quiet_for(job, now, NOTE_EVERY):
        return
    waited = int((now - started).total_seconds())
    state = f"版本 {row.version or '未知'}，{'已就绪' if row.ready else '未就绪'}"
    tail = (
        "；部署流水线不设超时，可在页面取消"
        if job.step == "waiting_pipeline" and not job.automatic
        else ""
    )
    job_log.append(job, now, f"仍在等 {row.id} 恢复：已 {waited} 秒（{state}）{tail}")


def _recovered(job: CubeRollingJob, row: CubeInstance) -> bool:
    started = job.step_started_at
    fresh = row.reported_at is not None and started is not None and row.reported_at > started
    if job.kind == "upgrade":
        moved = row.version == job.target_version
    else:
        moved = (row.running_generation or 0) >= row.generation
    return fresh and row.ready and moved


def _alone(session: Session, row: CubeInstance) -> bool:

    others = session.scalars(
        select(CubeInstance.id)
        .join(CubeNode, CubeNode.id == CubeInstance.node_id)
        .where(
            CubeNode.cluster_id == cluster.DEFAULT_CLUSTER,
            CubeNode.removed.is_(False),
            CubeInstance.service == "cube",
            CubeInstance.drained.is_(False),
            CubeInstance.id != row.id,
        )
    ).first()
    return others is None


RESUMED = "已退回 Cube {version} 且就绪；它是唯一的 Cube API，自动恢复分流"


def _resume_alone(session: Session, now: datetime) -> bool:

    job = session.scalar(
        select(CubeRollingJob)
        .where(CubeRollingJob.cluster_id == cluster.DEFAULT_CLUSTER)
        .order_by(CubeRollingJob.created_at.desc(), CubeRollingJob.id.desc())
        .limit(1)
    )
    if job is None or job.kind != "upgrade" or job.status != "failed":
        return False
    target = session.get(CubeCluster, job.cluster_id)
    message = RESUMED.format(version=target.target_version if target else "")
    if target is None or any(message in str(e.get("message", "")) for e in job.log or []):
        return False
    resumed = False
    for instance_id in job.instances:
        row = session.get(CubeInstance, instance_id, populate_existing=True)
        if (
            row is not None
            and row.drained
            and row.target_version is None
            and row.version == target.target_version
            and row.ready
            and row.reported_at is not None
            and now - row.reported_at <= cluster.OFFLINE_AFTER
            and _alone(session, row)
        ):
            row.drained = False
            job_log.append(job, now, f"{row.id} {message}", "warn")
            resumed = True
    return resumed


def _advance_one(
    session: Session,
    job: CubeRollingJob,
    now: datetime,
    validate: Validate,
    capture: Capture | None = None,
) -> None:
    if job.position >= len(job.instances):
        _finish(session, job, now)
        return

    row = session.get(CubeInstance, job.instances[job.position], populate_existing=True)
    if row is None:
        job_log.append(job, now, f"{job.instances[job.position]} 已被移除，跳过", "warn")
        job.position += 1
        _step(job, "drain", now)
        return
    started = job.step_started_at or now
    if job.step in ("waiting_dependencies", "dependencies_applied"):
        dependencies = list(
            session.scalars(
                select(CubeInstance).where(
                    CubeInstance.node_id == cluster.LOCAL_NODE,
                    CubeInstance.service.in_(("cube-refresh-worker", "cubestore")),
                )
            )
        )
        fresh = all(
            item.version == job.target_version
            and item.reported_at is not None
            and item.reported_at > started
            and now - item.reported_at <= cluster.OFFLINE_AFTER
            and not item.error
            and not item.fallback
            for item in dependencies
        )
        api_fresh = row.reported_at is not None and now - row.reported_at <= cluster.OFFLINE_AFTER
        if (
            job.step == "dependencies_applied"
            and len(dependencies) == 2
            and fresh
            and api_fresh
            and _recovered(job, row)
        ):
            row.drained = False
            job.position += 1
            job_log.append(
                job,
                now,
                f"刷新进程与 Cube Store 已回报 Cube {job.target_version}，{row.id} 恢复分流",
            )
            _finish(session, job, now)
        elif now - started > UPGRADE_TIMEOUT:
            _fail(job, row, "刷新进程或 Cube Store 未在 10 分钟内恢复，部署已停止", now)
            for item in dependencies:
                item.target_version = None
        elif job_log.quiet_for(job, now, NOTE_EVERY):
            states = "，".join(
                f"{item.service} {item.version or '未知'}"
                + (f"（报错：{item.error}）" if item.error else "")
                for item in dependencies
            )
            waited = int((now - started).total_seconds())
            job_log.append(
                job,
                now,
                f"仍在等刷新进程与 Cube Store 换成 Cube {job.target_version}："
                f"已 {waited} 秒（{states}）",
            )
        return
    if job.step == "drain":
        if (
            capture is not None
            and job.kind == "upgrade"
            and job.position == 0
            and job.target_version
            and row.version != job.target_version
            and _alone(session, row)
        ):
            _BEFORE[job.id] = capture(row.url)
            job_log.append(
                job,
                now,
                f"只有 {row.id} 一台 Cube API：升级前先在它上面跑了一遍示例查询"
                f"（{len(_BEFORE[job.id])} 个模型），换版本后逐行比对",
            )
        row.drained = True
        _step(job, "draining", now)
        job_log.append(
            job,
            now,
            f"[{job.position + 1}/{len(job.instances)}] 摘除 {row.id}，不再分发新查询，"
            f"等 {DRAIN_SECONDS} 秒让在途查询收尾",
        )
    elif job.step == "draining":
        if now - started < timedelta(seconds=DRAIN_SECONDS):
            return
        if job.kind == "upgrade":
            row.target_version = job.target_version
            local = row.node_id == cluster.LOCAL_NODE
            _step(job, "waiting_pipeline" if local else "waiting", now)
            job_log.append(job, now, _swap_message(job, row))
        else:
            row.generation += 1
            _step(job, "waiting", now)
            job_log.append(job, now, f"请求重启 {row.id}，等它回报新进程且就绪")
    elif job.step in ("waiting", "waiting_pipeline", "validating"):
        if not _recovered(job, row):
            limit = UPGRADE_TIMEOUT if job.kind == "upgrade" else TIMEOUT
            if (job.step in ("waiting", "validating") or job.automatic) and now - started > limit:
                minutes = int(limit.total_seconds() // 60)
                _fail(
                    job,
                    row,
                    f"{row.id} {minutes} 分钟内没有恢复，已停在这台（保持摘除），其余实例未动",
                    now,
                )
            else:
                _note_waiting(job, row, now, started)
            return
        if job.step != "validating":
            job_log.append(
                job, now, f"{row.id} 已回报 Cube {row.version or job.target_version} 且就绪"
            )
        if job.kind == "upgrade" and job.position == 0 and job.target_version:
            baseline: str | Samples | None = _baseline(
                session, now, row, job.target_version
            ) or _BEFORE.get(job.id)
            if job.step != "validating":
                job.step = "validating"
                mode = (
                    "与未升级的实例逐行比对"
                    if isinstance(baseline, str)
                    else "与升级前在这台上跑下的结果逐行比对"
                    if baseline
                    else "没有未升级的在线实例，只做新版本编译与示例查询"
                )
                job_log.append(
                    job, now, f"开始试点比对：在 {row.id} 上编译所有已发布模型并跑示例查询，{mode}"
                )
                return
            problems = validate(row.url, baseline)
            _BEFORE.pop(job.id, None)
            for note in getattr(problems, "notes", [])[:20]:
                job_log.append(job, now, note, "warn")
            if problems:
                _fail(
                    job,
                    row,
                    "试点比对没通过，已请求退回旧版本并保持摘除：\n" + "\n".join(problems),
                    now,
                )
                return
            job_log.append(job, now, "试点比对通过")
        if job.kind == "upgrade" and job.automatic and row.node_id == cluster.LOCAL_NODE:
            dependencies = list(
                session.scalars(
                    select(CubeInstance).where(
                        CubeInstance.node_id == cluster.LOCAL_NODE,
                        CubeInstance.service.in_(("cube-refresh-worker", "cubestore")),
                    )
                )
            )
            for item in dependencies:
                item.target_version = job.target_version
            _step(job, "waiting_dependencies", now)
            job_log.append(
                job,
                now,
                f"{row.id} 验收通过；接着把刷新进程和 Cube Store 换成 "
                f"Cube {job.target_version}（宿主部署执行器执行）",
            )
            return
        row.drained = False
        job.position += 1
        _step(job, "drain", now)
        job_log.append(job, now, f"{row.id} 恢复分流")
        if job.position >= len(job.instances):
            _finish(session, job, now)


def advance(
    session: Session, *, now: datetime, validate: Validate, capture: Capture | None = None
) -> None:
    jobs = session.scalars(
        select(CubeRollingJob)
        .where(CubeRollingJob.status == "running")
        .with_for_update(skip_locked=True)
    ).all()
    for job in jobs:
        _advance_one(session, job, now, validate, capture)
        job.updated_at = now
    resumed = not jobs and _resume_alone(session, now)
    session.flush()
    if jobs or resumed:
        cluster.clear_cache()


SAMPLE_TIMEZONE = "Asia/Shanghai"


def _by(measure: str, dimension: str, **extra: Any) -> dict[str, Any]:
    return {
        "measures": [measure],
        "dimensions": [dimension],
        "order": [[dimension, "asc"]],
        "limit": 20,
        **extra,
    }


def _sample_queries(meta: dict[str, Any]) -> list[dict[str, Any]]:

    for cube in meta.get("cubes", []):
        if cube.get("type") != "view" or cube.get("public") is False:
            continue
        measures, dimensions = cube.get("measures") or [], cube.get("dimensions") or []
        if not (measures and dimensions):
            continue
        measure = measures[0]["name"]
        queries = [_by(measure, dimensions[0]["name"])]
        timed = next((d["name"] for d in dimensions if d.get("type") == "time"), None)
        if timed:
            queries.append(_by(measure, timed, timezone=SAMPLE_TIMEZONE))
        return queries
    return []


def _describe(query: dict[str, Any]) -> str:
    zone = f"，时区 {query['timezone']}" if "timezone" in query else ""
    return f"{query['measures'][0]} 按 {query['dimensions'][0]}{zone}"


@dataclass
class Sample:
    queries: list[dict[str, Any]]
    rows: list[list[dict[str, Any]]] | None
    error: str
    seconds: float


class Comparison(list[str]):
    def __init__(self, problems: list[str] | None = None, notes: list[str] | None = None):
        super().__init__(problems or [])
        self.notes = notes or []


def _failure(
    exc: Exception,
    cube: CubeClient,
    query: dict[str, Any] | None,
    context: Any,
    seconds: float,
) -> str:

    where = f"示例查询（{_describe(query)}）" if query else "编译模型（/meta）"
    if isinstance(exc, CubeTimeoutError):
        return (
            f"{where}超时：等了 {seconds:.0f} 秒仍没有结果"
            f"（上限 {PILOT_TIMEOUT:.0f} 秒，Cube 一直回 Continue wait 或不响应）"
        )
    message = str(exc)
    if query and isinstance(exc, (CubeTransportError, InvalidQueryError)):
        try:
            cube.load_response(query, context, detail=True)
        except Exception as again:  # noqa: BLE001
            message = str(again)

    first = " ".join(message.split())[:300]
    return f"{where}失败：{first}"


def sample(
    session: Session, url: str, *, queries_of: dict[str, list[dict[str, Any]]] | None = None
) -> Samples:

    settings = get_settings()
    out: Samples = {}
    for model_id, context in registry.published_contexts(session):
        if model_id in out:
            continue
        started = time.monotonic()
        query: dict[str, Any] | None = None
        queries: list[dict[str, Any]] = []
        with CubeClient([url], settings.cube_api_secret, PILOT_TIMEOUT) as cube:
            try:
                metadata = cube.meta(context)
                queries = (queries_of or {}).get(model_id) or _sample_queries(metadata)
                times = {
                    dimension["name"]
                    for item in metadata.get("cubes", [])
                    for dimension in item.get("dimensions", [])
                    if dimension.get("type") == "time"
                }
                results = []
                for query in queries:
                    payload = cube.load_response(query, context)
                    rows = load_rows(payload)

                    plain_times = [
                        member.removeprefix("analysis.")
                        for member in query.get("dimensions", [])
                        if member in times
                    ]
                    zone = query.get("timezone") or "UTC"
                    if plain_times and zone != "UTC" and shifted_by_cube(payload):
                        normalize_plain_times(
                            rows,
                            dimensions=plain_times,
                            timezone=zone,
                            version=cluster.instance_version(session, cube.instance or url),
                        )
                    results.append(rows)
                out[model_id] = Sample(queries, results, "", time.monotonic() - started)
            except Exception as exc:  # noqa: BLE001
                seconds = time.monotonic() - started
                error = _failure(exc, cube, query, context, seconds)
                out[model_id] = Sample(queries, None, error, seconds)
    return out


def compare(session: Session, pilot: str, baseline: str | Samples | None) -> Comparison:

    got = sample(session, pilot)
    if isinstance(baseline, str):
        want = sample(session, baseline, queries_of={k: v.queries for k, v in got.items()})
    else:
        want = baseline or {}
    result = Comparison()
    for model_id, new in got.items():
        old = want.get(model_id)
        if new.rows is None:
            if old is not None and old.rows is None:
                result.notes.append(
                    f"{model_id}：升级前也跑不通，不算新版本的问题（{new.error}；升级前：{old.error}）"
                )
                continue
            before = f"（升级前 {old.seconds:.1f} 秒跑完）" if old is not None else ""
            result.append(f"{model_id}：新版本上{new.error}{before}")
            continue
        if old is None:
            continue
        if old.rows is None:
            result.notes.append(f"{model_id}：旧版本上跑不通，无法比对：{old.error}")
            continue
        if old.queries != new.queries:
            result.append(f"{model_id}：新旧版本的示例查询不同（元数据里的成员变了）")
            continue
        for query, rows, expected in zip(new.queries, new.rows, old.rows, strict=True):
            if rows != expected:
                result.append(f"{model_id}：新旧版本结果不一致（{_describe(query)}）")
        if new.seconds > max(10.0, 5 * old.seconds):
            result.notes.append(
                f"{model_id}：新版本 {new.seconds:.1f} 秒，升级前 {old.seconds:.1f} 秒"
            )
    return result
