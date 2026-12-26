from __future__ import annotations

from collections.abc import AsyncIterator, Callable, Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi import BackgroundTasks, Depends, FastAPI
from fastapi.dependencies.models import Dependant
from fastapi.responses import StreamingResponse
from fastapi.routing import iter_route_contexts
from fastapi.testclient import TestClient
from sqlalchemy import Engine, create_engine, event, text
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import QueuePool

from apps.api import deps
from apps.api.errors import register_error_handlers
from apps.api.middleware import RequestContextMiddleware
from db import session as db_session
from modules.governance import cube_context
from modules.governance.tokens import DEV_PRINCIPAL


@pytest.fixture
def engine(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[Engine]:
    engine = create_engine(
        f"sqlite:///{tmp_path / 'order.db'}",
        poolclass=QueuePool,
        connect_args={"check_same_thread": False},
    )
    with engine.begin() as conn:
        conn.execute(text("CREATE TABLE item (name TEXT)"))
    monkeypatch.setattr(db_session, "_SessionFactory", sessionmaker(engine))

    monkeypatch.setattr(cube_context, "bind", lambda session, principal: None)
    yield engine
    engine.dispose()


def _names(engine: Engine) -> list[str]:

    with engine.connect() as conn:
        return list(conn.execute(text("SELECT name FROM item")).scalars())


def _add(session: Session, name: str) -> None:
    session.execute(text("INSERT INTO item VALUES (:n)"), {"n": name})


class _AtResponseStart:
    def __init__(self, app: Any, probe: Callable[[], Any], seen: list[Any]) -> None:
        self.app, self.probe, self.seen = app, probe, seen

    async def __call__(self, scope: Any, receive: Any, send: Any) -> None:
        async def watched(message: Any) -> None:
            if message["type"] == "http.response.start":
                self.seen.append(self.probe())
            await send(message)

        await self.app(scope, receive, watched)


def _app() -> FastAPI:
    app = FastAPI()
    app.add_middleware(RequestContextMiddleware)
    register_error_handlers(app)
    app.dependency_overrides[deps.get_principal] = lambda: DEV_PRINCIPAL
    return app


def test_a_failed_commit_is_an_error_not_a_success(engine: Engine) -> None:
    app = _app()

    @app.post("/items", status_code=201)
    def create(session: deps.SessionDep) -> dict[str, str]:
        _add(session, "lost")

        def refuse(_session: Session) -> None:
            raise RuntimeError("commit refused")

        event.listen(session, "before_commit", refuse)
        return {"name": "lost"}

    response = TestClient(app, raise_server_exceptions=False).post("/items")

    assert response.status_code == 500
    error = response.json()["error"]
    assert error["code"] == "INTERNAL"
    assert error["request_id"] == response.headers["X-Request-Id"]
    assert "commit refused" not in response.text
    assert _names(engine) == []


@pytest.mark.parametrize("dependency", [deps.SessionDep, deps.TenantSessionDep])
def test_the_row_is_readable_as_soon_as_the_response_starts(
    engine: Engine, dependency: Any
) -> None:
    app = _app()

    def create(session: Any) -> dict[str, str]:
        _add(session, "fresh")
        return {"name": "fresh"}

    create.__annotations__["session"] = dependency
    app.post("/items")(create)

    seen: list[Any] = []
    client = TestClient(_AtResponseStart(app, lambda: _names(engine), seen))
    assert client.post("/items").status_code == 200
    assert seen == [["fresh"]]


def test_a_stream_starts_after_the_commit_and_holds_no_connection(engine: Engine) -> None:

    app = _app()
    during: list[Any] = []

    @app.post("/stream")
    async def stream(session: deps.TenantSessionDep) -> StreamingResponse:
        _add(session, "streamed")

        async def body() -> AsyncIterator[str]:
            during.append(engine.pool.checkedout())  # type: ignore[attr-defined]
            yield ",".join(_names(engine))

        return StreamingResponse(body())

    response = TestClient(app).post("/stream")
    assert response.text == "streamed"
    assert during == [0]


def test_a_background_task_sees_the_committed_row(engine: Engine) -> None:
    app = _app()
    seen: list[Any] = []

    @app.post("/items")
    def create(session: deps.SessionDep, tasks: BackgroundTasks) -> dict[str, str]:
        _add(session, "queued")
        tasks.add_task(lambda: seen.append(_names(engine)))
        return {}

    assert TestClient(app).post("/items").status_code == 200
    assert seen == [["queued"]]


def test_every_route_takes_the_one_session_that_commits_before_the_response() -> None:

    from apps.api.main import create_app

    found: set[str] = set()
    wrong: set[str] = set()

    def walk(path: str, dependant: Dependant) -> None:
        for child in dependant.dependencies:
            if child.call is deps.get_session:
                found.add(path)

            if child.scope != "function" and _is_generator(child.call):
                wrong.add(f"{path} → {getattr(child.call, '__name__', child.call)}")
            walk(path, child)

    for route in iter_route_contexts(create_app().routes):
        dependant = getattr(route, "dependant", None)
        if dependant is not None:
            walk(str(getattr(route, "path", "")), dependant)

    assert len(found) > 100, "没遍历到路由，这条用例等于没跑"
    assert not wrong, sorted(wrong)


def _is_generator(call: Any) -> bool:
    import inspect

    return inspect.isgeneratorfunction(call) or inspect.isasyncgenfunction(call)


def test_the_guard_recognises_a_bare_session_dependency() -> None:

    app = FastAPI()

    @app.get("/bare")
    def bare(session: Session = Depends(deps.get_session)) -> None: ...  # noqa: B008

    (route,) = [r for r in iter_route_contexts(app.routes) if r.path == "/bare"]
    (child,) = route.dependant.dependencies
    assert child.scope is None and _is_generator(child.call)
