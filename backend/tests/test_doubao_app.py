from __future__ import annotations

import json
import threading
import time
from collections.abc import Iterator
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import Mock
from urllib.parse import parse_qs, urlsplit

import pytest
from sqlalchemy import delete, select, update

from apps.api import mcp_standard
from apps.api.routers import doubao
from contracts.query import NativeQueryResult
from core.settings import get_settings
from db.models import AuditLog
from db.oauth_models import DoubaoResult, OAuthClient, OAuthCode, OAuthGrant
from modules.cube_gateway import client as cube_client
from modules.cube_gateway import mcp as cube_mcp
from modules.governance import doubao_app, mcp_oauth
from tests.test_mcp_oauth import (  # noqa: F401  pytest
    BASE,
    World,
    _authorize,
    _connect,
    _consent,
    _pkce,
    _register,
    world,
)

pytestmark = pytest.mark.integration

MCP = "/api/v1/doubao/mcp"
AUTH = "/api/v1/doubao/auth"
CALLBACK = f"{BASE}{AUTH}/callback"


def rpc(method: str, params: dict | None = None, *, id: int | None = 1) -> dict:
    body: dict = {"jsonrpc": "2.0", "method": method, "params": params or {}}
    if id is not None:
        body["id"] = id
    return body


def _query(url: str) -> dict[str, str]:
    return {k: v[0] for k, v in parse_qs(urlsplit(url).query).items()}


@dataclass
class App:
    w: World
    app_id: str
    open_id: str = "ou_1"

    def code(self, user=None, state: str = "st") -> str:

        verifier, challenge = _pkce()
        first = self.w.client.get(
            f"{AUTH}/login",
            params={"state": state, "code_challenge": challenge},
            follow_redirects=False,
        )
        assert first.status_code == 302, first.text
        authorize = self.w.client.get(first.headers["location"], follow_redirects=False)
        assert authorize.status_code == 302, authorize.text
        back = _consent(self.w, authorize.headers["location"], user)
        assert back.startswith(CALLBACK + "?"), back
        params = _query(back)
        assert params["state"] == state
        return f"{params['code']}.{verifier}"

    def post(self, name: str, body: dict, ip: str = "1.2.3.4"):
        return self.w.client.post(f"{AUTH}/{name}", json=body, headers={"X-Real-IP": ip})

    def login(self, user=None) -> dict:
        got = self.post("fetch_token", {"app_id": self.app_id, "code": self.code(user)})
        assert got.status_code == 200, got.text
        assert got.json()["code"] == 0
        return got.json()["data"]

    def call(self, access: str | None, name: str, arguments: dict, open_id: str | None = None):
        headers = {"X-DB-ACCESS-TOKEN": access} if access else {}
        headers["X-DB-OPENID"] = open_id or self.open_id
        return self.w.client.post(
            MCP, json=rpc("tools/call", {"name": name, "arguments": arguments}), headers=headers
        )

    def grant(self, access: str) -> OAuthGrant:
        grant_id = mcp_oauth.verify_mcp_token(access).mcp.grant_id
        with self.w.factory() as s:
            return s.get(OAuthGrant, grant_id)


@pytest.fixture
def app(world: World, monkeypatch: pytest.MonkeyPatch) -> Iterator[App]:  # noqa: F811
    app_id = f"db_app_{world.tag}"
    monkeypatch.setenv("DOUBAO_APP_ID", app_id)
    monkeypatch.setenv("DOUBAO_APP_CALLBACK_IPS", "")
    get_settings.cache_clear()
    doubao._by_ip.clear()
    doubao._callbacks_by_ip.clear()
    mcp_standard._calls.clear()
    yield App(world, app_id)
    with world.factory.begin() as s:
        s.execute(delete(OAuthClient).where(OAuthClient.id == f"doubao:{app_id}"))


def test_off_unless_an_app_id_is_configured(world: World, monkeypatch) -> None:  # noqa: F811
    monkeypatch.setenv("DOUBAO_APP_ID", "")
    get_settings.cache_clear()
    assert world.client.post(MCP, json=rpc("tools/list")).status_code == 404
    assert world.client.get(f"{AUTH}/login", follow_redirects=False).status_code == 404
    for name in ("fetch_token", "refresh_token", "delete_userinfo"):
        got = world.client.post(f"{AUTH}/{name}", json={"app_id": "x", "open_id": "y"})
        assert got.status_code == 404 and got.json()["code"] == 1


