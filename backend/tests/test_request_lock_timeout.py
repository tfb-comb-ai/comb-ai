from __future__ import annotations

import time
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select, text
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import sessionmaker
from starlette.requests import Request

from apps.api.deps import get_principal, get_session
from apps.api.routers import mcp
from db import session as db_session
from db.space_models import Space
from modules.governance.tokens import DEV_PRINCIPAL

pytestmark = pytest.mark.integration

BUSY = "正在被别的操作占用，请稍后再试"


@pytest.fixture
def space() -> Iterator[str]:
    space_id = f"lock_{uuid.uuid4().hex[:12]}"
    with db_session.session_scope() as session:
        session.add(
            Space(
                id=space_id,
                tenant_id=DEV_PRINCIPAL.tenant_id,
                name=space_id,
                code="l" + uuid.uuid4().hex[:10],
                kind="team",
                owner_id=DEV_PRINCIPAL.actor_id,
            )
        )
    yield space_id
    with db_session.session_scope() as session:
        session.execute(text("DELETE FROM workspace WHERE id = :i"), {"i": space_id})


@contextmanager
def _held(space: str) -> Iterator[None]:

    with db_session.get_engine().connect() as other:
        other.execute(text("SET LOCAL idle_in_transaction_session_timeout = '5s'"))
        other.execute(text("SELECT 1 FROM workspace WHERE id = :i FOR UPDATE"), {"i": space})
        yield
        other.invalidate()


@pytest.fixture
def locked(space: str) -> Iterator[str]:
    with _held(space):
        yield space


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch) -> TestClient:
    from apps.api.main import create_app

    monkeypatch.setattr(db_session, "REQUEST_LOCK_TIMEOUT", "300ms")
    app = create_app()
    app.dependency_overrides[get_principal] = lambda: DEV_PRINCIPAL
    return TestClient(app, raise_server_exceptions=False)


def _request_session() -> Any:
    scope = {"type": "http", "method": "GET", "path": "/api/v1/x", "headers": []}
    return get_session(Request({**scope, "query_string": b""}))


def _timeout(session: Any) -> str:
    return session.execute(text("SHOW lock_timeout")).scalar_one()


def test_waiting_for_a_lock_ends_with_a_readable_answer(client: TestClient, locked: str) -> None:
    started = time.monotonic()
    response = client.patch(
        f"/api/v1/spaces/{locked}", json={"name": "新名字", "expected_revision": 1}
    )

    assert time.monotonic() - started < 4
    assert response.status_code == 423, response.text
    error = response.json()["error"]
    assert (error["code"], error["message"]) == ("RESOURCE_BUSY", BUSY)
    assert error["message_key"] == "errors.resourceBusy"
    assert error["request_id"] == response.headers["X-Request-Id"]


def test_the_same_request_works_once_the_lock_is_gone(client: TestClient, space: str) -> None:
    def rename() -> Any:
        body = {"name": "改好了", "expected_revision": 1}
        return client.patch(f"/api/v1/spaces/{space}", json=body)

    with _held(space):
        assert rename().status_code == 423
    response = rename()
    assert response.status_code == 200, response.text
    assert response.json()["name"] == "改好了"


def test_an_mcp_tool_says_so_in_its_result(
    client: TestClient, locked: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    def waits(_request: Any, session: Any, _service: Any, **_: Any) -> Any:
        session.scalar(select(Space).where(Space.id == locked).with_for_update())

    monkeypatch.setattr(mcp, "dispatch", waits)
    body = {
        "jsonrpc": "2.0",
        "id": 1,
        "method": "tools/call",
        "params": {"name": "cube_list_models", "arguments": {}},
    }
    response = client.post("/api/v1/mcp", json=body)
    assert response.status_code == 200, response.text
    result = response.json()["result"]
    assert result["isError"] is True
    assert result["content"][0]["text"] == BUSY


def test_every_transaction_of_a_request_is_limited() -> None:

    dependency = _request_session()
    session = next(dependency)
    assert _timeout(session) == "30s"
    session.commit()
    assert _timeout(session) == "30s"
    dependency.close()


def test_a_shorter_limit_survives_a_savepoint() -> None:
    dependency = _request_session()
    session = next(dependency)
    session.execute(text("SET LOCAL lock_timeout = '5s'"))
    with session.begin_nested():
        assert _timeout(session) == "5s"
    assert _timeout(session) == "5s"
    dependency.close()


def test_the_scheduler_and_scripts_still_wait_as_long_as_they_need(
    monkeypatch: pytest.MonkeyPatch,
) -> None:

    url = db_session.get_engine().url.render_as_string(hide_password=False)
    one = create_engine(url, pool_size=1, max_overflow=0)
    monkeypatch.setattr(db_session, "_SessionFactory", sessionmaker(one))
    try:
        dependency = _request_session()
        assert _timeout(next(dependency)) == "30s"
        dependency.close()
        with db_session.session_scope() as own:
            assert _timeout(own) == "0"
    finally:
        one.dispose()


def test_other_database_errors_are_still_internal_errors(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    from modules.governance import spaces

    def broken(*_: Any) -> Any:
        raise OperationalError("SELECT 1", {}, Exception("connection reset"))

    monkeypatch.setattr(spaces, "patch_space", broken)
    response = client.patch("/api/v1/spaces/x", json={"name": "x", "expected_revision": 1})
    assert response.status_code == 500
    assert response.json()["error"]["code"] == "INTERNAL"
    assert "connection reset" not in response.text
