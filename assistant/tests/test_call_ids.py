from __future__ import annotations

from typing import Any

import httpx
import pytest
from pydantic_ai.messages import ModelMessage, ModelResponse, TextPart, ToolCallPart, ToolReturnPart
from pydantic_ai.models.function import AgentInfo, DeltaToolCall, FunctionModel

from shuzi_assistant.agent import build_agent
from shuzi_assistant.partial import SINGLE_CALL_META
from tests.support.scripted_model import Script
from tests.support.servers import serve
from tests.test_branches import submit
from tests.test_chat import build_app, events, payload, post, real_chat_app, stored
from tests.test_propose_edit import edit, mcp, new_session  # noqa: F401

READ = {"kind": "dataset", "code": "sales"}
GOOD = {"summary": "把订单表改成取 2", "edits": [edit()]}
BAD = {"summary": "没过校验的那份", "edits": [edit(base={"orders.yaml": "自己编的"})]}
DONE = {"proposed": True}
CODE_GET, PROPOSE = "tool-code_get", "tool-propose_edit"
ID = "same"


def tools(session_id) -> list[dict]:
    messages, _, _ = stored(session_id)
    return [p for m in messages for p in m.parts if p["type"].startswith("tool-")]


def live(sent: list[dict]) -> dict[str, dict]:

    out: dict[str, dict] = {}
    for event in sent:
        if "toolCallId" in event:
            out.setdefault(event["toolCallId"], {}).update(event)
    return out


def assert_live_matches_stored(sent: list[dict], kept: list[dict]) -> None:
    seen = live(sent)
    assert list(seen) == [p["toolCallId"] for p in kept], "现场和刷新后是同样几步、同样的编号"
    for part in kept:
        now = seen[part["toolCallId"]]
        assert part["type"] == f"tool-{now['toolName']}" and part["input"] == now["input"]
        if part["state"] == "output-available":
            assert now["type"] == "tool-output-available" and now["output"] == part["output"]
        else:
            assert now["type"] in ("tool-input-error", "tool-output-error")


@pytest.mark.integration
def test_a_proposal_after_a_read_with_the_same_id_is_its_own_card(mcp):  # noqa: F811
    sid = new_session()
    script = Script(
        ("tool", "code_get", READ, ID), ("tool", "propose_edit", GOOD, ID), ("text", "好")
    )
    with build_app(script, mcp) as client:
        sent = events(post(client, payload(sid, "改一下数据集")))
        read, card = tools(sid)
        assert (read["type"], card["type"]) == (CODE_GET, PROPOSE)
        assert read["toolCallId"] == ID, "没撞的那次原样不动"
        assert read["output"] != DONE and card["output"] == DONE
        assert_live_matches_stored(sent, [read, card])

        body, _ = submit(sid, "再说说")
        assert post(client, body).status_code == 200
    history = [p for m in script.received[-1] for p in m.parts]
    results = {p.tool_call_id: p for p in history if isinstance(p, ToolReturnPart)}
    assert results[read["toolCallId"]].tool_name == "code_get"
    assert "proposed" not in results[read["toolCallId"]].model_response_str()
    calls = [p.tool_call_id for p in history if isinstance(p, ToolCallPart)]
    assert calls == [read["toolCallId"], card["toolCallId"]]


@pytest.mark.integration
def test_a_readable_proposal_that_failed_validation_never_becomes_a_card(mcp):  # noqa: F811

    sid = new_session()
    script = Script(("tool", "propose_edit", BAD, ID), ("tool", "propose_edit", GOOD, ID))
    with build_app(script, mcp) as client:
        sent = events(post(client, payload(sid, "改一下数据集")))
    assert script.calls == 2
    failed, card = tools(sid)
    assert failed["state"] == "output-error" and failed["input"] == BAD
    assert card["state"] == "output-available" and card["input"] == GOOD and card["output"] == DONE
    assert_live_matches_stored(sent, [failed, card])


@pytest.mark.integration
def test_the_same_id_four_times_across_tools_in_both_directions(mcp):  # noqa: F811
    sid = new_session()
    script = Script(
        ("tool", "code_get", READ, ID),
        ("tool", "propose_edit", BAD, ID),
        ("tool", "code_get", {**READ, "code": "orders"}, ID),
        ("tool", "propose_edit", GOOD, ID),
    )
    with build_app(script, mcp) as client:
        sent = events(post(client, payload(sid, "改一下数据集")))
    kept = tools(sid)
    assert [(p["type"], p["state"]) for p in kept] == [
        (CODE_GET, "output-available"),
        (PROPOSE, "output-error"),
        (CODE_GET, "output-available"),
        (PROPOSE, "output-available"),
    ]
    assert len({p["toolCallId"] for p in kept}) == 4
    assert [p["input"]["code"] for p in kept if p["type"] == CODE_GET] == ["sales", "orders"]
    assert [p["output"] == DONE for p in kept if "output" in p] == [False, False, True]
    assert_live_matches_stored(sent, kept)


