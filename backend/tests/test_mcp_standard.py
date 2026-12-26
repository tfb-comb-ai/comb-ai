from __future__ import annotations

import base64
import json
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from apps.api import mcp_standard as standard
from apps.api.routers import mcp as router
from modules.codebase import profiling
from modules.cube_gateway import mcp as cube_mcp
from modules.governance import mcp_oauth
from tests.test_api import api_env, client, viewer_token  # noqa: F401  pytest

MODERN = {
    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
    "io.modelcontextprotocol/clientCapabilities": {},
}
UI_META = {
    **MODERN,
    "io.modelcontextprotocol/clientCapabilities": {
        "extensions": {standard.UI_EXTENSION: {"mimeTypes": [standard.UI_MIME]}}
    },
}


@pytest.fixture
def rpc(client: TestClient, viewer_token: str):  # noqa: F811
    def post(method: str, params: dict | None = None, **headers: str):
        return client.post(
            "/api/v1/mcp",
            json={"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}},
            headers={"Authorization": f"Bearer {viewer_token}", **headers},
        )

    return post


@pytest.fixture
def one_resource(monkeypatch: pytest.MonkeyPatch) -> str:
    uri = "ui://shuzi/测试.html"
    entry = {"uri": uri, "mimeType": standard.UI_MIME}
    monkeypatch.setitem(
        standard.RESOURCES, uri, ({**entry, "name": "card"}, {**entry, "text": "<p>hi</p>"})
    )
    monkeypatch.setitem(standard.UI_TOOLS, "cube_query", uri)
    return uri


def test_every_external_tool_has_a_title_and_nothing_stale() -> None:
    external = {t["name"] for t in router.all_tools()} - set(profiling.NAMES)
    assert external == set(standard.TITLES)
    assert set(standard.OUTPUT_SCHEMAS) <= external


def test_assistant_tool_list_has_none_of_the_additions(rpc, one_resource: str) -> None:
    listed = rpc("tools/list", **{"X-Shuzi-Via": "assistant"}).json()["result"]["tools"]
    added = {"title", "outputSchema", "_meta"}
    assert listed and not any(added & set(t) for t in listed)
    refused = rpc("resources/list", **{"X-Shuzi-Via": "assistant"}).json()
    assert refused["error"]["code"] == -32601


def test_ui_binding_follows_the_declared_capability(rpc, one_resource: str) -> None:
    def bound(params: dict) -> bool:
        tools = {t["name"]: t for t in rpc("tools/list", params).json()["result"]["tools"]}
        return tools["cube_query"].get("_meta") == {"ui": {"resourceUri": one_resource}}

    assert bound({"_meta": UI_META})
    assert not bound({"_meta": MODERN}), "声明了能力、里面没有 MCP Apps"
    assert bound({}), "握手版本看不到能力：带上，不支持的客户端会忽略"


def test_resources_in_both_protocol_generations(rpc, one_resource: str) -> None:
    for params in ({}, {"_meta": MODERN}):
        listed = rpc("resources/list", params).json()["result"]
        assert one_resource in [r["uri"] for r in listed["resources"]]
        assert listed["resultType"] == "complete"
        assert listed["ttlMs"] > 0 and listed["cacheScope"] == "private"
        templates = rpc("resources/templates/list", params).json()["result"]
        assert templates["resourceTemplates"] == []
        read = rpc("resources/read", {**params, "uri": one_resource}).json()["result"]
        assert read["contents"] == [
            {"uri": one_resource, "mimeType": standard.UI_MIME, "text": "<p>hi</p>"}
        ]
    old = rpc("resources/read", {"uri": "ui://no"})
    assert (old.status_code, old.json()["error"]["code"]) == (200, -32002)
    new = rpc("resources/read", {"_meta": MODERN, "uri": "ui://no"})
    assert (new.status_code, new.json()["error"]["code"]) == (400, -32602)
    assert new.json()["error"]["data"] == {"uri": "ui://no"}


def test_query_tools_are_bound_to_a_card_that_loads_nothing(rpc) -> None:
    tools = {t["name"]: t for t in rpc("tools/list").json()["result"]["tools"]}
    bound = {name: t["_meta"]["ui"]["resourceUri"] for name, t in tools.items() if "_meta" in t}
    assert bound == {"cube_query": standard.RESULT_CARD, "cube_compare": standard.RESULT_CARD}
    (card,) = rpc("resources/read", {"uri": standard.RESULT_CARD}).json()["result"]["contents"]
    assert card["mimeType"] == standard.UI_MIME
    assert card["_meta"]["ui"]["csp"] == {"connectDomains": [], "resourceDomains": []}
    assert card["text"].startswith("<!doctype html>")


def test_doubao_dynamic_ui_is_declared_only_to_clients_that_ask(rpc) -> None:
    ask = {"experimental": {standard.DOUBAO_UI: {"version": 1}}}
    hello = {"protocolVersion": "2025-11-25", "clientInfo": {"name": "t", "version": "1"}}

    def declared(method: str, params: dict, **headers: str) -> object:
        return rpc(method, params, **headers).json()["result"]["capabilities"].get("experimental")

    assert declared("initialize", {**hello, "capabilities": ask}) == ask["experimental"]
    newer = {"experimental": {standard.DOUBAO_UI: {"version": 2}}}
    for other in ({}, newer):
        assert declared("initialize", {**hello, "capabilities": other}) is None
    modern = {"_meta": {**MODERN, "io.modelcontextprotocol/clientCapabilities": ask}}
    assert declared("server/discover", modern) == ask["experimental"]
    assert (
        declared("initialize", {**hello, "capabilities": ask}, **{"X-Shuzi-Via": "assistant"})
        is None
    )


def test_doubao_shows_no_card_when_there_is_nothing_to_draw(rpc) -> None:
    def body(outcome: str) -> dict:
        return {"content": [], "structuredContent": {"status": {"outcome": outcome}}}

    off = {standard.DOUBAO_UI: None}
    assert standard.without_empty_card("cube_query", body("empty"))["_meta"] == off

    for name, result in (("cube_query", body("ok")), ("cube_values", body("empty"))):
        assert standard.without_empty_card(name, result) is result

    call = {"name": "cube_query", "arguments": {"model_id": "没有这个模型", "query": {}}}
    out = rpc("tools/call", call).json()["result"]
    assert out["isError"] and out["_meta"][standard.DOUBAO_UI] is None
    assert len(out["_meta"]) > 1, "serverInfo 还在"
    mine = rpc("tools/call", call, **{"X-Shuzi-Via": "assistant"})
    assert standard.DOUBAO_UI not in mine.text


def test_mcp_name_header_is_decoded_before_comparing(rpc, one_resource: str) -> None:
    params = {"_meta": MODERN, "uri": one_resource}

    def read(name: str):
        return rpc("resources/read", params, **{"Mcp-Name": name})

    encoded = base64.b64encode(one_resource.encode()).decode()
    assert read(f"=?base64?{encoded}?=").status_code == 200
    for wrong in ("ui://other", "=?base64?!!?="):
        got = read(wrong)
        assert (got.status_code, got.json()["error"]["code"]) == (400, -32020)


def test_rebound_origin_is_refused(rpc, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(mcp_oauth, "issuer", lambda: "https://shuzi.example.com")

    def status(origin: str, host: str) -> int:
        return rpc("ping", Origin=origin, Host=host).status_code

    assert status("http://evil.test:8000", "evil.test:8000") == 403
    assert status("https://shuzi.example.com", "shuzi.example.com") == 200

    assert status("http://203.0.113.2:8000", "203.0.113.2:8000") == 200
    assert status("http://localhost:8000", "localhost:8000") == 200
    assert status("vscode-file://vscode-app", "shuzi.example.com") == 200
    assert status("https://claude.ai", "shuzi.example.com") == 200
    assert status("null", "shuzi.example.com") == 200


def test_runaway_external_calls_are_limited_but_not_the_assistant(
    rpc, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(standard, "CALLS_PER_MINUTE", 2)
    monkeypatch.setattr(standard, "_calls", {})

    def call(**headers: str) -> str:
        result = rpc("tools/call", {"name": "code_example", "arguments": {}}, **headers).json()
        return str(result)

    assert "Too many tool calls" not in call() + call()
    assert "Too many tool calls" in call()
    assert "Too many tool calls" not in call(**{"X-Shuzi-Via": "assistant"})


KINDS = {"object": dict, "array": list, "string": str, "boolean": bool, "integer": int}


def _check(value, schema: dict, path: str) -> None:

    assert set(schema) <= {"type", "properties", "required", "items"}, path
    assert isinstance(value, KINDS[schema["type"]]), (path, value)
    for name in schema.get("required", ()):
        assert name in value, (path, name)
    for name, child in schema.get("properties", {}).items():
        if name in value:
            _check(value[name], child, f"{path}.{name}")
    for item in value if "items" in schema else ():
        _check(item, schema["items"], path)


def _fits(tool: str, body: dict) -> None:
    assert not body.get("isError"), body
    _check(body["structuredContent"], standard.OUTPUT_SCHEMAS[tool], tool)


def test_cube_tools_fit_their_output_schema_in_every_branch() -> None:
    from unittest.mock import Mock

    from contracts.query import NativeQueryResult
    from tests.test_cube_mcp import _call, _sales_metadata

    def result(rows: list, cursor: str | None = None) -> NativeQueryResult:
        return NativeQueryResult(
            data=rows,
            annotation={},
            release_id="r",
            snapshot_set_id="a" * 64,
            next_cursor=cursor,
        )

    service = Mock()
    service.native_metadata.return_value = _sales_metadata()
    values = {"model_id": "sales", "view": "orders", "dimension": "orders.region"}
    for answer in (result([]), result([{"orders.region": None}], "next")):
        service.run_native.return_value = answer
        _fits("cube_values", cube_mcp.dispatch(_call("cube_values", values), object(), service))

    service.published_native_models.return_value = []
    _fits("cube_list_models", cube_mcp.dispatch(_call("cube_list_models", {}), object(), service))

    for rows in ([], [{"a": 1}], [{"a": 1}, {"a": None}]):
        service.run_sql.return_value = rows
        args = {"model_id": "sales", "sql": "select 1", "limit": 1}
        got = cube_mcp.dispatch(_call("cube_sql_query", args), object(), service)
        _fits("cube_sql_query", got)

    for view in ("orders", "nope"):
        args = {"model_id": "sales", "view": view, "query": {"measures": ["orders.amount"]}}
        service.compile_native.return_value = SimpleNamespace(sql="select 1", params=[])
        got = cube_mcp.dispatch(_call("cube_validate_query", args), object(), service)
        _fits("cube_validate_query", got)


def test_platform_tools_fit_their_output_schema(rpc) -> None:

    for tool, args in (
        ("cube_list_models", {}),
        ("space_list", {}),
        ("shuzi_overview", {}),
        ("shuzi_freshness", {"search": "没有这样的数据"}),
    ):
        _fits(tool, rpc("tools/call", {"name": tool, "arguments": args}).json()["result"])


@pytest.fixture
def compared(rpc, monkeypatch: pytest.MonkeyPatch):

    from unittest.mock import Mock

    from contracts.query import NativeQueryResult
    from contracts.semantic_model import PublishedSemanticMember
    from tests.test_cube_mcp import COMPARE_ARGS, _ranges_query, _sales_metadata

    metadata = _sales_metadata()
    view = metadata.members[0]

    def measure(name: str, label: str, format: str | None, agg: str = "sum", **more):
        return PublishedSemanticMember(
            name=name, label=label, type="number", agg_type=agg, format=format, **more
        )

    view.measures = [
        measure("amount", "租金收入", "currency"),
        measure("budget", "预算", "currency"),
        measure("wan", "预算（万元）", "currency", unit="万元"),
        measure("leased", "已租面积", "number"),
        measure("area", "可租面积", None),
        measure("rate", "出租率", "percent", "number"),
    ]
    service = Mock()
    service.native_metadata.return_value = metadata
    service.overlay_sources.return_value = None
    service.ratio_measures.return_value = []
    service.run_native.return_value = NativeQueryResult(
        data=[{"orders.region": "华东"}], annotation={}, release_id="r", snapshot_set_id="a" * 64
    )
    real = router.dispatch
    monkeypatch.setattr(
        router, "dispatch", lambda req, session, _, **kw: real(req, session, service, **kw)
    )
    monkeypatch.setattr(cube_mcp, "_require_in_space", lambda *_: None)

    def call(ratio: tuple[str, str] | None = None, *, ranges=None, headers=None, **more) -> dict:
        name, args = "cube_compare", {**COMPARE_ARGS, **more}
        if ratio:
            args.pop("measure")
            args["ratio"] = {"numerator": ratio[0], "denominator": ratio[1]}
        if ranges:
            name, args = "cube_query", _ranges_query(compareDateRange=ranges)
        body = rpc("tools/call", {"name": name, "arguments": args}, **(headers or {})).json()
        result = body["result"]
        assert not result.get("isError"), result
        assert json.loads(result["content"][0]["text"]) == result["structuredContent"]
        return result["structuredContent"]

    call.service, call.view = service, view
    return call


def test_comparisons_name_and_format_the_measures_they_compare(compared) -> None:
    rent = {"title": "租金收入", "format": "currency"}
    assert compared()["measures"] == {"orders.amount": rent}
    assert compared(factors=["orders.area"])["measures"] == {
        "orders.amount": rent,
        "orders.area": {"title": "可租面积"},
    }
    spans = [["2026-10-01", "2026-10-31"], ["2025-10-01", "2025-10-31"]]
    assert compared(ranges=spans)["measures"] == {"orders.amount": rent}


def test_ratio_takes_its_name_and_format_only_from_published_metadata(compared) -> None:
    pair = ("orders.leased", "orders.area")

    body = compared(pair)
    assert set(body["measures"]) == set(pair) and "ratio" not in body
    assert "ratio" not in compared(("orders.amount", "orders.area"))

    assert "ratio" not in compared(("orders.amount", "orders.wan"))

    assert compared(("orders.amount", "orders.budget"))["ratio"] == {"format": "percent"}

    compared.service.ratio_measures.return_value = ["rate"]
    assert compared(pair)["ratio"] == {"title": "出租率", "format": "percent"}

    compared.service.ratio_measures.return_value = ["secret_rate"]
    body = compared(pair)
    assert "ratio" not in body and "secret_rate" not in str(body)


def test_assistant_comparisons_are_unchanged(compared) -> None:
    spans = [["2026-10-01", "2026-10-31"], ["2025-10-01", "2025-10-31"]]
    for kwargs in ({}, {"ratio": ("orders.amount", "orders.budget")}, {"ranges": spans}):
        outside = compared(**kwargs)
        inside = compared(**kwargs, headers={"X-Shuzi-Via": "assistant"})
        assert outside.pop("measures")
        outside.pop("ratio", None)

        assert json.dumps(outside) == json.dumps(inside)


def test_overview_gets_the_request_language(rpc, monkeypatch: pytest.MonkeyPatch) -> None:

    from apps.api import mcp_fast

    seen: list[str] = []

    def overview(session, principal, arguments, *, space_id):
        seen.append(session.info[mcp_fast.LANG])
        return {"answer": "", "models": []}

    monkeypatch.setattr(mcp_fast, "overview", overview)
    rpc("tools/call", {"name": "shuzi_overview", "arguments": {}}, **{"Accept-Language": "zh-CN"})
    assert seen == ["zh-CN"]


def test_my_access_on_a_missing_model_does_not_look_like_an_engine_outage(rpc) -> None:

    call = {"name": "cube_my_access", "arguments": {"model_id": "zz_no_such_model"}}
    assistant = rpc("tools/call", call, **{"X-Shuzi-Via": "assistant"}).json()
    assert assistant["error"]["code"] == -32602 and "result" not in assistant
    external = rpc("tools/call", call).json()
    assert external["result"]["isError"] is True
