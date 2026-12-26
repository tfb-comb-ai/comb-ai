from __future__ import annotations

import atexit
import json
import os
import re
import threading
import time
from collections import deque
from collections.abc import Mapping
from dataclasses import dataclass, field
from functools import lru_cache
from typing import Any

import structlog
from sqlalchemy import Table, create_engine, insert, select, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session

from db.models import McpCallDetail, McpCallLog, SemanticModel
from modules.cube_gateway.query_log import _request_id
from modules.cube_gateway.redact import scrub

logger = structlog.get_logger(__name__)

_ERROR_LIMIT = 500
_LIST_LIMIT = 50

_SCALARS = ("limit", "offset", "ungrouped", "total", "outline", "include_sql", "timezone")

_MEMBERS = ("measures", "dimensions", "segments")


@dataclass
class Call:
    tenant_id: str
    actor_type: str
    actor_id: str
    via: str
    client_id: str | None
    tool: str
    arguments: Any
    space_id: str | None


@dataclass
class Outcome:
    status: str = "ok"
    error_code: str | None = None
    error: str | None = None
    rows: int | None = None
    truncated: bool | None = None


def _names(value: Any) -> list[str]:
    if not isinstance(value, list):
        return []
    return [str(v)[:200] for v in value if isinstance(v, str)][:_LIST_LIMIT]


def _filters(value: Any, out: list[dict[str, str]]) -> None:

    if isinstance(value, list):
        for item in value:
            _filters(item, out)
        return
    if not isinstance(value, Mapping) or len(out) >= _LIST_LIMIT:
        return
    for nested in ("and", "or"):
        if nested in value:
            _filters(value[nested], out)
    member = value.get("member") or value.get("dimension")
    if isinstance(member, str):
        out.append({"member": member[:200], "operator": str(value.get("operator", ""))[:32]})


def summarize(arguments: Any) -> dict[str, Any]:

    if not isinstance(arguments, Mapping):
        return {}
    out: dict[str, Any] = {"keys": sorted(str(k)[:64] for k in arguments)[:_LIST_LIMIT]}

    nested = arguments.get("query")
    if isinstance(nested, Mapping):
        arguments = {**nested, **{k: v for k, v in arguments.items() if k != "query"}}
    for key in _MEMBERS:
        names = _names(arguments.get(key))
        if names:
            out[key] = names
    times = arguments.get("timeDimensions")
    if isinstance(times, list):
        out["timeDimensions"] = [
            {
                "dimension": str(t.get("dimension", ""))[:200],
                "granularity": str(t.get("granularity") or "")[:16],
                "dateRange": t.get("dateRange") is not None,
            }
            for t in times[:_LIST_LIMIT]
            if isinstance(t, Mapping)
        ]
    filters: list[dict[str, str]] = []
    _filters(arguments.get("filters"), filters)
    if filters:
        out["filters"] = filters
    order = arguments.get("order")
    if isinstance(order, Mapping):
        out["order"] = sorted(str(k)[:200] for k in order)[:_LIST_LIMIT]
    elif isinstance(order, list):
        out["order"] = [str(o[0])[:200] for o in order if isinstance(o, list) and o][:_LIST_LIMIT]
    for key in _SCALARS:
        value = arguments.get(key)
        if isinstance(value, bool | int) or (key == "timezone" and isinstance(value, str)):
            out[key] = value if not isinstance(value, str) else value[:64]
    sql = arguments.get("sql")
    if isinstance(sql, str):
        out["sql_chars"] = len(sql)
    return out


def _structured(result: Mapping[str, Any]) -> Mapping[str, Any]:
    value = result.get("structuredContent")
    return value if isinstance(value, Mapping) else {}


def outcome_of(result: Any) -> Outcome:

    if not isinstance(result, Mapping):
        return Outcome()
    if result.get("isError"):
        content = result.get("content") or []
        message = content[0].get("text") if content and isinstance(content[0], Mapping) else None
        code, reason = None, None
        if len(content) > 1 and isinstance(content[1], Mapping):
            try:
                error = json.loads(content[1].get("text") or "{}").get("error") or {}
                code = error.get("code")
                reason = (error.get("details") or {}).get("reason")
            except (ValueError, AttributeError):
                pass
        timeout = reason in ("timeout", "engine_timeout")
        return Outcome(
            status="timeout" if timeout else "error",
            error_code=str(code)[:32] if code else None,
            error=message if isinstance(message, str) else None,
        )
    status = _structured(result).get("status")
    if isinstance(status, Mapping):
        rows = status.get("rows")
        return Outcome(
            status="empty" if status.get("outcome") == "empty" else "ok",
            rows=rows if isinstance(rows, int) else None,
            truncated=status.get("complete") is False,
        )
    return Outcome()


