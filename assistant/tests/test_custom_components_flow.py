from __future__ import annotations

import json
import uuid

import pytest
from sqlalchemy import select

from shuzi_assistant.auth import Principal
from shuzi_assistant.models import ArtifactVersionRow, MessageRow, PageComponentRow
from tests.support.scripted_model import Script
from tests.support.servers import serve
from tests.support.stub_mcp import make_app
from tests.test_branches import submit
from tests.test_chat import build_app, new_session, post, run_db, stored
from tests.test_page_custom_components import KEY, PROPS, QUERIES, RUNTIME, TAG

pytestmark = pytest.mark.integration
API = "/api/v1/assistant/components"
OK = {"Authorization": "Bearer tok-ok"}

GAUGE = {
    "key": KEY,
    "name": "仪表盘",
    "description": "一个度量对目标的达成，画成仪表盘",
    "props": PROPS,
    "libs": ["echarts"],
    "runtime": RUNTIME,
    "example": QUERIES + TAG,
}


@pytest.fixture
def mcp(clean_database):
    with serve(make_app([])) as url:
        yield url


def run_turn(client, sid, *steps, text="做一个仪表盘组件"):
    client.app.state.model_factory = lambda *_: Script(*steps, ("text", "好")).model()
    assert post(client, submit(sid, text)[0]).status_code == 200


def parts_of(sid, tool):
    messages, _, _ = stored(sid)
    return [(m.id, p) for m in messages for p in m.parts if p["type"] == f"tool-{tool}"]


def propose(client, sid, component=GAUGE, call_id="call_1"):
    run_turn(
        client,
        sid,
        ("tool", "propose_component", {"summary": "仪表盘组件", "component": component}, call_id),
    )
    message_id, part = parts_of(sid, "propose_component")[-1]
    assert part["state"] == "output-available", part
    return {"session_id": str(sid), "message_id": str(message_id), "call_id": part["toolCallId"]}


def test_a_proposed_component_is_previewed_approved_once_and_usable_in_a_page(mcp):
    sid = new_session(space_id="s1")
    with build_app(Script(("text", "")), mcp) as client:
        ref = propose(client, sid)
        _, part = parts_of(sid, "propose_component")[-1]
        assert part["output"] == {"proposed": True, "key": KEY}

        preview = client.post(f"{API}/preview", json=ref, headers=OK)
        assert preview.status_code == 200, preview.text
        body = preview.json()
        assert body["problems"] == [] and body["key"] == KEY
        assert 'shuzi.components.schema("x-gauge@1",' in body["html"] and TAG in body["html"]

        first = client.post(f"{API}/apply", json=ref, headers=OK).json()
        assert first["status"] == "applied" and first["component"]["key"] == KEY
        again = client.post(f"{API}/apply", json=ref, headers=OK).json()
        assert again["status"] == "already"

        page = f'<html data-style="light"><head>{QUERIES}</head><body>{TAG}</body></html>'
        run_turn(
            client,
            sid,
            ("tool", "page_kit", {}),
            ("tool", "page_kit", {"category": "我的组件"}),
            ("tool", "write_artifact", {"kind": "html", "title": "达成", "content": page}),
            text="用它做个页面",
        )
    [(_, kit), (_, mine)] = parts_of(sid, "page_kit")
    assert any(line.startswith("我的组件") for line in kit["output"]["categories"])
    [listed] = mine["output"]["categories"]
    assert [c["key"] for c in listed["components"]] == [KEY]
    [(_, written)] = parts_of(sid, "write_artifact")
    assert written["state"] == "output-available", written

    async def content(s):
        rows = (await s.scalars(select(ArtifactVersionRow))).all()
        return [r.content for r in rows]

    [saved] = run_db(content)
    assert 'data-sz-component="x-gauge@1"' in saved and TAG in saved

    async def count(s):
        return len((await s.scalars(select(PageComponentRow))).all())

    assert run_db(count) == 1


def test_a_second_proposal_for_the_same_version_conflicts(mcp):
    sid = new_session(space_id="s1")
    with build_app(Script(("text", "")), mcp) as client:
        first = propose(client, sid, call_id="call_1")
        second = propose(client, sid, call_id="call_1")
        assert first != second
        assert client.post(f"{API}/apply", json=first, headers=OK).json()["status"] == "applied"
        clash = client.post(f"{API}/apply", json=second, headers=OK).json()
    assert clash["status"] == "conflict" and "x-gauge@2" in clash["message"]


def test_a_tampered_proposal_is_invalid_and_writes_nothing(mcp):
    sid = new_session(space_id="s1")
    with build_app(Script(("text", "")), mcp) as client:
        ref = propose(client, sid)

        async def tamper(s):
            message = await s.get(MessageRow, uuid.UUID(ref["message_id"]))
            parts = json.loads(json.dumps(message.parts))
            for part in parts:
                if part["type"] == "tool-propose_component":
                    part["input"]["component"]["runtime"] = "var nothing = 1;"
            message.parts = parts

        run_db(tamper)
        result = client.post(f"{API}/apply", json=ref, headers=OK).json()
        preview = client.post(f"{API}/preview", json=ref, headers=OK).json()
    assert result["status"] == "invalid" and result["component"] is None
    assert preview["html"] == "" and "register" in preview["problems"][0]


def test_someone_elses_proposal_is_not_found_and_their_components_are_not_mine(mcp):
    sid = new_session(space_id="s1")
    with build_app(Script(("text", "")), mcp) as client:
        ref = propose(client, sid)
        other = {"Authorization": "Bearer tok-other"}
        for path in ("apply", "preview"):
            assert client.post(f"{API}/{path}", json=ref, headers=other).status_code == 404
        assert client.post(f"{API}/apply", json=ref, headers=OK).json()["status"] == "applied"

        theirs = new_session(Principal("default", "u2", "viewer", "李四", "tok-other"), "s1")
        client.app.state.model_factory = lambda *_: Script(
            ("tool", "page_kit", {}), ("text", "")
        ).model()
        assert post(client, submit(theirs, "看看")[0], token="tok-other").status_code == 200
    [(_, kit)] = parts_of(theirs, "page_kit")
    assert not any(line.startswith("我的组件") for line in kit["output"]["categories"])


def test_plan_mode_has_no_propose_component(mcp):
    sid = new_session(space_id="s1")
    script = Script(("text", "好"))
    with build_app(script, mcp) as client:
        client.app.state.model_factory = lambda *_: script.model()
        assert post(client, submit(sid, "做个组件，只出计划", plan=True)[0]).status_code == 200
        assert post(client, submit(sid, "做吧，做成组件")[0]).status_code == 200
    assert "propose_component" not in script.tool_names[0]
    assert "propose_component" in script.tool_names[-1]
