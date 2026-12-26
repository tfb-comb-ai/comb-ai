from __future__ import annotations

import json

import httpx
import jsonschema
import pytest
from fastapi.testclient import TestClient

from shuzi_assistant import craft_catalog
from shuzi_assistant.app import create_app
from shuzi_assistant.config import Settings
from shuzi_assistant.platform import PlatformClient
from shuzi_assistant.routes import office_mcp
from tests.support.office_mcp_errors import tool_error
from tests.support.stub_mcp import rpc_body, rpc_headers
from tests.test_mcp_auth import BASE, GENERIC, OFFICE, Platform

AUTH = {"Authorization": "Bearer pat"}
OLD = {**AUTH, "MCP-Protocol-Version": "2025-11-25"}
PROPOSING = {"office_propose", "propose_report_edit", "propose_model_edit"}


@pytest.fixture
def client() -> TestClient:
    app = create_app(
        platform=PlatformClient(
            "http://platform", transport=httpx.MockTransport(Platform().handler)
        ),
        settings=Settings(console_base_url=BASE + "/console/"),
    )
    return TestClient(app)


def post(client, body, path=OFFICE, headers=None, raw=None, content_type="application/json"):
    data = raw if raw is not None else json.dumps(body).encode()
    return client.post(
        path, content=data, headers={"Content-Type": content_type, **(headers or OLD)}
    )


def legacy(method, params=None, id=1):
    return {"jsonrpc": "2.0", "id": id, "method": method, "params": params or {}}


def test_proposing_tools_are_not_read_only_and_every_tool_has_a_title():
    for tool in office_mcp.TOOLS:
        hints = tool["annotations"]
        assert tool["title"] and hints["title"] == tool["title"], tool["name"]
        assert hints["destructiveHint"] is False and hints["openWorldHint"] is False
        if tool["name"] in PROPOSING:
            assert hints["readOnlyHint"] is False and hints["idempotentHint"] is False
        else:
            assert hints["readOnlyHint"] is True and hints["idempotentHint"] is True


@pytest.mark.parametrize(
    ("raw", "code", "status"),
    [
        (b"{not json", -32700, 400),
        (b'[{"jsonrpc": "2.0", "id": 1, "method": "ping"}]', -32600, 400),
        (b'"ping"', -32600, 400),
        (b'{"jsonrpc": "2.0", "id": 1.5, "method": "ping"}', -32600, 400),
        (b'{"jsonrpc": "2.0", "id": null, "method": "ping"}', -32600, 400),
        (b'{"jsonrpc": "2.0", "id": 1, "method": 7}', -32600, 400),
    ],
)
def test_unreadable_bodies_are_json_rpc_errors(client, raw, code, status):
    response = post(client, None, raw=raw)
    assert response.status_code == status, response.text
    body = response.json()
    assert body["jsonrpc"] == "2.0" and body["error"]["code"] == code
    assert "id" in body and body["id"] in (None, 1)
    assert "INVALID_REQUEST" not in response.text


def test_the_id_is_echoed_when_it_can_be_read(client):
    response = post(client, {"jsonrpc": "1.0", "id": 7, "method": "ping"})
    assert response.status_code == 400
    assert response.json()["id"] == 7 and response.json()["error"]["code"] == -32600
    bad_params = post(client, {"jsonrpc": "2.0", "id": "a", "method": "tools/list", "params": [1]})
    assert bad_params.json() == {
        "jsonrpc": "2.0",
        "id": "a",
        "error": {"code": -32602, "message": "Invalid params：params 要是对象"},
    }


def test_wrong_content_type_is_refused_as_json_rpc(client):
    response = post(client, legacy("ping"), content_type="text/plain")
    assert response.status_code == 415
    assert response.json()["error"]["code"] == -32600


def test_notifications_and_client_responses_are_202_without_a_body(client):
    for body in (
        {"jsonrpc": "2.0", "method": "notifications/initialized"},
        {"jsonrpc": "2.0", "method": "notifications/cancelled", "params": {"requestId": 1}},
        {"jsonrpc": "2.0", "method": "tools/list"},
        {"jsonrpc": "2.0", "id": 3, "result": {}},
        {"jsonrpc": "2.0", "id": 3, "error": {"code": -1, "message": "x"}},
    ):
        response = post(client, body)
        assert response.status_code == 202 and response.content == b"", body

    modern = post(
        client, {"jsonrpc": "2.0", "id": 3, "result": {}}, headers={**AUTH, **rpc_headers("ping")}
    )
    assert modern.status_code == 400 and modern.json()["error"]["code"] == -32600