ROW_LIMIT = 100
BYTE_LIMIT = 64 * 1024
HIDDEN = "[已隐藏]"

_SECRET_KEY = re.compile(
    r"token|secret|passw|api[_-]?key|authori[sz]ation|credential|cookie|private[_-]?key|session[_-]?key",
    re.I,
)

_SECRET_VALUE = re.compile(
    r"\b(?:pat_[A-Za-z0-9_\-]{8,}|Bearer\s+\S+|eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]+)", re.I
)


def redact(value: Any) -> Any:

    if isinstance(value, Mapping):
        return {
            str(k): HIDDEN if _SECRET_KEY.search(str(k)) else redact(v) for k, v in value.items()
        }
    if isinstance(value, list | tuple):
        return [redact(v) for v in value]
    if isinstance(value, str):
        return _SECRET_VALUE.sub(HIDDEN, value)
    return value


def clip(value: Any) -> tuple[Any, bool]:

    if isinstance(value, Mapping):
        out, cut = {}, False
        for k, v in value.items():
            out[k], c = clip(v)
            cut = cut or c
        return out, cut
    if isinstance(value, list | tuple):
        out_list, cut = [], len(value) > ROW_LIMIT
        for v in value[:ROW_LIMIT]:
            item, c = clip(v)
            out_list.append(item)
            cut = cut or c
        return out_list, cut
    if isinstance(value, str) and len(value) > BYTE_LIMIT:
        return value[:BYTE_LIMIT], True
    return value, False


def fit(value: Any) -> tuple[Any, bool]:

    value = redact(value)
    raw = json.dumps(value, ensure_ascii=False, default=str)
    if len(raw.encode()) <= BYTE_LIMIT:
        return value, False
    return {"truncated_text": raw.encode()[:BYTE_LIMIT].decode(errors="ignore")}, True


def result_of(result: Any) -> Any:

    if not isinstance(result, Mapping):
        return result
    structured = result.get("structuredContent")
    if isinstance(structured, Mapping):
        return structured
    if "content" in result:
        return {"isError": bool(result.get("isError")), "content": result.get("content")}
    return result


@dataclass
class Entry:
    url: str
    request_id: str
    call: Call
    outcome: Outcome
    duration_ms: int
    arguments: Any
    arguments_cut: bool
    result: Any
    result_cut: bool
    occurred_at: float = field(default_factory=time.time)


@lru_cache(maxsize=4)
def _engine(url: str) -> Engine:

    return create_engine(
        url,
        pool_size=1,
        max_overflow=0,
        pool_timeout=2,
        pool_pre_ping=True,
        connect_args={"connect_timeout": 2},
    )


