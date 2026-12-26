# ruff: noqa: F811  pytest


from __future__ import annotations

import json
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from sqlalchemy import create_engine, delete, insert, select

from core.settings import get_settings
from db.models import AiTenantPolicy, McpCallDetail, McpCallLog
from modules.cube_gateway import mcp_log
from modules.governance import log_retention
from tests.test_code_repository import (
    Env,
    env,  # noqa: F401
)

MCP = "/api/v1/mcp"
CALLS = "/api/v1/admin/mcp-calls"
SECRET = "机密客户-7731"
TABLE = McpCallLog.__table__


def test_summary_keeps_shape_not_values() -> None:
    arguments = {
        "model_id": "sales",
        "measures": ["orders.amount"],
        "dimensions": ["orders.region"],
        "filters": [
            {"member": "orders.customer", "operator": "equals", "values": [SECRET]},
            {"or": [{"member": "orders.city", "operator": "contains", "values": [SECRET]}]},
        ],
        "timeDimensions": [
            {"dimension": "orders.day", "granularity": "month", "dateRange": ["2026-01-01", SECRET]}
        ],
        "order": {"orders.amount": "desc"},
        "limit": 100,
        "sql": f"select * from t where name = '{SECRET}'",
        "search": SECRET,
    }
    summary = mcp_log.summarize(arguments)
    assert SECRET not in json.dumps(summary, ensure_ascii=False)
    assert summary["filters"] == [
        {"member": "orders.city", "operator": "contains"},
        {"member": "orders.customer", "operator": "equals"},
    ] or summary["filters"] == [
        {"member": "orders.customer", "operator": "equals"},
        {"member": "orders.city", "operator": "contains"},
    ]
    assert summary["measures"] == ["orders.amount"]
    assert summary["timeDimensions"] == [
        {"dimension": "orders.day", "granularity": "month", "dateRange": True}
    ]
    assert summary["limit"] == 100 and summary["sql_chars"] == len(arguments["sql"])
    assert "search" in summary["keys"] and "search" not in summary

    nested = mcp_log.summarize(
        {
            "model_id": "m",
            "query": {
                "measures": ["v.m"],
                "filters": [{"member": "v.d", "operator": "equals", "values": [SECRET]}],
            },
        }
    )
    assert nested["measures"] == ["v.m"] and SECRET not in json.dumps(nested, ensure_ascii=False)
    assert nested["keys"] == ["model_id", "query"]


def test_outcome_reads_status_and_error_codes() -> None:
    ok = {"structuredContent": {"status": {"outcome": "empty", "rows": 0, "complete": True}}}
    assert mcp_log.outcome_of(ok) == mcp_log.Outcome(status="empty", rows=0, truncated=False)
    cut = {"structuredContent": {"status": {"outcome": "ok", "rows": 5, "complete": False}}}
    assert mcp_log.outcome_of(cut).truncated is True
    err = {
        "isError": True,
        "content": [
            {"type": "text", "text": "等太久了"},
            {
                "type": "text",
                "text": json.dumps(
                    {"error": {"code": "UPSTREAM_UNAVAILABLE", "details": {"reason": "timeout"}}}
                ),
            },
        ],
    }
    out = mcp_log.outcome_of(err)
    assert (out.status, out.error_code, out.error) == (
        "timeout",
        "UPSTREAM_UNAVAILABLE",
        "等太久了",
    )


@pytest.fixture
def cleanup():
    tenants: list[str] = []
    yield tenants
    engine = create_engine(get_settings().database_url)
    with engine.begin() as conn:
        for tenant in tenants:
            conn.execute(delete(TABLE).where(TABLE.c.tenant_id.like(f"{tenant}%")))
            conn.execute(delete(AiTenantPolicy).where(AiTenantPolicy.tenant_id == tenant))
    engine.dispose()


def _enable(target: Env) -> None:
    with target.factory.begin() as session:
        session.add(
            AiTenantPolicy(
                tenant_id=target.tenant, enabled=True, model_ids=[], daily_token_quota=None
            )
        )


def _tool(target: Env, name: str, user: str = "owner", **arguments):
    body = {
        "jsonrpc": "2.0",
        "id": 1,
        "method": "tools/call",
        "params": {"name": name, "arguments": arguments},
    }
    return target.client.post(MCP, json=body, headers=target.auth(user))


