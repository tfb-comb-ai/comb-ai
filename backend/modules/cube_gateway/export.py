from __future__ import annotations

import threading
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, cast

import duckdb
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from contracts.common import Locale
from contracts.errors import ConflictError, ErrorCode, InvalidRequestError, not_found
from contracts.query import (
    ExportFormat,
    ExportJob,
    ExportRequest,
    ExportStatus,
    NativeQueryRequest,
)
from core.logging import get_logger
from db.models import ExportJobRecord
from modules.data_platform import job_slots

logger = get_logger(__name__)


EXPORT_ROW_CAP = 100_000_000

_SUFFIX: dict[str, str] = {"parquet": "parquet", "csv": "csv"}
_STATUSES = frozenset({"pending", "running", "done", "failed", "cancelled"})


_CANCEL_POLL_SECONDS = 2.0


def parse_format(raw: str) -> ExportFormat:

    if raw not in _SUFFIX:
        raise InvalidRequestError(f"不支持的导出格式: {raw}", code=ErrorCode.INVALID_CONFIG)
    return cast(ExportFormat, raw)


def parse_status(raw: str) -> ExportStatus:
    if raw not in _STATUSES:
        raise InvalidRequestError(f"未知的导出任务状态: {raw}", code=ErrorCode.INVALID_CONFIG)
    return cast(ExportStatus, raw)


@dataclass(frozen=True)
class ExportOutput:
    file_name: str
    row_count: int
    version_id: str

    size_bytes: int | None = None


def submit(
    session: Session,
    request: ExportRequest,
    *,
    tenant_id: str,
    actor_type: str,
    requested_by: str,
    auth_version: int,
    freeze: Callable[[Session, NativeQueryRequest], NativeQueryRequest] | None = None,
    pin: Callable[[Session, NativeQueryRequest, str], None] | None = None,
    freeze_headers: Callable[[Session, NativeQueryRequest, Locale], dict[str, str]] | None = None,
) -> ExportJob:

    if request.idempotency_key is not None:
        existing = session.execute(
            select(ExportJobRecord).where(
                ExportJobRecord.tenant_id == tenant_id,
                ExportJobRecord.actor_type == actor_type,
                ExportJobRecord.requested_by == requested_by,
                ExportJobRecord.idempotency_key == request.idempotency_key,
            )
        ).scalar_one_or_none()
        if existing is not None:
            return _to_job(existing)

    if actor_type == "user":
        job_slots.require_slot(session, requested_by)
    query = freeze(session, request.query) if freeze is not None else request.query
    locale = request.locale or ("zh-CN" if request.header_mode == "localized" else None)
    headers: dict[str, str] = {}
    if request.header_mode == "localized":
        if freeze_headers is None or locale is None:
            raise InvalidRequestError("导出翻译表头需要已授权发布元数据")
        headers = freeze_headers(session, query, locale)
    record = ExportJobRecord(
        locale=locale,
        headers=headers,
        id=f"exp_{uuid.uuid4().hex[:16]}",
        title=f"{query.view or query.model_id}.{request.format}",
        query=query.model_dump(mode="json"),
        format=request.format,
        status="pending",
        idempotency_key=request.idempotency_key,
        tenant_id=tenant_id,
        actor_type=actor_type,
        requested_by=requested_by,
        auth_version=auth_version,
    )
    session.add(record)
    try:
        session.flush()
    except IntegrityError:
        session.rollback()
        winner = session.execute(
            select(ExportJobRecord).where(
                ExportJobRecord.tenant_id == tenant_id,
                ExportJobRecord.actor_type == actor_type,
                ExportJobRecord.requested_by == requested_by,
                ExportJobRecord.idempotency_key == request.idempotency_key,
            )
        ).scalar_one_or_none()
        if winner is None:
            raise
        return _to_job(winner)

    if pin is not None:
        pin(session, query, record.id)

    logger.info("export_submitted", job_id=record.id, format=record.format)
    return _to_job(record)


def get_job(
    session: Session,
    job_id: str,
    *,
    tenant_id: str,
    actor_type: str,
    actor_id: str,
) -> ExportJob:

    record = session.get(ExportJobRecord, job_id)
    if record is None or record.tenant_id != tenant_id:
        raise not_found(ErrorCode.EXPORT_JOB_NOT_FOUND, f"导出任务 {job_id} 不存在")
    if record.actor_type != actor_type or record.requested_by != actor_id:
        raise not_found(ErrorCode.EXPORT_JOB_NOT_FOUND, f"导出任务 {job_id} 不存在")
    return _to_job(record)


def claim_next(session: Session) -> ExportJobRecord | None:

    record = session.execute(
        select(ExportJobRecord)
        .where(ExportJobRecord.status == "pending", ExportJobRecord.kind == "query")
        .order_by(ExportJobRecord.created_at)
        .limit(1)
        .with_for_update(skip_locked=True)
    ).scalar_one_or_none()
    if record is None:
        return None

    record.status = "running"
    record.started_at = datetime.now(timezone.utc)

    from sqlalchemy import update

    from db.version_references import VersionReference

    session.execute(
        update(VersionReference)
        .where(
            VersionReference.kind == "export",
            VersionReference.owner_id == record.id,
        )
        .values(expires_at=record.started_at + timedelta(days=1))
    )
    session.flush()
    return record


