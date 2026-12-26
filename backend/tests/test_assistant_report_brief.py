from __future__ import annotations

import pytest

from modules.codebase.codecs import report_id
from tests.test_code_deploy import (  # noqa: F401  pytest
    chart,
    codes,
    dataset,
    default_env,
    env,
    model,
    request,
    run,
    ship,
)
from tests.test_code_repository import Env

pytestmark = pytest.mark.integration


def _mcp(env: Env, body: dict, space: str | None, user: str = "owner"):  # noqa: F811
    headers = env.auth(user) | ({"X-Shuzi-Space": space} if space else {})
    response = env.client.post(
        "/api/v1/mcp", json={"jsonrpc": "2.0", "id": 1, **body}, headers=headers
    )
    assert response.status_code == 200, response.text
    return response.json()


def test_the_assistant_can_read_what_a_dashboard_contains(env: Env) -> None:  # noqa: F811
    sales, finance = codes(env)
    monthly = chart(env)
    query = monthly["config"]["metricQuery"] | {
        "metrics": ["revenue_n"],
        "dimensions": ["revenue_name"],
        "filters": {
            "dimensions": {
                "id": "f",
                "and": [
                    {
                        "id": "r",
                        "target": {"fieldId": "revenue_name"},
                        "operator": "equals",
                        "values": ["华东"],
                    }
                ],
            }
        },
    }
    monthly = monthly | {"config": monthly["config"] | {"metricQuery": query}}
    board = {
        "kind": "dashboard",
        "config": {
            "tiles": [
                {
                    "type": "saved_chart",
                    "uuid": "t1",
                    "x": 0,
                    "y": 0,
                    "w": 6,
                    "h": 3,
                    "properties": {
                        "title": "",
                        "savedChartUuid": report_id(env.sid, "chart", "monthly"),
                    },
                }
            ],
            "filters": {"dimensions": [], "metrics": []},
            "tabs": [],
        },
    }
    ship(
        env,
        [
            ("dataset", sales, dataset(env), {}),
            ("model", finance, model(env), {}),
            ("chart", "monthly", monthly, {"name": "月度成交"}),
            ("dashboard", "overview", board, {"name": "经营总览"}),
        ],
    )
    assert run(env, request(env)).status == "succeeded"

    listed = _mcp(env, {"method": "tools/list", "params": {}}, env.sid)
    assert "report_get" in [tool["name"] for tool in listed["result"]["tools"]]

    assert "space_list" not in [tool["name"] for tool in listed["result"]["tools"]]

    [query_tool] = [t for t in listed["result"]["tools"] if t["name"] == "cube_query"]
    assert "responseFormat" not in str(query_tool)

    call = {
        "method": "tools/call",
        "params": {
            "name": "report_get",
            "arguments": {"report_id": report_id(env.sid, "dashboard", "overview")},
        },
    }
    brief = _mcp(env, call, env.sid)["result"]["structuredContent"]
    assert brief["kind"] == "dashboard" and brief["name"] == "经营总览"

    assert brief["space_id"] == env.sid
    assert brief["space"]["id"] == env.sid and brief["space"]["kind"] == "team"
    assert brief["space"]["mine"] is True and brief["space"]["display_name"]
    [tile] = brief["charts"]
    assert tile["title"] == "月度成交"
    assert (tile["model_id"], tile["view"]) == (finance, "revenue")
    assert tile["metrics"] == ["revenue.n"] and tile["dimensions"] == ["revenue.name"]
    assert tile["filters"] == [{"field": "revenue.name", "operator": "equals", "values": ["华东"]}]

    refused = _mcp(env, call, "00000000-0000-0000-0000-000000000000")["result"]
    assert (
        refused["isError"] is True
        and "is not in the space this client is bound to" in refused["content"][0]["text"]
    )
    missing = _mcp(
        env, call | {"params": {"name": "report_get", "arguments": {"report_id": "nope"}}}, None
    )["result"]
    assert missing["isError"] is True


