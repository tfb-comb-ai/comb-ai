from __future__ import annotations

import threading

import pytest
from sqlalchemy import text
from starlette.requests import Request

from apps.api.deps import get_session
from db.session import get_engine

pytestmark = pytest.mark.integration


def _request(path: str) -> Request:
    return Request(
        {"type": "http", "method": "GET", "path": path, "headers": [], "query_string": b""}
    )


def test_cube_callbacks_still_get_a_connection_when_queries_hold_the_pool() -> None:
    engine = get_engine()
    held = [engine.connect() for _ in range(engine.pool.size() + engine.pool._max_overflow)]  # type: ignore[attr-defined]
    try:
        answered: list[int] = []

        def callback() -> None:
            dependency = get_session(_request("/api/v1/internal/cube/row-filter"))
            session = next(dependency)
            answered.append(session.execute(text("SELECT 1")).scalar_one())
            dependency.close()

        worker = threading.Thread(target=callback, daemon=True)
        worker.start()
        worker.join(timeout=5)
        assert answered == [1], "取数请求占满连接池时，Cube 回调拿不到连接"
    finally:
        for connection in held:
            connection.close()
    worker.join(timeout=40)