def test_master_switch_off_closes_it_too(app: App) -> None:
    app.w.set_enabled(False)
    assert app.w.client.post(MCP, json=rpc("tools/list")).status_code == 404


def test_anonymous_can_only_handshake_and_list(app: App) -> None:
    client = app.w.client
    init = client.post(MCP, json=rpc("initialize", {"protocolVersion": "2025-06-18"}))
    assert init.json()["result"]["protocolVersion"] == "2025-06-18"
    assert client.post(MCP, json=rpc("notifications/initialized", id=None)).status_code == 202
    listed = client.post(MCP, json=rpc("tools/list")).json()["result"]["tools"]
    assert [t["name"] for t in listed] == ["shuzi_find", "shuzi_query", "shuzi_result"]

    assert app.call(None, "shuzi_result", {"result_id": "x"}).status_code == 401
    assert app.call("not-a-token", "shuzi_result", {"result_id": "x"}).status_code == 401


def test_anonymous_and_signed_in_lists_are_identical(app: App) -> None:
    access = app.login()["access_token"]
    anonymous = app.w.client.post(MCP, json=rpc("tools/list"))
    signed_in = app.w.client.post(
        MCP, json=rpc("tools/list"), headers={"X-DB-ACCESS-TOKEN": access, "X-DB-OPENID": "x"}
    )
    assert anonymous.content == signed_in.content


def test_rate_limited_by_ip_even_before_signing_in(app: App, monkeypatch) -> None:
    monkeypatch.setattr(doubao, "CALLS_PER_IP", 2)
    codes = [app.w.client.post(MCP, json=rpc("tools/list")).status_code for _ in range(3)]
    assert codes == [200, 200, 429]


def test_tool_calls_are_limited_per_person_not_per_ip(app: App, cube: Mock, monkeypatch) -> None:

    access = app.login()["access_token"]
    monkeypatch.setattr(doubao, "CALLS_PER_IP", 1)
    monkeypatch.setattr(mcp_standard, "CALLS_PER_MINUTE", 2)
    got = [app.call(access, "shuzi_query", QUERY) for _ in range(3)]
    assert [r.status_code for r in got] == [200, 200, 200]
    assert [r.json()["result"]["isError"] for r in got] == [False, False, True]
    assert "Too many tool calls" in got[2].json()["result"]["content"][0]["text"]
    assert cube.run_native.call_count == 2


def test_every_tool_has_a_scope() -> None:
    assert set(doubao.TOOL_SCOPES) == {t["name"] for t in doubao.TOOLS}
    assert set(doubao.TOOL_SCOPES.values()) == {"mcp:query"}


def test_login_sets_up_the_client_and_pins_it_to_query_only(app: App) -> None:
    code = app.code()
    with app.w.factory() as s:
        client = s.get(OAuthClient, f"doubao:{app.app_id}")
        assert client.redirect_uris == [CALLBACK] and client.max_scopes == ["mcp:query"]
    tokens = app.post("fetch_token", {"app_id": app.app_id, "code": code}).json()["data"]
    assert set(tokens) == {
        "access_token",
        "expires_in",
        "refresh_token",
        "refresh_token_expires_in",
    }
    assert tokens["refresh_token_expires_in"] == 30 * 24 * 3600
    grant = app.grant(tokens["access_token"])
    assert grant.scopes == ["mcp:query"] and grant.resource == f"{BASE}{MCP}"


def test_authorize_cannot_widen_the_app_client(app: App) -> None:

    app.code()
    verifier, challenge = _pkce()
    location = _authorize(
        app.w,
        f"doubao:{app.app_id}",
        challenge,
        redirect_uri=CALLBACK,
        scope="mcp:read mcp:write",
    )
    code = _query(_consent(app.w, location))["code"]
    tokens = app.post("fetch_token", {"app_id": app.app_id, "code": f"{code}.{verifier}"})
    grant = app.grant(tokens.json()["data"]["access_token"])
    assert grant.scopes == ["mcp:query"] and grant.resource == f"{BASE}{MCP}"


