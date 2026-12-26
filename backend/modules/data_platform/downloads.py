from __future__ import annotations

import os
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path

from sqlalchemy import ColumnElement, func, or_, select
from sqlalchemy.orm import Session

from contracts.download import DownloadItem, DownloadKind, DownloadPage
from contracts.errors import ConflictError, ErrorCode, GoneError, InvalidRequestError, not_found
from core.logging import get_logger
from core.settings import get_settings
from db.models import ExportJobRecord
from modules.data_platform import job_slots

logger = get_logger(__name__)


MAX_INLINE_BYTES = 64 * 1024 * 1024
ACTIVE = ("pending", "running")
KINDS: tuple[DownloadKind, ...] = (
    "query",
    "workflow",
    "debug_output",
    "client_file",
    "table_data",
    "factory_package",
)
MEDIA = {
    "json": "application/json",
    "zip": "application/zip",
    "csv": "text/csv; charset=utf-8",
    "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "parquet": "application/octet-stream",
    "png": "image/png",
    "jpg": "image/jpeg",
    "svg": "image/svg+xml",
    "pdf": "application/pdf",
    "html": "text/html; charset=utf-8",
}


@dataclass(frozen=True)
class Owner:
    tenant_id: str
    actor_type: str
    actor_id: str
    auth_version: int = 0


def submit(
    session: Session,
    *,
    owner: Owner,
    kind: DownloadKind,
    title: str,
    fmt: str,
    content: bytes | None = None,
    request: dict[str, object] | None = None,
) -> ExportJobRecord:

    if kind not in KINDS or kind == "query":
        raise InvalidRequestError(f"不支持的下载种类：{kind}")
    if content is not None and len(content) > MAX_INLINE_BYTES:
        raise InvalidRequestError(
            f"文件超过 {MAX_INLINE_BYTES // 1024 // 1024}MB，请缩小范围，或改用查询结果导出"
        )
    if content is None:
        for same in session.scalars(
            select(ExportJobRecord).where(
                ExportJobRecord.tenant_id == owner.tenant_id,
                ExportJobRecord.actor_type == owner.actor_type,
                ExportJobRecord.requested_by == owner.actor_id,
                ExportJobRecord.kind == kind,
                ExportJobRecord.format == fmt,
                ExportJobRecord.status.in_(ACTIVE),
                ExportJobRecord.deleted_at.is_(None),
                ExportJobRecord.content.is_(None),
            )
        ):
            if (same.request or {}) == (request or {}):
                return same
    if owner.actor_type == "user":
        job_slots.require_slot(session, owner.actor_id)
    record = ExportJobRecord(
        id=uuid.uuid4().hex,
        kind=kind,
        title=title.strip()[:300] or f"下载.{fmt}",
        format=fmt,
        content=content,
        request=request or {},
        status="pending",
        tenant_id=owner.tenant_id,
        actor_type=owner.actor_type,
        requested_by=owner.actor_id,
        auth_version=owner.auth_version,
    )
    session.add(record)
    session.flush()
    return record


def _claim(session: Session, *conditions: ColumnElement[bool]) -> ExportJobRecord | None:
    record = session.execute(
        select(ExportJobRecord)
        .where(
            ExportJobRecord.status == "pending",
            ExportJobRecord.kind != "query",
            ExportJobRecord.deleted_at.is_(None),
            *conditions,
        )
        .order_by(ExportJobRecord.created_at)
        .limit(1)
        .with_for_update(skip_locked=True)
    ).scalar_one_or_none()
    if record is None:
        return None
    record.status = "running"
    record.started_at = datetime.now(timezone.utc)
    session.flush()
    return record


def claim_inline(session: Session) -> ExportJobRecord | None:

    return _claim(session, ExportJobRecord.content.is_not(None))


def claim_generated(session: Session, kind: DownloadKind) -> ExportJobRecord | None:

    return _claim(session, ExportJobRecord.content.is_(None), ExportJobRecord.kind == kind)


def finish(session: Session, record: ExportJobRecord, export_root: Path, content: bytes) -> None:

    export_root.mkdir(parents=True, exist_ok=True)
    name = f"{record.id}.{record.format}"
    staging = export_root / f".{name}.partial"
    staging.write_bytes(content)
    os.replace(staging, export_root / name)
    record.file_name = name
    record.size_bytes = len(content)
    record.content = None
    record.status = "done"
    record.finished_at = datetime.now(timezone.utc)
    session.flush()


def materialize(session: Session, record: ExportJobRecord, export_root: Path) -> None:
    finish(session, record, export_root, record.content or b"")


def fail(session: Session, record: ExportJobRecord, error: str) -> None:
    record.status = "failed"
    record.error = error[:2000]
    record.content = None
    record.finished_at = datetime.now(timezone.utc)
    session.flush()


def _mine(owner: Owner) -> list[ColumnElement[bool]]:
    return [
        ExportJobRecord.tenant_id == owner.tenant_id,
        ExportJobRecord.actor_type == owner.actor_type,
        ExportJobRecord.requested_by == owner.actor_id,
        ExportJobRecord.deleted_at.is_(None),
    ]


