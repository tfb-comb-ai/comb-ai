from __future__ import annotations

import datetime as dt
import json
import re
import time

import pytest
from sqlalchemy import select, text

from apps.api import mcp_source, tenant_gate
from apps.api.routers import sql as sql_router
from contracts.errors import ForbiddenError
from db.models import McpCallDetail, McpCallLog
from db.oauth_models import OAuthClient
from modules.codebase.profiling import MASK, mask_sensitive_tokens
from modules.cube_gateway import mcp_log
from modules.data_platform import external_sql
from modules.governance.mcp_oauth import covers, expand_scopes
from modules.governance.tokens import Principal
from tests.test_mcp_oauth import World, _pkce, _query, _register, world  # noqa: F401
from tests.test_mcp_oauth_device_flow import _begin, _decide, _device_client, _lookup, _poll
from tests.test_mcp_oauth_policy import Tenants, _approve, _cimd, _drop, _info, tenants  # noqa: F401
from tests.test_mcp_oauth_scopes import _call as oauth_call
from tests.test_mcp_oauth_scopes import _connect_groups, _listed
from tests.test_pat_scopes import _issue

NAME = mcp_source.NAME


def test_source_scope_is_not_part_of_read() -> None:

    assert "mcp:source" not in expand_scopes(["mcp:read"])
    assert not covers(["mcp:read"], "mcp:source")
    assert covers(["mcp:read", "mcp:source"], "mcp:source")


def test_cells_are_json_safe_and_capped() -> None:

    cells = [
        mcp_source._cell(v)
        for v in (
            dt.date(2026, 1, 2),
            dt.datetime(2026, 1, 2, 3, 4),
            b"\x00" * 500,
            {"k": "v" * 500},
            float("nan"),
            2**70,
            None,
            True,
            3,
            1.5,
        )
    ]
    json.dumps(cells, allow_nan=False)
    assert all(len(c) <= mcp_source.MAX_VALUE_CHARS + 1 for c in cells if isinstance(c, str))
    assert cells[0] == "2026-01-02" and cells[5] == str(2**70)
    assert cells[6:] == [None, True, 3, 1.5]


def test_personal_data_in_logged_sql_is_replaced() -> None:

    sql = (
        "SELECT t_13800138000, created_at FROM users WHERE phone = '13800138000' "
        "AND mail = 'a.b@x.com' AND id_no IN ('11010119900307123X', 6222020200112233445) "
        "AND note LIKE '%+8613900139000%' AND day = 20261219 AND amount > 1380013800"
    )
    logged = mcp_source.loggable_arguments({"sql": sql, "limit": 5})
    assert logged == {
        "sql": (
            f"SELECT t_13800138000, created_at FROM users WHERE phone = '{MASK}' "
            f"AND mail = '{MASK}' AND id_no IN ('{MASK}', {MASK}) "
            f"AND note LIKE '%{MASK}%' AND day = 20261219 AND amount > 1380013800"
        ),
        "limit": 5,
    }
    assert mcp_source.loggable_arguments("not a dict") == "not a dict"


def test_masking_a_huge_sql_does_not_stall() -> None:

    started = time.monotonic()
    logged = mcp_source.loggable_arguments({"sql": "/" * 1_000_000})
    assert logged == {"sql": "/" * mcp_source.MAX_SQL_CHARS}

    assert mask_sensitive_tokens("/" * 100_000) == "/" * 100_000
    assert time.monotonic() - started < 5
    assert mask_sensitive_tokens("x " + "a" * 64 + "@x.com") == f"x {MASK}"


def test_columns_that_look_personal_are_masked() -> None:

    names = ["n", "mobile", "contact", "note", "half"]
    rows = [
        [1, "x", "13800138000", "abc", "a@example.com"],
        [2, "y", "13900139000", "def", "plain"],
        [3, None, None, None, None],
    ]
    assert mcp_source._masked(names, rows) == {1, 2, 4}
    assert mcp_source._masked(["count", "day"], [[13, 20261219]]) == set()


def test_other_tenants_need_the_console_to_be_open(monkeypatch) -> None:

    admin = Principal(actor_type="user", actor_id="a", role="admin", tenant_id="acme")
    monkeypatch.setattr(tenant_gate, "family", lambda _path, _method: None)
    assert mcp_source.listable(None, admin) is False  # type: ignore[arg-type]
    with pytest.raises(ForbiddenError):
        mcp_source.call(None, admin, {"sql": "SELECT 1"}, space_id=None)  # type: ignore[arg-type]
    monkeypatch.setattr(tenant_gate, "family", lambda _path, _method: object())
    assert mcp_source.listable(None, admin) is True  # type: ignore[arg-type]