def test_fetch_token_code_is_single_use(app: App) -> None:
    code = app.code()
    first = app.post("fetch_token", {"app_id": app.app_id, "code": code})
    access = first.json()["data"]["access_token"]
    assert app.call(access, "shuzi_result", {"result_id": "nope"}).status_code == 200

    again = app.post("fetch_token", {"app_id": app.app_id, "code": code})
    assert again.status_code == 400 and again.json()["code"] == 1
    assert app.call(access, "shuzi_result", {"result_id": "x"}).status_code == 401


@pytest.mark.parametrize(
    ("body", "status"),
    [
        ({"code": "a.b"}, 403),
        ({"app_id": "db_app_other", "code": "a.b"}, 403),
        ({"app_id": "", "code": "no-verifier"}, 400),
        ({"app_id": "", "code": ""}, 400),
        ({"app_id": "", "code": "unknown.verifier"}, 400),
    ],
)
def test_fetch_token_rejects(app: App, body: dict, status: int) -> None:
    if body.get("app_id") == "":
        body = {**body, "app_id": app.app_id}
    got = app.post("fetch_token", body)
    assert got.status_code == status and got.json()["code"] == 1


def test_fetch_token_checks_pkce_and_expiry(app: App) -> None:
    code, _, _verifier = app.code().partition(".")
    wrong = app.post("fetch_token", {"app_id": app.app_id, "code": f"{code}.{'x' * 43}"})
    assert wrong.status_code == 400
    code2, _, verifier2 = app.code().partition(".")
    with app.w.factory.begin() as s:
        s.execute(
            update(OAuthCode)
            .where(OAuthCode.code_hash == mcp_oauth._digest(code2))
            .values(expires_at=datetime.now(timezone.utc) - timedelta(seconds=1))
        )
    late = app.post("fetch_token", {"app_id": app.app_id, "code": f"{code2}.{verifier2}"})
    assert late.status_code == 400 and "过期" in late.json()["msg"]


def test_other_clients_codes_are_not_accepted(app: App) -> None:

    registered = _register(app.w)
    verifier, challenge = _pkce()
    code = _query(_consent(app.w, _authorize(app.w, registered["client_id"], challenge)))["code"]
    got = app.post("fetch_token", {"app_id": app.app_id, "code": f"{code}.{verifier}"})
    assert got.status_code == 400


def test_bad_body_is_400(app: App) -> None:
    got = app.w.client.post(f"{AUTH}/fetch_token", content=b"[1]", headers={"X-Real-IP": "1.1.1.1"})
    assert got.status_code == 400 and got.json()["code"] == 1


def test_refresh_rotates_and_failure_is_token_expired(app: App) -> None:
    tokens = app.login()
    old = tokens["refresh_token"]
    fresh = app.post("refresh_token", {"app_id": app.app_id, "refresh_token": old})
    assert fresh.status_code == 200 and fresh.json()["code"] == 0
    access = fresh.json()["data"]["access_token"]
    assert app.call(access, "shuzi_result", {"result_id": "x"}).status_code == 200

    replay = app.post("refresh_token", {"app_id": app.app_id, "refresh_token": old})
    assert replay.json() == {"code": 50401, "msg": "token expired"}
    assert app.call(access, "shuzi_result", {"result_id": "x"}).status_code == 401
    junk = app.post("refresh_token", {"app_id": app.app_id, "refresh_token": "junk"})
    assert junk.json()["code"] == 50401
    assert app.post("refresh_token", {"app_id": app.app_id}).json()["code"] == 1


def test_callbacks_check_source_ip_and_rate_limit(app: App, monkeypatch) -> None:
    monkeypatch.setenv("DOUBAO_APP_CALLBACK_IPS", "36.150.74.83, 36.150.74.105")
    get_settings.cache_clear()
    body = {"request_id": "r", "open_id": "ou_x"}
    assert app.post("delete_userinfo", body, ip="9.9.9.9").status_code == 429
    assert app.post("delete_userinfo", body, ip="36.150.74.105").status_code == 200
    monkeypatch.setattr(doubao, "CALLBACKS_PER_IP", 1)
    assert app.post("delete_userinfo", body, ip="36.150.74.83").status_code == 200
    assert app.post("delete_userinfo", body, ip="36.150.74.83").status_code == 429


