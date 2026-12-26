from __future__ import annotations

import asyncio

from apps.api.middleware import CUBE_BOUND, CUBE_BOUND_CONCURRENCY, CubeBoundLimit


def test_queries_queue_at_the_door_and_callbacks_go_straight_through() -> None:
    async def scenario() -> tuple[int, bool]:
        release = asyncio.Event()
        inside = peak = 0

        async def app(scope, receive, send) -> None:
            nonlocal inside, peak
            if scope["path"].startswith("/api/v1/internal/"):
                return
            inside += 1
            peak = max(peak, inside)
            await release.wait()
            inside -= 1

        limited = CubeBoundLimit(app)

        def call(path: str):
            return limited({"type": "http", "path": path}, None, None)

        queries = [asyncio.create_task(call("/api/v1/query")) for _ in range(40)]
        await asyncio.sleep(0.05)
        callback_done = False
        try:
            await asyncio.wait_for(call("/api/v1/internal/cube/row-filter"), timeout=1)
            callback_done = True
        finally:
            release.set()
            await asyncio.gather(*queries)
        return peak, callback_done

    peak, callback_done = asyncio.run(scenario())
    assert peak == CUBE_BOUND_CONCURRENCY, f"同时进门的取数 {peak} 条"
    assert callback_done, "取数占满时 Cube 回调被挡在门外"


def test_doubao_queries_wait_at_the_same_door() -> None:
    assert "/api/v1/doubao/mcp".startswith(CUBE_BOUND)
