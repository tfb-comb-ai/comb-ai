from __future__ import annotations

import pytest

from tests.test_mcp_oauth import (
    REDIRECT,
    World,
    _authorize,
    _error_round_trip,
    _mcp,
    _pkce,
    _query,
    _register,
    _token,
    world,  # noqa: F401
)

pytestmark = pytest.mark.integration


def _connect_groups(
    w: World, client: dict, scope: str | None, keep: list[str] | None = None
) -> tuple[dict, dict]:

    verifier, challenge = _pkce()
    request_id = _query(_authorize(w, client["client_id"], challenge, scope=scope))["request"]
    who = w.bearer(w.user)
    info = w.client.get("/api/v1/oauth/consent", params={"request": request_id}, headers=who)
    assert info.status_code == 200, info.text
    body: dict = {"request": request_id, "approve": True}
    if keep is not None:
        body["scopes"] = keep
    decided = w.client.post("/api/v1/oauth/consent", json=body, headers=who)
    assert decided.status_code == 200, decided.text
    code = _query(decided.json()["redirect"])["code"]
    response = _token(
        w,
        {
            "grant_type": "authorization_code",
            "code": code,
            "code_verifier": verifier,
            "client_id": client["client_id"],
        },
    )
    assert response.status_code == 200, response.text
    return info.json(), response.json()


def _info(w: World, client: dict, scope: str | None = None) -> dict:
    _, challenge = _pkce()
    request_id = _query(_authorize(w, client["client_id"], challenge, scope=scope))["request"]
    response = w.client.get(
        "/api/v1/oauth/consent", params={"request": request_id}, headers=w.bearer(w.user)
    )
    assert response.status_code == 200, response.text
    return response.json()


def _call(w: World, access: str, name: str, arguments: dict | None = None):
    body = {
        "jsonrpc": "2.0",
        "id": 3,
        "method": "tools/call",
        "params": {"name": name, "arguments": arguments or {}},
    }
    return w.client.post("/api/v1/mcp", json=body, headers={"Authorization": f"Bearer {access}"})


def _listed(w: World, access: str) -> set[str]:
    response = _mcp(w, access)
    assert response.status_code == 200, response.text
    return {t["name"] for t in response.json()["result"]["tools"]}


def _names(w: World, *groups: str) -> set[str]:

    from apps.api.routers.mcp import TOOL_SCOPES
    from modules.governance import ai_agent

    with w.factory() as s:
        disabled = set(ai_agent.mcp_disabled_tools(s))
    from modules.codebase import profiling

    return {n for n, g in TOOL_SCOPES.items() if g in groups} - disabled - profiling.NAMES


def test_discovery_and_registration_know_the_groups(world: World) -> None:  # noqa: F811
    w = world
    expected = ["mcp:read", "mcp:query", "mcp:sql", "mcp:reports", "mcp:factory"]
    for doc in (
        w.client.get("/.well-known/oauth-protected-resource/api/v1/mcp").json(),
        w.client.get("/.well-known/oauth-authorization-server").json(),
    ):
        assert doc["scopes_supported"][:5] == expected
        assert {"mcp:write", "mcp:propose"} <= set(doc["scopes_supported"])
    assert _register(w, scope="mcp:sql mcp:query")["scope"] == "mcp:query mcp:sql"
    bad = w.client.post(
        "/api/v1/oauth/register",
        json={"client_name": f"x {w.tag}", "redirect_uris": [REDIRECT], "scope": "mcp:all"},
    )
    assert bad.status_code == 400 and bad.json()["error"] == "invalid_client_metadata"


def test_consent_narrows_groups_and_tools_follow_the_scope(world: World) -> None:  # noqa: F811

    w = world
    client = _register(w)
    info, tokens = _connect_groups(w, client, None, keep=["mcp:query"])

    assert info["scopes"] == ["mcp:read"]
    assert info["groups"] == ["mcp:query", "mcp:sql", "mcp:reports", "mcp:factory"]
    assert info["checked"] == info["groups"]
    assert tokens["scope"] == "mcp:query"
    access = tokens["access_token"]
    assert _listed(w, access) == _names(w, "mcp:query")
    for name, group in (("cube_sql", "mcp:sql"), ("report_search", "mcp:reports")):
        refused = _call(w, access, name, {"model_id": "x"})
        assert refused.status_code == 403, refused.text
        header = refused.headers["www-authenticate"]
        assert 'error="insufficient_scope"' in header
        assert f'scope="mcp:query {group}"' in header

    allowed = _call(w, access, "cube_get_metadata", {"model_id": "no_such_model"})
    assert allowed.status_code == 200, allowed.text

    mine = w.client.get("/api/v1/oauth/grants", headers=w.bearer(w.user)).json()
    assert [g["scopes"] for g in mine] == [["mcp:query"]]