def test_callback_ip_list_can_be_networks_and_forged_forwarded_for_does_not_count(
    app: App, monkeypatch
) -> None:

    monkeypatch.setenv("DOUBAO_APP_CALLBACK_IPS", "36.150.74.0/24, junk")
    get_settings.cache_clear()
    body = {"request_id": "r", "open_id": "ou_x"}
    assert app.post("delete_userinfo", body, ip="36.150.74.7").status_code == 200
    assert app.post("delete_userinfo", body, ip="36.150.75.1").status_code == 429

    forged = app.w.client.post(
        f"{AUTH}/delete_userinfo",
        json=body,
        headers={"X-Real-IP": "9.9.9.9", "X-Forwarded-For": "36.150.74.7"},
    )
    assert forged.status_code == 429


def test_open_id_is_bound_on_first_call_and_must_match(app: App) -> None:
    access = app.login()["access_token"]
    assert app.call(access, "shuzi_result", {"result_id": "x"}).status_code == 200
    assert app.grant(access).external_subject == "ou_1"
    assert app.call(access, "shuzi_result", {"result_id": "x"}, open_id="ou_2").status_code == 401
    no_open_id = app.w.client.post(
        MCP,
        json=rpc("tools/call", {"name": "shuzi_result", "arguments": {"result_id": "x"}}),
        headers={"X-DB-ACCESS-TOKEN": access},
    )
    assert no_open_id.status_code == 401
    long = app.call(access, "shuzi_result", {"result_id": "x"}, open_id="o" * 129)
    assert long.status_code == 401


def test_binding_failure_rejects_the_call(app: App, monkeypatch) -> None:
    access = app.login()["access_token"]

    def broken(_session):
        raise RuntimeError("boom")

    monkeypatch.setattr(doubao_app, "side_transaction", broken)
    assert app.call(access, "shuzi_result", {"result_id": "x"}).status_code == 401
    assert app.grant(access).external_subject is None


def test_tokens_only_work_where_they_were_issued_for(app: App) -> None:
    access = app.login()["access_token"]
    bearer = {"Authorization": f"Bearer {access}"}
    assert (
        app.w.client.post("/api/v1/mcp", json=rpc("tools/list"), headers=bearer).status_code == 401
    )
    assert app.w.client.get("/api/v1/users/me", headers=bearer).status_code == 401

    plain = app.w.client.post(
        "/api/v1/mcp", json=rpc("tools/list"), headers={"X-DB-ACCESS-TOKEN": access}
    )
    assert plain.status_code == 401

    platform = _connect(app.w)["access_token"]
    assert app.call(platform, "shuzi_result", {"result_id": "x"}).status_code == 401


def test_delete_userinfo_revokes_and_forgets_the_open_id(app: App) -> None:
    access = app.login()["access_token"]
    assert app.call(access, "shuzi_result", {"result_id": "x"}).status_code == 200
    body = {"request_id": "r1", "open_id": "ou_1", "event_time": "0", "fields": []}
    got = app.post("delete_userinfo", body)
    assert got.json() == {"success": True, "error_code": 0, "error_message": ""}
    grant = app.grant(access)
    assert grant.revoked_at is not None and grant.revoked_reason == "user_deleted"
    assert grant.external_subject is None
    assert app.call(access, "shuzi_result", {"result_id": "x"}).status_code == 401
    with app.w.factory() as s:
        audit = s.scalars(
            select(AuditLog).where(
                AuditLog.action == "oauth.grant.doubao_delete",
                AuditLog.actor_id == app.w.user.id,
            )
        ).all()
        assert audit and audit[-1].detail["source"] == "doubao_delete_userinfo_callback"

    assert app.post("delete_userinfo", body).json()["success"] is True
    assert app.post("delete_userinfo", {"open_id": "nobody"}).json()["success"] is True
    assert app.post("delete_userinfo", {"request_id": "r"}).status_code == 400


def test_delete_userinfo_only_touches_this_apps_grants(app: App) -> None:
    _connect(app.w)
    app.post("delete_userinfo", {"open_id": "ou_1"})
    with app.w.factory() as s:
        grants = s.scalars(select(OAuthGrant).where(OAuthGrant.user_id == app.w.user.id)).all()
        assert grants and all(g.revoked_at is None for g in grants)