def _mcp(client, headers, method, params=None):
    response = client.post(
        "/api/v1/mcp",
        json={"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}},
        headers=headers,
    )
    assert response.status_code == 200, response.text
    return response.json()["result"]


def _names(client, headers) -> set[str]:
    return {t["name"] for t in _mcp(client, headers, "tools/list")["tools"]}


def _run(client, headers, sql: str, **arguments):
    return _mcp(
        client, headers, "tools/call", {"name": NAME, "arguments": {"sql": sql, **arguments}}
    )


def _why(result) -> str:
    assert result.get("isError"), result
    return result["content"][0]["text"]


def _space(client, headers, name: str) -> str:
    created = client.post("/api/v1/spaces", json={"name": name}, headers=headers)
    assert created.status_code == 201, created.text
    return created.json()["id"]


def _connection(db, space: str, *, code: str, id: str, database: str | None = None) -> None:
    url = db.engine.url
    if database is not None:
        url = url.set(database=database)
    db.execute(
        text(
            "INSERT INTO data_connection (id,tenant_id,name,description,kind,dsn,default_schema,"
            "read_only,enabled,last_check_error,space_id,code) VALUES "
            "(:id,'default','数据源','','postgresql',:dsn,'public',true,true,'',:space,:code)"
        ),
        {
            "id": id,
            "code": code,
            "dsn": url.render_as_string(hide_password=False),
            "space": space,
        },
    )
    db.commit()


@pytest.fixture
def builder(connection_api):

    client, auth, _source, table, db = connection_api
    headers = auth("builder")
    space = _space(client, headers, "建模组")
    code = "src_" + table
    _connection(db, space, code=code, id=code)
    yield client, auth, headers, space, code, db

    db.rollback()
    db.execute(
        text("DELETE FROM data_connection WHERE id IN (:a, :b, :c)"),
        {"a": code, "b": f"secret_{code}", "c": f"{code}__2"},
    )
    db.commit()


def _member(client, auth, headers, space: str, name: str, role: str) -> dict:

    roles = client.get(f"/api/v1/spaces/{space}/roles", headers=headers).json()
    member = auth(name)
    client.get("/api/v1/spaces", headers=member)
    me = client.get("/api/v1/auth/me", headers=member).json()["actor_id"]
    added = client.put(
        f"/api/v1/spaces/{space}/members/{me}",
        json={"actions": [], "role_ids": [next(r["id"] for r in roles if r["name"] == role)]},
        headers=headers,
    )
    assert added.status_code == 200, added.text
    return member


@pytest.mark.integration
def test_only_people_who_can_use_the_sql_console_get_it(builder) -> None:
    client, auth, headers, space, code, db = builder
    assert NAME in _names(client, headers)
    got = _run(client, headers, "SELECT 1 AS n", connection=code, space_id=space)
    assert not got.get("isError"), got
    assert got["structuredContent"]["rows"] == [[1]]
    assert got["structuredContent"]["masked"] == []
    assert "not a certified metric" in got["structuredContent"]["note"]
    personal = _run(
        client,
        headers,
        "SELECT 1 AS n, 'x' AS mobile, '13800138000' AS contact, NULL AS email, 'abc' AS note",
        connection=code,
        space_id=space,
    )["structuredContent"]
    assert personal["masked"] == ["mobile", "contact", "email"]
    assert personal["rows"] == [[1, MASK, MASK, None, "abc"]]

    reader = _member(client, auth, headers, space, "reader", "报表用户")
    assert space in {s["id"] for s in client.get("/api/v1/spaces", headers=reader).json()}

    for other in (reader, auth("loner")):
        assert NAME not in _names(client, other)
        for arguments in ({}, {"connection": code, "space_id": space}):
            _why(_run(client, other, "SELECT 1 AS n", **arguments))
    ran = db.execute(
        text("SELECT actor_id, sql, connection_id, status, row_count FROM sql_query_history")
    ).all()
    mine = [r for r in ran if r.connection_id == code]

    assert sorted((r.sql, r.status, r.row_count) for r in mine) == [
        ("SELECT 1 AS n", "success", 1),
        (
            "SELECT 1 AS n, 'x' AS mobile, '13800138000' AS contact, NULL AS email, 'abc' AS note",
            "success",
            1,
        ),
    ]


@pytest.mark.integration
def test_the_connection_itself_must_be_usable(builder, monkeypatch) -> None:

    client, auth, headers, space, code, db = builder
    analyst = _member(client, auth, headers, space, "analyst", "数据分析师")
    where = {"connection": code, "space_id": space}
    assert NAME in _names(client, analyst)
    connected: list[str] = []
    real = external_sql.db_engine.read_arrow

    def read(spec, *args, **kwargs):
        connected.append(spec.id)
        return real(spec, *args, **kwargs)

    monkeypatch.setattr(external_sql.db_engine, "read_arrow", read)
    assert not _run(client, analyst, "SELECT 1 AS n", **where).get("isError")
    assert connected == [code]
    hidden = client.put(
        f"/api/v1/spaces/{space}/resources/connection/{code}/access",
        headers=headers,
        json={"inherit": False, "grants": [], "expected_revision": 0},
    )
    assert hidden.status_code == 200, hidden.text

    ran = text("SELECT count(*) FROM sql_query_history WHERE connection_id = :c")
    before = db.execute(ran, {"c": code}).scalar()
    db.commit()

    assert "访问权限" in _why(_run(client, analyst, "SELECT 1 AS n", **where))
    assert db.execute(ran, {"c": code}).scalar() == before
    db.commit()

    monkeypatch.setattr(sql_router, "require_resource", lambda *_args, **_kwargs: None)
    assert "访问权限" in _why(_run(client, analyst, "SELECT 1 AS n", **where))
    assert connected == [code]


@pytest.mark.integration
def test_connections_of_other_spaces_are_out_of_reach(builder) -> None:
    client, auth, headers, space, code, db = builder
    stranger = auth("stranger")
    theirs = _space(client, stranger, "别的组")
    _connection(db, theirs, code="secret_db", id=f"secret_{code}")
    for arguments in (
        {"connection": "secret_db"},
        {"connection": "secret_db", "space_id": theirs},
        {"connection": "secret_db", "space_id": space},
        {"connection": f"secret_{code}"},
        {"connection": f"secret_{code}", "space_id": space},
    ):
        assert "not " in _why(_run(client, headers, "SELECT 1 AS n", **arguments)), arguments
    assert not _run(client, stranger, "SELECT 1 AS n", connection="secret_db", space_id=theirs).get(
        "isError"
    )


@pytest.mark.integration
def test_a_code_that_equals_another_connections_id_stays_in_its_space(builder) -> None:

    client, _auth, headers, space, code, db = builder
    second = _space(client, headers, "第二个组")
    _connection(db, second, code=code, id=f"{code}__2", database="postgres")
    sql = "SELECT current_database()::text AS d"
    here = _run(client, headers, sql, connection=code, space_id=space)["structuredContent"]
    there = _run(client, headers, sql, connection=code, space_id=second)["structuredContent"]
    assert here["rows"] == [[db.engine.url.database]] and there["rows"] == [["postgres"]]
    assert "several spaces" in _why(_run(client, headers, sql, connection=code))


@pytest.mark.integration
def test_only_one_read_only_select_through_the_console_gate(builder) -> None:
    client, _auth, headers, space, code, db = builder
    table = code.removeprefix("src_")
    for sql in (
        f'DELETE FROM "{table}"',
        "SELECT 1; SELECT 2",
        f'WITH gone AS (DELETE FROM "{table}" RETURNING 1) SELECT * FROM gone',
        f'CREATE TABLE copied AS SELECT * FROM "{table}"',
        "SELECT pg_sleep(0) INTO copied",
    ):
        refused = _why(_run(client, headers, sql, connection=code, space_id=space))
        console = client.post(
            "/api/v1/sql", json={"sql": sql, "connection_id": code}, headers=headers
        )

        assert console.status_code >= 400 and console.json()["error"]["message"] == refused, sql
    assert db.execute(text(f'SELECT count(*) FROM "{table}"')).scalar() == 1


@pytest.mark.integration
def test_rows_values_and_result_size_are_capped(builder, monkeypatch) -> None:
    client, _auth, headers, space, code, _db = builder
    where = {"connection": code, "space_id": space}
    series = "SELECT n, repeat('x', 500) AS long FROM generate_series(1, 300) AS n"
    body = _run(client, headers, series, **where)["structuredContent"]
    assert len(body["rows"]) == 50 and len(body["rows"][0][1]) == 201
    assert body["status"] == {"outcome": "ok", "rows": 50, "complete": False}
    body = _run(client, headers, series, limit=200, **where)["structuredContent"]
    assert len(body["rows"]) == 200
    for bad in ({"limit": 201}, {"limit": 0}, {"max_rows": 9999}, {"connection": 5}):
        _why(_run(client, headers, series, **({**where, **bad})))

    monkeypatch.setattr(mcp_source, "MAX_RESULT_CHARS", 2_000)
    body = _run(client, headers, series, limit=200, **where)["structuredContent"]
    assert 0 < len(body["rows"]) < 15 and body["status"]["complete"] is False
    empty = _run(client, headers, "SELECT 1 AS n WHERE false", **where)["structuredContent"]
    assert empty["status"] == {"outcome": "empty", "rows": 0, "complete": True}


@pytest.mark.integration
def test_a_slow_query_is_stopped(builder, monkeypatch) -> None:
    client, _auth, headers, space, code, _db = builder
    monkeypatch.setattr(mcp_source, "TIMEOUT_SECONDS", 1)
    started = time.monotonic()
    _why(_run(client, headers, "SELECT pg_sleep(20)::text AS s", connection=code, space_id=space))
    assert time.monotonic() - started < 10


@pytest.mark.integration
def test_assistant_gets_it_only_after_declaring_it(builder) -> None:

    client, _auth, headers, space, code, _db = builder
    old = {**headers, "X-Shuzi-Via": "assistant"}
    new = {**old, mcp_source.ASSISTANT_TOOLS_HEADER: f"other, {NAME}"}
    assert NAME not in _names(client, old) and NAME in _names(client, new)
    where = {"connection": code, "space_id": space}
    assert "assistant version" in _why(_run(client, old, "SELECT 1 AS n", **where))
    assert not _run(client, new, "SELECT 1 AS n", **where).get("isError")


@pytest.mark.integration
def test_tokens_need_the_source_group(world: World, monkeypatch, caplog) -> None:  # noqa: F811
    w = world
    monkeypatch.setattr(w, "user", w.admin)
    client = _register(w)
    _, read = _connect_groups(w, client, "mcp:read")
    read_pat, _ = _issue(w, ["mcp:read"])
    for token in (read["access_token"], read_pat):
        assert NAME not in _listed(w, token)
        assert oauth_call(w, token, NAME, {"sql": "SELECT 1 AS n"}).status_code == 403

    open_pat, _ = _issue(w, None)
    assert NAME not in _listed(w, open_pat) and "cube_list_models" in _listed(w, open_pat)
    refused = oauth_call(w, open_pat, NAME, {"sql": "SELECT 1 AS n"})
    assert refused.status_code == 403 and "mcp:source" in refused.text
    assert "WWW-Authenticate" not in refused.headers

    _, source = _connect_groups(w, client, "mcp:read mcp:source", keep=["mcp:source"])
    assert source["scope"] == "mcp:source"
    source_pat, _ = _issue(w, ["mcp:source"])
    sql = f"SELECT 1 AS n /* {w.tag} */"
    for token in (source["access_token"], source_pat):
        assert _listed(w, token) == {NAME}
        ran = oauth_call(w, token, NAME, {"sql": sql}).json()["result"]
        assert ran["structuredContent"]["rows"] == [[1]], ran
        assert oauth_call(w, token, "cube_list_models").status_code == 403

    leak = "SELECT 'phone-' || 13800138000 AS n"
    assert "phone-13800138000" in oauth_call(w, source_pat, NAME, {"sql": leak}).text
    with caplog.at_level("WARNING", logger="apps.api.routers.mcp"):
        broken = oauth_call(w, source_pat, NAME, {"sql": "SELECT CAST('a' || 'b' AS INT) AS n"})
    assert broken.json()["result"]["isError"]

    lines = [r.getMessage() for r in caplog.records if f"tool={NAME}" in r.getMessage()]
    assert lines and all(re.fullmatch(r".*: [A-Z_]+", line) for line in lines), lines

    mcp_log.WRITER.flush()
    with w.factory() as s:
        rows = s.execute(
            select(McpCallLog, McpCallDetail)
            .join(McpCallDetail, McpCallDetail.call_id == McpCallLog.id)
            .where(McpCallLog.actor_id == w.admin.id, McpCallLog.tool == NAME)
            .order_by(McpCallLog.id)
        ).all()
    logged = [(c.via, c.client_id, c.rows, d.arguments) for c, d in rows if c.status == "ok"]
    assert logged == [
        ("oauth", client["client_id"], 1, {"sql": sql}),
        ("pat", None, 1, {"sql": sql}),
        ("pat", None, 1, {"sql": leak.replace("13800138000", MASK)}),
    ]
    ok = {"status": {"outcome": "ok", "rows": 1, "complete": True}}
    assert [d.result for c, d in rows if c.status == "ok"] == [ok] * 3
    failed, detail = rows[-1]
    assert failed.status == "error" and failed.error_code
    assert failed.error is None
    assert detail.result == {"error": {"code": failed.error_code}}


@pytest.mark.integration
def test_a_token_does_not_replace_the_users_own_permission(world: World) -> None:  # noqa: F811

    w = world
    _, tokens = _connect_groups(w, _register(w), "mcp:source")
    assert NAME not in _listed(w, tokens["access_token"])
    refused = oauth_call(w, tokens["access_token"], NAME, {"sql": "SELECT 1 AS n"})
    assert refused.json()["result"]["isError"] is True


@pytest.mark.integration
def test_consent_page_never_ticks_it_for_the_user(tenants: Tenants, monkeypatch) -> None:  # noqa: F811

    t, w = tenants, tenants.w
    everything = "mcp:read mcp:source mcp:write"
    client_id = _register(w)["client_id"]
    info = _info(w, t.member, client_id, everything)
    assert "mcp:source" in info["groups"] and "mcp:source" not in info["checked"]
    _, tokens = _connect_groups(w, {"client_id": client_id}, everything)
    assert tokens["scope"] == "mcp:read mcp:write"

    _connect_groups(w, {"client_id": client_id}, everything, keep=["mcp:query", "mcp:source"])
    assert _info(w, t.member, client_id, everything)["checked"] == ["mcp:query", "mcp:source"]

    alone = _register(w)["client_id"]
    assert _info(w, t.member, alone, "mcp:source")["checked"] == ["mcp:source"]

    trusted = _cimd(w, monkeypatch)
    try:
        assert t.policy(t.admin, trusted_hosts=["client.example"]).status_code == 200
        assert _info(w, t.member, trusted)["skip"] == "trusted_host"
        assert _info(w, t.member, trusted, everything)["skip"] is None
        _approve(w, t.member, trusted, everything, keep=["mcp:source"])
        assert _info(w, t.member, trusted, everything)["skip"] == "trusted_host"
    finally:
        _drop(w, trusted)


@pytest.mark.integration
def test_device_grant_does_not_hand_it_out_silently(world: World) -> None:  # noqa: F811
    w = world
    client_id = _device_client(w)["client_id"]
    begun = _begin(w, client_id, scope="mcp:read mcp:source")
    info = _lookup(w, w.user, begun["user_code"]).json()
    assert "mcp:source" in info["groups"] and "mcp:source" not in info["checked"]
    assert _decide(w, w.user, begun["user_code"]).status_code == 204
    assert _poll(w, client_id, begun["device_code"]).json()["scope"] == "mcp:read"


@pytest.mark.integration
def test_tenant_policy_and_client_limit_cover_it(tenants: Tenants) -> None:  # noqa: F811

    t, w = tenants, tenants.w
    client_id = _register(w)["client_id"]
    _, tokens = _connect_groups(
        w, {"client_id": client_id}, "mcp:query mcp:source", keep=["mcp:query", "mcp:source"]
    )
    access = tokens["access_token"]

    def status() -> int:
        return oauth_call(w, access, NAME, {"sql": "SELECT 1 AS n"}).status_code

    assert status() == 200
    assert t.policy(t.admin, member_scopes=["mcp:read"]).status_code == 200
    assert status() == 403
    assert _info(w, t.member, client_id, "mcp:query mcp:source")["groups"] == ["mcp:query"]
    assert t.policy(t.admin, member_scopes=None).status_code == 200
    assert status() == 200
    with w.factory.begin() as s:
        s.get(OAuthClient, client_id).max_scopes = ["mcp:read"]
    assert status() == 403
