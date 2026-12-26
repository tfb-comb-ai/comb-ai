from __future__ import annotations

import asyncio
import threading
from collections.abc import Awaitable, Callable, Sequence

import httpx
from sqlalchemy import text
from sqlalchemy.orm import sessionmaker


def concurrently(
    app: object,
    sends: Sequence[Callable[[httpx.AsyncClient], Awaitable[httpx.Response]]],
    factory: sessionmaker,
    *,
    base_url: str = "http://test",
) -> list[int]:

    done = threading.Event()

    def unblock() -> None:
        wait = 15.0
        while not done.wait(wait):
            wait = 1.0
            with factory.begin() as s:
                s.execute(
                    text(
                        "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE"
                        " datname = current_database() AND cardinality(pg_blocking_pids(pid)) > 0"
                    )
                )

    async def run() -> list[int]:
        transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)  # type: ignore[arg-type]
        async with httpx.AsyncClient(transport=transport, base_url=base_url, timeout=None) as c:
            return sorted(r.status_code for r in await asyncio.gather(*(s(c) for s in sends)))

    threading.Thread(target=unblock, daemon=True).start()
    try:
        return asyncio.run(run())
    finally:
        done.set()