def test_a_stranger_cannot_learn_a_reports_name(env: Env) -> None:  # noqa: F811

    secret = "绝密经营总览-ZZZ"
    board = {
        "kind": "dashboard",
        "config": {"tiles": [], "filters": {"dimensions": [], "metrics": []}, "tabs": []},
    }
    ship(env, [("dashboard", "secret_board", board, {"name": secret})])
    assert run(env, request(env)).status == "succeeded"
    call = {
        "method": "tools/call",
        "params": {
            "name": "report_get",
            "arguments": {"report_id": report_id(env.sid, "dashboard", "secret_board")},
        },
    }
    elsewhere = "00000000-0000-0000-0000-000000000000"
    refused = _mcp(env, call, elsewhere, user="stranger")["result"]
    text = refused["content"][0]["text"]
    assert refused["isError"] is True
    assert secret not in text

    nope = call | {"params": {"name": "report_get", "arguments": {"report_id": "nope"}}}
    assert text == _mcp(env, nope, elsewhere, user="stranger")["result"]["content"][0]["text"]

    owner = _mcp(env, call, elsewhere)["result"]["content"][0]["text"]
    assert secret in owner and "is not in the space this client is bound to" in owner


def _search(env: Env, arguments: dict, space: str | None, user: str = "owner") -> dict:  # noqa: F811
    call = {"method": "tools/call", "params": {"name": "report_search", "arguments": arguments}}
    return _mcp(env, call, space, user=user)["result"]


def test_the_assistant_finds_existing_reports_with_their_query(env: Env) -> None:  # noqa: F811

    sales, finance = codes(env)
    trend = chart(env)
    query = trend["config"]["metricQuery"] | {"metrics": ["revenue_n"], "dimensions": []}
    trend = trend | {"config": trend["config"] | {"metricQuery": query}}
    ship(
        env,
        [
            ("dataset", sales, dataset(env), {}),
            ("model", finance, model(env), {}),
            ("chart", "income_trend", trend, {"name": "收入趋势XYZ"}),
            ("chart", "income_trend_b", trend, {"name": "收入趋势备份"}),
        ],
    )
    assert run(env, request(env)).status == "succeeded"

    [hit] = _search(env, {"query": "收入趋势XYZ"}, env.sid)["structuredContent"]["items"]
    assert hit["kind"] == "chart" and hit["space_id"] == env.sid
    assert hit["space"]["id"] == env.sid and hit["space"]["kind"] == "team"
    [item] = hit["charts"]
    assert item["model_id"] == finance and item["view"] == "revenue"
    assert item["metrics"] == ["revenue.n"]

    by_member = _search(env, {"query": item["metrics"][0], "model_id": finance}, env.sid)
    assert hit["id"] in [i["id"] for i in by_member["structuredContent"]["items"]]
    other_model = _search(env, {"query": "收入趋势XYZ", "model_id": "nope"}, env.sid)
    assert other_model["structuredContent"]["items"] == []

    stranger = _search(env, {"query": "收入趋势XYZ"}, None, user="stranger")
    assert stranger["structuredContent"]["items"] == []

    by_kind = _search(env, {"kind": "chart"}, env.sid)["structuredContent"]["items"]
    assert hit["id"] in [i["id"] for i in by_kind]
    assert _search(env, {"kind": "dashboard"}, env.sid)["structuredContent"]["items"] == []

    first = _search(env, {"limit": 1, "kind": "chart"}, env.sid)["structuredContent"]
    assert len(first["items"]) == 1 and "there are more" in first["truncated"]
    everything = _search(env, {"kind": "chart"}, env.sid)["structuredContent"]
    assert len(everything["items"]) == 2 and "truncated" not in everything

    listed = _search(env, {}, env.sid)["structuredContent"]["items"]
    assert {hit["id"]} <= {i["id"] for i in listed} and len(listed) == 2

    assert _search(env, {"kind": "nope"}, env.sid)["isError"] is True