def test_extra_top_level_fields_are_tolerated(client):
    body = {**legacy("tools/list"), "_meta": {"x": 1}, "trace": "abc"}
    response = post(client, body)
    assert response.status_code == 200 and response.json()["result"]["tools"]


def test_the_rest_of_the_api_keeps_its_error_envelope(client):
    response = client.post(
        "/api/v1/assistant/memories", content=b"{not json", headers={**AUTH,
        "Content-Type": "application/json"},
    )  # fmt: skip
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "INVALID_REQUEST"


def test_methods_and_call_shape_are_protocol_errors(client):
    assert post(client, legacy("resources/list")).json()["error"]["code"] == -32601
    for params, said in (
        ({"arguments": {}}, "params.name"),
        ({"name": "office_skill", "arguments": [1]}, "arguments"),
        ({"name": "nope"}, "Unknown tool: nope"),
    ):
        response = post(client, legacy("tools/call", params))
        assert response.status_code == 200
        error = response.json()["error"]
        assert error["code"] == -32602 and said in error["message"], error

    response = post(client, rpc_body("tools/call", {"name": "nope"}),
                    headers={**AUTH, **rpc_headers("tools/call", "nope")})  # fmt: skip
    assert response.status_code == 400 and response.json()["error"]["code"] == -32602


def test_bad_arguments_are_tool_errors_with_a_stable_code(client):
    response = post(
        client, legacy("tools/call", {"name": "office_skill", "arguments": {"app": "nope"}})
    )
    assert response.status_code == 200
    error = tool_error(response.json()["result"])
    assert error["code"] == "INVALID_PARAMS" and error["retryable"] is False
    assert error["details"]["errors"][0]["path"] == "app"
    jsonschema.validate(error, office_mcp.ToolErrorBody.model_json_schema())
    assert set(office_mcp.ERROR_CODES) == set(office_mcp.ErrorCode.__args__)  # type: ignore[attr-defined]


def test_command_problems_say_which_change_and_how_to_fix():
    cases = [
        ([{"command": "home.bold", "params": {}}, {"command": "cell.setValue", "params": {}}],
         "UNKNOWN_COMMAND", 2, "cell.setValue"),
        ([{"command": "file.saveAs", "params": {"path": "x"}}], "COMMAND_NOT_ALLOWED", 1,
         "file.saveAs"),
        ([{"command": "home.bold", "params": {"range": "A1", "bold": True}}], "INVALID_PARAMS", 1,
         "home.bold"),
        ([{"command": "home.bold", "params": {}}] * 31, "TOO_MANY_CHANGES", None, None),
    ]  # fmt: skip
    for changes, code, index, command in cases:
        with pytest.raises(office_mcp.CallerError) as caught:
            office_mcp.check("xlsx", changes, None)
        error = caught.value
        assert error.code == code, (changes, str(error))
        assert error.details.get("index") == index and error.details.get("command") == command
        assert error.details.get("hint")
    with pytest.raises(office_mcp.CallerError) as caught:
        office_mcp.check("xlsx", [{"command": "range.setValues", "params": {}, "source": {}}], None)
    assert caught.value.code == "INVALID_PARAMS" and caught.value.details["index"] == 1


def test_executor_unavailable_is_the_only_retryable_code():
    result = office_mcp._tool_error(office_mcp.CallerError("x", "EXECUTOR_UNAVAILABLE"))
    assert tool_error(result)["retryable"] is True
    assert {"EXECUTOR_UNAVAILABLE"} == office_mcp.RETRYABLE


def test_every_tool_declares_an_object_output_schema():
    for tool in office_mcp.TOOLS:
        schema = tool["outputSchema"]
        assert schema["type"] == "object", tool["name"]
        jsonschema.Draft202012Validator.check_schema(schema)
        assert len(json.dumps(tool, ensure_ascii=False)) <= 12_000, tool["name"]


@pytest.mark.parametrize(
    ("name", "arguments"),
    [
        ("office_skill", {"app": "gridcraft"}),
        ("office_commands", {"format": "xlsx"}),
        ("office_commands", {"format": "docx", "search": "加粗"}),
        ("office_commands", {"format": "pptx", "search": "魔法"}),
    ],
)
def test_structured_results_conform_to_the_output_schema(client, name, arguments):
    response = post(client, legacy("tools/call", {"name": name, "arguments": arguments}))
    result = response.json()["result"]
    assert "isError" not in result
    tool = next(t for t in office_mcp.TOOLS if t["name"] == name)
    jsonschema.validate(result["structuredContent"], tool["outputSchema"])
    assert json.loads(result["content"][0]["text"]) == result["structuredContent"]