class ExportCancelledError(Exception): ...


def request_cancel(session: Session, job_id: str) -> ExportJobRecord:

    record = session.get(ExportJobRecord, job_id, with_for_update=True, populate_existing=True)
    if record is None:
        raise not_found(ErrorCode.EXPORT_JOB_NOT_FOUND, f"没有这个导出任务：{job_id}")
    if record.status in ("done", "failed", "cancelled"):
        raise ConflictError("这个导出已经结束了，停不了")
    record.cancel_requested = True
    if record.status == "pending":
        record.status = "cancelled"
        record.finished_at = datetime.now(timezone.utc)
        record.error = "排队时被取消"
    session.flush()
    return record


def cancel_asked(session_factory: Any, job_id: str) -> bool:

    try:
        with session_factory() as watch:
            asked = watch.execute(
                select(ExportJobRecord.cancel_requested).where(ExportJobRecord.id == job_id)
            ).scalar_one_or_none()
            watch.rollback()
        return bool(asked)
    except Exception:  # noqa: BLE001
        return False


def _interrupt_when_cancelled(
    conn: duckdb.DuckDBPyConnection,
    session_factory: Any,
    job_id: str,
    stop: threading.Event,
) -> None:

    while not stop.wait(_CANCEL_POLL_SECONDS):
        if cancel_asked(session_factory, job_id):
            conn.interrupt()
            return


def write_result(
    *,
    sql: str,
    params: dict[str, object],
    export_root: Path,
    job_id: str,
    fmt: ExportFormat,
    session_factory: Any = None,
) -> tuple[str, int]:

    suffix = _SUFFIX[fmt]
    export_root.mkdir(parents=True, exist_ok=True)
    file_name = f"{job_id}.{suffix}"
    final = export_root / file_name
    staging = export_root / f".{file_name}.partial"
    staging.unlink(missing_ok=True)

    conn = duckdb.connect()
    stop = threading.Event()
    watcher: threading.Thread | None = None
    if session_factory is not None:
        watcher = threading.Thread(
            target=_interrupt_when_cancelled,
            args=(conn, session_factory, job_id, stop),
            daemon=True,
            name=f"export-cancel-{job_id[:8]}",
        )
        watcher.start()
    try:
        copy_options = (
            "(FORMAT PARQUET, COMPRESSION ZSTD)"
            if fmt == "parquet"
            else "(FORMAT CSV, HEADER, DELIMITER ',')"
        )
        target = str(staging).replace("'", "''")
        conn.execute(f"COPY ({sql}) TO '{target}' {copy_options}", params)
        row = conn.execute(
            f"SELECT count(*) FROM read_{'parquet' if fmt == 'parquet' else 'csv_auto'}('{target}')"
        ).fetchone()
        row_count = int(row[0]) if row else 0
    except duckdb.InterruptException as exc:
        staging.unlink(missing_ok=True)
        raise ExportCancelledError("已停止（有人按了停止）") from exc
    finally:
        stop.set()
        if watcher is not None:
            watcher.join(timeout=2)
        conn.close()

    staging.replace(final)
    return file_name, row_count


def mark_done(session: Session, job_id: str, output: ExportOutput) -> None:
    session.execute(
        update(ExportJobRecord)
        .where(ExportJobRecord.id == job_id)
        .values(
            status="done",
            file_name=output.file_name,
            row_count=output.row_count,
            version_id=output.version_id,
            size_bytes=output.size_bytes,
            finished_at=datetime.now(timezone.utc),
            error=None,
        )
    )


def mark_cancelled(session: Session, job_id: str, reason: str) -> None:

    session.execute(
        update(ExportJobRecord)
        .where(ExportJobRecord.id == job_id)
        .values(status="cancelled", error=reason[:2000], finished_at=datetime.now(timezone.utc))
    )


def mark_failed(session: Session, job_id: str, error: str) -> None:
    session.execute(
        update(ExportJobRecord)
        .where(ExportJobRecord.id == job_id)
        .values(
            status="failed",
            error=error[:2000],
            finished_at=datetime.now(timezone.utc),
        )
    )


def query_of(record: ExportJobRecord) -> NativeQueryRequest:

    return NativeQueryRequest.model_validate(record.query)


def _to_job(record: ExportJobRecord) -> ExportJob:
    return ExportJob(
        job_id=record.id,
        status=parse_status(record.status),
        download_url=(
            f"/api/v1/query/export/{record.id}/download" if record.status == "done" else None
        ),
        row_count=record.row_count,
        error=record.error,
    )


__all__ = [
    "EXPORT_ROW_CAP",
    "parse_format",
    "parse_status",
    "ExportOutput",
    "claim_next",
    "get_job",
    "mark_done",
    "mark_failed",
    "query_of",
    "submit",
    "write_result",
]
