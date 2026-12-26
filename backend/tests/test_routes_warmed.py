from __future__ import annotations

import fastapi.routing
import pytest
from fastapi.testclient import TestClient


def test_first_request_does_not_build_routes(monkeypatch: pytest.MonkeyPatch) -> None:
    from apps.api.main import create_app

    populate = getattr(fastapi.routing, "_populate_api_route_state", None)
    assert populate is not None, "FastAPI 内部的 _populate_api_route_state 不在了"

    built: list[str] = []

    def spy(*args, **kwargs):
        built.append("x")
        return populate(*args, **kwargs)

    monkeypatch.setattr(fastapi.routing, "_populate_api_route_state", spy)
    app = create_app()
    with TestClient(app) as client:
        at_startup = len(built)
        assert at_startup > 0
        client.get("/api/v1/__no_such_route__")
        client.get("/api/v1/auth/me")
        assert len(built) == at_startup
