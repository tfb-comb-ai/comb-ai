from __future__ import annotations

import importlib

from fastapi.testclient import TestClient

from apps.api.deps import get_principal, get_session
from apps.api.main import create_app
from core import edition
from modules.governance.tokens import Principal

VIEWER = Principal(actor_type="user", actor_id="viewer", role="viewer", display_name="查看者")
ENTERPRISE_BUILD = hasattr(importlib.import_module("ee"), "register")


def test_status_without_provider_is_community(monkeypatch) -> None:  # noqa: ANN001
    monkeypatch.setattr(edition, "_provider", None)
    s = edition.status(None)  # type: ignore[arg-type]
    assert s.edition == "community"
    assert s.state == "community"


def test_get_license_reports_build_edition(monkeypatch) -> None:  # noqa: ANN001

    if ENTERPRISE_BUILD:
        from contracts.license import LicenseStatus

        app = create_app()
        monkeypatch.setattr(
            edition, "_provider", lambda _s: LicenseStatus(edition="enterprise", state="missing")
        )
    else:
        app = create_app()

    def no_db():  # noqa: ANN202
        yield None

    app.dependency_overrides[get_session] = no_db
    app.dependency_overrides[get_principal] = lambda: VIEWER
    r = TestClient(app).get("/api/v1/license")
    assert r.status_code == 200
    assert r.json()["edition"] == ("enterprise" if ENTERPRISE_BUILD else "community")


def test_enterprise_build_registers_a_provider() -> None:
    create_app()
    assert (edition._provider is not None) == ENTERPRISE_BUILD
