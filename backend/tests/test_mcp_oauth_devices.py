from __future__ import annotations

import pytest
from sqlalchemy import update

from db.models import AppUser
from tests.test_mcp_oauth import (
    REDIRECT,
    World,
    _connect,
    _register,
    world,  # noqa: F401
)

pytestmark = pytest.mark.integration

MAC_CHROME = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
WIN_EDGE = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0"
)


def _clients(w: World) -> list[dict]:
    response = w.client.get("/api/v1/admin/mcp-oauth/clients", headers=w.bearer(w.admin))
    assert response.status_code == 200, response.text
    return response.json()


def test_admin_list_shows_created_ip_and_who_uses_it(world: World) -> None:  # noqa: F811
    w = world
    with w.factory.begin() as s:
        for user in (w.user, w.admin):
            s.execute(
                update(AppUser).where(AppUser.id == user.id).values(email=f"{user.code}@corp.test")
            )
    registered = w.client.post(
        "/api/v1/oauth/register",
        json={
            "client_name": f"豆包工作 {w.tag}",
            "redirect_uris": [REDIRECT],
            "token_endpoint_auth_method": "none",
        },
        headers={"X-Real-IP": "203.0.113.7"},
    )
    assert registered.status_code == 201, registered.text
    client = registered.json()
    _connect(w, client)
    _connect(w, client)
    _connect(w, client, user=w.admin)

    row = next(c for c in _clients(w) if c["client_id"] == client["client_id"])
    assert row["created_ip"] == "203.0.113.7"
    assert row["active_grants"] == 3
    people = {p["user_id"]: p for p in row["users"]}
    assert set(people) == {w.user.id, w.admin.id}
    mine = people[w.user.id]
    assert mine["name"] == w.user.display_name
    assert mine["email"] == f"{w.user.code}@corp.test"
    assert mine["scopes"] == ["mcp:query", "mcp:sql", "mcp:reports", "mcp:factory"]

    revoked = w.client.post(
        "/api/v1/oauth/grants/revoke",
        json={"client_id": client["client_id"]},
        headers=w.bearer(w.user),
    )
    assert revoked.status_code == 204
    row = next(c for c in _clients(w) if c["client_id"] == client["client_id"])
    assert [p["user_id"] for p in row["users"]] == [w.admin.id]
    assert row["active_grants"] == 1


def test_grant_records_the_device_that_approved_it(world: World) -> None:  # noqa: F811
    w = world
    client = _register(w)
    _connect(w, client, device={"User-Agent": MAC_CHROME, "X-Real-IP": "198.51.100.5"})

    mine = w.client.get("/api/v1/oauth/grants", headers=w.bearer(w.user)).json()
    assert len(mine) == 1

    assert mine[0]["device"] == "macOS · Chrome"
    assert mine[0]["authorized_ip"] == "198.51.100.5"
    assert mine[0]["client_created_ip"] == "testclient"

    _connect(w, client, device={"User-Agent": WIN_EDGE, "X-Real-IP": "198.51.100.6"})
    mine = w.client.get("/api/v1/oauth/grants", headers=w.bearer(w.user)).json()
    assert len(mine) == 1
    assert mine[0]["device"] == "Windows · Edge"
    assert mine[0]["authorized_ip"] == "198.51.100.6"

    others = w.client.get("/api/v1/oauth/grants", headers=w.bearer(w.admin)).json()
    assert client["client_id"] not in {g["client_id"] for g in others}


def test_remembered_consent_skipping_still_records_the_device(world: World) -> None:  # noqa: F811
    w = world
    client = _register(w)
    _connect(w, client, device={"User-Agent": MAC_CHROME, "X-Real-IP": "192.0.2.43"})

    _connect(w, client, device={"User-Agent": WIN_EDGE, "X-Real-IP": "192.0.2.44"})
    mine = w.client.get("/api/v1/oauth/grants", headers=w.bearer(w.user)).json()
    row = next(g for g in mine if g["client_id"] == client["client_id"])
    assert row["device"] == "Windows · Edge"
    assert row["authorized_ip"] == "192.0.2.44"


def test_shown_ip_is_the_callers_not_the_gateways(world: World) -> None:  # noqa: F811

    w = world
    registered = w.client.post(
        "/api/v1/oauth/register",
        json={
            "client_name": f"经网关 {w.tag}",
            "redirect_uris": [REDIRECT],
            "token_endpoint_auth_method": "none",
        },
        headers={"X-Real-IP": "203.0.113.9", "X-Forwarded-For": "198.51.100.66"},
    )
    assert registered.status_code == 201, registered.text
    client = registered.json()
    _connect(
        w,
        client,
        device={
            "User-Agent": MAC_CHROME,
            "X-Real-IP": "203.0.113.10",
            "X-Forwarded-For": "198.51.100.66",
        },
    )
    row = next(c for c in _clients(w) if c["client_id"] == client["client_id"])
    assert row["created_ip"] == "203.0.113.9"
    grants = w.client.get("/api/v1/oauth/grants", headers=w.bearer(w.user)).json()
    mine = next(g for g in grants if g["client_id"] == client["client_id"])
    assert mine["authorized_ip"] == "203.0.113.10"
    assert mine["client_created_ip"] == "203.0.113.9"
