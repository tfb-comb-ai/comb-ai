from __future__ import annotations

from typing import Any

import pytest
from fastapi import FastAPI, Response
from fastapi.testclient import TestClient

from apps.api import middleware


class _Recorder:
    def __init__(self) -> None:
        self.calls: list[tuple[str, dict[str, Any]]] = []

    def __getattr__(self, level: str) -> Any:
        def log(event: str, **fields: Any) -> None:
            assert event == "http_request"
            self.calls.append((level, fields))

        return log


@pytest.fixture
def setup(monkeypatch: pytest.MonkeyPatch) -> tuple[TestClient, _Recorder, dict[str, Any]]:
    recorder = _Recorder()
    monkeypatch.setattr(middleware, "logger", recorder)
    state: dict[str, Any] = {"status": 200}
    app = FastAPI()
    app.add_middleware(middleware.RequestContextMiddleware)

    @app.get("/health")
    def health() -> Response:
        return Response(status_code=state["status"])

    @app.get("/api/v1/internal/cube/runtime-config")
    def runtime_config() -> Response:
        return Response(status_code=state["status"])

    @app.post("/api/v1/internal/cube/runtime-status")
    def runtime_status() -> Response:
        return Response(status_code=204)

    @app.get("/api/v1/internal/cube/row-filter")
    def row_filter() -> Response:
        return Response(status_code=200)

    @app.get("/api/v1/query")
    def query() -> Response:
        return Response(status_code=200)

    return TestClient(app), recorder, state


def test_polling_success_is_debug(setup: tuple[TestClient, _Recorder, dict[str, Any]]) -> None:
    client, recorder, _ = setup
    client.get("/health")
    client.get("/api/v1/internal/cube/runtime-config")
    client.post("/api/v1/internal/cube/runtime-status")
    assert [level for level, _ in recorder.calls] == ["debug", "debug", "debug"]


def test_user_requests_and_per_query_callbacks_stay_info(
    setup: tuple[TestClient, _Recorder, dict[str, Any]],
) -> None:
    client, recorder, _ = setup
    client.get("/api/v1/query")

    client.get("/api/v1/internal/cube/row-filter")

    client.post("/health")
    assert [level for level, _ in recorder.calls] == ["info", "info", "info"]


def test_polling_failure_is_logged(setup: tuple[TestClient, _Recorder, dict[str, Any]]) -> None:
    client, recorder, state = setup
    state["status"] = 503
    client.get("/health")
    state["status"] = 401
    client.get("/api/v1/internal/cube/runtime-config")
    assert [(level, fields["status"]) for level, fields in recorder.calls] == [
        ("info", 503),
        ("info", 401),
    ]


def test_slow_polling_is_warning(
    setup: tuple[TestClient, _Recorder, dict[str, Any]], monkeypatch: pytest.MonkeyPatch
) -> None:
    client, recorder, _ = setup
    monkeypatch.setattr(middleware, "SLOW_MS", -1)
    client.get("/health")
    assert [level for level, _ in recorder.calls] == ["warning"]