def test_office_endpoint_lists_and_calls_only_office_tools(client):
    office = [t["name"] for t in post(client, legacy("tools/list")).json()["result"]["tools"]]
    generic = [
        t["name"]
        for t in post(client, legacy("tools/list"), path=GENERIC).json()["result"]["tools"]
    ]
    assert (
        office == [n for n in office_mcp.HANDLERS if n.startswith("office_")] and len(office) == 6
    )
    assert generic == list(office_mcp.HANDLERS)
    call = legacy("tools/call", {"name": "propose_report_edit", "arguments": {}})
    refused = post(client, call).json()["error"]
    assert refused["code"] == -32602 and refused["message"].startswith("Unknown tool")

    reached = post(client, call, path=GENERIC).json()["result"]
    assert tool_error(reached)["code"] == "INVALID_PARAMS"


def test_initialize_says_who_we_are_and_how_to_use_us(client):
    for path in (OFFICE, GENERIC):
        shake = post(
            client,
            legacy(
                "initialize",
                {
                    "protocolVersion": "2025-11-25",
                    "capabilities": {},
                    "clientInfo": {"name": "t", "version": "1"},
                },
            ),  # fmt: skip
            path=path,
            headers=AUTH,
        ).json()["result"]
        info = shake["serverInfo"]
        assert info["name"] == "shuzi-office" and info["title"] and info["version"]
        assert shake["capabilities"] == {"tools": {"listChanged": False}}
        text = shake["instructions"]
        assert all(w in text for w in ("office_read", "office_commands", "office_propose",
                                       "office_preview", "approve"))  # fmt: skip
        assert ("propose_report_edit" in text) == (path == GENERIC)
    assert post(client, legacy("ping")).json() == {"jsonrpc": "2.0", "id": 1, "result": {}}

    shake = post(client, legacy("initialize", {"protocolVersion": "1999-01-01"}), headers=AUTH)
    assert shake.json()["result"]["protocolVersion"] == "2025-11-25"

    bad = post(client, legacy("tools/list"), headers={**AUTH, "MCP-Protocol-Version": "1999-01-01"})
    assert bad.status_code == 400 and bad.json()["error"]["data"]["requested"] == "1999-01-01"


def test_modern_discover_carries_instructions(client):
    found = post(client, rpc_body("server/discover"), headers={**AUTH,
                 **rpc_headers("server/discover")}).json()["result"]  # fmt: skip
    assert found["instructions"] == office_mcp.INSTRUCTIONS
    assert found["_meta"]["io.modelcontextprotocol/serverInfo"]["title"]


def test_commands_tool_understands_chinese_and_returns_param_schemas(client):
    args = {"format": "xlsx", "search": "合并单元格"}
    out = post(client, legacy("tools/call", {"name": "office_commands", "arguments": args}))
    found = out.json()["result"]["structuredContent"]
    assert found["terms"] == ["merge", "cell|range"]
    assert any(line.startswith("home.mergeCells ") for line in found["commands"])
    assert set(found["params_schema"]) == {line.split(" ")[0] for line in found["commands"]}
    assert (
        found["params_schema"]["home.mergeCells"]
        == craft_catalog.catalog()["xlsx"].commands["home.mergeCells"].schema()
    )


ERRORS = [
    ("office_skill", {"app": "nope"}, "INVALID_PARAMS"),
    ("office_commands", {"format": "doc"}, "INVALID_PARAMS"),
    ("office_read", {"artifact_id": "not-a-uuid"}, "INVALID_PARAMS"),
    ("office_propose", {"artifact_id": "00000000-0000-0000-0000-000000000000", "base_version": 1,
                        "summary": "x", "changes": [{"command": "home.bold"}] * 31},
     "TOO_MANY_CHANGES"),
]  # fmt: skip


@pytest.mark.parametrize(("name", "arguments", "code"), ERRORS)
def test_error_results_never_carry_structured_content_that_breaks_the_output_schema(
    client, name, arguments, code
):

    result = post(client, legacy("tools/call", {"name": name, "arguments": arguments})).json()
    result = result["result"]
    assert tool_error(result)["code"] == code
    tool = next(t for t in office_mcp.TOOLS if t["name"] == name)
    if "structuredContent" in result:
        jsonschema.validate(result["structuredContent"], tool["outputSchema"])


def test_deeply_nested_arguments_are_refused_before_anything_runs(client):
    nested: dict = {}
    cur = nested
    for _ in range(200):
        cur["a"] = {}
        cur = cur["a"]
    args = {"format": "xlsx", "search": "x", "deep": nested}
    error = tool_error(
        post(client, legacy("tools/call", {"name": "office_commands", "arguments": args})).json()[
            "result"
        ]
    )
    assert error["code"] == "INVALID_PARAMS" and "太深" in error["message"]


