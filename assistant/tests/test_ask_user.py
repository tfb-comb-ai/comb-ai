from __future__ import annotations

import pytest

from tests.support.scripted_model import Script
from tests.support.servers import serve
from tests.support.stub_mcp import make_app
from tests.test_branches import submit
from tests.test_chat import build_app, new_session, payload, post, stored
from tests.test_make_chart import retries

pytestmark = pytest.mark.integration


@pytest.fixture
def mcp(clean_database):
    with serve(make_app([])) as url:
        yield url


def ask(**args) -> tuple:
    base = {"question": "按哪个口径？", "options": ["账面价值", "公允价值"]}
    return ("tool", "ask_user", {**base, **args})


def parts(session_id) -> list[dict]:
    messages, _, _ = stored(session_id)
    return [p for m in messages for p in m.parts if p["type"] == "tool-ask_user"]


def test_a_valid_question_is_stored_as_a_tool_part_and_returns_asked(mcp):
    sid = new_session()
    script = Script(ask(multiple=True, allow_other=False), ("text", ""))
    with build_app(script, mcp) as client:
        post(client, payload(sid, "上个月的估值"))
    [part] = parts(sid)
    assert part["state"] == "output-available" and part["output"] == {"asked": True}
    assert (
        part["input"]["options"] == ["账面价值", "公允价值"] and part["input"]["multiple"] is True
    )


def test_the_turn_ends_right_after_the_question_even_if_the_model_keeps_going(mcp):

    sid = new_session()
    script = Script(
        ask(), ask(question="按哪个口径？（再问一遍）"), ("text", "请选择口径后我再查询。")
    )
    with build_app(script, mcp) as client:
        response = post(client, payload(sid, "上个月的营收"))
    assert response.status_code == 200
    assert script.calls == 1, "ask_user 之后不该再调用大模型"
    [part] = parts(sid)
    assert part["state"] == "output-available" and part["input"]["question"] == "按哪个口径？"
    messages, session, _ = stored(sid)
    assert [m.status for m in messages if m.role == "assistant"] == ["complete"]
    assert session.busy_until is None


def test_other_tools_do_not_end_the_turn(mcp):

    sid = new_session()
    script = Script(("tool", "cube_list_models", {}), ("text", "查到了"))
    with build_app(script, mcp) as client:
        post(client, payload(sid, "有哪些模型"))
    assert script.calls == 2
    messages, _, _ = stored(sid)
    assert "查到了" in "".join(p.get("text", "") for m in messages for p in m.parts)


def test_a_rejected_question_does_not_end_the_turn(mcp):

    sid = new_session()
    script = Script(ask(options=["只有一个"]), ask(), ("text", ""))
    with build_app(script, mcp) as client:
        post(client, payload(sid, "问"))
    assert script.calls == 2
    assert [p["state"] for p in parts(sid) if p["state"] == "output-available"] == [
        "output-available"
    ]


@pytest.mark.parametrize(
    "args, expect",
    [
        ({"options": ["只有一个"]}, "至少"),
        ({"options": [f"选项{i}" for i in range(9)]}, "最多"),
        ({"options": ["甲", "甲"]}, "重复"),
        ({"options": ["甲", " "]}, "不能是空的"),
        ({"question": "  "}, "问题"),
        ({"question": "问" * 301}, "问题"),
        ({"options": ["甲", "乙" * 81]}, "太长"),
    ],
)
def test_bad_questions_are_sent_back_to_the_model(mcp, args, expect):
    sid = new_session()
    script = Script(ask(**args), ("text", "好"))
    with build_app(script, mcp) as client:
        post(client, payload(sid, "问"))
    assert any(expect in text for text in retries(script))
    assert not [p for p in parts(sid) if p["state"] == "output-available"]


def test_the_user_can_ignore_the_question_and_ask_something_else(mcp):

    sid = new_session()

    script = Script(ask(), ("text", "好，换个话题"))
    with build_app(script, mcp) as client:
        post(client, payload(sid, "上个月的估值"))
        other, _ = submit(sid, "先说说营收吧")
        assert post(client, other).status_code == 200
    assert script.calls == 2
    replayed = script.received[-1]
    names = [getattr(p, "tool_name", None) for m in replayed for p in m.parts]
    assert names.count("ask_user") == 2
    assert "先说说营收吧" in " ".join(
        str(getattr(p, "content", "")) for m in replayed for p in m.parts
    )
    messages, _, _ = stored(sid)
    assert "好，换个话题" in "".join(p.get("text", "") for m in messages for p in m.parts)


def test_recommended_is_kept_and_must_point_at_an_option(mcp):

    sid = new_session()
    script = Script(ask(recommended=3), ask(recommended=2), ("text", ""))
    with build_app(script, mcp) as client:
        post(client, payload(sid, "上个月的估值"))
    assert script.calls == 2, "推荐第 3 个（只有 2 个选项）应被打回、重问一次"
    ok = [p for p in parts(sid) if p["state"] == "output-available"]
    assert [p["input"]["recommended"] for p in ok] == [2]
