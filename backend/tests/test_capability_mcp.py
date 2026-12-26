from __future__ import annotations

import json
from typing import Any

import httpx
import pytest

from contracts.errors import AppError
from contracts.outbound_policy import OutboundPolicyRules
from modules.capability import mcp

URL = "https://mcp.example.com/mcp"
TOOL = {"name": "echo", "description": "回声", "inputSchema": {"type": "object"}}


class Server:
    def __init__(self, era: str) -> None:
        self.era = era
        self.seen: list[tuple[dict[str, Any], httpx.Headers]] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        self.seen.append((body, request.headers))
        method = body["method"]
        rid = body.get("id")

        def ok(result: dict[str, Any]) -> httpx.Response:
            return httpx.Response(200, json={"jsonrpc": "2.0", "id": rid, "result": result})

        def err(code: int, data: Any = None, status: int = 200) -> httpx.Response:
            error = {"code": code, "message": "no", **({"data": data} if data else {})}
            return httpx.Response(status, json={"jsonrpc": "2.0", "id": rid, "error": error})

        if self.era == "new":
            meta = body.get("params", {}).get("_meta", {})
            assert meta.get("io.modelcontextprotocol/protocolVersion") == "2026-07-28"
            assert request.headers["mcp-protocol-version"] == "2026-07-28"
            assert request.headers["mcp-method"] == method
            if method == "server/discover":
                return ok({"supportedVersions": ["2026-07-28"], "capabilities": {"tools": {}}})
            if method == "tools/list":
                return ok({"tools": [TOOL], "resultType": "complete"})
            if method == "tools/call":
                assert request.headers["mcp-name"] == body["params"]["name"]
                return ok({"structuredContent": {"echo": body["params"]["arguments"]}})
            return err(-32601, status=404)

        if method == "server/discover":
            return {
                "404": lambda: httpx.Response(404, text="not found"),
                "rpc": lambda: err(-32601),
                "version": lambda: err(-32022, {"supported": ["2025-06-18"]}, status=400),
            }[self.era]()
        if method == "initialize":
            return ok({"protocolVersion": "2025-06-18", "capabilities": {}})
        if method == "notifications/initialized":
            return httpx.Response(202)
        if method == "tools/list":
            return ok({"tools": [TOOL]})
        if method == "tools/call":
            return ok({"content": [{"type": "text", "text": '{"x": 1.10}'}]})
        return err(-32601)


@pytest.fixture
def server(monkeypatch: pytest.MonkeyPatch, request: pytest.FixtureRequest) -> Server:
    fake = Server(request.param)
    real = httpx.Client
    monkeypatch.setattr(
        mcp.httpx, "Client", lambda **kw: real(transport=httpx.MockTransport(fake), **kw)
    )
    checked: list[str] = []
    monkeypatch.setattr(mcp, "check_outbound_url", lambda url, policy: checked.append(url))
    fake.checked = checked  # type: ignore[attr-defined]
    return fake


POLICY = OutboundPolicyRules()


@pytest.mark.parametrize("server", ["new"], indirect=True)
def test_new_server_is_stateless(server: Server) -> None:
    tools = mcp.discover(URL, outbound_policy=POLICY)
    assert [t.name for t in tools] == ["echo"]
    result = mcp.invoke(URL, "echo", {"a": "b"}, outbound_policy=POLICY)
    assert result.ok and result.data == {"echo": {"a": "b"}}
    methods = [body["method"] for body, _ in server.seen]

    assert methods == ["server/discover", "tools/list", "server/discover", "tools/call"]

    assert len(server.checked) >= len(server.seen)  # type: ignore[attr-defined]


@pytest.mark.parametrize("server", ["404", "rpc", "version"], indirect=True)
def test_old_server_falls_back_to_initialize(server: Server) -> None:
    tools = mcp.discover(URL, outbound_policy=POLICY)
    assert [t.name for t in tools] == ["echo"]
    methods = [body["method"] for body, _ in server.seen]
    assert methods == ["server/discover", "initialize", "notifications/initialized", "tools/list"]

    for body, headers in server.seen[1:]:
        assert "_meta" not in body.get("params", {})
        assert headers["mcp-protocol-version"] == "2025-06-18"
        assert "mcp-method" not in headers
    result = mcp.invoke(URL, "echo", {}, outbound_policy=POLICY)
    assert result.ok and result.data == {"x": "1.10"}


def test_server_error_on_discover_is_reported(monkeypatch: pytest.MonkeyPatch) -> None:

    real = httpx.Client
    transport = httpx.MockTransport(lambda r: httpx.Response(503, text="down"))
    monkeypatch.setattr(mcp.httpx, "Client", lambda **kw: real(transport=transport, **kw))
    monkeypatch.setattr(mcp, "check_outbound_url", lambda url, policy: None)
    with pytest.raises(AppError, match="503"):
        mcp.discover(URL, outbound_policy=POLICY)


def test_outbound_policy_blocks_before_any_request(monkeypatch: pytest.MonkeyPatch) -> None:
    sent: list[httpx.Request] = []
    real = httpx.Client
    transport = httpx.MockTransport(lambda r: sent.append(r) or httpx.Response(200))
    monkeypatch.setattr(mcp.httpx, "Client", lambda **kw: real(transport=transport, **kw))
    with pytest.raises(AppError):
        mcp.discover("http://127.0.0.1:9/mcp", outbound_policy=POLICY)
    assert sent == []
