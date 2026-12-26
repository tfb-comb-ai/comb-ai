from __future__ import annotations

from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from apps.api import errors
from apps.api.middleware import RequestContextMiddleware


def test_the_unhandled_error_log_carries_the_request_id_shown_to_the_user(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    logged: list[dict[str, Any]] = []

    class _Logger:
        def exception(self, event: str, **fields: Any) -> None:
            logged.append({"event": event, **fields})

        def info(self, *args: Any, **kwargs: Any) -> None:
            pass

    monkeypatch.setattr(errors, "logger", _Logger())
    app = FastAPI()
    app.add_middleware(RequestContextMiddleware)
    errors.register_error_handlers(app)

    @app.get("/boom")
    def boom() -> None:
        raise RuntimeError("kaboom")

    response = TestClient(app, raise_server_exceptions=False).get("/boom")
    assert response.status_code == 500
    request_id = response.json()["error"]["request_id"]
    assert request_id
    assert logged and logged[0]["event"] == "unhandled_error"
    assert logged[0]["request_id"] == request_id
