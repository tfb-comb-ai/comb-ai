from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from starlette.middleware.cors import CORSMiddleware
from starlette.middleware.sessions import SessionMiddleware


def _app(monkeypatch, **overrides):
    from apps.api.main import create_app
    from core.settings import get_settings

    for name, value in overrides.items():
        monkeypatch.setattr(get_settings(), name, value)
    return create_app()


@pytest.mark.parametrize("dev", [False, True])
def test_docs_and_cors_only_with_dev_endpoints(monkeypatch, dev: bool) -> None:
    app = _app(monkeypatch, dev_endpoints=dev)
    client = TestClient(app)
    want = 200 if dev else 404
    assert client.get("/api/openapi.json").status_code == want
    assert client.get("/api/docs").status_code == want
    assert any(m.cls is CORSMiddleware for m in app.user_middleware) is dev

    assert app.openapi()["paths"]


@pytest.mark.parametrize(("base", "secure"), [("https://bi.example.com", True), ("", False)])
def test_session_cookie_is_short_and_secure_behind_https(monkeypatch, base, secure) -> None:
    app = _app(monkeypatch, console_base_url=base)
    (session,) = [m for m in app.user_middleware if m.cls is SessionMiddleware]
    assert session.kwargs["https_only"] is secure
    assert session.kwargs["max_age"] <= 30 * 60


def test_session_cookie_key_is_not_the_jwt_key(monkeypatch) -> None:

    from core.settings import get_settings

    app = _app(monkeypatch)
    (session,) = [m for m in app.user_middleware if m.cls is SessionMiddleware]
    key = session.kwargs["secret_key"]
    assert key not in get_settings().signing_keys

    (again,) = [m for m in _app(monkeypatch).user_middleware if m.cls is SessionMiddleware]
    assert again.kwargs["secret_key"] == key
