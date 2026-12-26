from __future__ import annotations

from pydantic import TypeAdapter
from pydantic_ai.messages import ModelRequest, ModelResponse, ToolCallPart, is_retry
from pydantic_ai.ui.vercel_ai import VercelAIAdapter
from pydantic_ai.ui.vercel_ai.request_types import UIMessage
from pydantic_ai.ui.vercel_ai.response_types import (
    ReasoningDeltaChunk,
    ReasoningEndChunk,
    ReasoningStartChunk,
    TextDeltaChunk,
    TextEndChunk,
    TextStartChunk,
    ToolInputAvailableChunk,
    ToolInputErrorChunk,
    ToolInputStartChunk,
    ToolOutputAvailableChunk,
)

from shuzi_assistant.history import slim_for_replay
from shuzi_assistant.partial import INTERRUPTED_TEXT, SINGLE_CALL_META, PartialParts


def _feed(tap: PartialParts, *events) -> PartialParts:
    for event in events:
        tap.feed(event)
    return tap


def test_reasoning_tools_and_text_are_kept_in_order():
    tap = _feed(
        PartialParts(),
        ReasoningStartChunk(id="r1"),
        ReasoningDeltaChunk(id="r1", delta="先读定义。"),
        ReasoningEndChunk(id="r1"),
        ToolInputStartChunk(tool_call_id="c1", tool_name="code_get"),
        ToolInputAvailableChunk(tool_call_id="c1", tool_name="code_get", input={"kind": "model"}),
        ToolOutputAvailableChunk(tool_call_id="c1", output={"ok": 1}),
        TextStartChunk(id="t1"),
        TextDeltaChunk(id="t1", delta="我先看了"),
    )
    parts = tap.finalize()
    assert [p["type"] for p in parts] == ["reasoning", "tool-code_get", "text"]
    assert parts[0] == {"type": "reasoning", "text": "先读定义。", "state": "done"}
    assert parts[1]["state"] == "output-available" and parts[1]["output"] == {"ok": 1}
    assert parts[2] == {"type": "text", "text": "我先看了", "state": "done"}, "没写完的文字也算写完"
    assert tap.text == "我先看了"


def test_a_tool_call_without_a_result_is_closed_as_interrupted_so_replay_stays_paired():
    tap = _feed(
        PartialParts(),
        ToolInputStartChunk(tool_call_id="c1", tool_name="propose_edit"),
        ToolInputAvailableChunk(tool_call_id="c2", tool_name="code_get", input={"a": 1}),
    )
    first, second = tap.finalize()
    assert first["state"] == "output-error" and first["input"] == {}
    assert second["state"] == "output-error" and second["input"] == {"a": 1}
    assert first["errorText"] == second["errorText"] == INTERRUPTED_TEXT


def test_only_a_call_whose_id_was_used_once_is_marked_as_single():

    tap = _feed(
        PartialParts(),
        ToolInputStartChunk(tool_call_id="c1", tool_name="propose_memory"),
        ToolInputAvailableChunk(tool_call_id="c1", tool_name="propose_memory", input={"a": 1}),
        ToolOutputAvailableChunk(tool_call_id="c1", output={"proposed": True}),
        ToolInputStartChunk(tool_call_id="c2", tool_name="propose_memory"),
        ToolInputErrorChunk(
            tool_call_id="c2", tool_name="propose_memory", input={"a": 2}, error_text="不对"
        ),
        ToolInputStartChunk(tool_call_id="c2", tool_name="propose_memory"),
        ToolInputAvailableChunk(tool_call_id="c2", tool_name="propose_memory", input={"a": 3}),
        ToolOutputAvailableChunk(tool_call_id="c2", output={"proposed": True}),
        ToolInputStartChunk(tool_call_id="c3", tool_name="propose_memory"),
    )
    single, reused, unfinished = parts = tap.finalize()
    assert single["callProviderMetadata"] == SINGLE_CALL_META
    assert reused["state"] == "output-available" and "callProviderMetadata" not in reused
    assert "callProviderMetadata" not in unfinished

    [message] = slim_for_replay([{"id": "m1", "role": "assistant", "parts": parts}])
    assert VercelAIAdapter.load_messages(TypeAdapter(list[UIMessage]).validate_python([message]))


def test_empty_text_and_reasoning_blocks_are_dropped():
    tap = _feed(
        PartialParts(),
        TextStartChunk(id="t1"),
        TextEndChunk(id="t1"),
        ReasoningStartChunk(id="r1"),
    )
    assert tap.finalize() == []


def test_the_finalized_parts_replay_to_the_model_with_every_call_paired():
    tap = _feed(
        PartialParts(),
        ToolInputAvailableChunk(tool_call_id="c1", tool_name="code_get", input={"a": 1}),
    )
    message = {"id": "m1", "role": "assistant", "parts": tap.finalize()}
    history = VercelAIAdapter.load_messages(TypeAdapter(list[UIMessage]).validate_python([message]))
    calls = [
        p
        for m in history
        if isinstance(m, ModelResponse)
        for p in m.parts
        if isinstance(p, ToolCallPart)
    ]
    answered = {
        p.tool_call_id
        for m in history
        if isinstance(m, ModelRequest)
        for p in m.parts
        if p.part_kind == "tool-return" or is_retry(p)
    }
    assert [c.tool_call_id for c in calls] == ["c1"] and answered == {"c1"}