@pytest.mark.parametrize(
    ("origin", "status"),
    [
        (None, 200),
        (BASE, 200),
        ("https://evil.example", 403),
        ("null", 403),
    ],
)
def test_origin_is_validated(client, origin, status):
    headers = {**OLD, **({"Origin": origin} if origin else {})}
    response = post(client, legacy("ping"), headers=headers)
    assert response.status_code == status, response.text
    if status == 403:
        assert response.json()["error"]["code"] == -32600 and response.json()["id"] is None


def test_extra_origins_can_be_allowed():
    app = create_app(
        platform=PlatformClient(
            "http://platform", transport=httpx.MockTransport(Platform().handler)
        ),
        settings=Settings(
            console_base_url=BASE, mcp_allowed_origins="https://inspector.example, http://x:1"
        ),
    )
    with TestClient(app) as other:
        for origin, status in (("https://inspector.example", 200), ("http://x:1", 200),
                               ("https://evil.example", 403)):  # fmt: skip
            response = post(other, legacy("ping"), headers={**OLD, "Origin": origin})
            assert response.status_code == status, origin


def test_bodies_over_2mb_are_refused_with_a_json_rpc_error(client):
    big = json.dumps(legacy("tools/list", {"pad": "x" * (2 * 1024 * 1024)})).encode()
    response = post(client, None, raw=big)
    assert response.status_code == 413 and response.json()["error"]["code"] == -32600


def test_duplicate_keys_are_refused(client):
    raw = b'{"jsonrpc": "2.0", "id": 1, "method": "ping", "method": "tools/list"}'
    response = post(client, None, raw=raw)
    assert response.status_code == 400 and response.json()["error"]["code"] == -32600
    assert "method" in response.json()["error"]["message"]


@pytest.mark.parametrize(
    "content_type", ["application/json; charset=utf-8", "application/vnd.x+json", ""]
)
def test_json_content_types_and_a_missing_one_are_accepted(client, content_type):
    response = client.post(
        OFFICE,
        content=json.dumps(legacy("ping")).encode(),
        headers={**OLD, **({"Content-Type": content_type} if content_type else {})},
    )
    assert response.status_code == 200 and response.json()["result"] == {}


def test_internal_errors_do_not_leak_the_cause(client, monkeypatch):
    async def boom(*_):
        raise RuntimeError("SECRET-CAUSE /etc/passwd")

    monkeypatch.setitem(
        office_mcp.HANDLERS, "office_skill", (office_mcp.SkillArgs, office_mcp.SkillResult, boom)
    )
    response = post(
        client, legacy("tools/call", {"name": "office_skill", "arguments": {"app": "gridcraft"}})
    )
    assert response.status_code == 200
    assert response.json()["error"] == {"code": -32603, "message": "Internal error"}
    assert "SECRET" not in response.text


def test_instructions_point_to_the_error_text_block_not_structured_content():
    for text in (office_mcp.INSTRUCTIONS, office_mcp._instructions(GENERIC)):
        assert "structuredContent.error" not in text
        assert '{"error"' in text and "second is JSON" in text


@pytest.mark.parametrize(
    ("configured", "origin", "allowed"),
    [
        ("https://Shuzi.Example.com", "https://shuzi.example.com", True),
        ("HTTPS://shuzi.example.com/", "https://SHUZI.example.com", True),
        ("https://shuzi.example.com:443", "https://shuzi.example.com", True),
        ("https://shuzi.example.com", "https://shuzi.example.com:443", True),
        ("http://shuzi.example.com:80/console/", "http://shuzi.example.com", True),
        ("https://shuzi.example.com", "https://shuzi.example.com:8443", False),
        ("https://shuzi.example.com:8443", "https://shuzi.example.com:8443", True),
        ("https://shuzi.example.com", "http://shuzi.example.com", False),
        ("https://shuzi.example.com", "null", False),
        ("https://shuzi.example.com", "https://shuzi.example.com.", False),
        ("https://shuzi.example.com", "https://evil-shuzi.example.com", False),
        ("https://shuzi.example.com", "https://shuzi.example.com.evil", False),
        ("", "https://shuzi.example.com", False),
    ],
)
def test_origins_are_compared_after_normalising(configured, origin, allowed):
    app = create_app(
        platform=PlatformClient(
            "http://platform", transport=httpx.MockTransport(Platform().handler)
        ),
        settings=Settings(console_base_url=configured),
    )
    with TestClient(app) as other:
        response = post(other, legacy("ping"), headers={**OLD, "Origin": origin})
    assert response.status_code == (200 if allowed else 403), (configured, origin, response.text)
