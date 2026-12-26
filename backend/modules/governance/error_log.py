from __future__ import annotations

import hashlib
import logging
import os
import queue
import re
import socket
import sys
import threading
import time
from datetime import datetime, timedelta, timezone
from typing import Any, TypeGuard

from sqlalchemy import create_engine, event, func, insert, or_, select, update
from sqlalchemy import inspect as sa_inspect
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session

from contracts.error_log import ErrorLogEntry
from core import logging as core_logging
from core.error_text import redact
from db.models import CubeLog, ErrorLog

QUEUE_SIZE = 2000
BATCH = 200

_KNOWN = {
    "event",
    "level",
    "timestamp",
    "request_id",
    "exception",
    "path",
    "method",
    "error",
    "logger",
    "stack",
    "error_source",
    "message",
}


def _clip(value: Any, limit: int) -> str:
    text = value if isinstance(value, str) else repr(value)
    return redact(text[:limit])


def _row(source: str, host: str, event: dict[str, Any]) -> dict[str, Any]:
    timestamp = event.get("timestamp")
    try:
        occurred = datetime.fromisoformat(str(timestamp).replace("Z", "+00:00"))
    except ValueError:
        occurred = datetime.now(timezone.utc)
    message = event.get("error") or event.get("message") or ""
    row = {
        "occurred_at": occurred,
        "last_seen_at": occurred,
        "count": 1,
        "source": str(event.get("error_source") or source)[:32],
        "host": host[:200],
        "level": str(event.get("level") or "error")[:16],
        "event": _clip(event.get("event") or "", 200),
        "logger": _clip(event.get("logger") or "", 200),
        "message": _clip(message, 4000),
        "request_id": (
            str(event["request_id"])[:64]
            if event.get("request_id") and not event.get("error_source")
            else None
        ),
        "method": _clip(event.get("method") or "", 16),
        "path": _clip(event.get("path") or "", 2000),
        "traceback": _clip(event.get("exception") or event.get("stack") or "", 20000),
        "detail": {key: _clip(value, 1000) for key, value in event.items() if key not in _KNOWN},
    }
    row["fingerprint"] = fingerprint(row)
    return row


_NOISE = re.compile(
    r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|0x[0-9a-f]+|\d+", re.I
)

MERGE_WINDOW = timedelta(days=1)


def fingerprint(row: dict[str, Any]) -> str:

    lines = [line for line in (row.get("traceback") or "").splitlines() if line.strip()]
    exc_type = lines[-1].split(":", 1)[0].strip() if lines else ""
    basis = "|".join(
        [
            row["source"],
            row["event"],
            row["logger"],
            _NOISE.sub("#", (row["message"] or "")[:500]),
            exc_type,
        ]
    )
    return hashlib.sha1(basis.encode("utf-8", "replace"), usedforsecurity=False).hexdigest()


def write_rows(conn: Any, rows: list[dict[str, Any]]) -> None:

    merged: dict[str, dict[str, Any]] = {}
    plain: list[dict[str, Any]] = []
    for row in rows:
        if row["request_id"]:
            plain.append(row)
            continue
        seen = merged.get(row["fingerprint"])
        if seen is None:
            merged[row["fingerprint"]] = dict(row)
        else:
            seen["count"] += row["count"]
            seen["last_seen_at"] = max(seen["last_seen_at"], row["last_seen_at"])
            seen["occurred_at"] = min(seen["occurred_at"], row["occurred_at"])
            for key in ("message", "traceback", "detail", "host"):
                seen[key] = row[key]
    since = datetime.now(timezone.utc) - MERGE_WINDOW
    for row in merged.values():
        target = (
            select(ErrorLog.id)
            .where(
                ErrorLog.fingerprint == row["fingerprint"],
                ErrorLog.request_id.is_(None),
                ErrorLog.occurred_at > since,
            )
            .order_by(ErrorLog.id.desc())
            .limit(1)
            .scalar_subquery()
        )
        hit = conn.execute(
            update(ErrorLog)
            .where(ErrorLog.id == target)
            .values(
                count=ErrorLog.count + row["count"],
                last_seen_at=func.greatest(ErrorLog.last_seen_at, row["last_seen_at"]),
                message=row["message"],
                traceback=row["traceback"],
                detail=row["detail"],
                host=row["host"],
            )
            .returning(ErrorLog.id)
        ).first()
        if hit is None:
            plain.append(row)
    if plain:
        conn.execute(insert(ErrorLog), plain)


