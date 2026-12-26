from __future__ import annotations

import re
from datetime import datetime, timedelta, timezone
from typing import Any

import structlog
from sqlalchemy import or_, select, text
from sqlalchemy.orm import Session

from contracts.cube_ops import CubeLogBatch, CubeLogEvent
from core.logging import request_id_var
from db.models import CubeLog
from modules.cube_gateway import query_log
from modules.cube_gateway.redact import scrub

logger = structlog.get_logger(__name__)


_TENANT = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
_MODEL = re.compile(r"^[a-f0-9]{64}$")

_QUEUE_SIZE_ERROR = re.compile(
    r"exceeds the maximum message size|CUBESTORE_TRANSPORT_MAX_MESSAGE_SIZE|MessageTooLong",
    re.IGNORECASE,
)


_QUEUE_ERROR_WINDOW = timedelta(minutes=15)


def ingest(session: Session, batch: CubeLogBatch) -> int:

    tenants = {
        e.request_id: e.tenant
        for e in batch.events
        if e.request_id and e.tenant and _TENANT.match(e.tenant)
    }
    rows = [
        CubeLog(
            occurred_at=event.at,
            instance=batch.instance,
            level=event.level,
            message=event.message,
            request_id=event.request_id,
            tenant_id=(
                event.tenant
                if event.tenant and _TENANT.match(event.tenant)
                else tenants.get(event.request_id or "")
            ),
            model_key=event.model if event.model and _MODEL.match(event.model) else None,
            duration_ms=event.duration_ms,
            detail=_detail(event),
        )
        for event in batch.events
    ]
    if batch.dropped:
        rows.append(
            CubeLog(
                occurred_at=datetime.now(timezone.utc),
                instance=batch.instance,
                level="warn",
                message=f"日志缓冲溢出，丢弃 {batch.dropped} 条",
            )
        )
    session.add_all(rows)
    session.flush()
    return len(rows)


def _detail(event: CubeLogEvent) -> dict:
    detail = event.model_dump(
        mode="json",
        by_alias=True,
        exclude_none=True,
        include={"api_type", "queue_ms", "queue_size", "error", "warning", "query", "waiting_for"},
    )

    for key in ("error", "warning"):
        if key in detail:
            detail[key] = scrub(detail[key])
    return detail


def _tenant_from_session(session: Any) -> str | None:
    info = getattr(session, "info", None)
    if not isinstance(info, dict):
        return None
    identity = info.get("cube_identity")
    tenant = (identity.get("tenant") if isinstance(identity, dict) else None) or info.get(
        "tenant_id"
    )
    return tenant if isinstance(tenant, str) and _TENANT.match(tenant) else None


def _is_queue_size_detail(detail: Any) -> bool:
    if not isinstance(detail, dict):
        return False
    error = detail.get("error")
    return isinstance(error, str) and _QUEUE_SIZE_ERROR.search(error) is not None


def has_queue_size_error(
    session: Any,
    request_id: str | None = None,
    *,
    window: timedelta = _QUEUE_ERROR_WINDOW,
) -> bool:

    req_id = request_id if request_id is not None else request_id_var.get()
    if not isinstance(req_id, str) or not req_id:
        return False
    tenant = _tenant_from_session(session)
    if tenant is None:
        return False
    query_since = datetime.now(timezone.utc) - window

    def details(db: Session, ids: set[str], *, errors_only: bool) -> list[Any]:

        wanted = CubeLog.level == "error"
        if not errors_only:
            wanted = or_(wanted, CubeLog.message == "Waiting for query")
        stmt = select(CubeLog.detail).where(
            CubeLog.tenant_id == tenant,
            CubeLog.occurred_at >= query_since,
            CubeLog.request_id.in_(ids),
            wanted,
        )
        return list(db.scalars(stmt.order_by(CubeLog.occurred_at.desc()).limit(20)))

    def lookup(db: Session) -> bool:
        mine = details(db, {req_id}, errors_only=False)
        if any(_is_queue_size_detail(detail) for detail in mine):
            return True
        owners = {
            detail["waiting_for"]
            for detail in mine
            if isinstance(detail, dict) and isinstance(detail.get("waiting_for"), str)
        }
        owners.discard(req_id)
        if not owners:
            return False
        return any(
            _is_queue_size_detail(detail) for detail in details(db, owners, errors_only=True)
        )

    try:
        bind = session.get_bind()
        if bind.dialect.name == "postgresql":
            url = bind.url.render_as_string(hide_password=False)
            with Session(query_log._engine(url)) as own, own.begin():
                own.execute(text("SET LOCAL statement_timeout = '1s'"))
                return lookup(own)
        return lookup(session)
    except Exception as exc:  # noqa: BLE001
        logger.warning("cube_queue_size_lookup_failed", error=str(exc))
        return False


def result_too_large_message(
    max_size: str = "64MiB", *, view: str | None = None, for_mcp: bool = False
) -> str:

    if for_mcp:
        where = f"（视图 {view}）" if view else ""
        return (
            f"查询结果太大{where}：结果超过查询引擎单次能交回的大小（约 {max_size}），"
            "引擎写入结果队列失败，原样再调不会拿到结果（还会让查询库重算一遍）。"
            "请减少行数（调小 limit）或列数、增加时间范围或筛选条件、先查汇总再看明细，"
            "或让用户改用导出下载。回答里要如实告诉用户结果太大未能返回，不要编数。"
        )
    return (
        f"查询结果超过查询引擎单次传输上限（约 {max_size}），引擎无法返回结果，"
        "原样重试不会成功。请减少查询行数或列数、增加筛选条件，或改用导出下载。"
    )
