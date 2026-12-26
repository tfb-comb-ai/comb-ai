from __future__ import annotations

import asyncio
import json
import uuid
from collections.abc import AsyncIterator, Awaitable, Callable, Iterator
from contextlib import asynccontextmanager
from typing import Any

import httpx
import pytest
from fastapi import FastAPI
from sqlalchemy import text
from starlette.concurrency import run_in_threadpool

from apps.api.routers import flows
from db.models import AppUser, Workflow, WorkflowNodeRun, WorkflowRun
from db.session import get_engine, session_scope
from modules.governance.tokens import issue_token

pytestmark = pytest.mark.integration


class Viewer:
    def __init__(self, app: FastAPI, run_id: str, token: str) -> None:
        self._gone = asyncio.Event()
        self._asked = False
        self._news = asyncio.Event()
        self.status = 0
        self.events: list[dict[str, Any]] = []
        path = f"/api/v1/flows/runs/{run_id}/stream"
        scope = {
            "type": "http",
            "asgi": {"version": "3.0", "spec_version": "2.3"},
            "http_version": "1.1",
            "method": "GET",
            "scheme": "http",
            "path": path,
            "raw_path": path.encode(),
            "query_string": b"",
            "root_path": "",
            "headers": [(b"host", b"test"), (b"authorization", f"Bearer {token}".encode())],
            "client": ("127.0.0.1", 1),
            "server": ("test", 80),
        }
        self.task = asyncio.create_task(app(scope, self._receive, self._send))

    async def _receive(self) -> dict[str, Any]:
        if not self._asked:
            self._asked = True
            return {"type": "http.request", "body": b"", "more_body": False}
        await self._gone.wait()
        return {"type": "http.disconnect"}

    async def _send(self, message: Any) -> None:
        if message["type"] == "http.response.start":
            self.status = message["status"]
        elif self.status == 200:
            self.events += [json.loads(x) for x in message.get("body", b"").splitlines() if x]
        self._news.set()

    async def first_event(self) -> None:
        while not self.events:
            self._news.clear()
            await self._news.wait()

    def leave(self) -> None:
        self._gone.set()


@pytest.fixture
def run() -> Iterator[dict[str, str]]:

    tag = uuid.uuid4().hex[:12]
    ids = {"workflow": f"wf_{tag}", "run": str(uuid.uuid4()), "user": f"u_{tag}"}
    with session_scope() as session:
        session.add(Workflow(id=ids["workflow"], name=ids["workflow"]))
        session.add(AppUser(id=ids["user"], code=ids["user"], role="admin", auth_version=1))
        session.flush()
        session.add(WorkflowRun(id=ids["run"], workflow_id=ids["workflow"], status="running"))
        session.flush()
        session.add(WorkflowNodeRun(run_id=ids["run"], node_id="a", label="取数", status="running"))
    yield ids
    with session_scope() as session:
        session.execute(text("DELETE FROM workflow WHERE id = :i"), {"i": ids["workflow"]})
        session.execute(text("DELETE FROM workflow_run WHERE id = :i"), {"i": ids["run"]})
        session.execute(text("DELETE FROM app_user WHERE id = :i"), {"i": ids["user"]})


def _sql(statement: str, **params: str) -> None:
    with session_scope() as session:
        session.execute(text(statement), params)


def _finish(run_id: str) -> None:
    _sql("UPDATE workflow_node_run SET status = 'success' WHERE run_id = :i", i=run_id)
    _sql("UPDATE workflow_run SET status = 'success' WHERE id = :i", i=run_id)


def _watching(
    run: dict[str, str], count: int, then: Callable[[FastAPI, list[Viewer], str], Awaitable[None]]
) -> None:
    from apps.api.main import create_app

    app = create_app()
    token = issue_token(actor_type="user", actor_id=run["user"], role="admin", auth_version=1)

    @asynccontextmanager
    async def opened() -> AsyncIterator[list[Viewer]]:
        viewers = [Viewer(app, run["run"], token) for _ in range(count)]
        try:
            await asyncio.wait_for(asyncio.gather(*(v.first_event() for v in viewers)), 20)
            yield viewers
        finally:
            for viewer in viewers:
                viewer.leave()
            await asyncio.wait([v.task for v in viewers], timeout=10)

    async def main() -> None:
        async with opened() as viewers:
            assert all(v.events[0]["type"] == "node_started" for v in viewers)
            await then(app, viewers, token)

    asyncio.run(main())


def _pool_limit() -> int:
    pool: Any = get_engine().pool
    return pool.size() + pool._max_overflow


async def _get(app: FastAPI, path: str, token: str) -> httpx.Response:
    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        return await asyncio.wait_for(
            client.get(path, headers={"Authorization": f"Bearer {token}"}), 10
        )


def test_other_pages_answer_while_more_people_watch_than_there_are_connections(
    run: dict[str, str],
) -> None:
    async def then(app: FastAPI, viewers: list[Viewer], token: str) -> None:
        for _ in range(5):
            assert (await _get(app, "/api/v1/auth/me", token)).status_code == 200
            assert (await _get(app, f"/api/v1/flows/runs/{run['run']}", token)).status_code == 200
        assert not any(v.task.done() for v in viewers)

        await run_in_threadpool(_finish, run["run"])
        await asyncio.wait_for(asyncio.gather(*(v.task for v in viewers)), 20)
        for viewer in viewers:
            assert [e["type"] for e in viewer.events] == ["node_started", "node_finished", "done"]
            assert viewer.events[-1]["result"]["status"] == "success"

    _watching(run, _pool_limit() + 5, then)


def test_a_watcher_holds_no_connection_between_polls(
    run: dict[str, str], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(flows, "STREAM_POLL_SECONDS", 30.0)
    pool: Any = get_engine().pool
    before = pool.checkedout()

    async def then(_app: FastAPI, _viewers: list[Viewer], _token: str) -> None:
        assert pool.checkedout() == before

    _watching(run, 3, then)


def test_closing_the_page_stops_the_polling(
    run: dict[str, str], monkeypatch: pytest.MonkeyPatch
) -> None:
    polls: list[str] = []
    real = flows._poll_run

    def counted(run_id: str, seen: dict[str, str]) -> Any:
        polls.append(run_id)
        return real(run_id, seen)

    monkeypatch.setattr(flows, "_poll_run", counted)

    async def then(_app: FastAPI, viewers: list[Viewer], _token: str) -> None:
        viewers[0].leave()
        await asyncio.wait_for(viewers[0].task, 5)
        after = len(polls)
        await asyncio.sleep(flows.STREAM_POLL_SECONDS * 3)
        assert len(polls) == after

    _watching(run, 1, then)


def test_losing_access_blocks_new_watchers_and_leaves_the_open_one(run: dict[str, str]) -> None:

    async def then(app: FastAPI, viewers: list[Viewer], token: str) -> None:
        demote = "UPDATE app_user SET role = 'viewer' WHERE id = :i"
        await run_in_threadpool(_sql, demote, i=run["user"])
        path = f"/api/v1/flows/runs/{run['run']}/stream"
        assert (await _get(app, path, token)).status_code == 403

        await run_in_threadpool(_finish, run["run"])
        await asyncio.wait_for(viewers[0].task, 10)
        assert viewers[0].events[-1]["type"] == "done"

    _watching(run, 1, then)
