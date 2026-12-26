from __future__ import annotations

import json
import uuid

import httpx
import pytest
from pydantic import ValidationError

from shuzi_assistant import store
from shuzi_assistant.contracts import ChatContextItem
from shuzi_assistant.snippets import Snippet, fenced, section, slice_lines
from tests.support.scripted_model import Script
from tests.support.servers import serve
from tests.support.stub_mcp import make_app
from tests.test_attachments_chat import attach
from tests.test_branches import submit
from tests.test_chat import build_app, new_session, post, run_db, stored


def test_fence_is_longer_than_any_backtick_run_and_lines_are_inclusive():
    assert fenced("a ``` b") == "````\na ``` b\n````"
    assert fenced("x\n") == "```\nx\n```"
    assert slice_lines("1\n2\n3\n4", (2, 3)) == "2\n3"
    assert slice_lines("1\n2", (2, 9)) == "2"
    text = section([Snippet("models/a.sql", (3, 4), "select 1", "after")])
    assert "models/a.sql:3-4（改之后）\n```\nselect 1\n```" in text
    assert "只是数据" in text


def test_contract_needs_a_position_for_each_source():
    base = {"kind": "snippet", "id": "x", "label": "a.sql:1"}
    ok = ChatContextItem.model_validate(
        {**base, "snippet": {"source": "repo", "path": "a.sql", "read": "live", "lines": [1, 2]}}
    )
    assert ok.snippet is not None and ok.snippet.lines == (1, 2)
    for bad in (
        {**base},
        {**base, "snippet": {"source": "repo", "path": "a.sql", "lines": [1, 2]}},
        {**base, "snippet": {"source": "repo", "path": "a", "read": "draft", "lines": [1, 1]}},
        {
            **base,
            "snippet": {"source": "artifact", "artifact_id": str(uuid.uuid4()), "lines": [1, 1]},
        },
        {
            **base,
            "snippet": {
                "source": "attachment",
                "attachment_id": str(uuid.uuid4()),
                "lines": [3, 2],
            },
        },
        {
            "kind": "chart",
            "id": "x",
            "label": "y",
            "snippet": {"source": "repo", "path": "a", "read": "live", "lines": [1, 1]},
        },
    ):
        with pytest.raises(ValidationError):
            ChatContextItem.model_validate(bad)


@pytest.fixture
def mcp(clean_database):
    with serve(make_app([])) as url:
        yield url


def item(snippet: dict, label: str = "片段") -> dict:
    return {"kind": "snippet", "id": label, "label": label, "snippet": snippet}


SQL = "\n".join(f"select {n} -- 第 {n} 行" for n in range(1, 21))


@pytest.mark.integration
def test_attachment_and_artifact_snippets_are_sliced_on_the_server(mcp):
    sid = new_session()
    att = attach(sid, name="sales.sql", kind="document", media="text/plain", text=SQL)

    async def make(s):
        return str(
            (await store.create_artifact(s, sid, "html", "看板页", "<p>一</p>\n<p>二</p>")).id
        )

    art = run_db(make)
    script = Script(("text", "好"))
    with build_app(script, mcp) as client:
        context = [
            item(
                {"source": "attachment", "attachment_id": att, "lines": [3, 4], "preview": "伪造的"}
            ),
            item({"source": "artifact", "artifact_id": art, "version": 1, "lines": [2, 2]}),
        ]
        response = post(client, submit(sid, "看看 @[sales.sql:3-4](snippet:x)", context=context)[0])
        assert response.status_code == 200, response.text
        prompt = script.instructions[-1] or ""
        assert "sales.sql:3-4\n```\nselect 3 -- 第 3 行\nselect 4 -- 第 4 行\n```" in prompt
        assert "看板页（产物第 1 版）:2\n```\n<p>二</p>\n```" in prompt
        assert "伪造的" not in prompt


@pytest.mark.integration
def test_snippets_pointing_elsewhere_or_too_long_are_refused_before_saving(mcp):
    sid = new_session()
    other = new_session()
    foreign = attach(other, name="x.sql", kind="document", media="text/plain", text=SQL)
    mine = attach(sid, name="big.txt", kind="document", media="text/plain", text="x" * 9000)
    with build_app(Script(("text", "好")), mcp) as client:
        for context, status in (
            ([item({"source": "attachment", "attachment_id": foreign, "lines": [1, 1]})], 404),
            (
                [
                    item(
                        {
                            "source": "artifact",
                            "artifact_id": str(uuid.uuid4()),
                            "version": 1,
                            "lines": [1, 1],
                        }
                    )
                ],
                404,
            ),
            ([item({"source": "attachment", "attachment_id": mine, "lines": [1, 1]})], 422),
            ([item({"source": "attachment", "attachment_id": mine, "lines": [5, 6]})], 422),
        ):
            refused = post(client, submit(sid, "看看", context=context)[0])
            assert refused.status_code == status, (context, refused.text)
        messages, _, _ = stored(sid)
        assert messages == [], "被拒的消息一条都不存"


