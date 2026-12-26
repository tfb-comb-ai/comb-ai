from __future__ import annotations

import time
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from functools import lru_cache
from typing import Any

import structlog
from sqlalchemy import create_engine
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session

from core.logging import channel_var, request_id_var
from db.models import QueryLog
from modules.cube_gateway.client import CubeTimeoutError, CubeUnreachableError
from modules.cube_gateway.redact import scrub

logger = structlog.get_logger(__name__)

_ERROR_LIMIT = 500


def status_of(exc: BaseException) -> str:

    if isinstance(exc, CubeTimeoutError):
        return "timeout"
    if isinstance(exc, CubeUnreachableError):
        return "unreachable"
    return "error"


@dataclass
class Record:
    kind: str
    model_id: str | None = None
    version_id: str | None = None
    instance: str | None = None
    row_count: int = 0
    metrics: list[str] = field(default_factory=list)
    dimensions: list[str] = field(default_factory=list)

    client: Any = None


@contextmanager
def logged(
    session: Any, kind: str, *, model_id: str | None = None, version_id: str | None = None
) -> Iterator[Record]:
    record = Record(kind, model_id=model_id, version_id=version_id)
    started = time.monotonic()
    status, error = "ok", None
    try:
        yield record
    except Exception as exc:
        status, error = status_of(exc), str(exc)
        raise
    finally:
        _write(session, record, status, error, int((time.monotonic() - started) * 1000))


@lru_cache(maxsize=4)
def _engine(url: str) -> Engine:

    return create_engine(url, pool_size=2, max_overflow=0, pool_timeout=0.5, pool_pre_ping=True)


def _request_id() -> str:

    value = request_id_var.get()
    return value if value and len(value) <= 36 else str(uuid.uuid4())


def _write(session: Any, record: Record, status: str, error: str | None, ms: int) -> None:
    try:
        identity = session.info.get("cube_identity") or {}
        principal = session.info.get("principal")
        with (
            Session(_engine(session.get_bind().url.render_as_string(hide_password=False))) as own,
            own.begin(),
        ):
            own.add(
                QueryLog(
                    request_id=_request_id(),
                    actor_type=getattr(principal, "actor_type", None) or "user",
                    actor_id=identity.get("actor"),
                    tenant_id=identity.get("tenant"),
                    metrics=record.metrics,
                    dimensions=record.dimensions,
                    version_id=record.version_id,
                    model_id=record.model_id[:64] if record.model_id else None,
                    instance=(record.instance or getattr(record.client, "instance", None)),
                    kind=record.kind,
                    status=status,
                    error=scrub(error, _ERROR_LIMIT),
                    row_count=record.row_count,
                    duration_ms=ms,
                    channel=channel_var.get(),
                )
            )
    except Exception as exc:  # noqa: BLE001
        logger.error("cube_query_log_failed", error=str(exc))
