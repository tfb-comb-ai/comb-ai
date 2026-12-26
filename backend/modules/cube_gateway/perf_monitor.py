from __future__ import annotations

from collections.abc import Callable, Iterator, Mapping
from contextlib import AbstractContextManager, contextmanager
from contextvars import ContextVar
from re import compile as re_compile

import structlog
from sqlalchemy.orm import Session

from contracts.query import NativeQueryRequest
from modules.cube_gateway import query_log
from modules.cube_gateway.timing import StageTimer, current_timer

logger = structlog.get_logger(__name__)

BROWSER_SOURCES = ("chart", "dashboard", "trial", "explore", "dataapp")

_ATTRIBUTION_ID = re_compile(r"[A-Za-z0-9_.:~-]{1,128}")


query_source: ContextVar[str] = ContextVar("perf_query_source", default="api")
query_report: ContextVar[str | None] = ContextVar("perf_query_report", default=None)
query_tile: ContextVar[str | None] = ContextVar("perf_query_tile", default=None)

last_recorded: ContextVar[str | None] = ContextVar("perf_last_recorded", default=None)


NOT_RECORDED = "-"


def browser_source(value: str | None, default: str = "api") -> str:
    return value if value in BROWSER_SOURCES else default


def attribution_id(value: str | None) -> str | None:

    return value if value and _ATTRIBUTION_ID.fullmatch(value) else None


def attributed_from(
    headers: Mapping[str, str], default: str = "api"
) -> AbstractContextManager[None]:

    return attributed(
        browser_source(headers.get("x-shuzi-query-source"), default),
        attribution_id(headers.get("x-shuzi-report")),
        attribution_id(headers.get("x-shuzi-tile")),
    )


@contextmanager
def attributed(
    source: str = "api", report_id: str | None = None, tile_id: str | None = None
) -> Iterator[None]:

    tokens = (
        query_source.set(source),
        query_report.set(report_id),
        query_tile.set(tile_id),
        last_recorded.set(None),
    )
    try:
        yield
    finally:
        last_recorded.reset(tokens[3])
        query_tile.reset(tokens[2])
        query_report.reset(tokens[1])
        query_source.reset(tokens[0])


Recorder = Callable[[Session, NativeQueryRequest, query_log.Record, StageTimer, str], None]

_recorder: Recorder | None = None


def set_recorder(recorder: Recorder | None) -> None:
    global _recorder
    _recorder = recorder


@contextmanager
def watching(
    session: Session, request: NativeQueryRequest, record_: query_log.Record
) -> Iterator[None]:

    timer = current_timer.get()
    token = None
    if timer is None:
        timer = StageTimer()
        token = current_timer.set(timer)
    status = "ok"
    try:
        yield
    except BaseException as exc:
        status = query_log.status_of(exc)
        raise
    finally:
        if token is not None:
            current_timer.reset(token)
        if _recorder is not None:
            try:
                _recorder(session, request, record_, timer, status)
            except Exception as exc:  # noqa: BLE001
                logger.warning("perf_record_failed", error=str(exc))
