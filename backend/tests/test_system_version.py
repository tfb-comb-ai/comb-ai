from __future__ import annotations

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from apps.api import deps
from apps.api.errors import register_error_handlers
from apps.api.routers import system_version
from core.settings import get_settings
from modules.governance.tokens import Principal


def _client(monkeypatch: pytest.MonkeyPatch, role: str) -> TestClient:
    built = get_settings().model_copy(
        update={
            "revision": "6255afc1d728dc2e7f023ead174e19e1b60ae08b",
            "release_version": "v1.2.0",
            "built_at": "2026-11-05T02:37:00Z",
        }
    )
    monkeypatch.setattr(system_version, "get_settings", lambda: built)
    app = FastAPI()
    register_error_handlers(app)
    app.include_router(system_version.router, prefix="/api/v1")
    app.dependency_overrides[deps.get_principal] = lambda: Principal(
        actor_type="user", actor_id="u-1", role=role, tenant_id="default"
    )
    return TestClient(app)


def test_admins_see_which_commit_is_running(monkeypatch: pytest.MonkeyPatch) -> None:
    response = _client(monkeypatch, "admin").get("/api/v1/system-version")
    assert response.status_code == 200, response.text
    assert response.json() == {
        "revision": "6255afc1d728dc2e7f023ead174e19e1b60ae08b",
        "version": "v1.2.0",
        "built_at": "2026-11-05T02:37:00Z",
    }


def test_members_do_not(monkeypatch: pytest.MonkeyPatch) -> None:
    assert _client(monkeypatch, "viewer").get("/api/v1/system-version").status_code == 403


def test_the_image_bakes_the_version_in_after_the_dependency_layer() -> None:

    from pathlib import Path

    dockerfile = (Path(__file__).resolve().parents[1] / "Dockerfile").read_text()
    deps_layer = dockerfile.index("pip install --no-cache-dir -r /tmp/requirements.txt")
    for name in ("SHUZI_REVISION", "SHUZI_VERSION", "SHUZI_BUILT_AT"):
        assert dockerfile.index(f"ARG {name}=") > deps_layer