@pytest.mark.integration
def test_parallel_calls_with_the_same_id_each_get_their_own_result(mcp):  # noqa: F811
    todo = {"items": [{"id": "a", "text": "读定义", "status": "in_progress"}]}
    sid = new_session()
    script = Script(
        ("tools", [("code_get", READ, ID), ("todo_write", todo, ID), ("propose_edit", BAD, ID)]),
        ("text", "好"),
    )
    with build_app(script, mcp) as client:
        sent = events(post(client, payload(sid, "改一下数据集")))
    read, todos, failed = kept = tools(sid)
    assert [p["type"] for p in kept] == [CODE_GET, "tool-todo_write", PROPOSE]
    assert read["output"] != todos["output"] and todos["output"]["items"][0]["text"] == "读定义"
    assert failed["state"] == "output-error"
    assert_live_matches_stored(sent, kept)


@pytest.mark.integration
def test_a_generated_id_never_collides_with_one_the_provider_really_sends(mcp):  # noqa: F811
    sid = new_session()
    given = [ID, f"{ID}_2", ID, f"{ID}_2", f"{ID}_3"]
    script = Script(
        *(("tool", "code_get", {**READ, "code": f"c{i}"}, call) for i, call in enumerate(given)),
        ("text", "好"),
    )
    with build_app(script, mcp) as client:
        sent = events(post(client, payload(sid, "改一下数据集")))
    kept = tools(sid)
    assert [p["toolCallId"] for p in kept] == [ID, "same_2", "same_3", "same_2_2", "same_3_2"]
    assert [p["input"]["code"] for p in kept] == ["c0", "c1", "c2", "c3", "c4"]
    assert_live_matches_stored(sent, kept)


@pytest.mark.integration
def test_the_same_proposal_in_the_next_message_is_a_new_card(mcp):  # noqa: F811

    sid = new_session()
    script = Script(("tool", "propose_edit", GOOD, ID))
    with build_app(script, mcp) as client:
        post(client, payload(sid, "改一下数据集"))
        [before] = tools(sid)
        body, _ = submit(sid, "再提一次")
        assert post(client, body).status_code == 200
    first, second = tools(sid)
    assert first == before and first["toolCallId"] == ID, "已经发出去的卡片不变"
    assert second["toolCallId"] != ID and second["output"] == DONE


@pytest.mark.integration
def test_two_calls_written_into_one_slot_are_rejected_not_merged(mcp):  # noqa: F811

    sid = new_session()
    script = Script(
        (
            "deltas",
            [
                {0: DeltaToolCall("code_get", "{}", tool_call_id=ID)},
                {0: DeltaToolCall("propose_edit", "{}", tool_call_id=ID)},
            ],
        ),
        ("text", "重来"),
    )
    with build_app(script, mcp) as client:
        post(client, payload(sid, "改一下数据集"))
    assert script.calls == 2
    assert [p["state"] for p in tools(sid)] == ["output-error"]


HALF = {0: DeltaToolCall("propose_edit", '{"summary": "写到一半', tool_call_id=ID)}


def assert_the_read_is_intact(session_id) -> None:
    read, half = tools(session_id)
    assert read["type"] == CODE_GET and read["state"] == "output-available"
    assert read["input"] == READ and read["output"] != DONE
    assert read["callProviderMetadata"] == SINGLE_CALL_META, "编号只用过一次：参数和结果是同一次的"
    assert half["type"] == PROPOSE and half["state"] == "output-error"
    assert "callProviderMetadata" not in half
    assert half["toolCallId"] != read["toolCallId"]


@pytest.mark.integration
def test_an_error_half_way_keeps_the_earlier_call_intact(mcp):  # noqa: F811
    sid = new_session()
    script = Script(("tool", "code_get", READ, ID), ("deltas", [HALF, RuntimeError("断了")]))
    with build_app(script, mcp) as client:
        post(client, payload(sid, "改一下数据集"))
    assert_the_read_is_intact(sid)


@pytest.mark.integration
def test_stopping_half_way_keeps_the_earlier_call_intact(mcp):  # noqa: F811
    sid = new_session()
    script = Script(("tool", "code_get", READ, ID), ("deltas", [HALF, 20]))
    headers = {"Authorization": "Bearer tok-ok"}
    with (
        serve(real_chat_app(script, mcp)) as url,
        httpx.Client(timeout=10) as http,
        http.stream(
            "POST",
            f"{url}/api/v1/assistant/chat",
            json=payload(sid, "改一下数据集"),
            headers=headers,
        ) as response,
    ):
        lines = response.iter_lines()
        for line in lines:
            if "写到一半" in line:
                break
        stopped = http.post(f"{url}/api/v1/assistant/sessions/{sid}/stop", headers=headers)
        assert stopped.status_code == 204 and "abort" in "\n".join(lines)
    assert_the_read_is_intact(sid)


def test_a_run_without_streaming_gets_unique_ids_too():
    seen: list[list[ModelMessage]] = []

    def respond(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        seen.append(list(messages))
        if len(seen) > 2:
            return ModelResponse(parts=[TextPart("好")])
        n = len(seen)
        return ModelResponse(
            parts=[ToolCallPart("echo", {"text": f"{n}{x}"}, tool_call_id=ID) for x in "ab"]
        )

    agent = build_agent(FunctionModel(respond))

    @agent.tool_plain
    def echo(text: str) -> str:
        return text

    agent.run_sync("说")
    history: list[Any] = [p for m in seen[-1] for p in m.parts]
    calls = {p.tool_call_id: p.args["text"] for p in history if isinstance(p, ToolCallPart)}
    results = {p.tool_call_id: p.content for p in history if isinstance(p, ToolReturnPart)}
    assert list(calls) == [ID, "same_2", "same_3", "same_4"] and calls == results