class _Writer:
    def __init__(self, source: str, url: str) -> None:
        self.source, self.host = source, socket.gethostname()
        self.queue: queue.Queue[dict[str, Any]] = queue.Queue(maxsize=QUEUE_SIZE)
        self.engine: Engine = create_engine(
            url,
            pool_size=1,
            max_overflow=0,
            pool_pre_ping=True,
            connect_args={"options": "-c lock_timeout=2000 -c statement_timeout=5000"},
        )
        self.dropped = 0
        threading.Thread(target=self._run, name=f"error-log-{source}", daemon=True).start()

    def put(self, event: dict[str, Any]) -> None:
        try:
            self.queue.put_nowait(_row(self.source, self.host, event))
        except queue.Full:
            self.dropped += 1

    def _run(self) -> None:
        while True:
            rows = [self.queue.get()]
            while len(rows) < BATCH:
                try:
                    rows.append(self.queue.get_nowait())
                except queue.Empty:
                    break
            try:
                with self.engine.begin() as conn:
                    write_rows(conn, rows)
            except Exception as exc:  # noqa: BLE001
                self.dropped += len(rows)
                print(f"error_log_write_failed: {type(exc).__name__}", file=sys.stderr, flush=True)
                time.sleep(1)


LOGGED_ATTR = "_shuzi_error_logged"


class _StdlibHandler(logging.Handler):
    def __init__(self, writer: _Writer) -> None:
        super().__init__(level=logging.ERROR)
        self.writer = writer

    def emit(self, record: logging.LogRecord) -> None:
        if record.name.startswith("sqlalchemy.pool"):
            return
        if record.exc_info and getattr(record.exc_info[1], LOGGED_ATTR, False):
            return
        self.writer.put(
            {
                "event": record.getMessage(),
                "level": record.levelname.lower(),
                "logger": record.name,
                "timestamp": datetime.fromtimestamp(record.created, timezone.utc).isoformat(),
                "request_id": core_logging.request_id_var.get(),
                "exception": (
                    logging.Formatter().formatException(record.exc_info) if record.exc_info else ""
                ),
            }
        )


_NOT_JOBS = frozenset({"sql_query_history", "query_log", "workflow_node_run"})
_PENDING = "_error_log_failed_jobs"
job_logger = core_logging.get_logger("job")


def _is_job(table: Any) -> TypeGuard[Any]:
    return (
        table is not None
        and getattr(table, "name", None) not in _NOT_JOBS
        and "status" in table.c
        and "error" in table.c
    )


def _pending(session: Session) -> list[dict[str, Any]]:
    return session.info.setdefault(_PENDING, [])  # type: ignore[no-any-return]


def _on_flush(session: Session, _ctx: Any, _instances: Any) -> None:
    for obj in list(session.new) + list(session.dirty):
        table = getattr(type(obj), "__table__", None)
        if not _is_job(table):
            continue
        state = sa_inspect(obj)
        if "failed" not in (state.attrs.status.history.added or ()):
            continue
        _pending(session).append(
            {
                "table": table.name,
                "job": str(getattr(obj, "id", "") or ""),
                "kind": getattr(obj, "kind", None),
                "tenant": getattr(obj, "tenant_id", None),
                "error": getattr(obj, "error", None) or "",
            }
        )


def _on_execute(state: Any) -> Any:
    if not state.is_update:
        return None
    table = getattr(state.statement, "table", None)
    if not _is_job(table):
        return None
    try:
        params = state.statement.compile().params
    except Exception:  # noqa: BLE001
        return None
    if params.get("status") != "failed":
        return None

    result = state.invoke_statement()
    rows = getattr(result, "rowcount", 0) or 0
    if rows > 0:
        job = next((v for k, v in params.items() if k.startswith("id_") and isinstance(v, str)), "")
        _pending(state.session).append(
            {
                "table": table.name,
                "job": job if rows == 1 else f"{rows} 个",
                "kind": None,
                "tenant": None,
                "error": params.get("error") or "",
            }
        )
    return result