def test_narrowed_consent_is_not_remembered_as_everything(world: World) -> None:  # noqa: F811

    w = world
    client = _register(w)
    _, full = _connect_groups(w, client, "mcp:read")
    assert full["scope"] == "mcp:read"
    assert _info(w, client)["skip"] == "remembered"
    _, narrowed = _connect_groups(w, client, "mcp:read", keep=["mcp:query", "mcp:reports"])
    assert narrowed["scope"] == "mcp:query mcp:reports"

    again = _info(w, client)
    assert again["skip"] is None
    assert again["checked"] == ["mcp:query", "mcp:reports"]

    sub = _info(w, client, "mcp:query")
    assert sub["skip"] == "remembered" and sub["groups"] == ["mcp:query"]

    _connect_groups(w, client, "mcp:read")
    assert _info(w, client)["skip"] == "remembered"


def test_consent_scopes_must_be_a_nonempty_subset(world: World) -> None:  # noqa: F811
    w = world
    client = _register(w)
    for keep in ([], ["mcp:write"], ["mcp:query", "mcp:propose"]):
        _, challenge = _pkce()
        location = _authorize(w, client["client_id"], challenge, scope="mcp:query")
        request_id = _query(location)["request"]
        refused = w.client.post(
            "/api/v1/oauth/consent",
            json={"request": request_id, "approve": True, "scopes": keep},
            headers=w.bearer(w.user),
        )
        assert refused.status_code == 400, (keep, refused.text)

        still = w.client.get(
            "/api/v1/oauth/consent", params={"request": request_id}, headers=w.bearer(w.user)
        )
        assert still.status_code == 200, still.text


def test_umbrella_read_is_backward_compatible(world: World) -> None:  # noqa: F811

    w = world
    client = _register(w)
    _, tokens = _connect_groups(w, client, "mcp:read")
    readable = _names(w, "mcp:query", "mcp:sql", "mcp:reports", "mcp:factory")
    assert _listed(w, tokens["access_token"]) == readable
    assert not _names(w, "mcp:write") & readable
    _, explicit = _connect_groups(w, client, "mcp:factory mcp:sql mcp:query mcp:reports")
    assert explicit["scope"] == "mcp:read"
    _, write = _connect_groups(w, client, "mcp:query mcp:write")
    assert write["scope"] == "mcp:query mcp:write"
    assert _listed(w, write["access_token"]) == _names(w, "mcp:query", "mcp:write")
    narrow = _token(
        w,
        {
            "grant_type": "refresh_token",
            "refresh_token": tokens["refresh_token"],
            "client_id": client["client_id"],
            "scope": "mcp:sql",
        },
    ).json()
    assert narrow["scope"] == "mcp:sql"
    assert _listed(w, narrow["access_token"]) == _names(w, "mcp:sql")
    wider = _token(
        w,
        {
            "grant_type": "refresh_token",
            "refresh_token": narrow["refresh_token"],
            "client_id": client["client_id"],
            "scope": "mcp:write",
        },
    )
    assert wider.status_code == 400 and wider.json()["error"] == "invalid_scope"


def test_admin_max_scopes_clamp_on_the_next_request(world: World) -> None:  # noqa: F811
    w = world
    client = _register(w)
    admin = w.bearer(w.admin)
    _, tokens = _connect_groups(w, client, "mcp:read mcp:write")
    access = tokens["access_token"]
    assert "code_apply" in _listed(w, access)

    def set_max(value: list[str] | None, who: dict[str, str] = admin) -> int:
        return w.client.post(
            "/api/v1/admin/mcp-oauth/clients/scopes",
            json={"client_id": client["client_id"], "max_scopes": value},
            headers=who,
        ).status_code

    def shown() -> list[str] | None:
        listed = w.client.get("/api/v1/admin/mcp-oauth/clients", headers=admin).json()
        return next(c for c in listed if c["client_id"] == client["client_id"])["max_scopes"]

    assert set_max(["mcp:query"], w.bearer(w.user)) == 403
    assert set_max(["mcp:query"]) == 204
    assert shown() == ["mcp:query"]

    assert _listed(w, access) == _names(w, "mcp:query")
    assert _call(w, access, "cube_sql", {"model_id": "x"}).status_code == 403
    assert _call(w, access, "code_save", {"kind": "model", "code": "m"}).status_code == 403
    mine = w.client.get("/api/v1/oauth/grants", headers=w.bearer(w.user)).json()
    assert [g["scopes"] for g in mine] == [["mcp:query"]]

    refreshed = _token(
        w,
        {
            "grant_type": "refresh_token",
            "refresh_token": tokens["refresh_token"],
            "client_id": client["client_id"],
        },
    ).json()
    assert refreshed["scope"] == "mcp:query"

    info, fresh = _connect_groups(w, client, "mcp:read mcp:write")
    assert info["groups"] == ["mcp:query"] and fresh["scope"] == "mcp:query"
    _, challenge = _pkce()
    outside = _authorize(w, client["client_id"], challenge, scope="mcp:sql")
    assert _error_round_trip(w, outside)["error"] == "invalid_scope"

    assert set_max(None) == 204
    assert "code_apply" in _listed(w, access)

    groups = [
        "mcp:query",
        "mcp:sql",
        "mcp:reports",
        "mcp:factory",
        "mcp:source",
        "mcp:write",
        "mcp:propose",
    ]
    assert set_max(groups) == 204 and shown() is None
    assert set_max([]) == 400