def test_callback_page_does_not_echo_the_code(app: App) -> None:
    got = app.w.client.get(f"{AUTH}/callback", params={"code": "secret-code", "state": "s"})
    assert got.status_code == 200 and "secret-code" not in got.text
    assert got.headers["cache-control"] == "no-store"


@pytest.fixture
def cube(monkeypatch: pytest.MonkeyPatch) -> Mock:
    service = Mock()
    service.run_native.return_value = NativeQueryResult(
        data=[
            {"report.region": "华东", "report.total": "9007199254740993.123456"},
            {"report.region": "华北", "report.total": "-0.50"},
        ],
        annotation={
            "measures": {"report.total": {"title": "报表 总额", "shortTitle": "总额"}},
            "dimensions": {"report.region": {"title": "报表 区域", "shortTitle": "区域"}},
        },
        release_id="r",
        snapshot_set_id="a" * 64,
    )
    monkeypatch.setattr(doubao, "get_query_service", lambda: service)
    monkeypatch.setattr(cube_mcp, "_require_in_space", lambda *_: None)
    return service


QUERY = {
    "model_id": "valuation",
    "view": "report",
    "query": {
        "measures": ["report.total"],
        "dimensions": ["report.region"],
        "responseFormat": "compact",
    },
}


def test_query_makes_a_card_and_only_its_owner_can_reopen_it(app: App, cube: Mock) -> None:
    access = app.login()["access_token"]
    result = app.call(access, "shuzi_query", QUERY).json()["result"]
    assert not result["isError"], result
    (entity,) = result["structuredContent"]["entities"]
    assert json.loads(entity["rows_json"]) == [
        ["华东", "9007199254740993.123456"],
        ["华北", "-0.50"],
    ]
    columns = json.loads(entity["columns_json"])
    assert [(c["label"], c["kind"]) for c in columns] == [("区域", "dim"), ("总额", "measure")]

    assert "responseFormat" not in cube.run_native.call_args.args[1].query.model_dump(
        by_alias=True, exclude_none=True
    )
    result_id = entity["result_id"]
    with app.w.factory() as s:
        stored = s.get(DoubaoResult, result_id)
        assert stored.user_id == app.w.user.id
        assert "华东" not in json.dumps(stored.request, ensure_ascii=False), "只存请求，不存数据"

    again = app.call(access, "shuzi_result", {"result_id": result_id}).json()["result"]
    assert again["structuredContent"]["entities"][0]["result_id"] == result_id
    assert cube.run_native.call_count == 2

    other = app.login(app.w.admin)["access_token"]
    denied = app.call(other, "shuzi_result", {"result_id": result_id}, open_id="ou_admin")
    assert denied.json()["result"]["isError"] and cube.run_native.call_count == 2


def test_admin_switching_off_cube_query_switches_off_the_card_tools(
    app: App, cube: Mock, monkeypatch
) -> None:
    access = app.login()["access_token"]
    monkeypatch.setattr(doubao, "prepare_session", lambda *_: {"cube_query"})
    result = app.call(access, "shuzi_query", QUERY).json()["result"]
    assert result["isError"] and not cube.run_native.called


def test_find_answers_within_the_call_budget(app: App, monkeypatch) -> None:

    access = app.login()["access_token"]
    monkeypatch.setattr(doubao, "CALL_BUDGET_SECONDS", 0.05)

    def slow_find(*_args, **_kwargs):
        time.sleep(0.1)

        cube_client.CubeClient._deadline(
            SimpleNamespace(
                _timeout=60, _timed_out=lambda: cube_client.CubeTimeoutError("查询超时")
            )
        )
        return {"answer": "没有预算时会一直等下去"}

    monkeypatch.setattr(doubao.mcp_fast, "find", slow_find)
    started = time.monotonic()
    result = app.call(access, "shuzi_find", {"metrics": ["总额"]}).json()["result"]
    assert result["isError"], result
    assert time.monotonic() - started < 5