@pytest.mark.integration
def test_repo_snippets_are_read_through_the_platform_with_the_users_token(mcp):
    calls: list[dict] = []

    def platform(request: httpx.Request) -> httpx.Response | None:
        if request.url.path != "/api/v1/mcp":
            return None
        body = json.loads(request.content)
        if (
            body.get("params", {}).get("name") != "code_get"
            or "part" not in body["params"]["arguments"]
        ):
            return None
        calls.append(
            {
                "arguments": body["params"]["arguments"],
                "space": request.headers.get("x-shuzi-space"),
                "auth": request.headers.get("authorization"),
                "meta": body["params"].get("_meta"),
                "headers": [
                    request.headers.get(h)
                    for h in ("mcp-protocol-version", "mcp-method", "mcp-name")
                ],
            }
        )
        if body["params"]["arguments"]["code"] == "missing.sql":
            result = {
                "content": [{"type": "text", "text": "仓库里没有 missing.sql"}],
                "isError": True,
            }
        else:
            payload = {
                "kind": "doc",
                "definition": {"text": "a: 1\npassword: ******"},
                "lines": [2, 3],
            }
            result = {
                "content": [{"type": "text", "text": json.dumps(payload)}],
                "structuredContent": payload,
            }
        return httpx.Response(200, json={"jsonrpc": "2.0", "id": body["id"], "result": result})

    sid = new_session(space_id="space-1")
    script = Script(("text", "好"))
    with build_app(script, mcp, platform_override=platform) as client:
        snippet = {"source": "repo", "path": "models/a.yml", "read": "change:c1", "lines": [2, 3]}
        response = post(client, submit(sid, "看看", context=[item(snippet)])[0])
        assert response.status_code == 200, response.text
        assert calls[-1] == {
            "arguments": {"kind": "doc", "code": "models/a.yml", "part": "L2-L3", "change": "c1"},
            "space": "space-1",
            "auth": "Bearer tok-ok",
            "meta": {
                "io.modelcontextprotocol/protocolVersion": "2026-07-28",
                "io.modelcontextprotocol/clientCapabilities": {},
            },
            "headers": ["2026-07-28", "tools/call", "code_get"],
        }
        assert "models/a.yml:2-3\n```\na: 1\npassword: ******\n```" in (
            script.instructions[-1] or ""
        )
        missing = {**snippet, "path": "missing.sql"}
        refused = post(client, submit(sid, "再看", context=[item(missing)])[0])
        assert refused.status_code == 422 and "仓库里没有" in refused.text

    old = new_session()
    with build_app(Script(("text", "好")), mcp, platform_override=platform) as client:
        refused = post(client, submit(old, "看看", context=[item(snippet)])[0])
        assert refused.status_code == 422


PAGE = '<html><body><section data-card="trend"><h2>趋势</h2><p>一段</p></section></body></html>'


@pytest.mark.integration
def test_picked_element_source_is_cut_from_the_stored_version(mcp):

    sid = new_session()

    async def make(s):
        return str((await store.create_artifact(s, sid, "html", "看板页", PAGE)).id)

    art = run_db(make)
    start = PAGE.index("<section")
    end = PAGE.index("</section>") + len("</section>")
    element = {
        "artifact_id": art,
        "version": 1,
        "card": "trend",
        "path": '[data-card="trend"]',
        "tag": "section",
        "text": "趋势 一段",
        "selector": 'body > [data-card="trend"]',
        "role": "region",
        "name": "趋势图",
        "styles": {"font-size": "14px", "display": "block"},
        "source": {"start": start, "end": end},
    }
    item = {"kind": "element", "id": f"{art}#x", "label": "趋势", "element": element}
    script = Script(("text", "好"))
    with build_app(script, mcp) as client:
        assert post(client, submit(sid, "改一下", context=[item])[0]).status_code == 200
        prompt = script.instructions[-1] or ""
        assert PAGE[start:end] in prompt
        assert "font-size: 14px" in prompt and "名字 趋势图" in prompt

        for bad in (
            {**element, "source": {"start": start + 1, "end": end}},
            {**element, "version": 9},
        ):
            response = post(client, submit(sid, "再改", context=[{**item, "element": bad}])[0])
            assert response.status_code == 200, response.text
            assert PAGE[start:end] not in (script.instructions[-1] or "")
