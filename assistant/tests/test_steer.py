from __future__ import annotations

import json

import httpx
import pytest
from pydantic_ai.messages import (
    ModelMessage,
    ModelRequest,
    ModelResponse,
    TextPart,
    ToolCallPart,
    UserPromptPart,
)
from pydantic_ai.models.function import AgentInfo, FunctionModel

from shuzi_assistant.agent import Steer, build_agent
from shuzi_assistant.history import inline_steers, split_steers
from shuzi_assistant.streams import SteerBox
from tests.support.scripted_model import Script
from tests.support.servers import serve
from tests.test_chat import new_session, payload, real_chat_app, stored
from tests.test_skills import mcp  # noqa: F401

H = {"Authorization": "Bearer tok-ok"}


def _agent(box: SteerBox):
    seen: list[list[ModelMessage]] = []

    def respond(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        seen.append(list(messages))
        if len(seen) == 1:
            return ModelResponse(parts=[ToolCallPart("lookup", {}, tool_call_id="c1")])
        return ModelResponse(parts=[TextPart("改看华南了")])

    agent = build_agent(FunctionModel(respond), extra=[Steer(box)])

    @agent.tool_plain
    def lookup() -> str:
        return "华东 100"

    return agent, seen


def test_steer_reaches_the_next_model_request_after_the_tool():
    box = SteerBox()
    assert box.push("s1", "改看华南")
    agent, seen = _agent(box)
    agent.run_sync("问华东")
    last = seen[-1]
    kinds = [type(p).__name__ for m in last if isinstance(m, ModelRequest) for p in m.parts]
    assert kinds.index("ToolReturnPart") < kinds.index("UserPromptPart", 1), (
        "工具结果在前，插话在后"
    )
    prompts = [
        p.content
        for m in last
        if isinstance(m, ModelRequest)
        for p in m.parts
        if isinstance(p, UserPromptPart)
    ]
    assert prompts == ["问华东", "改看华南"]
    assert box.announce() == [("s1", "改看华南")] and box.announce() == []


def test_withdrawn_steer_is_not_delivered():
    box = SteerBox()
    box.push("s1", "不要了")
    assert box.withdraw("s1") is True
    agent, seen = _agent(box)
    agent.run_sync("问华东")
    assert all(
        not isinstance(p, UserPromptPart) or p.content == "问华东"
        for m in seen[-1]
        if isinstance(m, ModelRequest)
        for p in m.parts
    )
    box.push("s2", "已经送出去的")
    assert box.take() == [("s2", "已经送出去的")]
    assert box.withdraw("s2") is False, "送出去了就撤不回"
    box.close()
    assert box.push("s3", "收尾之后") is False


def test_storage_keeps_the_steer_inline_and_replay_splits_it_back():
    dumped = [
        {
            "id": "a",
            "role": "assistant",
            "parts": [
                {
                    "type": "tool-lookup",
                    "toolCallId": "c1",
                    "state": "output-available",
                    "input": {},
                    "output": "华东 100",
                }
            ],
        },
        {"id": "u", "role": "user", "parts": [{"type": "text", "text": "改看华南"}]},
        {"id": "b", "role": "assistant", "parts": [{"type": "text", "text": "改看华南了"}]},
    ]
    stored_messages = inline_steers(dumped, ["s1"])
    assert [m["role"] for m in stored_messages] == ["assistant", "assistant"]
    assert stored_messages[0]["parts"][-1] == {
        "type": "data-steer",
        "data": {"id": "s1", "text": "改看华南"},
    }
    replay = split_steers(json.loads(json.dumps(stored_messages)))
    assert [m["role"] for m in replay] == ["assistant", "user", "assistant"]
    assert replay[0]["parts"][0]["type"] == "tool-lookup", "调用和结果仍在插话之前、成对"
    assert replay[1]["parts"] == [{"type": "text", "text": "改看华南"}]


@pytest.mark.integration
def test_steer_after_the_final_reply_starts_one_more_step_and_is_stored_inline(mcp):  # noqa: F811
    sid = new_session()
    script = Script(("slow", "先答华东", 1.0), ("text", "好，华南 50"))
    app = real_chat_app(script, mcp)
    lines: list[str] = []
    with serve(app) as url, httpx.Client(timeout=10) as http:
        with http.stream(
            "POST", f"{url}/api/v1/assistant/chat", json=payload(sid, "问华东"), headers=H
        ) as response:
            steered = None
            for line in response.iter_lines():
                lines.append(line)
                if steered is None and "text-delta" in line:
                    steered = http.post(
                        f"{url}/api/v1/assistant/sessions/{sid}/steer",
                        json={"id": "s1", "text": "改看华南"},
                        headers=H,
                    )
        assert steered is not None and steered.status_code == 202, steered.text
        idle = http.post(
            f"{url}/api/v1/assistant/sessions/{sid}/steer",
            json={"id": "s2", "text": "晚了"},
            headers=H,
        )
        other = http.post(
            f"{url}/api/v1/assistant/sessions/{sid}/steer",
            json={"id": "s3", "text": "别人的"},
            headers={"Authorization": "Bearer tok-other"},
        )
    events = [json.loads(x.removeprefix("data: ")) for x in lines if x.startswith("data: {")]
    assert {"type": "data-steer", "data": {"id": "s1", "text": "改看华南"}} in [
        {k: v for k, v in e.items() if k in ("type", "data")} for e in events
    ]
    prompts = [
        p.content
        for m in script.received[-1]
        if isinstance(m, ModelRequest)
        for p in m.parts
        if isinstance(p, UserPromptPart)
    ]
    assert prompts[-1] == "改看华南", "本该结束时又跑了一步，插话送到了"
    messages = stored(sid)[0]
    assert [m.role for m in messages].count("user") == 1, "插话不单独成行"
    steers = [p for m in messages for p in m.parts if p.get("type") == "data-steer"]
    assert steers == [{"type": "data-steer", "data": {"id": "s1", "text": "改看华南"}}]
    assert idle.status_code == 409 and idle.json()["error"]["code"] == "NOT_GENERATING"
    assert other.status_code == 404
