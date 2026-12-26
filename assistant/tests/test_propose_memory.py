from __future__ import annotations

import json
from pathlib import Path

import pytest

from shuzi_assistant import memory_store
from shuzi_assistant.memory_ops import apply_ops
from tests.support.scripted_model import Script
from tests.support.servers import serve
from tests.support.stub_mcp import make_app
from tests.test_branches import submit
from tests.test_chat import build_app, new_session, post, run_db, stored
from tests.test_make_chart import retries

CASES = json.loads((Path(__file__).parent / "memory_ops.cases.json").read_text(encoding="utf-8"))


@pytest.mark.parametrize("case", CASES["cases"], ids=lambda c: c["name"])
def test_apply_ops_follows_the_shared_cases(case):
    if "error" in case:
        with pytest.raises(ValueError) as caught:
            apply_ops(case["body"], case["ops"])
        assert {"none": "找不到", "many": "不唯一"}[case["error"]] in str(caught.value)
    else:
        assert apply_ops(case["body"], case["ops"]) == case["result"]


pytestmark_integration = pytest.mark.integration


@pytest.fixture
def mcp(clean_database):
    with serve(make_app([])) as url:
        yield url


def propose(change: dict, summary: str = "记下销售口径") -> tuple:
    return ("tool", "propose_memory", {"summary": summary, "change": change})


def parts(session_id) -> list[dict]:
    messages, _, _ = stored(session_id)
    return [p for m in messages for p in m.parts if p["type"] == "tool-propose_memory"]


def existing(body="销售额含税", title="销售口径"):
    async def go(s):
        await memory_store.save_work(
            s,
            "default",
            "u1",
            memory_id=None,
            title=title,
            description="讲销售口径",
            body=body,
            bindings=[],
            note="",
            source={"via": "settings"},
            actor_id="u1",
        )
        await memory_store.save_work(
            s,
            "default",
            "u1",
            memory_id=(await memory_store.list_work(s, "default", "u1"))[0][0].id,
            title=title,
            description="讲销售口径",
            body=body,
            bindings=[],
            note="",
            source={"via": "settings"},
            actor_id="u1",
        )

    run_db(go)


def run(script: Script, mcp: str, text: str = "以后销售额都按含税算"):
    sid = new_session(space_id="s1")
    with build_app(script, mcp) as client:
        assert post(client, submit(sid, text)[0]).status_code == 200
    return sid


@pytestmark_integration
def test_a_valid_proposal_returns_the_base_version_and_ends_the_turn(mcp):
    existing()
    change = {
        "action": "update",
        "title": "销售口径",
        "ops": [{"op": "append", "text": "不含运费"}],
    }
    script = Script(propose(change), ("text", "已经记下了"))
    sid = run(script, mcp)
    assert script.calls == 1, "提议之后不该再调用大模型"
    [part] = parts(sid)
    assert part["state"] == "output-available"
    assert part["output"] == {"proposed": True, "base_version": 2}
    assert part["input"]["change"] == change, "入参原样留在历史里：批准时服务端按它写"
    messages, _, _ = stored(sid)
    assert "已经记下了" not in str([m.parts for m in messages])


@pytestmark_integration
def test_creating_and_changing_the_general_note_validate_against_what_exists(mcp):
    script = Script(
        propose({"action": "general", "ops": [{"op": "append", "text": "回答要简短"}]}),
        ("text", ""),
    )
    sid = run(script, mcp)
    assert parts(sid)[0]["output"] == {"proposed": True, "base_version": 0}
    create = {
        "action": "create",
        "title": "图表偏好",
        "description": "讲画图的习惯；画图时用",
        "body": "趋势用折线",
        "bind": [{"kind": "model", "code": "demo_sales"}],
    }
    script = Script(propose(create), ("text", ""))
    sid = run(script, mcp)
    assert parts(sid)[0]["output"] == {"proposed": True, "base_version": 0}


@pytest.mark.parametrize(
    ("change", "expect"),
    [
        (
            {"action": "update", "title": "不存在的", "ops": [{"op": "append", "text": "x"}]},
            "销售口径",
        ),
        ({"action": "delete", "title": "不存在的"}, "销售口径"),
        (
            {
                "action": "update",
                "title": "销售口径",
                "ops": [{"op": "replace_text", "old": "亿", "new": "万"}],
            },
            "找不到",
        ),
        (
            {"action": "create", "title": "销售口径", "description": "d", "body": "b", "bind": []},
            "已经有",
        ),
        (
            {
                "action": "create",
                "title": "密钥",
                "description": "d",
                "body": "sk-" + "a1" * 12,
                "bind": [],
            },
            "密钥",
        ),
        ({"action": "general", "ops": [{"op": "append", "text": "字" * 4001}]}, "4000"),
    ],
    ids=["update-missing", "delete-missing", "old-not-found", "duplicate", "secret", "too-long"],
)
@pytestmark_integration
def test_bad_proposals_are_sent_back_to_the_model(mcp, change, expect):
    existing()
    script = Script(propose(change), ("text", "好"))
    sid = run(script, mcp)
    assert any(expect in text for text in retries(script)), retries(script)
    assert not [p for p in parts(sid) if p["state"] == "output-available"]


@pytestmark_integration
def test_the_turn_ends_after_one_proposal(mcp):

    existing()
    first = {"action": "update", "title": "销售口径", "ops": [{"op": "append", "text": "甲"}]}
    second = {"action": "update", "title": "销售口径", "ops": [{"op": "append", "text": "乙"}]}
    script = Script(propose(first), propose(second), ("text", ""))
    sid = run(script, mcp)
    ok = [p for p in parts(sid) if p["state"] == "output-available"]
    assert len(ok) == 1


@pytestmark_integration
def test_turned_off_memory_has_no_propose_tool(mcp):
    script = Script(("text", "好"))
    with build_app(script, mcp) as client:
        client.put(
            "/api/v1/assistant/config/settings",
            json={"memory_enabled": False},
            headers={"Authorization": "Bearer tok-admin"},
        )
        post(client, submit(new_session(space_id="s1"), "你好")[0])
    assert "propose_memory" not in script.tool_names[0]