def _write(batch: list[Entry]) -> None:

    from datetime import datetime, timezone

    log, detail, models = McpCallLog.__table__, McpCallDetail.__table__, SemanticModel.__table__
    assert isinstance(log, Table) and isinstance(detail, Table)
    by_url: dict[str, list[Entry]] = {}
    for entry in batch:
        by_url.setdefault(entry.url, []).append(entry)
    for url, group in by_url.items():
        with _engine(url).begin() as conn:
            conn.execute(text("SET LOCAL lock_timeout = '2s'"))
            conn.execute(text("SET LOCAL statement_timeout = '5s'"))
            wanted = {
                e.call.arguments.get("model_id")
                for e in group
                if isinstance(e.call.arguments, Mapping)
                and isinstance(e.call.arguments.get("model_id"), str)
            }
            spaces: dict[tuple[str, str], str | None] = {}
            if wanted:
                rows = conn.execute(
                    select(models.c.id, models.c.tenant_id, models.c.space_id).where(
                        models.c.id.in_(sorted(wanted))
                    )
                )
                spaces = {(r.tenant_id, r.id): r.space_id for r in rows}
            ids = list(
                conn.execute(
                    text("SELECT nextval('mcp_call_log_id_seq') FROM generate_series(1, :n)"),
                    {"n": len(group)},
                ).scalars()
            )
            logs, details = [], []
            for call_id, e in zip(ids, group, strict=True):
                c = e.call
                args = c.arguments if isinstance(c.arguments, Mapping) else {}
                model_id, view = args.get("model_id"), args.get("view")
                model_id = model_id[:64] if isinstance(model_id, str) else None

                space_id = spaces.get((c.tenant_id, model_id)) if model_id else c.space_id
                arguments, args_cut = fit(e.arguments)
                result, result_cut = fit(e.result)
                logs.append(
                    {
                        "id": call_id,
                        "request_id": e.request_id,
                        "tenant_id": c.tenant_id,
                        "actor_type": c.actor_type,
                        "actor_id": c.actor_id[:64],
                        "via": c.via,
                        "client_id": c.client_id[:200] if c.client_id else None,
                        "tool": c.tool[:64],
                        "model_id": model_id,
                        "view": view[:128] if isinstance(view, str) else None,
                        "space_id": space_id[:64] if space_id else None,
                        "status": e.outcome.status,
                        "error_code": e.outcome.error_code,
                        "error": scrub(e.outcome.error, _ERROR_LIMIT),
                        "rows": e.outcome.rows,
                        "truncated": e.outcome.truncated,
                        "duration_ms": e.duration_ms,
                        "args_summary": summarize(c.arguments),
                        "occurred_at": datetime.fromtimestamp(e.occurred_at, timezone.utc),
                    }
                )
                details.append(
                    {
                        "call_id": call_id,
                        "tenant_id": c.tenant_id,
                        "arguments": arguments,
                        "arguments_truncated": e.arguments_cut or args_cut,
                        "result": result,
                        "result_truncated": e.result_cut or result_cut,
                    }
                )
            conn.execute(insert(log).values(logs))
            conn.execute(insert(detail).values(details))


class Writer:
    MAX = 10_000
    BATCH = 100
    INTERVAL = 1.0

    def __init__(self) -> None:
        self._queue: deque[Entry] = deque()
        self._lock = threading.Lock()
        self._flushing = threading.Lock()
        self._wake = threading.Event()
        self._pid: int | None = None
        self.dropped = 0

    def put(self, entry: Entry) -> None:
        with self._lock:
            if self._pid != os.getpid():
                self._start()
            if len(self._queue) >= self.MAX:
                self._queue.popleft()
                self._drop(1, "queue_full")
            self._queue.append(entry)
            full = len(self._queue) >= self.BATCH
        if full:
            self._wake.set()

    def pending(self) -> int:
        with self._lock:
            return len(self._queue)

    def _drop(self, n: int, reason: str) -> None:
        self.dropped += n
        logger.error("mcp_call_log_dropped", count=n, total=self.dropped, reason=reason)

    def _start(self) -> None:

        if self._pid is None:
            atexit.register(self.flush)
        else:
            self._queue.clear()
        self._pid = os.getpid()
        threading.Thread(target=self._run, name="mcp-call-log", daemon=True).start()

    def _run(self) -> None:
        while True:
            self._wake.wait(self.INTERVAL)
            self._wake.clear()
            self.flush()

    def flush(self) -> None:

        with self._flushing:
            while True:
                with self._lock:
                    batch = [
                        self._queue.popleft() for _ in range(min(self.BATCH, len(self._queue)))
                    ]
                if not batch:
                    return
                try:
                    _write(batch)
                except Exception as exc:  # noqa: BLE001
                    self._drop(len(batch), f"write_failed: {str(exc)[:200]}")
                    return


WRITER = Writer()


def record(
    session: Session, call: Call, outcome: Outcome, duration_ms: int, result: Any = None
) -> None:

    try:
        url = session.get_bind().engine.url.render_as_string(hide_password=False)
        arguments, args_cut = clip(call.arguments)
        kept, result_cut = clip(result_of(result))
        WRITER.put(
            Entry(
                url=url,
                request_id=_request_id(),
                call=call,
                outcome=outcome,
                duration_ms=duration_ms,
                arguments=arguments,
                arguments_cut=args_cut,
                result=kept,
                result_cut=result_cut,
            )
        )
    except Exception as exc:  # noqa: BLE001
        logger.error("mcp_call_log_failed", error=str(exc))
