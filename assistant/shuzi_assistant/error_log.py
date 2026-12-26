from __future__ import annotations

import asyncio
import contextlib
import logging
import queue
import re
import sys
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import delete, insert, or_, select

from shuzi_assistant.models import ErrorLogRow

QUEUE_SIZE = 2000
KEEP_DAYS = 180
_URL_SECRET = re.compile(r"(://)[^/@\s:]+:[^/@\s]+@")
_KEY_SECRET = re.compile(
    r"((?:password|passwd|secret|token|api_key|apikey)['\"]?\s*[=:]\s*)['\"]?[^\s'\",;&]+", re.I
)
_BEARER = re.compile(r"(Bearer\s+)[A-Za-z0-9._~+/=-]+")

_queue: queue.Queue[dict[str, Any]] = queue.Queue(maxsize=QUEUE_SIZE)


def redact(text: str) -> str:
    text = _URL_SECRET.sub(r"\1***:***@", text)
    return _BEARER.sub(r"\1***", _KEY_SECRET.sub(r"\1***", text))


def _capped(text: str, limit: int) -> str:

    if len(text) <= limit:
        return text
    half = limit // 2
    return f"{text[:half]}\n…（太长，省略了中间）…\n{text[-half:]}"


def message_of(record: logging.LogRecord) -> str:
    return _capped(redact(record.getMessage()), 4000)


def traceback_of(record: logging.LogRecord) -> str:

    if not record.exc_info:
        return ""
    return _capped(redact(logging.Formatter().formatException(record.exc_info)), 20000)


class Capture(logging.Handler):
    def __init__(self) -> None:
        super().__init__(level=logging.ERROR)

    def emit(self, record: logging.LogRecord) -> None:
        if record.name.startswith("sqlalchemy.pool"):
            return

        with contextlib.suppress(Exception):
            _queue.put_nowait(
                {
                    "occurred_at": datetime.fromtimestamp(record.created, timezone.utc),
                    "level": record.levelname.lower()[:16],
                    "logger": record.name[:200],
                    "message": message_of(record),
                    "request_id": getattr(record, "request_id", None),
                    "traceback": traceback_of(record),
                }
            )


async def drain(db: Any) -> None:

    last_purge = 0.0
    loop = asyncio.get_running_loop()
    while True:
        await asyncio.sleep(1)
        rows: list[dict[str, Any]] = []
        while len(rows) < 200:
            try:
                rows.append(_queue.get_nowait())
            except queue.Empty:
                break
        try:
            if rows:
                async with db.session() as session:
                    await session.execute(insert(ErrorLogRow), rows)
            if loop.time() - last_purge > 3600:
                last_purge = loop.time()
                async with db.session() as session:
                    cutoff = datetime.now(timezone.utc) - timedelta(days=KEEP_DAYS)
                    await session.execute(
                        delete(ErrorLogRow).where(ErrorLogRow.occurred_at < cutoff)
                    )
        except Exception as exc:  # noqa: BLE001
            print(f"error_log_write_failed: {type(exc).__name__}", file=sys.stderr, flush=True)


async def search(
    session: Any, *, request_id: str = "", keyword: str = "", limit: int = 100
) -> list[dict[str, Any]]:
    query = select(ErrorLogRow).order_by(ErrorLogRow.occurred_at.desc()).limit(limit)
    if request_id:
        query = query.where(ErrorLogRow.request_id == request_id)
    if keyword:
        pattern = f"%{keyword}%"
        query = query.where(
            or_(ErrorLogRow.message.ilike(pattern), ErrorLogRow.logger.ilike(pattern))
        )
    rows = (await session.execute(query)).scalars().all()
    return [
        {
            "id": f"a-{row.id}",
            "occurred_at": row.occurred_at,
            "source": "assistant",
            "level": row.level,
            "event": row.message.splitlines()[0][:200] if row.message else row.logger,
            "logger": row.logger,
            "message": row.message,
            "request_id": row.request_id or "",
            "traceback": row.traceback,
        }
        for row in rows
    ]
