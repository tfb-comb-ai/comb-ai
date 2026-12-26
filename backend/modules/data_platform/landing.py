from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
from typing import Any, cast

from sqlalchemy import Table, select, update
from sqlalchemy.orm import Session, sessionmaker

from contracts.errors import (
    ConflictError,
    ErrorCode,
    ForbiddenError,
    InvalidRequestError,
    not_found,
)
from core.logging import get_logger
from db.code_models import FactoryImportSeed
from db.models import LandingJob, TableAsset
from db.notices import add_for_seeds
from modules.data_platform import job_slots, repository
from modules.data_platform.sync import land_rows

logger = get_logger(__name__)


def enqueue(
    session: Session,
    *,
    dataset_id: str,
    source: str,
    mode: str,
    actor_id: str,
    request: dict[str, Any] | None = None,
    file: bytes | None = None,
    file_name: str = "",
) -> LandingJob:

    submitted = dict(request or {})
    submitted.pop("_authorization", None)

    for queued in session.scalars(
        select(LandingJob).where(
            LandingJob.dataset_id == dataset_id,
            LandingJob.status == "queued",
            LandingJob.source == source,
            LandingJob.mode == mode,
            LandingJob.file_name == file_name,
        )
    ):
        earlier = {k: v for k, v in (queued.request or {}).items() if k != "_authorization"}
        if earlier == submitted and queued.file == file:
            return queued
    job_slots.require_slot(session, actor_id)
    job = LandingJob(
        dataset_id=dataset_id,
        source=source,
        mode=mode,
        actor_id=actor_id,
        request=submitted,
        file=file,
        file_name=file_name,
    )
    authorize = session.info.get("authorize_landing_submit")
    if callable(authorize):
        authorize(session, job)
    session.add(job)
    session.flush()
    return job


def request_cancel(session: Session, job_id: str) -> LandingJob:

    job = session.get(LandingJob, job_id)
    if job is None:
        raise not_found(ErrorCode.SOURCE_NOT_FOUND, f"没有这个落地任务：{job_id}")
    if job.status != "queued":
        raise ConflictError(
            "已经开跑了，停不了——落地正在往数据平面写（合并、写入快照、"
            "注册版本），中途掉会留下半个版本目录。等它结束之后再删那个版本。"
            if job.status == "running"
            else "这个落地任务已经结束了，停不了"
        )

    changed = session.execute(
        update(LandingJob)
        .where(LandingJob.id == job_id, LandingJob.status == "queued")
        .values(status="cancelled", finished_at=datetime.now(timezone.utc), error="排队时被取消")
    )
    if not getattr(changed, "rowcount", 0):
        raise ConflictError("刚好在这一下被领走开跑了，停不了。等它结束之后再删那个版本。")
    session.flush()
    session.refresh(job)
    return job


def claim_next(session: Session) -> LandingJob | None:

    job = session.execute(
        select(LandingJob)
        .where(LandingJob.status == "queued")
        .order_by(LandingJob.created_at)
        .limit(1)
        .with_for_update(skip_locked=True)
    ).scalar_one_or_none()
    if job is not None:
        job.status = "running"
        session.flush()
    return job


def execute(job_id: str, session_factory: sessionmaker[Session], data_root: Path) -> None:

    with session_factory() as session:
        job = session.get(LandingJob, job_id)
        if job is None:
            return
        dataset_id, source, mode = job.dataset_id, job.source, job.mode
        request, raw, file_name = dict(job.request or {}), job.file, job.file_name

    try:
        with session_factory() as session:
            _authorize_job(session, job)

            execution_factory = sessionmaker(
                class_=session_factory.class_,
                **{**session_factory.kw, "info": dict(session.info)},
            )
        rows = _rows_of(source, request, raw, file_name)
        with execution_factory() as session:
            _authorize_job(session, job)
            spec = repository.get_dataset(session, dataset_id)
        outcome = land_rows(
            spec=spec,
            rows=rows,
            session_factory=execution_factory,
            data_root=data_root,
            trigger="push",
            mode="incremental" if mode == "incremental" else "full",
        )
        _finish(
            session_factory,
            job_id,
            status=outcome.status,
            version_id=outcome.version_id,
            rows_written=outcome.rows_written,
            error=outcome.error,
        )
    except Exception as exc:  # noqa: BLE001
        logger.exception("landing_job_failed", job=job_id, dataset=dataset_id)
        _finish(session_factory, job_id, status="failed", error=str(exc)[:500])


