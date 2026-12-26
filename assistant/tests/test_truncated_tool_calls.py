from __future__ import annotations

import json
from typing import Any

import pytest
from pydantic_ai.messages import (
    ModelMessage,
    ModelResponse,
    TextPart,
    ToolCallPart,
    ToolReturnPart,
    is_retry,
)
from pydantic_ai.models.function import AgentInfo, FunctionModel

from shuzi_assistant.agent import (
    MAX_TRUNCATIONS,
    TRUNCATED_STOP_TEXT,
    build_agent,
)
from tests.support.scripted_model import Script
from tests.test_branches import submit
from tests.test_chat import build_app, payload, post
from tests.test_propose_edit import edit, mcp, new_session, parts  # noqa: F401


def _agent(*steps: tuple[str, Any, str | None]):

    state: dict[str, Any] = {"calls": 0, "executed": [], "seen": []}

    def respond(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        state["seen"].append(list(messages))
        kind, value, reason = steps[min(state["calls"], len(steps) - 1)]
        state["calls"] += 1
        part = (
            ToolCallPart("propose", value, tool_call_id=f"call_{state['calls']}")
            if kind == "tool"
            else TextPart(value)
        )
        return ModelResponse(parts=[part], finish_reason=reason)  # type: ignore[arg-type]

    agent = build_agent(FunctionModel(respond))

    @agent.tool_plain
    def propose(summary: str) -> str:
        state["executed"].append(summary)
        return "ok"

    return agent, state


def _tool_results(messages: list[ModelMessage]) -> list[str]:
    return [
        str(part.content)
        for message in messages
        for part in getattr(message, "parts", [])
        if isinstance(part, ToolReturnPart) or is_retry(part)
    ]


def test_a_call_cut_off_by_the_output_limit_is_not_executed_and_the_model_is_told_why():

    agent, state = _agent(
        ("tool", {"summary": "只写了一半"}, "length"), ("text", "拆开重来", "stop")
    )
    result = agent.run_sync("改")
    assert state["executed"] == []
    told = " ".join(_tool_results(state["seen"][1]))
    assert "输出长度上限" in told and "没有执行" in told and "replace_text" in told
    assert result.output == "拆开重来"


def test_truncation_does_not_use_up_the_tool_retry_budget():

    agent, state = _agent(
        ("tool", {"summary": "半截"}, "length"),
        ("tool", {"summary": "又半截"}, "length"),
    )

    result = agent.run_sync("改")
    assert state["executed"] == []
    assert result.output == TRUNCATED_STOP_TEXT


def test_a_complete_call_after_a_truncated_one_runs_and_resets_the_streak():
    agent, state = _agent(
        ("tool", {"summary": "半截"}, "length"),
        ("tool", {"summary": "完整的"}, "stop"),
        ("text", "好了", "stop"),
    )
    result = agent.run_sync("改")
    assert state["executed"] == ["完整的"]
    assert result.output == "好了"


def test_consecutive_truncations_stop_the_run_with_a_stable_message():
    agent, state = _agent(("tool", {"summary": "半截"}, "length"))
    result = agent.run_sync("改")
    assert result.output == TRUNCATED_STOP_TEXT
    assert state["calls"] == MAX_TRUNCATIONS, "到上限就不再去请求大模型"
    assert state["executed"] == []


def test_ordinary_bad_arguments_still_go_through_validation_retry():

    agent, state = _agent(
        ("tool", {"wrong": 1}, "stop"),
        ("tool", {"summary": "改对了"}, "stop"),
        ("text", "好", "stop"),
    )
    result = agent.run_sync("改")
    assert state["executed"] == ["改对了"]
    assert result.output == "好"


def test_arguments_that_end_mid_json_count_as_truncated_even_when_the_provider_says_stop():

    half = '{"summary": "写到一半", "items": [1, 2'
    agent, state = _agent(
        ("tool", half, "stop"), ("tool", {"summary": "拆小后"}, "stop"), ("text", "好", "stop")
    )
    result = agent.run_sync("改")
    assert state["executed"] == ["拆小后"]
    assert "输出长度上限" in " ".join(_tool_results(state["seen"][1]))
    assert result.output == "好"


def test_malformed_but_complete_json_is_not_mistaken_for_truncation():
    agent, state = _agent(
        ("tool", '{"summary": oops}', "stop"),
        ("tool", {"summary": "改对了"}, "stop"),
        ("text", "好", "stop"),
    )
    agent.run_sync("改")
    assert state["executed"] == ["改对了"]
    assert "输出长度上限" not in " ".join(_tool_results(state["seen"][1]))


def _texts(messages: list[ModelMessage]) -> list[str]:
    return [
        part.content
        for message in messages
        if isinstance(message, ModelResponse)
        for part in message.parts
        if isinstance(part, TextPart)
    ]


def test_a_text_reply_cut_off_by_the_output_limit_is_continued():
    agent, state = _agent(("text", "上半段，", "length"), ("text", "下半段。", "stop"))
    result = agent.run_sync("写一份长报告")
    assert state["calls"] == 2
    told = " ".join(_tool_results(state["seen"][1]))
    assert "接着写" in told and "不要重复" in told
    assert _texts(result.all_messages()) == ["上半段，", "下半段。"]
    assert state["executed"] == [], "接着写不是用户的工具"


def test_continuation_stops_after_two_rounds():
    agent, state = _agent(("text", "一直写不完", "length"))
    agent.run_sync("写")
    assert state["calls"] == 3, "最多接着写 2 次：第 3 段还被截断就到此为止"


def test_a_complete_text_reply_is_not_continued():
    agent, state = _agent(("text", "写完了。", "stop"))
    agent.run_sync("写")
    assert state["calls"] == 1


PROPOSAL = {"summary": "把订单表改成取 2", "edits": [edit()]}
RAW = json.dumps(PROPOSAL, ensure_ascii=False)


@pytest.mark.integration
@pytest.mark.parametrize(
    "args, kept",
    [(RAW, PROPOSAL), (RAW + "]}", {"INVALID_JSON": RAW + "]}"})],
    ids=["complete", "repairable"],
)
def test_a_truncated_proposal_never_becomes_a_card(mcp, args, kept):  # noqa: F811

    sid = new_session()
    script = Script(("tool", "propose_edit", args, "same", "length"), ("text", "写不下，拆开说"))
    with build_app(script, mcp) as client:
        sent = post(client, payload(sid, "改")).text
    assert script.calls == 2, "没有当成提议成功而结束本轮"
    [part] = parts(sid)
    assert part["state"] == "output-error" and "输出长度上限" in part["errorText"]
    assert part["input"] == kept
    assert "tool-output-available" not in sent


@pytest.mark.integration
def test_the_next_message_reusing_the_call_id_does_not_inherit_the_repair_note(mcp):  # noqa: F811
    sid = new_session()
    script = Script(
        ("tool", "propose_edit", RAW + "]}", "same"), ("tool", "propose_edit", RAW, "same")
    )
    with build_app(script, mcp) as client:
        post(client, payload(sid, "改"))
        body, _ = submit(sid, "再提一次")
        assert post(client, body).status_code == 200
    first, second = parts(sid)
    assert first["output"]["proposed"] is True and first["output"]["notes"]
    assert second["state"] == "output-available" and second["output"] == {"proposed": True}
    assert second["input"] == PROPOSAL
