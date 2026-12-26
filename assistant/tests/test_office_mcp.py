from __future__ import annotations

import json
import re
import uuid

import httpx
import jsonschema
import pytest
from mcp import ClientSession
from mcp.client._probe import negotiate_auto
from mcp.client.streamable_http import streamable_http_client

from shuzi_assistant import craft_catalog, office_read, office_tools
from shuzi_assistant.office_craft import CraftExecutor
from shuzi_assistant.routes import office_mcp
from tests.support.office_mcp_errors import tool_error
from tests.support.scripted_model import Script
from tests.support.servers import serve
from tests.support.stub_mcp import make_app, rpc_body, rpc_headers
from tests.test_chat import build_app, stored
from tests.test_office_ai import API, OK, fixture, upload_free
from tests.test_office_craft import CHANGES, _settings, needs_cli

URL = f"{API}/office/mcp"
NAME = re.compile(r"^[a-zA-Z0-9_-]{1,64}$")


def test_tool_definitions_are_provider_safe():
    assert [t["name"] for t in office_mcp.TOOLS] == list(office_mcp.HANDLERS)
    for tool in office_mcp.TOOLS:
        assert NAME.match(tool["name"]) and tool["description"].strip()
        assert tool["inputSchema"]["type"] == "object"
        assert "strict" not in json.dumps(tool)
        assert len(json.dumps(tool, ensure_ascii=False)) <= 12_000, tool["name"]


def test_same_functions_as_the_chat_tools(monkeypatch):
    assert office_tools.parse is office_read.parse
    seen = []
    real = craft_catalog.check_proposal

    def spy(*args):
        seen.append(args)
        return real(*args)

    monkeypatch.setattr(craft_catalog, "check_proposal", spy)
    out = office_mcp.check("xlsx", CHANGES, None)

    assert seen == [("xlsx", CHANGES, {}, None)]
    assert office_mcp.UNVERIFIED in out["notes"]
    with pytest.raises(office_mcp.CallerError, match="source"):
        office_mcp.check("xlsx", [{**CHANGES[0], "source": {"query_id": "q1"}}], None)
    with pytest.raises(office_mcp.CallerError, match="没有命令"):
        office_mcp.check("xlsx", [{"command": "nope.nope", "params": {}}], None)


def rpc(client, method, params=None, token="tok-ok", status=200):
    headers = {
        "Authorization": f"Bearer {token}",
        **rpc_headers(method, (params or {}).get("name")),
    }
    response = client.post(URL, json=rpc_body(method, params), headers=headers)
    assert response.status_code == status, response.text
    return response.json()


def call(client, name, token="tok-ok", **arguments):
    response = client.post(
        URL,
        json=rpc_body("tools/call", {"name": name, "arguments": arguments}),
        headers={"Authorization": f"Bearer {token}", **rpc_headers("tools/call", name)},
    )
    body = response.json()

    assert response.status_code == (400 if "error" in body else 200), response.text
    return body


def failure(body):

    return tool_error(body["result"])


OFFICE_NAMES = [t["name"] for t in office_mcp.OFFICE_TOOLS]


def test_propose_says_it_needs_approval():

    propose = next(t for t in office_mcp.TOOLS if t["name"] == "office_propose")
    assert "requires user approval" in propose["description"]
    assert not propose["annotations"]["readOnlyHint"]


@pytest.fixture
def platform(clean_database):
    with serve(make_app([])) as url:
        yield url