def _authorize_job(session: Session, job: LandingJob) -> None:

    session.connection()
    authorize = session.info.get("authorize_landing_job")
    if callable(authorize):
        authorize(session, job)
    else:
        table = session.get(TableAsset, job.dataset_id)
        if table is not None and table.space_id:
            raise ForbiddenError("空间落地任务缺少服务端可信授权上下文")


def _rows_of(
    source: str, request: dict[str, Any], raw: bytes | None, file_name: str
) -> list[dict[str, Any]]:

    if source == "package":
        import io

        import pyarrow.parquet as pq

        if raw is None:
            raise InvalidRequestError("这一单没有附带快照文件", code=ErrorCode.INVALID_REQUEST)
        rows: list[dict[str, Any]] = pq.read_table(io.BytesIO(raw)).to_pylist()
        return rows
    if source != "upload":
        return list(request.get("rows") or [])

    if raw is None:
        raise InvalidRequestError("这一单没有附带文件", code=ErrorCode.INVALID_REQUEST)
    mapping: dict[str, str] = dict(request.get("mapping") or {})
    if request.get("copy_from"):
        import io

        import pyarrow.parquet as pq

        copied: list[dict[str, Any]] = pq.read_table(io.BytesIO(raw)).to_pylist()
        return [{mapping[k]: v for k, v in row.items() if k in mapping} for row in copied]

    from modules.data_platform import tabular

    sheet_name = str(request.get("sheet") or "")

    sheets = tabular.parse(raw, file_name)
    sheet = next((s for s in sheets if s.name == sheet_name), None)
    if sheet is None:
        raise InvalidRequestError(
            f"文件里没有工作表「{sheet_name}」——是不是换了一个文件？",
            code=ErrorCode.INVALID_REQUEST,
        )
    return [{mapping[k]: v for k, v in row.items() if k in mapping} for row in sheet.rows]


def _finish(
    session_factory: sessionmaker[Session],
    job_id: str,
    *,
    status: str,
    version_id: str | None = None,
    rows_written: int = 0,
    error: str | None = None,
) -> None:
    with session_factory() as session:
        job = session.get(LandingJob, job_id)
        if job is None:
            return
        job.status = status
        job.version_id = version_id
        job.rows_written = rows_written
        job.error = error
        job.finished_at = datetime.now(timezone.utc)

        job.file = None
        seeds = cast(Table, FactoryImportSeed.__table__)
        columns = [
            seeds.c[name]
            for name in ("repo_id", "kind", "code", "created_by", "tenant_id", "copy_from")
        ]
        if status == "failed":
            add_for_seeds(
                session,
                session.execute(select(*columns).where(seeds.c.job_id == job_id)).all(),
                kind="import_failed",
                event_key=f"data:{job_id}",
                ref_id=job_id,
                users={job.actor_id},
                detail=error or "",
            )
        if status == "success":
            used = session.execute(
                update(seeds)
                .where(seeds.c.job_id == job_id)
                .values(used_at=job.finished_at, used_version=version_id, file=b"", job_id=None)
                .returning(*columns)
            ).all()
            add_for_seeds(
                session,
                used,
                kind="data_applied",
                event_key=f"data:{job_id}",
                ref_id=job_id,
                users={job.actor_id},
            )
            if job.source == "upload":
                assets = cast(Table, TableAsset.__table__)
                session.execute(
                    update(assets)
                    .where(assets.c.id == job.dataset_id)
                    .values(last_used_at=job.finished_at)
                )
        session.commit()
