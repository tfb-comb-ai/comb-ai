from __future__ import annotations

import httpx
import pytest
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient

from shuzi_assistant.app import create_app
from shuzi_assistant.auth import Principal, current_principal
from shuzi_assistant.platform import PlatformClient

WHO = {
    "tenant_id": "default",
    "actor_type": "user",
    "actor_id": "u1",
    "role": "viewer",
    "display_name": "张三",
}


class Platform:
    def __init__(self) -> None:
        self.tokens: dict[str, dict] = {"tok-ok": WHO}
        self.calls = 0
        self.environments: list[str | None] = []
        self.authorizations: list[str | None] = []
        self.status_override: int | None = None
        self.down = False

    def handler(self, request: httpx.Request) -> httpx.Response:
        if self.down:
            raise httpx.ConnectError("连不上")
        self.calls += 1
        self.environments.append(request.headers.get("x-shuzi-environment"))
        self.authorizations.append(request.headers.get("authorization"))
        assert request.url.path == "/api/v1/auth/me"
        if self.status_override:
            return httpx.Response(self.status_override, json={"error": {"code": "X"}})
        token = request.headers.get("authorization", "").removeprefix("Bearer ")
        who = self.tokens.get(token)
        if who is None:
            return httpx.Response(401, json={"error": {"code": "UNAUTHENTICATED"}})
        return httpx.Response(200, json=who)


class Clock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


@pytest.fixture
def platform() -> Platform:
    return Platform()


@pytest.fixture
def clock() -> Clock:
    return Clock()


@pytest.fixture
def client(platform: Platform, clock: Clock) -> TestClient:
    transport = httpx.MockTransport(platform.handler)
    app = create_app(platform=PlatformClient("http://platform", transport=transport, clock=clock))

    @app.get("/whoami")
    async def whoami(principal: Principal = Depends(current_principal)) -> dict:
        return {
            "tenant_id": principal.tenant_id,
            "actor_id": principal.actor_id,
            "role": principal.role,
            "display_name": principal.display_name,
            "token": principal.token,
            "is_admin": principal.is_admin,
        }

    return TestClient(app)


def _auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def test_valid_token_yields_principal(client):
    body = client.get("/whoami", headers=_auth("tok-ok")).json()
    assert body == {
        "tenant_id": "default",
        "actor_id": "u1",
        "role": "viewer",
        "display_name": "张三",
        "token": "tok-ok",
        "is_admin": False,
    }


def test_missing_or_invalid_token_is_401_envelope(client):
    for headers in ({}, _auth("nope"), {"Authorization": "Basic abc"}):
        response = client.get("/whoami", headers=headers)
        assert response.status_code == 401
        error = response.json()["error"]
        assert error["code"] == "UNAUTHENTICATED"
        assert error["request_id"]


def test_missing_token_keeps_its_message_when_the_platform_requires_login(client):
    response = client.get("/whoami")
    assert response.status_code == 401
    assert response.json()["error"]["message"] == "缺少 Bearer 令牌"


def test_no_token_is_the_platforms_call_in_dev_mode(client, platform):

    platform.tokens[""] = {**WHO, "actor_id": "dev", "role": "admin", "display_name": "开发模式"}
    body = client.get("/whoami").json()
    assert body["actor_id"] == "dev" and body["token"] == ""
    assert platform.authorizations == [None]
    dev = Principal(tenant_id="default", actor_id="dev", role="admin", display_name="", token="")
    assert "Authorization" not in dev.platform_headers


def test_request_id_header_is_echoed_in_envelope(client):
    response = client.get("/whoami", headers={"X-Request-Id": "rid-1"})
    assert response.json()["error"]["request_id"] == "rid-1"


def test_identity_is_cached_within_ttl_then_rechecked(client, platform, clock):
    client.get("/whoami", headers=_auth("tok-ok"))
    clock.now += 1
    client.get("/whoami", headers=_auth("tok-ok"))
    assert platform.calls == 1
    del platform.tokens["tok-ok"]
    clock.now += 6
    response = client.get("/whoami", headers=_auth("tok-ok"))
    assert platform.calls == 2
    assert response.status_code == 401


def test_viewing_environment_is_forwarded_and_identity_cache_is_scoped(client, platform):
    auth = _auth("tok-ok")
    assert client.get("/whoami", headers=auth).status_code == 200
    for environment in ("test-one", "test-two", "test-one"):
        response = client.get("/whoami", headers={**auth, "X-Shuzi-Environment": environment})
        assert response.status_code == 200
    assert platform.environments == [None, "test-one", "test-two"]


@pytest.mark.parametrize("status,code", [(403, "FORBIDDEN"), (404, "NOT_FOUND")])
def test_invalid_environment_cannot_reuse_production_identity_or_expire_login(
    client, platform, status, code
):
    auth = _auth("tok-ok")
    assert client.get("/whoami", headers=auth).status_code == 200
    platform.status_override = status
    response = client.get("/whoami", headers={**auth, "X-Shuzi-Environment": "not-accessible"})
    assert response.status_code == status
    assert response.json()["error"]["code"] == code
    assert platform.environments == [None, "not-accessible"]


def test_platform_down_or_5xx_is_502(client, platform):
    platform.down = True
    response = client.get("/whoami", headers=_auth("tok-ok"))
    assert response.status_code == 502
    assert response.json()["error"]["code"] == "PLATFORM_UNAVAILABLE"
    platform.down = False
    platform.status_override = 503
    response = client.get("/whoami", headers=_auth("tok-ok"))
    assert response.status_code == 502


def test_validation_errors_use_the_same_envelope():
    app = FastAPI()
    from shuzi_assistant.errors import register_error_handlers

    register_error_handlers(app)

    @app.get("/n")
    def n(count: int) -> int:
        return count

    response = TestClient(app).get("/n", params={"count": "x"})
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "INVALID_REQUEST"


def test_pending_legal_reconsent_is_refused_until_agreed(client, platform):

    platform.tokens["tok-ok"] = {**WHO, "legal_reconsent": True}
    response = client.get("/whoami", headers=_auth("tok-ok"))
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "LEGAL_RECONSENT_REQUIRED"
    platform.tokens["tok-ok"] = {**WHO, "legal_reconsent": False}
    assert client.get("/whoami", headers=_auth("tok-ok")).status_code == 200
