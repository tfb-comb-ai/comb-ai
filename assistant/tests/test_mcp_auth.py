from __future__ import annotations

import httpx
import pytest
from fastapi.testclient import TestClient

from shuzi_assistant.app import create_app
from shuzi_assistant.config import Settings
from shuzi_assistant.platform import PlatformClient
from tests.support.stub_mcp import rpc_body, rpc_headers

BASE = "https://shuzi.example.com"
OFFICE = "/api/v1/assistant/office/mcp"
GENERIC = "/api/v1/assistant/mcp"
WHO = {"tenant_id": "default", "actor_type": "user", "actor_id": "u1", "role": "viewer",
       "display_name": "张三"}  # fmt: skip


class Platform:
    def __init__(self) -> None:

        self.tokens: dict[str, tuple[str | None, list[str] | None]] = {
            "pat": (None, None),
            "mcp-office": (BASE + OFFICE, ["mcp:propose"]),
            "mcp-generic": (BASE + GENERIC, ["mcp:propose"]),
            "mcp-read-only": (BASE + GENERIC, ["mcp:read"]),
            "pat-mcp-read": (BASE + GENERIC, ["mcp:read"]),
        }
        self.oauth = True
        self.audiences: list[str | None] = []
        self.lying = False

    def handler(self, request: httpx.Request) -> httpx.Response:
        if request.url.path.startswith("/.well-known/oauth-protected-resource"):
            return httpx.Response(200 if self.oauth else 404, json={})
        assert request.url.path == "/api/v1/auth/me"
        audience = request.url.params.get("audience")
        self.audiences.append(audience)
        token = request.headers.get("authorization", "").removeprefix("Bearer ")
        if token not in self.tokens:
            return httpx.Response(401, json={})
        aud, scopes = self.tokens[token]
        if aud is None:
            return httpx.Response(200, json={**WHO, "audience": None, "scopes": None})
        if audience != aud and not self.lying:
            return httpx.Response(401, json={})
        client = None if token.startswith("pat-") else "c1"
        return httpx.Response(200, json={**WHO, "audience": aud, "client_id": client,
                                         "scopes": scopes})  # fmt: skip


@pytest.fixture
def platform() -> Platform:
    return Platform()


def _client(platform: Platform, base: str = BASE) -> TestClient:
    app = create_app(
        platform=PlatformClient("http://platform", transport=httpx.MockTransport(platform.handler)),
        settings=Settings(console_base_url=base + "/console/"),
    )
    return TestClient(app)


def _list(client: TestClient, path: str, token: str | None) -> httpx.Response:
    headers = rpc_headers("tools/list")
    if token is not None:
        headers["Authorization"] = f"Bearer {token}"
    return client.post(path, json=rpc_body("tools/list"), headers=headers)


@pytest.mark.parametrize("path", [OFFICE, GENERIC])
def test_pat_keeps_working_on_both_endpoints(platform, path):
    response = _list(_client(platform), path, "pat")
    assert response.status_code == 200, response.text
    names = [t["name"] for t in response.json()["result"]["tools"]]
    assert "office_propose" in names

    assert ({"propose_report_edit", "propose_model_edit"} <= set(names)) == (path == GENERIC)

    assert platform.audiences == [BASE + path]


def test_mcp_token_only_on_its_own_endpoint(platform):
    client = _client(platform)
    assert _list(client, OFFICE, "mcp-office").status_code == 200
    assert _list(client, GENERIC, "mcp-generic").status_code == 200

    refused = _list(client, GENERIC, "mcp-office")
    assert refused.status_code == 401
    assert refused.headers["www-authenticate"] == (
        f'Bearer error="invalid_token", resource_metadata="{BASE}/.well-known/'
        f'oauth-protected-resource{GENERIC}", scope="mcp:propose"'
    )


def test_mcp_token_needs_the_propose_scope(platform):
    response = _list(_client(platform), GENERIC, "mcp-read-only")
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "INSUFFICIENT_SCOPE"
    challenge = response.headers["www-authenticate"]
    assert challenge.startswith('Bearer error="insufficient_scope"')
    assert 'scope="mcp:propose"' in challenge
    assert f'resource_metadata="{BASE}/.well-known/oauth-protected-resource{GENERIC}"' in challenge


def test_scope_error_says_reauthorize_for_oauth_and_new_token_for_a_pat(platform):

    client = _client(platform)
    oauth = _list(client, GENERIC, "mcp-read-only").json()["error"]["message"]
    assert "重新授权" in oauth
    pat = _list(client, GENERIC, "pat-mcp-read")
    assert pat.status_code == 403 and pat.json()["error"]["code"] == "INSUFFICIENT_SCOPE"
    message = pat.json()["error"]["message"]
    assert "新建一把" in message and "只提议" in message and "重新授权" not in message


def test_missing_token_gets_the_challenge_only_when_oauth_is_on(platform):
    client = _client(platform)
    response = _list(client, OFFICE, None)
    assert response.status_code == 401
    assert response.headers["www-authenticate"] == (
        f'Bearer resource_metadata="{BASE}/.well-known/oauth-protected-resource{OFFICE}", '
        'scope="mcp:propose"'
    )
    platform.oauth = False
    off = _client(platform)
    response = _list(off, OFFICE, None)
    assert response.status_code == 401 and "www-authenticate" not in response.headers


def test_without_console_base_url_mcp_tokens_cannot_get_in(platform):
    client = TestClient(
        create_app(
            platform=PlatformClient(
                "http://platform", transport=httpx.MockTransport(platform.handler)
            ),
            settings=Settings(console_base_url=""),
        )
    )
    assert _list(client, OFFICE, "pat").status_code == 200
    response = _list(client, OFFICE, "mcp-office")
    assert response.status_code == 401 and "www-authenticate" not in response.headers
    assert platform.audiences == [None, None]


def test_non_mcp_routes_never_accept_mcp_tokens(platform):

    client = _client(platform)
    headers = {"Authorization": "Bearer mcp-generic"}
    assert client.get("/api/v1/assistant/sessions", headers=headers).status_code == 401
    platform.lying = True
    fresh = _client(platform)
    assert fresh.get("/api/v1/assistant/sessions", headers=headers).status_code == 401
    assert set(platform.audiences) == {None}


async def test_cache_key_includes_audience(platform):
    client = PlatformClient("http://platform", transport=httpx.MockTransport(platform.handler))
    who = await client.whoami("mcp-office", audience=BASE + OFFICE)
    assert who.audience == BASE + OFFICE and who.scopes == ("mcp:propose",)

    with pytest.raises(Exception, match="登录状态|MCP"):
        await client.whoami("mcp-office")
    await client.aclose()