def owned(session: Session, owner: Owner, download_id: str) -> ExportJobRecord:

    record = session.scalar(
        select(ExportJobRecord).where(ExportJobRecord.id == download_id, *_mine(owner))
    )
    if record is None:
        raise not_found(ErrorCode.EXPORT_JOB_NOT_FOUND, "下载记录不存在或不可访问")
    return record


def to_item(record: ExportJobRecord, ttl_hours: int) -> DownloadItem:
    expires = (
        record.finished_at + timedelta(hours=ttl_hours)
        if record.status == "done" and record.finished_at
        else None
    )
    return DownloadItem(
        id=record.id,
        kind=record.kind,
        title=record.title or f"导出.{record.format}",
        format=record.format,
        status=record.status,
        size_bytes=record.size_bytes,
        row_count=record.row_count,
        error=record.error,
        created_at=record.created_at,
        finished_at=record.finished_at,
        expires_at=expires,
        cancellable=record.status in ACTIVE and not record.cancel_requested,
    )


def page(
    session: Session,
    owner: Owner,
    *,
    status: str | None = None,
    kind: str | None = None,
    search: str = "",
    offset: int = 0,
    limit: int = 50,
) -> DownloadPage:
    mine = _mine(owner)
    filters = list(mine)
    if status:
        filters.append(
            ExportJobRecord.status.in_(ACTIVE)
            if status == "active"
            else ExportJobRecord.status == status
        )
    if kind:
        filters.append(ExportJobRecord.kind == kind)
    if search.strip():
        filters.append(ExportJobRecord.title.ilike(f"%{search.strip()}%"))
    total = session.scalar(select(func.count()).select_from(ExportJobRecord).where(*filters)) or 0
    active = (
        session.scalar(
            select(func.count())
            .select_from(ExportJobRecord)
            .where(*mine, ExportJobRecord.status.in_(ACTIVE))
        )
        or 0
    )
    rows = session.scalars(
        select(ExportJobRecord)
        .where(*filters)
        .order_by(ExportJobRecord.created_at.desc(), ExportJobRecord.id)
        .offset(offset)
        .limit(limit)
    )
    ttl = get_settings().export_ttl_hours
    return DownloadPage(items=[to_item(r, ttl) for r in rows], total=total, active_count=active)


def cancel(session: Session, record: ExportJobRecord) -> None:

    if record.status == "pending":
        record.status = "cancelled"
        record.content = None
        record.finished_at = datetime.now(timezone.utc)
    elif record.status == "running":
        record.cancel_requested = True
    else:
        raise ConflictError("这条下载已经结束，不能取消")
    session.flush()


def request_delete(session: Session, owner: Owner, download_id: str) -> ExportJobRecord:

    record = owned(session, owner, download_id)
    if record.status in ACTIVE and record.kind != "query":
        cancel(session, record)
    record.deleted_at = datetime.now(timezone.utc)
    session.flush()
    return record


def file_of(record: ExportJobRecord, export_root: Path) -> Path:
    if record.status == "expired":
        days = get_settings().export_ttl_hours // 24
        raise GoneError(f"文件已过期（只保留 {days} 天），请重新导出")
    if record.status != "done" or not record.file_name:
        raise ConflictError(f"文件还没生成好（当前状态 {record.status}）")
    path = export_root / record.file_name
    if not path.is_file():
        raise GoneError("文件已被清理，请重新导出")
    return path


def media_type(fmt: str) -> str:
    return MEDIA.get(fmt, "application/octet-stream")


def purge(session: Session, *, export_root: Path, ttl_hours: int) -> dict[str, list[str]]:

    cutoff = datetime.now(timezone.utc) - timedelta(hours=ttl_hours)
    expired: list[str] = []
    removed: list[str] = []
    for record in session.scalars(
        select(ExportJobRecord).where(
            or_(
                ExportJobRecord.deleted_at.is_not(None),
                (ExportJobRecord.status == "done") & (ExportJobRecord.finished_at < cutoff),
            )
        )
    ):
        if record.deleted_at is not None and record.status in ACTIVE:
            continue
        if record.file_name:
            (export_root / record.file_name).unlink(missing_ok=True)
        if record.deleted_at is not None:
            session.delete(record)
            removed.append(record.id)
        else:
            record.status = "expired"
            record.file_name = None
            expired.append(record.id)
    session.flush()
    if expired or removed:
        logger.info("downloads_purged", expired=len(expired), removed=len(removed))
    return {"expired": expired, "removed": removed}


__all__ = [
    "ACTIVE",
    "MAX_INLINE_BYTES",
    "Owner",
    "cancel",
    "claim_generated",
    "claim_inline",
    "fail",
    "file_of",
    "finish",
    "materialize",
    "media_type",
    "owned",
    "page",
    "purge",
    "request_delete",
    "submit",
    "to_item",
]
