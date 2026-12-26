




from __future__ import annotations

import re
import sys

import httpx
import pytest
from fastapi.testclient import TestClient

from shuzi_assistant.app import create_app
from shuzi_assistant.platform import PlatformClient
from shuzi_assistant.routes import admin, database, error_logs


def endpoints(router) -> list[tuple[str, str]]:
    return [
        (method, re.sub(r"\{.*?\}", "x", route.path))
        for route in router.routes
        for method in sorted(route.methods)
    ]


@pytest.fixture
def client(monkeypatch) -> TestClient:
    monkeypatch.setitem(sys.modules, "shuzi_assistant.ee", None)
    nobody = httpx.MockTransport(lambda _request: httpx.Response(401, json={}))
    return TestClient(create_app(platform=PlatformClient("http://platform", transport=nobody)))


def test_community_app_has_only_the_error_log_and_database_admin_endpoints(client):
    kept = endpoints(error_logs.router) + endpoints(database.router)
    gone = endpoints(admin.router)
    assert len(kept) == 5 and len(gone) > 20

    got = {(m, p): client.request(m, p).status_code for m, p in kept + gone}
    assert got == {**dict.fromkeys(kept, 401), **dict.fromkeys(gone, 404)}
