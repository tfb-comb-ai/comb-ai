from __future__ import annotations

import threading
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor, wait
from datetime import datetime, timezone
from typing import Any

import httpx
from fastapi import APIRouter
from fastapi.responses import JSONResponse
from sqlalchemy import create_engine, func, select, text
from sqlalchemy.engine import make_url
from sqlalchemy.pool import NullPool

from core.logging import get_logger
from core.settings import get_settings
from db.alert_models import ServiceHeartbeat
from db.session import get_engine, get_session_factory
from modules.cube_gateway import cluster
from modules.cube_gateway.client import CubeClient
from modules.tasks.alerting import HEARTBEAT_STALE

logger = get_logger(__name__)
router = APIRouter(tags=["ops"])

CHECK_TIMEOUT = 2.0
DEADLINE = 4.5
CACHE_SECONDS = 10.0
CRITICAL = ("database", "cube", "query_db", "data")

Check = Callable[[], dict[str, Any] | None]


_lock = threading.Lock()
_cached: tuple[float, int, dict[str, Any]] | None = None
_query_engine: Any = None


class DownError(Exception): ...


def _database() -> None:
    with get_engine().connect() as conn:
        conn.execute(text("SET LOCAL statement_timeout = 2000"))
        conn.execute(text("SELECT 1"))


def _same_server(a: str, b: str) -> bool:
    x, y = make_url(a), make_url(b)
    return (x.host, x.port, x.database) == (y.host, y.port, y.database)


def _query_db() -> None:
    global _query_engine
    if _query_engine is None:
        _query_engine = create_engine(
            get_settings().cube_snapshot_database_url,
            poolclass=NullPool,
            connect_args={"connect_timeout": int(CHECK_TIMEOUT)},
        )
    with _query_engine.connect() as conn:
        conn.execute(text("SET LOCAL statement_timeout = 2000"))
        conn.execute(text("SELECT 1"))


def _cube() -> dict[str, Any]:

    with get_session_factory()() as session:
        online = cluster.query_urls(session, [])
    if online:
        return {"online": len(online)}
    settings = get_settings()
    urls = settings.cube_urls
    with CubeClient(urls, settings.cube_api_secret, timeout=CHECK_TIMEOUT) as client:
        ready = sum(1 for url in urls if client.ready(url))
    if not ready:
        raise DownError("没有在线的 Cube 实例，CUBE_URLS 也都不就绪")
    return {"online": ready}


def _data() -> None:
    root = get_settings().data_root
    if not root.is_dir():
        raise DownError(f"数据目录不存在：{root}")
    next(root.iterdir(), None)


def _scheduler() -> dict[str, Any]:

    with get_engine().connect() as conn:
        conn.execute(text("SET LOCAL statement_timeout = 2000"))
        age = conn.execute(
            select(func.extract("epoch", func.now() - ServiceHeartbeat.beat_at)).where(
                ServiceHeartbeat.service == "scheduler"
            )
        ).scalar()
    if age is None:
        raise DownError("调度器从没写过心跳")
    seconds = int(age)
    if seconds > HEARTBEAT_STALE.total_seconds():
        raise DownError(f"调度器心跳已 {seconds} 秒没更新", {"last_beat_seconds": seconds})
    return {"last_beat_seconds": seconds}


def _assistant() -> None:
    url = get_settings().assistant_url.rstrip("/")
    response = httpx.get(f"{url}/healthz", timeout=CHECK_TIMEOUT, follow_redirects=False)
    if response.status_code != 200:
        raise DownError(f"助手 /healthz 返回 {response.status_code}")


def _checks() -> dict[str, Check | str]:

    settings = get_settings()
    checks: dict[str, Check | str] = {"database": _database, "cube": _cube}
    if settings.cube_snapshot_database_url:
        same = _same_server(settings.cube_snapshot_database_url, settings.database_url)
        checks["query_db"] = "database" if same else _query_db
    checks["data"] = _data
    checks["scheduler"] = _scheduler
    if settings.assistant_url:
        checks["assistant"] = _assistant
    return checks


def _run(name: str, check: Check) -> dict[str, Any]:
    started = time.monotonic()
    extra: dict[str, Any] = {}
    try:
        extra = check() or {}
        status = "up"
    except Exception as exc:  # noqa: BLE001
        status = "down"
        if isinstance(exc, DownError) and len(exc.args) > 1:
            extra = exc.args[1]
        logger.warning("health_check_failed", component=name, error=repr(exc)[:500])
    return {"status": status, "ms": int((time.monotonic() - started) * 1000), **extra}


def collect() -> tuple[int, dict[str, Any]]:
    checks = _checks()
    runnable = {k: v for k, v in checks.items() if not isinstance(v, str)}
    pool = ThreadPoolExecutor(max_workers=len(runnable), thread_name_prefix="health")
    futures = {name: pool.submit(_run, name, check) for name, check in runnable.items()}
    wait(futures.values(), timeout=DEADLINE)

    pool.shutdown(wait=False, cancel_futures=True)
    components: dict[str, Any] = {}
    for name, alias in checks.items():
        future = futures[alias if isinstance(alias, str) else name]
        if future.done():
            components[name] = future.result()
        else:
            logger.warning("health_check_failed", component=name, error="timeout")
            components[name] = {"status": "down", "ms": int(DEADLINE * 1000)}
    critical_down = any(components[k]["status"] == "down" for k in CRITICAL if k in components)
    any_down = any(c["status"] == "down" for c in components.values())
    status = "down" if critical_down else "degraded" if any_down else "up"
    body = {
        "status": status,
        "checked_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "components": components,
    }
    return (503 if critical_down else 200), body


def clear_cache() -> None:
    global _cached
    _cached = None


@router.get("/health", summary="探活（给外部监控，不用登录）")
def health() -> JSONResponse:
    global _cached
    with _lock:
        if _cached is None or time.monotonic() - _cached[0] >= CACHE_SECONDS:
            code, body = collect()
            _cached = (time.monotonic(), code, body)
        _, code, body = _cached
    return JSONResponse(body, status_code=code, headers={"Cache-Control": "no-store"})
