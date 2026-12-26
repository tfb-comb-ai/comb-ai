from __future__ import annotations

import pytest
from sqlalchemy import select

from apps.api.deps import principal_from_credential
from contracts.errors import UnauthenticatedError
from contracts.mcp_oauth import SCOPES, McpScope
from db.models import UserToken
from modules.codebase import mcp_write
from modules.governance import users
from tests.test_mcp_oauth import BASE, World, world  # noqa: F401
from tests.test_mcp_oauth_scopes import _call, _listed, _names

pytestmark = pytest.mark.integration

TOKENS = "/api/v1/users/me/tokens"
READ = ("mcp:query", "mcp:sql", "mcp:reports", "mcp:factory")


def _issue(w: World, scopes: list[str] | None) -> tuple[str, dict]:
    body: dict = {"name": f"ai {w.tag}", "expires_in_days": 30}
    if scopes is not None:
        body["scopes"] = scopes
    response = w.client.post(TOKENS, json=body, headers=w.bearer(w.user))
    assert response.status_code == 200, response.text
    issued = response.json()
    return issued["token"], issued["record"]


def _bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def test_scope_literal_matches_the_published_scopes() -> None:
    assert set(McpScope.__args__) == set(SCOPES)  # type: ignore[attr-defined]


def test_creating_a_scoped_token(world: World) -> None:  # noqa: F811
    w = world
    _, record = _issue(w, ["mcp:query"])
    assert record["scopes"] == ["mcp:query"]

    _, umbrella = _issue(w, [*READ, "mcp:write"])
    assert umbrella["scopes"] == ["mcp:read", "mcp:write"]
    _, plain = _issue(w, None)
    assert plain["scopes"] is None
    listed = {t["id"]: t for t in w.client.get(TOKENS, headers=w.bearer(w.user)).json()}
    assert listed[record["id"]]["scopes"] == ["mcp:query"]
    assert listed[plain["id"]]["scopes"] is None
    for bad in (["mcp:all"], [], ["query:read"]):
        refused = w.client.post(TOKENS, json={"name": "x", "scopes": bad}, headers=w.bearer(w.user))
        assert refused.status_code == 422, (bad, refused.text)


def test_scoped_token_only_sees_and_calls_its_groups_on_mcp(world: World) -> None:  # noqa: F811
    w = world
    token, _ = _issue(w, ["mcp:query"])
    assert _listed(w, token) == _names(w, "mcp:query")
    allowed = _call(w, token, "cube_list_models")
    assert allowed.status_code == 200, allowed.text
    assert allowed.json()["result"].get("isError") is not True, allowed.text
    for name in ("cube_sql", "report_search", "code_list"):
        refused = _call(w, token, name, {"model_id": "x"})
        assert refused.status_code == 403, refused.text

        assert "create a token" in refused.json()["error"]["message"]
        assert "insufficient_scope" not in refused.headers.get("www-authenticate", "")


def test_write_tools_need_mcp_write(world: World) -> None:  # noqa: F811
    w = world
    read_only, _ = _issue(w, list(READ))
    assert not _listed(w, read_only) & mcp_write.NAMES
    refused = _call(w, read_only, "code_save", {"kind": "model", "code": "x"})
    assert refused.status_code == 403, refused.text
    writer, _ = _issue(w, ["mcp:query", "mcp:write"])
    assert _listed(w, writer) == _names(w, "mcp:query", "mcp:write")

    called = _call(w, writer, "code_apply_status", {"apply_id": "no-such-apply"})
    assert called.status_code == 200, called.text
    assert "propose_edit" not in called.text


def test_propose_only_token_has_nothing_on_platform_mcp(world: World) -> None:  # noqa: F811
    w = world
    token, _ = _issue(w, ["mcp:propose"])
    response = w.client.post(
        "/api/v1/mcp",
        json={"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}},
        headers=_bearer(token),
    )
    assert response.status_code == 403, response.text


@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        ("GET", "/api/v1/auth/me", None),
        ("GET", "/api/v1/semantic-models/published", None),
        ("POST", "/api/v1/query", {"query": {"measures": ["x.y"]}}),
        ("GET", "/api/v1/ai/llm/models", None),
        ("GET", TOKENS, None),
        ("GET", f"/api/v1/auth/me?audience={BASE}/api/v1/mcp", None),
        ("GET", "/api/v1/auth/me?audience=https://evil.example/api/v1/assistant/mcp", None),
    ],
)
def test_scoped_token_is_invalid_everywhere_else(
    world: World,  # noqa: F811
    method: str,
    path: str,
    body: dict | None,
) -> None:
    w = world
    token, _ = _issue(w, list(READ) + ["mcp:write", "mcp:propose"])
    response = w.client.request(method, path, json=body, headers=_bearer(token))
    assert response.status_code == 401, response.text
    assert "只能用于 AI 客户端" in response.json()["error"]["message"]


def test_assistant_mcp_identity_check(world: World) -> None:  # noqa: F811

    w = world
    token, _ = _issue(w, ["mcp:query", "mcp:propose"])
    for path in ("/api/v1/assistant/mcp", "/api/v1/assistant/office/mcp"):
        response = w.client.get(
            "/api/v1/auth/me", params={"audience": BASE + path}, headers=_bearer(token)
        )
        assert response.status_code == 200, response.text
        who = response.json()
        assert who["actor_id"] == w.user.id
        assert who["audience"] == BASE + path
        assert who["scopes"] == ["mcp:query", "mcp:propose"]
        assert who["client_id"] is None


def test_pg_port_refuses_scoped_tokens(
    world: World,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from core.settings import get_settings
    from modules.cube_gateway import execution

    secret = "pat-scope-secret-at-least-32-bytes-long-xxxx"
    monkeypatch.setenv("CUBEJS_API_SECRET", secret)
    get_settings.cache_clear()
    monkeypatch.setattr(execution, "pin_sql_snapshots", lambda s, artifact: None)
    headers = {"X-Cube-Model-Secret": secret}
    w = world
    scoped, scoped_record = _issue(w, list(READ))
    plain, plain_record = _issue(w, None)

    login = w.client.post(
        "/api/v1/internal/cube/sql-auth", json={"user": "m", "password": scoped}, headers=headers
    )
    assert login.status_code == 401, login.text

    def recheck(record_id: str) -> int:
        body = {
            "tenant": "default",
            "actor": w.user.id,
            "artifact": "art-1",
            "credential": record_id,
        }
        return w.client.post(
            "/api/v1/internal/cube/sql-session", json=body, headers=headers
        ).status_code

    assert recheck(scoped_record["id"]) == 401
    assert recheck(plain_record["id"]) == 204
    with w.factory() as s:
        with pytest.raises(UnauthenticatedError):
            principal_from_credential(s, scoped)
        assert principal_from_credential(s, plain).mcp is None
        assert users.by_access_token_id(s, scoped_record["id"]) is None
        assert users.by_access_token_id(s, plain_record["id"]) is not None


def test_unscoped_tokens_behave_as_before(world: World) -> None:  # noqa: F811
    w = world
    token, record = _issue(w, None)
    me = w.client.get("/api/v1/auth/me", headers=_bearer(token))
    assert me.status_code == 200, me.text
    assert me.json()["scopes"] is None and me.json()["audience"] is None
    assert w.client.get(TOKENS, headers=_bearer(token)).status_code == 200
    listed = _listed(w, token)
    assert listed >= _names(w, *READ, "mcp:write")
    with w.factory() as s:
        row = s.scalar(select(UserToken).where(UserToken.id == record["id"]))
        assert row is not None and row.scopes is None