@pytest.mark.integration
def test_modern_requests_follow_2026_07_28(platform):
    with build_app(Script(("text", "")), platform) as client:
        found = rpc(client, "server/discover")["result"]

        assert found["supportedVersions"] == ["2026-07-28"]
        assert found["capabilities"] == {"tools": {}}
        assert found["ttlMs"] > 0 and found["cacheScope"] == "private"
        assert found["resultType"] == "complete"
        assert found["_meta"]["io.modelcontextprotocol/serverInfo"]["name"] == "shuzi-office"
        listed = rpc(client, "tools/list")["result"]
        assert [t["name"] for t in listed["tools"]] == OFFICE_NAMES
        assert listed["ttlMs"] > 0 and listed["cacheScope"] == "private"
        assert listed["resultType"] == "complete"

        assert "office_files" in found["instructions"] and "approve_url" in found["instructions"]

        pong = rpc(client, "ping")["result"]
        assert pong["resultType"] == "complete"
        assert rpc(client, "resources/list", status=404)["error"]["code"] == -32601
        auth = {"Authorization": "Bearer tok-ok"}

        bare = {"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}}
        response = client.post(URL, json=bare, headers={**auth, **rpc_headers("tools/list")})
        assert response.status_code == 200, response.text
        assert response.json()["result"]["resultType"] == "complete"
        versioned = rpc_body("tools/list")
        del versioned["params"]["_meta"]["io.modelcontextprotocol/clientCapabilities"]
        response = client.post(URL, json=versioned, headers=auth)
        assert response.status_code == 200 and response.json()["result"]["resultType"] == "complete"

        plain = {"jsonrpc": "2.0", "id": 1, "method": "server/discover", "params": {}}
        found = client.post(URL, json=plain, headers=auth).json()["result"]
        assert found["resultType"] == "complete" and found["supportedVersions"] == ["2026-07-28"]
        assert found["_meta"]["io.modelcontextprotocol/serverInfo"]["name"] == "shuzi-office"

        body = rpc_body("tools/list")
        body["params"]["_meta"]["io.modelcontextprotocol/protocolVersion"] = "2099-01-01"
        response = client.post(URL, json=body, headers=auth)
        assert response.status_code == 400
        error = response.json()["error"]
        assert error["code"] == -32022 and error["data"]["requested"] == "2099-01-01"
        assert error["data"]["supported"] == ["2026-07-28", *office_mcp.LEGACY]

        for headers in ({"MCP-Protocol-Version": "2025-11-25"}, {"Mcp-Method": "tools/call"}):
            response = client.post(URL, json=rpc_body("tools/list"), headers={**auth, **headers})
            assert response.status_code == 400 and response.json()["error"]["code"] == -32020
        wrong_name = client.post(
            URL,
            json=rpc_body("tools/call", {"name": "office_files", "arguments": {}}),
            headers={**auth, **rpc_headers("tools/call", "office_read")},
        )
        assert wrong_name.status_code == 400 and wrong_name.json()["error"]["code"] == -32020


@pytest.mark.integration
def test_legacy_handshake_clients_still_work(platform):

    auth = {"Authorization": "Bearer tok-ok"}

    def post(method, params=None, headers=None, id=1):
        body = {"jsonrpc": "2.0", "id": id, "method": method, "params": params or {}}
        response = client.post(URL, json=body, headers={**auth, **(headers or {})})
        assert response.status_code == 200, response.text
        return response.json()

    with build_app(Script(("text", "")), platform) as client:
        for asked, got in (
            ("2025-11-25", "2025-11-25"),
            ("2025-06-18", "2025-06-18"),
            ("2024-11-05", "2024-11-05"),
            ("2099-01-01", "2025-11-25"),
        ):
            shake = post("initialize", {"protocolVersion": asked, "capabilities": {}})["result"]
            assert shake["protocolVersion"] == got
            assert shake["capabilities"] == {"tools": {"listChanged": False}}

            assert shake["serverInfo"] == {"name": "shuzi-office", "version": office_mcp._version()}
            assert "office_propose" in shake["instructions"]
        note = client.post(
            URL, json={"jsonrpc": "2.0", "method": "notifications/initialized"}, headers=auth
        )
        assert note.status_code == 202 and note.content == b""
        old = {"MCP-Protocol-Version": "2025-06-18"}
        assert post("ping", headers=old)["result"] == {}
        listed = post("tools/list", headers=old)["result"]

        assert set(listed) == {"tools"} and len(listed["tools"]) == len(OFFICE_NAMES)

        assert set(post("tools/list")["result"]) == {"tools"}
        skill = post("tools/call", {"name": "office_skill", "arguments": {"app": "gridcraft"}})
        assert skill["result"]["structuredContent"]["skill_md"].startswith("---")

        bad = post("tools/call", {"name": "office_skill", "arguments": {"app": "nope"}})
        assert failure(bad)["code"] == "INVALID_PARAMS"
        assert post("tools/call", {"name": "nope"})["error"]["code"] == -32602
        assert post("resources/list")["error"]["code"] == -32601


@pytest.mark.integration
def test_server_info_carries_the_platform_icon_when_the_public_address_is_set(platform):

    base = "https://bi.example.com"
    with build_app(Script(("text", "")), platform, console_base_url=base + "/") as client:
        shake = client.post(
            URL,
            json={"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}},
            headers={"Authorization": "Bearer tok-ok"},
        ).json()["result"]["serverInfo"]
        found = rpc(client, "server/discover")["result"]["_meta"]
    icon = {"src": f"{base}/api/v1/integrations/ai-clients/logo.png", "mimeType": "image/png",
            "sizes": ["256x256"]}  # fmt: skip
    want = {"name": "shuzi-office", "version": office_mcp._version(), "title": "梳子数据分析平台",
            "websiteUrl": base, "icons": [icon]}  # fmt: skip
    assert shake == want
    assert found["io.modelcontextprotocol/serverInfo"] == want


@pytest.mark.integration
@pytest.mark.parametrize("era", ["auto", "legacy"])
def test_sdk_clients_of_both_eras(platform, era):

    with build_app(Script(("text", "")), platform) as client:

        async def run():
            http = httpx.AsyncClient(
                transport=httpx.ASGITransport(app=client.app), base_url="http://bi.test", headers=OK
            )
            async with (
                http,
                streamable_http_client(f"http://bi.test{URL}", http_client=http) as (
                    read,
                    write,
                    *_,
                ),
                ClientSession(read, write) as mcp,
            ):
                if era == "auto":
                    await negotiate_auto(mcp)
                else:
                    await mcp.initialize()
                names = [t.name for t in (await mcp.list_tools()).tools]
                skill = await mcp.call_tool("office_skill", {"app": "wordcraft"})
                return mcp.protocol_version, mcp.server_info, names, skill

        version, server, names, skill = client.portal.call(run)
        assert version == ("2026-07-28" if era == "auto" else "2025-11-25")
        assert server.name == "shuzi-office" and names == OFFICE_NAMES
        assert not skill.is_error and skill.structured_content["app"] == "wordcraft"


@pytest.mark.integration
def test_propose_stores_a_pending_proposal_and_only_the_owner_sees_it(platform):
    with build_app(Script(("text", "")), platform) as client:

        class Missing:
            mode = None

        client.app.state.craft_executor = Missing()
        aid = upload_free(client, "sp1")
        listed = call(client, "office_files", space_id="sp1", format="xlsx")["result"]
        assert [f["artifact_id"] for f in listed["structuredContent"]["files"]] == [aid]
        assert "next_offset" not in listed["structuredContent"]

        bad = call(
            client, "office_propose", artifact_id=aid, base_version=2, summary="x", changes=CHANGES
        )
        stale = failure(bad)
        assert stale["code"] == "STALE_BASE_VERSION" and not stale["retryable"]
        assert stale["details"]["latest_version"] == 1 and "最新是第 1 版" in stale["message"]
        assert failure(call(client, "office_read", artifact_id="not-a-uuid"))["code"] == (
            "INVALID_PARAMS"
        )
        made_up = call(client, "office_propose", artifact_id=aid, base_version=1, summary="x",
                       changes=[CHANGES[0], {"command": "cell.setValue", "params": {}}])  # fmt: skip
        assert failure(made_up)["details"] | {"hint": ""} == {
            "index": 2, "command": "cell.setValue", "hint": ""
        }  # fmt: skip
        assert (
            failure(call(client, "office_read", artifact_id=aid, range="没有这张表!A1"))["code"]
            == "RANGE_UNREADABLE"
        )
        assert failure(call(client, "office_read", artifact_id=aid, version=9))["code"] == (
            "NOT_FOUND"
        )
        out = call(
            client,
            "office_propose",
            artifact_id=aid,
            base_version=1,
            summary="加合计",
            changes=CHANGES,
        )["result"]["structuredContent"]
        assert (
            out["approval"] == "pending" and out["approve_url"] == f"/?session={out['session_id']}"
        )

        messages, session, _ = stored(uuid.UUID(out["session_id"]))
        part = messages[-1].parts[0]
        assert str(messages[-1].id) == out["proposal_id"]
        assert part["type"] == "tool-office_propose" and part["output"]["proposed"] is True
        assert session.title == "Office 提议：加合计" and session.space_id == "sp1"
        detail = client.get(f"{API}/files/{aid}", headers=OK).json()
        assert detail["latest_version"] == 1

        preview = call(client, "office_preview", proposal_id=out["proposal_id"])["result"]
        assert preview["isError"] and "不可用" in preview["content"][0]["text"]
        unavailable = tool_error(preview)
        assert unavailable["code"] == "EXECUTOR_UNAVAILABLE" and unavailable["retryable"]

        for name, args in (
            ("office_read", {"artifact_id": aid}),
            ("office_preview", {"proposal_id": out["proposal_id"]}),
            (
                "office_propose",
                {"artifact_id": aid, "base_version": 1, "summary": "x", "changes": CHANGES},
            ),
        ):
            got = call(client, name, token="tok-other", **args)["result"]
            assert got["isError"] and "不存在" in got["content"][0]["text"], (name, got)
            assert tool_error(got)["code"] == "NOT_FOUND"
        other = call(client, "office_files", token="tok-other")["result"]["structuredContent"]
        assert other["files"] == []


@pytest.mark.integration
@needs_cli
def test_a_real_mcp_client_round_trip(platform):
    with build_app(Script(("text", "")), platform) as client:
        client.app.state.craft_executor = CraftExecutor(_settings())
        aid = upload_free(client, "sp1")

        async def run():
            http = httpx.AsyncClient(
                transport=httpx.ASGITransport(app=client.app), base_url="http://bi.test", headers=OK
            )
            async with (
                http,
                streamable_http_client(f"http://bi.test{URL}", http_client=http) as (
                    read,
                    write,
                    *_,
                ),
                ClientSession(read, write) as mcp,
            ):
                info = await mcp.discover()
                server = mcp.server_info
                names = [t.name for t in (await mcp.list_tools()).tools]
                skill = await mcp.call_tool("office_skill", {"app": "gridcraft"})
                read_out = await mcp.call_tool("office_read", {"artifact_id": aid})
                proposed = await mcp.call_tool(
                    "office_propose",
                    {
                        "artifact_id": aid,
                        "base_version": 1,
                        "summary": "加合计",
                        "changes": CHANGES,
                    },
                )
                pid = proposed.structured_content["proposal_id"]
                preview = await mcp.call_tool("office_preview", {"proposal_id": pid})
                return info, server, names, skill, read_out, preview

        info, server, names, skill, read_out, preview = client.portal.call(run)
        assert info.supported_versions == ["2026-07-28"] and server.name == "shuzi-office"
        assert names == OFFICE_NAMES
        assert skill.structured_content["skill_md"].startswith("---")
        assert (
            read_out.structured_content["format"] == "xlsx"
            and read_out.structured_content["sheets"]
        )
        assert not preview.is_error
        assert preview.structured_content["preview"]["status"] == "ready", (
            preview.structured_content
        )
        assert preview.structured_content["approval"] == {"status": "pending"}
        assert client.get(f"{API}/files/{aid}", headers=OK).json()["latest_version"] == 1


@pytest.mark.integration
def test_office_files_pages_like_office_read(platform):

    with build_app(Script(("text", "")), platform) as client:
        ids = [upload_free(client, "sp1", name="sales.xlsx") for _ in range(3)]
        first = call(client, "office_files", space_id="sp1", limit=2)["result"]["structuredContent"]
        assert len(first["files"]) == 2 and first["total"] == 3 and first["next_offset"] == 2
        rest = call(client, "office_files", space_id="sp1", limit=2, offset=first["next_offset"])
        rest = rest["result"]["structuredContent"]
        assert len(rest["files"]) == 1 and "next_offset" not in rest
        seen = [f["artifact_id"] for f in first["files"] + rest["files"]]
        assert sorted(seen) == sorted(ids)
        assert failure(call(client, "office_files", limit=51))["code"] == "INVALID_PARAMS"
        assert office_mcp.FilesArgs().limit is None and office_mcp.MAX_FILES == 50


@pytest.mark.integration
def test_official_sdk_validates_every_structured_result(platform):

    with build_app(Script(("text", "")), platform) as client:

        class Missing:
            mode = None

        client.app.state.craft_executor = Missing()
        aid = upload_free(client, "sp1")

        async def run(era):
            http = httpx.AsyncClient(
                transport=httpx.ASGITransport(app=client.app), base_url="http://bi.test", headers=OK
            )
            async with (
                http,
                streamable_http_client(f"http://bi.test{URL}", http_client=http) as (
                    read,
                    write,
                    *_,
                ),
                ClientSession(read, write) as mcp,
            ):
                shake = await (negotiate_auto(mcp) if era == "auto" else mcp.initialize())
                tools = (await mcp.list_tools()).tools
                calls = {
                    "files": await mcp.call_tool("office_files", {"format": "xlsx"}),
                    "read": await mcp.call_tool("office_read", {"artifact_id": aid}),
                    "commands": await mcp.call_tool(
                        "office_commands", {"format": "xlsx", "search": "条件格式"}
                    ),
                    "propose": await mcp.call_tool(
                        "office_propose",
                        {
                            "artifact_id": aid,
                            "base_version": 1,
                            "summary": "加合计",
                            "changes": CHANGES,
                        },  # fmt: skip
                    ),
                    "stale": await mcp.call_tool(
                        "office_propose",
                        {
                            "artifact_id": aid,
                            "base_version": 7,
                            "summary": "x",
                            "changes": CHANGES,
                        },  # fmt: skip
                    ),
                }
                return shake, tools, calls

        for era in ("auto", "legacy"):
            shake, tools, calls = client.portal.call(run, era)
            assert all(t.output_schema and t.title for t in tools)
            assert not any(calls[k].is_error for k in ("files", "read", "commands", "propose"))
            assert calls["commands"].structured_content["params_schema"]
            assert calls["stale"].is_error and calls["stale"].structured_content is None
            stale = json.loads(calls["stale"].content[1].text)["error"]
            assert stale["code"] == "STALE_BASE_VERSION"
            if era == "legacy":
                assert "office_propose" in shake.instructions


def _create(client, data: bytes, name: str, fmt: str) -> str:
    response = client.post(
        f"{API}/files",
        files={"file": (name, data, "application/octet-stream")},
        data={"meta": json.dumps({"format": fmt, "name": name, "title": name, "space_id": "sp1"})},
        headers=OK,
    )
    assert response.status_code == 200, response.text
    return response.json()["id"]


def upload_as(client, name: str, fmt: str) -> str:
    return _create(client, fixture(name), name, fmt)


def upload_markdown(client, text: str) -> str:
    return _create(client, text.encode(), "纪要.md", "md")


@pytest.mark.integration
def test_office_files_offset_past_the_end_is_an_empty_page(platform):
    with build_app(Script(("text", "")), platform) as client:
        upload_free(client, "sp1")
        page = call(client, "office_files", space_id="sp1", offset=5)["result"]["structuredContent"]
        assert page == {"files": [], "total": 1}


@pytest.mark.integration
def test_markdown_proposals_and_reads_of_every_format_match_the_output_schema(platform):

    read_schema = next(t for t in office_mcp.TOOLS if t["name"] == "office_read")["outputSchema"]
    propose_schema = next(t for t in office_mcp.TOOLS if t["name"] == "office_propose")[
        "outputSchema"
    ]
    with build_app(Script(("text", "")), platform) as client:
        ids = {
            "xlsx": upload_free(client, "sp1"),
            "docx": upload_as(client, "report.docx", "docx"),
            "pptx": upload_as(client, "review.pptx", "pptx"),
            "md": upload_markdown(client, "# 标题\n\n第一段\n"),
        }
        for fmt, aid in ids.items():
            result = call(client, "office_read", artifact_id=aid)["result"]
            assert "isError" not in result, (fmt, result)
            jsonschema.validate(result["structuredContent"], read_schema)
            assert json.loads(result["content"][0]["text"]) == result["structuredContent"]
            assert result["structuredContent"]["format"] == fmt
        md = call(client, "office_propose", artifact_id=ids["md"], base_version=1, summary="改标题",
                  changes=[{"op": "replace_text", "line": 3, "old": "第一段", "new": "第 1 段"}])  # fmt: skip
        result = md["result"]
        assert "isError" not in result, result
        jsonschema.validate(result["structuredContent"], propose_schema)
        assert result["structuredContent"]["format"] == "md"
        bad = call(client, "office_propose", artifact_id=ids["md"], base_version=1, summary="x",
                   changes=[{"op": "replace_text", "line": 3, "old": "没有这句", "new": "y"}])  # fmt: skip
        assert failure(bad)["code"] == "INVALID_PARAMS"


@pytest.mark.integration
def test_a_proposal_that_cannot_be_returned_is_not_stored(platform):

    with build_app(Script(("text", "")), platform) as client:
        aid = upload_free(client, "sp1")
        nested: dict = {}
        cur = nested
        for _ in range(400):
            cur["a"] = {}
            cur = cur["a"]
        changes = [
            {"command": "data.sort", "params": {"keys": [{"column": "A", "customList": [nested]}]}}
        ]
        before = len(client.get(f"{API}/sessions", headers=OK).json())
        out = call(client, "office_propose", artifact_id=aid, base_version=1, summary="深",
                   changes=changes)  # fmt: skip
        assert failure(out)["code"] == "INVALID_PARAMS"
        assert len(client.get(f"{API}/sessions", headers=OK).json()) == before
        wide = [{"command": "home.bold", "params": {"range": "A1", "x": "y" * 9000}}] * 30
        assert failure(call(client, "office_propose", artifact_id=aid, base_version=1,
                            summary="大", changes=wide))["code"] == "INVALID_PARAMS"  # fmt: skip
        assert len(client.get(f"{API}/sessions", headers=OK).json()) == before


def test_executor_stderr_is_not_relayed_to_mcp_clients(monkeypatch):

    import asyncio

    from shuzi_assistant.contracts import OfficeDryRunOut, OfficeExecOut

    class Row:
        session_id = uuid.uuid4()
        id = uuid.uuid4()
        parts = [{"type": "tool-office_propose", "toolCallId": "c1",
                  "output": {"artifact_id": str(uuid.uuid4())}}]  # fmt: skip

    class Session:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *_):
            return False

        async def get(self, *_):
            return Row()

    async def owned(*_):
        return True

    async def dry(*_):
        return OfficeDryRunOut(
            status="failed", latest_version=1, message="Traceback /app/x.py SECRET"
        )

    async def done(*_):
        return OfficeExecOut(status="failed", message="stderr: SECRET too")

    class App:
        class state:  # noqa: N801
            class db:  # noqa: N801
                session = staticmethod(lambda: Session())

    class Request:
        app = App()

    monkeypatch.setattr(office_mcp.store, "get_session", owned)
    monkeypatch.setattr(office_mcp.office_ai, "dry_run_assistant_change", dry)
    monkeypatch.setattr(office_mcp.office_ai, "assistant_execution", done)
    out = asyncio.run(
        office_mcp._preview(Request(), None, office_mcp.PreviewArgs(proposal_id=uuid.uuid4()))  # type: ignore[arg-type]
    )
    assert "SECRET" not in json.dumps(out, ensure_ascii=False)
    assert out["preview"]["message"] == out["approval"]["message"] == office_mcp.EXECUTOR_FAILED