def _on_commit(session: Session) -> None:
    for item in session.info.pop(_PENDING, None) or ():
        job_logger.error(
            "job_failed",
            error=str(item["error"]) or "（作业没有写失败原因）",
            table=item["table"],
            job=item["job"],
            **{key: item[key] for key in ("kind", "tenant") if item[key]},
        )


def _on_rollback(session: Session, previous: Any) -> None:
    if previous.parent is None:
        session.info.pop(_PENDING, None)


def watch_jobs() -> None:

    if event.contains(Session, "before_flush", _on_flush):
        return
    event.listen(Session, "before_flush", _on_flush)
    event.listen(Session, "do_orm_execute", _on_execute)
    event.listen(Session, "after_commit", _on_commit)
    event.listen(Session, "after_soft_rollback", _on_rollback)


_installed: _Writer | None = None


def install(source: str, url: str) -> None:

    global _installed
    if _installed is not None or os.environ.get("SHUZI_ERROR_LOG", "1") == "0":
        return
    _installed = _Writer(source, url)
    core_logging.ERROR_SINKS.append(_installed.put)
    handler = _StdlibHandler(_installed)
    logging.getLogger().addHandler(handler)

    if not logging.getLogger("uvicorn").propagate:
        logging.getLogger("uvicorn").addHandler(handler)
    watch_jobs()
    threading.excepthook = _thread_crashed


_thread_hook = threading.excepthook


def _thread_crashed(args: threading.ExceptHookArgs) -> None:

    if args.exc_type is not SystemExit and args.exc_value is not None:
        logging.getLogger("thread").error(
            "thread_crashed: %s",
            args.thread.name if args.thread else "?",
            exc_info=(args.exc_type, args.exc_value, args.exc_traceback),
        )
    _thread_hook(args)


def search(
    session: Session,
    *,
    request_id: str = "",
    source: str = "",
    keyword: str = "",
    since: datetime | None = None,
    limit: int = 100,
) -> list[ErrorLogEntry]:

    query = select(ErrorLog).order_by(ErrorLog.last_seen_at.desc(), ErrorLog.id.desc()).limit(limit)
    if request_id:
        query = query.where(ErrorLog.request_id == request_id)
    if source:
        query = query.where(ErrorLog.source == source)
    if since is not None:
        query = query.where(ErrorLog.last_seen_at >= since)
    if keyword:
        pattern = f"%{keyword}%"
        query = query.where(
            or_(
                ErrorLog.event.ilike(pattern),
                ErrorLog.message.ilike(pattern),
                ErrorLog.path.ilike(pattern),
            )
        )
    entries = [
        ErrorLogEntry(
            id=f"e{row.id}",
            occurred_at=row.occurred_at,
            last_seen_at=row.last_seen_at,
            count=row.count,
            source=row.source,
            host=row.host,
            level=row.level,
            event=row.event,
            logger=row.logger,
            message=row.message,
            request_id=row.request_id or "",
            method=row.method,
            path=row.path,
            traceback=row.traceback,
            detail=row.detail or {},
        )
        for row in session.scalars(query)
    ]
    if source in ("", "cube"):
        cube = select(CubeLog).order_by(CubeLog.occurred_at.desc()).limit(limit)
        if request_id:
            cube = cube.where(CubeLog.request_id == request_id)
        else:
            cube = cube.where(CubeLog.level == "error")
        if since is not None:
            cube = cube.where(CubeLog.occurred_at >= since)
        if keyword:
            cube = cube.where(CubeLog.message.ilike(f"%{keyword}%"))
        entries += [
            ErrorLogEntry(
                id=f"c{row.id}",
                occurred_at=row.occurred_at,
                last_seen_at=row.occurred_at,
                source="cube",
                host=row.instance,
                level=row.level,
                event=row.message,
                message=str((row.detail or {}).get("error") or ""),
                request_id=row.request_id or "",
                detail={
                    **(row.detail or {}),
                    **({"tenant": row.tenant_id} if row.tenant_id else {}),
                    **({"duration_ms": row.duration_ms} if row.duration_ms is not None else {}),
                },
            )
            for row in session.scalars(cube)
        ]
        entries.sort(key=lambda entry: entry.last_seen_at, reverse=True)
        entries = entries[:limit]
    return entries