def _logged(target: Env) -> list[dict]:
    mcp_log.WRITER.flush()
    with target.factory.begin() as session:
        rows = session.execute(
            select(TABLE).where(TABLE.c.tenant_id == target.tenant).order_by(TABLE.c.id)
        )
        return [dict(r._mapping) for r in rows]


def _seed(target: Env, *rows: dict) -> None:
    base = {
        "request_id": "r",
        "tenant_id": target.tenant,
        "actor_type": "user",
        "via": "pat",
        "status": "ok",
        "duration_ms": 10,
        "args_summary": {},
    }
    with target.factory.begin() as session:
        for row in rows:
            session.execute(insert(TABLE).values(base | row))


@pytest.mark.integration
def test_tools_call_is_logged(env: Env, cleanup) -> None:
    cleanup.append(env.tenant)

    assert _tool(env, "cube_list_models").status_code == 403
    _enable(env)
    assert _tool(env, "cube_list_models").status_code == 200
    filters = [{"member": "x.y", "operator": "equals", "values": [SECRET]}]
    failed = _tool(env, "cube_query", model_id="ghost_model", measures=["x.m"], filters=filters)
    assert failed.status_code == 200 and failed.json()["result"]["isError"] is True

    _tool(env, "no_such_tool")

    env.client.post(
        MCP,
        json={"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}},
        headers=env.auth(),
    )
    rows = _logged(env)
    assert [r["tool"] for r in rows] == [
        "cube_list_models",
        "cube_list_models",
        "cube_query",
        "no_such_tool",
    ]
    denied, listed, query, unknown = rows
    assert denied["status"] == "error" and denied["error_code"] == "FORBIDDEN"
    assert listed["status"] == "ok" and listed["actor_id"] == "owner" and listed["via"] == "login"
    assert query["status"] == "error" and query["error_code"]
    assert query["model_id"] == "ghost_model" and query["space_id"] is None
    assert query["args_summary"]["filters"] == [{"member": "x.y", "operator": "equals"}]
    assert SECRET not in json.dumps(query, default=str, ensure_ascii=False)
    assert unknown["status"] == "error" and unknown["error_code"] == "-32602"
    assert all(r["duration_ms"] >= 0 and r["request_id"] for r in rows)


@pytest.mark.integration
def test_log_write_failure_does_not_break_the_call(env: Env, cleanup, monkeypatch) -> None:
    cleanup.append(env.tenant)
    _enable(env)

    def broken(_url: str):
        raise RuntimeError("连接池满了")

    monkeypatch.setattr(mcp_log, "_engine", broken)
    dropped = mcp_log.WRITER.dropped
    response = _tool(env, "cube_list_models")
    assert response.status_code == 200 and "isError" not in response.json()["result"]
    assert _logged(env) == []
    assert mcp_log.WRITER.dropped == dropped + 1


@pytest.mark.integration
def test_viewer_sees_only_own_and_managed_space_calls(env: Env, cleanup) -> None:
    cleanup.append(env.tenant)
    _seed(
        env,
        {"actor_id": "writer", "tool": "cube_query", "model_id": "m1", "space_id": env.sid},
        {"actor_id": "outsider", "tool": "cube_query", "model_id": "m1", "space_id": env.sid},
        {"actor_id": "outsider", "tool": "cube_query", "model_id": "m2", "space_id": "elsewhere"},
        {"actor_id": "outsider", "tool": "report_get", "space_id": env.sid},
    )

    def seen(user: str, *, admin: bool = False, query: str = "") -> tuple[str, list[tuple]]:
        response = env.client.get(f"{CALLS}{query}", headers=env.auth(user, admin=admin))
        assert response.status_code == 200, response.text
        body = response.json()
        return body["scope"], sorted(
            ((i["actor_id"], i["model_id"]) for i in body["items"]), key=str
        )

    assert seen("writer")[1] == [("writer", "m1")]

    assert seen("writer", query="?user=outsider")[1] == []

    assert seen("owner") == ("spaces", [("outsider", "m1"), ("writer", "m1")])

    scope, items = seen("someone", admin=True)
    assert scope == "tenant" and len(items) == 4

    summary = env.client.get(f"{CALLS}/summary?group_by=user", headers=env.auth("writer")).json()
    assert [(r["key"], r["calls"]) for r in summary["rows"]] == [("writer", 1)]


@pytest.mark.integration
def test_other_tenant_admin_sees_none_of_this_tenants_calls(env: Env, cleanup) -> None:
    cleanup.append(env.tenant)
    _seed(env, {"actor_id": "writer", "tool": "cube_query", "model_id": "m1", "space_id": env.sid})
    headers = env.auth("intruder", admin=True, other_tenant=True)
    page = env.client.get(f"{CALLS}?user=writer", headers=headers)
    assert page.status_code == 200, page.text
    assert page.json()["items"] == []
    summary = env.client.get(f"{CALLS}/summary?group_by=model", headers=headers)
    assert summary.status_code == 200 and summary.json()["rows"] == []


@pytest.mark.integration
def test_summary_counts_calls_errors_and_latency(env: Env, cleanup) -> None:
    cleanup.append(env.tenant)
    _seed(
        env,
        *[{"actor_id": "a", "tool": "cube_query", "model_id": "m1", "duration_ms": 100}] * 3,
        {"actor_id": "a", "tool": "cube_query", "model_id": "m1", "status": "timeout"},
        {"actor_id": "b", "tool": "cube_values", "model_id": "m2", "status": "error"},
        {"actor_id": "b", "tool": "cube_list_models"},
    )
    response = env.client.get(f"{CALLS}/summary?group_by=model", headers=env.auth("x", admin=True))
    rows = {r["key"]: r for r in response.json()["rows"]}

    assert set(rows) == {"m1", "m2"}
    assert (rows["m1"]["calls"], rows["m1"]["errors"], rows["m1"]["p50_ms"]) == (4, 1, 100)
    assert (rows["m2"]["calls"], rows["m2"]["errors"]) == (1, 1)


@pytest.mark.integration
def test_page_cursor_walks_back(env: Env, cleanup) -> None:
    cleanup.append(env.tenant)
    _seed(env, *[{"actor_id": "a", "tool": f"t{i}"} for i in range(5)])
    headers = env.auth("x", admin=True)
    first = env.client.get(f"{CALLS}?limit=3", headers=headers).json()
    assert [i["tool"] for i in first["items"]] == ["t4", "t3", "t2"]
    rest = env.client.get(f"{CALLS}?limit=3&before={first['next_cursor']}", headers=headers).json()
    assert [i["tool"] for i in rest["items"]] == ["t1", "t0"] and rest["next_cursor"] is None


@pytest.mark.integration
def test_retention_purges_old_calls_across_tenants(env: Env, cleanup) -> None:
    cleanup.append(env.tenant)
    old = datetime.now(timezone.utc) - timedelta(days=400)
    tag = uuid.uuid4().hex[:6]
    _seed(
        env,
        {"actor_id": "a", "tool": f"old{tag}", "occurred_at": old},
        {"actor_id": "a", "tool": f"new{tag}"},
    )

    with env.factory() as session:
        log_retention.purge_mcp_calls(session, datetime.now(timezone.utc) - timedelta(days=365))
    assert [r["tool"] for r in _logged(env)] == [f"new{tag}"]


def test_redact_hides_tokens_and_secret_keys() -> None:
    value = {
        "model_id": "m",
        "api_key": "sk-123",
        "nested": [{"Authorization": "x", "password": "p", "keep": SECRET}],
        "note": "Bearer abc.def.ghi 和 pat_ABCDEFGH12345678",
        "filters": [{"member": "a.b", "values": [SECRET]}],
    }
    out = mcp_log.redact(value)
    text = json.dumps(out, ensure_ascii=False)
    for leaked in ("sk-123", "abc.def", "pat_ABCDEFGH", '"x"', '"p"'):
        assert leaked not in text

    assert out["filters"][0]["values"] == [SECRET] and out["nested"][0]["keep"] == SECRET


def test_clip_keeps_first_100_rows_and_64kb() -> None:
    rows = [{"a": i} for i in range(150)]
    kept, cut = mcp_log.clip({"data": rows, "status": {"rows": 150}})
    assert cut and len(kept["data"]) == 100 and kept["data"][-1] == {"a": 99}
    assert mcp_log.clip({"data": rows[:100]}) == ({"data": rows[:100]}, False)
    big, cut = mcp_log.fit({"data": ["x" * 1000] * 100})
    assert cut and set(big) == {"truncated_text"}
    assert len(big["truncated_text"].encode()) <= mcp_log.BYTE_LIMIT
    small, cut = mcp_log.fit({"data": [1, 2]})
    assert (small, cut) == ({"data": [1, 2]}, False)


def _entry(tag: str) -> mcp_log.Entry:
    call = mcp_log.Call("t", "user", "u", "pat", None, tag, {}, None)
    return mcp_log.Entry("url", "r", call, mcp_log.Outcome(), 1, {}, False, None, False)


def _quiet_writer(monkeypatch, written: list) -> mcp_log.Writer:

    writer = mcp_log.Writer()
    writer._pid = __import__("os").getpid()
    monkeypatch.setattr(mcp_log, "_write", lambda batch: written.extend(e.call.tool for e in batch))
    return writer


def test_queue_full_drops_oldest_and_counts(monkeypatch) -> None:
    written: list = []
    writer = _quiet_writer(monkeypatch, written)
    writer.MAX = 3
    for i in range(5):
        writer.put(_entry(f"t{i}"))
    assert writer.dropped == 2 and writer.pending() == 3
    writer.flush()
    assert written == ["t2", "t3", "t4"] and writer.pending() == 0


def test_write_failure_drops_batch_and_counts(monkeypatch) -> None:
    writer = _quiet_writer(monkeypatch, [])

    def down(batch):
        raise RuntimeError("数据库不可用")

    monkeypatch.setattr(mcp_log, "_write", down)
    writer.BATCH = 2
    for i in range(3):
        writer.put(_entry(f"t{i}"))
    writer.flush()

    assert writer.dropped == 2 and writer.pending() == 1


def test_put_never_waits_for_a_slow_database(monkeypatch) -> None:
    import time as _time

    monkeypatch.setattr(mcp_log, "_write", lambda batch: _time.sleep(2))
    writer = mcp_log.Writer()
    writer.BATCH = 1
    started = _time.monotonic()
    for i in range(50):
        writer.put(_entry(f"t{i}"))
    assert _time.monotonic() - started < 0.2


def test_process_exit_flushes_queue(tmp_path) -> None:

    import subprocess
    import sys

    out = tmp_path / "written.txt"
    code = f"""
from modules.cube_gateway import mcp_log
mcp_log.Writer.INTERVAL = 3600
mcp_log._write = lambda batch: open({str(out)!r}, "a").write("".join(e.call.tool + "\\n" for e in batch))
for i in range(7):
    c = mcp_log.Call("t", "user", "u", "pat", None, f"t{{i}}", {{}}, None)
    mcp_log.WRITER.put(mcp_log.Entry("u", "r", c, mcp_log.Outcome(), 1, {{}}, False, None, False))
"""
    subprocess.run([sys.executable, "-c", code], check=True, cwd=str(Path(__file__).parents[1]))
    assert out.read_text().split() == [f"t{i}" for i in range(7)]


@pytest.mark.integration
def test_tool_call_latency_unaffected_by_slow_log_writes(env: Env, cleanup, monkeypatch) -> None:
    import time as _time

    cleanup.append(env.tenant)
    _enable(env)
    assert _tool(env, "cube_list_models").status_code == 200
    monkeypatch.setattr(mcp_log, "_write", lambda batch: _time.sleep(3))
    monkeypatch.setattr(mcp_log.Writer, "BATCH", 1)
    started = _time.monotonic()
    for _ in range(3):
        assert _tool(env, "cube_list_models").status_code == 200
    assert _time.monotonic() - started < 2.5


@pytest.mark.integration
def test_detail_has_full_arguments_and_clipped_result(env: Env, cleanup) -> None:
    cleanup.append(env.tenant)
    _enable(env)
    filters = [{"member": "x.y", "operator": "equals", "values": [SECRET]}]
    _tool(env, "cube_query", model_id="ghost", measures=["x.m"], filters=filters, api_key="sk-9")
    _tool(env, "cube_list_models")
    query, listed = _logged(env)
    headers = env.auth("owner")
    body = env.client.get(f"{CALLS}/{query['id']}", headers=headers).json()
    assert body["arguments"]["filters"][0]["values"] == [SECRET]
    assert body["arguments"]["api_key"] == mcp_log.HIDDEN
    assert body["result"]["isError"] is True and body["result_truncated"] is False

    page = env.client.get(CALLS, headers=headers).json()
    assert all("arguments" not in i and "result" not in i for i in page["items"])
    listed_body = env.client.get(f"{CALLS}/{listed['id']}", headers=headers).json()
    assert isinstance(listed_body["result"], dict)


@pytest.mark.integration
def test_detail_visibility_space_admin_and_attacks(env: Env, cleanup) -> None:
    cleanup.append(env.tenant)
    _seed(
        env,
        {"actor_id": "outsider", "tool": "q1", "model_id": "m1", "space_id": env.sid},
        {"actor_id": "outsider", "tool": "q2", "model_id": "m2", "space_id": "elsewhere"},
        {"actor_id": "writer", "tool": "q3", "model_id": "m1", "space_id": env.sid},
    )
    ids = {r["tool"]: r["id"] for r in _logged(env)}
    with env.factory.begin() as session:
        for cid in ids.values():
            session.execute(
                insert(McpCallDetail.__table__).values(
                    call_id=cid, tenant_id=env.tenant, arguments={"v": SECRET}, result={"rows": 1}
                )
            )

    def status(user: str, tool: str, *, admin=False, other=False, query="") -> int:
        headers = env.auth(user, admin=admin, other_tenant=other)
        return env.client.get(f"{CALLS}/{ids[tool]}{query}", headers=headers).status_code

    assert status("owner", "q1") == 200
    assert env.client.get(f"{CALLS}/{ids['q1']}", headers=env.auth("owner")).json()[
        "arguments"
    ] == {"v": SECRET}
    assert status("owner", "q2") == 404

    assert status("writer", "q3") == 200 and status("writer", "q1") == 404

    assert status("x", "q2", admin=True) == 200
    assert status("x", "q2", admin=True, query="?mine=true") == 404

    assert status("intruder", "q1", admin=True, other=True) == 404

    tools = lambda q, u="owner": sorted(  # noqa: E731
        i["tool"] for i in env.client.get(f"{CALLS}{q}", headers=env.auth(u)).json()["items"]
    )
    assert tools(f"?space={env.sid}") == ["q1", "q3"]
    assert tools("?space=elsewhere") == []
    assert tools(f"?space={env.sid}", "writer") == ["q3"]

    mine = env.client.get(f"{CALLS}?mine=true", headers=env.auth("owner")).json()
    assert mine["scope"] == "self" and mine["items"] == []


@pytest.mark.integration
def test_summary_by_day(env: Env, cleanup) -> None:
    cleanup.append(env.tenant)
    now = datetime.now(timezone.utc)
    _seed(
        env,
        {"actor_id": "a", "tool": "t", "occurred_at": now - timedelta(days=2)},
        {"actor_id": "a", "tool": "t", "occurred_at": now - timedelta(days=2)},
        {"actor_id": "a", "tool": "t", "occurred_at": now, "status": "error"},
    )
    rows = env.client.get(
        f"{CALLS}/summary?group_by=day", headers=env.auth("x", admin=True)
    ).json()["rows"]
    assert [r["calls"] for r in rows] == [2, 1] and rows[0]["key"] < rows[1]["key"]
    assert rows[1]["errors"] == 1 and len(rows[0]["key"]) == 10


@pytest.mark.integration
def test_retention_uses_mcp_days_and_cascades_detail(env: Env, cleanup) -> None:
    cleanup.append(env.tenant)
    tag = uuid.uuid4().hex[:6]
    _seed(
        env,
        {
            "actor_id": "a",
            "tool": f"old{tag}",
            "occurred_at": datetime.now(timezone.utc) - timedelta(days=200),
        },
    )
    (row,) = _logged(env)
    detail = McpCallDetail.__table__
    with env.factory.begin() as session:
        session.execute(insert(detail).values(call_id=row["id"], tenant_id=env.tenant))

    assert log_retention.LogRetentionOut().mcp_log_days == 180
    with env.factory() as session:
        log_retention.purge_mcp_calls(session, datetime.now(timezone.utc) - timedelta(days=180))
    assert _logged(env) == []
    with env.factory.begin() as session:
        assert session.execute(select(detail).where(detail.c.call_id == row["id"])).first() is None