def test_or_filters_read_as_one_either_line() -> None:
    def eq(member: str, value: str) -> dict:
        return {"member": f"o.{member}", "operator": "equals", "values": [value]}

    either = {"or": [eq("city", "上海"), eq("city", "北京")]}
    assert doubao._filters([either, eq("type", "A")]) == [
        "city 是 上海 或 city 是 北京",
        "type 是 A",
    ]
    nested = {"or": [{"and": [eq("a", "1"), eq("b", "2")]}, eq("c", "3")]}
    assert doubao._filters([nested]) == ["（a 是 1 且 b 是 2） 或 c 是 3"]
    assert doubao._filters([{"and": [eq("a", "1"), either]}]) == [
        "a 是 1",
        "city 是 上海 或 city 是 北京",
    ]


def test_first_logins_at_the_same_time_share_one_client(app: App) -> None:

    with app.w.factory.begin() as s:
        s.execute(delete(OAuthClient).where(OAuthClient.id == doubao_app.client_id()))
    first, second = app.w.factory(), app.w.factory()
    try:
        assert first.get(OAuthClient, doubao_app.client_id()) is None
        assert second.get(OAuthClient, doubao_app.client_id()) is None
        doubao_app.ensure_client(first)
        done: list[OAuthClient] = []
        waiter = threading.Thread(target=lambda: done.append(doubao_app.ensure_client(second)))
        waiter.start()
        time.sleep(0.3)
        first.commit()
        waiter.join(10)
        assert done and done[0].id == doubao_app.client_id()
        second.commit()
    finally:
        first.close()
        second.close()


def test_entity_columns_and_period() -> None:
    body = {
        "data": [
            {
                "o.day": "2026-10-01T00:00:00.000",
                "o.day.month": "2026-10-01T00:00:00.000",
                "o.rate": "0.0516",
            }
        ],
        "annotation": {
            "measures": {"o.rate": {"shortTitle": "出租率", "format": "percent"}},
            "timeDimensions": {
                "o.day.month": {"shortTitle": "日期", "granularity": {"name": "month"}}
            },
        },
        "status": {"rows": 1, "complete": True, "data_as_of": "2026-10-02T00:00:00+00:00"},
    }
    request = {
        "query": {
            "timeDimensions": [{"dimension": "o.day", "dateRange": ["2026-10-01", "2026-10-31"]}],
            "filters": [{"or": [{"member": "o.city", "operator": "equals", "values": ["上海"]}]}],
        }
    }
    entity = doubao.entity_of("id", request, body, "Asia/Shanghai")
    columns = json.loads(entity["columns_json"])

    assert columns == [
        {"label": "日期", "kind": "time", "grain": "month"},
        {"label": "出租率", "kind": "measure", "format": "percent"},
    ]
    assert entity["period"] == "2026-10-01 ~ 2026-10-31"
    assert entity["data_as_of"] == "2026-10-02 08:00"
    assert json.loads(entity["filters_json"]) == ["city 是 上海"]
    assert entity["complete"] is True and entity["stale"] is False


def test_entity_is_incomplete_unless_said_and_when_capped() -> None:
    rows = [{"o.n": str(i)} for i in range(doubao.ENTITY_ROWS + 1)]
    body = {"data": rows, "annotation": {"measures": {"o.n": {}}}, "status": {"complete": True}}
    capped = doubao.entity_of("id", {}, body, "UTC")
    assert capped["complete"] is False
    assert len(json.loads(capped["rows_json"])) == doubao.ENTITY_ROWS
    unsaid = doubao.entity_of("id", {}, {"data": rows[:1], "status": {}}, "UTC")
    assert unsaid["complete"] is False


def test_entity_keeps_null_apart_from_empty_string() -> None:
    body = {"data": [{"o.a": None, "o.b": ""}], "status": {"complete": True}}
    entity = doubao.entity_of("id", {}, body, "UTC")
    assert json.loads(entity["rows_json"]) == [[None, ""]]


def test_empty_result_still_has_columns_and_refresh_problem_is_stale() -> None:
    body = {
        "data": [],
        "annotation": {"measures": {"o.amount": {"title": "金额"}}},
        "status": {"rows": 0, "complete": True, "refresh": {"state": "failed"}},
    }
    entity = doubao.entity_of("id", {}, body, "UTC")
    assert json.loads(entity["columns_json"]) == [{"label": "金额", "kind": "measure"}]
    assert entity["rows_json"] == "[]" and entity["stale"] is True
