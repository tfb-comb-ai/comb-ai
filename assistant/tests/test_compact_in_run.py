from __future__ import annotations

from typing import Any

import pytest
from pydantic_ai.exceptions import ModelHTTPError
from pydantic_ai.messages import (
    ModelMessage,
    ModelRequest,
    ModelResponse,
    TextPart,
    ToolCallPart,
    ToolReturnPart,
    UserPromptPart,
)
from pydantic_ai.models.function import AgentInfo, DeltaToolCall, FunctionModel
from pydantic_ai.usage import RequestUsage

from shuzi_assistant.agent import KEEP_RESULTS, CompactInRun, build_agent
from shuzi_assistant.compaction import TRIM_HEAD, estimate_tokens, trim_tool_results

SUMMARY = "【摘要】用户要分析华东；已查过 q1"


def _agent(
    steps: list[dict[str, Any]],
    *,
    window: int = 1000,
    threshold: float = 0.8,
    result_size: int = 0,
    summarizer_fails: bool = False,
):

    state: dict[str, Any] = {"calls": 0, "seen": [], "summaries": []}

    async def summarize(transcript: str) -> str:
        state["summaries"].append(transcript)
        if summarizer_fails:
            raise RuntimeError("摘要服务不可用")
        return SUMMARY

    def step(messages: list[ModelMessage]) -> dict[str, Any]:
        step = steps[min(state["calls"], len(steps) - 1)]
        state["calls"] += 1
        state["seen"].append(list(messages))
        if step.get("error"):
            raise ModelHTTPError(413, "m", {"error": {"code": "CONTEXT_TOO_LONG"}})
        return step

    def respond(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        now = step(messages)
        usage = RequestUsage(input_tokens=now.get("input_tokens", 10))
        if "tool" in now:
            part: Any = ToolCallPart(
                "lookup", {"n": state["calls"]}, tool_call_id=f"c{state['calls']}"
            )
        else:
            part = TextPart(now["text"])
        return ModelResponse(parts=[part], usage=usage)

    async def stream(messages: list[ModelMessage], info: AgentInfo):
        now = step(messages)
        if "tool" in now:
            n = state["calls"]
            yield {0: DeltaToolCall(name="lookup", json_args=f'{{"n": {n}}}', tool_call_id=f"c{n}")}
        else:
            yield now["text"]

    capability = CompactInRun(summarize, window=window, threshold=threshold, keep_last=2)
    agent = build_agent(FunctionModel(respond, stream_function=stream), extra=[capability])

    @agent.tool_plain
    def lookup(n: int) -> str:
        return f"第 {n} 次查到的东西" + "数" * result_size

    return agent, state


async def _stream(agent: Any, prompt: str, **kwargs: Any) -> list[Any]:
    async with agent.run_stream_events(prompt, **kwargs) as events:
        return [event async for event in events]


def _returns(messages: list[ModelMessage]) -> list[ToolReturnPart]:
    return [
        part
        for m in messages
        if isinstance(m, ModelRequest)
        for part in m.parts
        if isinstance(part, ToolReturnPart)
    ]


def _calls(messages: list[ModelMessage]) -> list[str]:
    return [
        part.tool_call_id
        for m in messages
        if isinstance(m, ModelResponse)
        for part in m.parts
        if isinstance(part, ToolCallPart)
    ]


def _prompts(messages: list[ModelMessage]) -> list[str]:
    return [
        str(part.content)
        for m in messages
        if isinstance(m, ModelRequest)
        for part in m.parts
        if isinstance(part, UserPromptPart)
    ]


def test_long_tool_loops_are_compacted_before_the_next_request_but_history_stays_whole():
    agent, state = _agent(
        [
            {"tool": True, "input_tokens": 100},
            {"tool": True, "input_tokens": 300},
            {"tool": True, "input_tokens": 900},
            {"text": "结论", "input_tokens": 200},
        ]
    )
    result = agent.run_sync("分析华东")
    assert state["calls"] == 4 and len(state["summaries"]) == 1
    assert "分析华东" in state["summaries"][0], "摘要的输入里有用户这一轮要做的事"
    last = state["seen"][-1]
    assert SUMMARY in _prompts(last)[0], "发给大模型的那份以摘要开头"
    assert "分析华东" not in _prompts(last), "较早的部分不再原样发"
    assert isinstance(last[1], ModelResponse), "摘要之后接的是一条大模型回复（调用和结果成对）"
    assert "分析华东" in _prompts(result.all_messages()), "存下来的历史一条不少"


def test_below_the_threshold_nothing_is_compacted():
    agent, state = _agent(
        [{"tool": True, "input_tokens": 100}, {"text": "好", "input_tokens": 120}]
    )
    agent.run_sync("问")
    assert state["summaries"] == []


def test_context_overflow_is_compacted_and_retried_once():
    agent, state = _agent(
        [
            {"tool": True, "input_tokens": 100},
            {"tool": True, "input_tokens": 200},
            {"error": True},
            {"text": "接着做完了", "input_tokens": 100},
        ]
    )
    result = agent.run_sync("长任务")
    assert len(state["summaries"]) == 1 and result.output == "接着做完了"
    assert SUMMARY in _prompts(state["seen"][-1])[0]


def test_a_second_overflow_is_not_retried_again():
    agent, state = _agent([{"tool": True, "input_tokens": 100}, {"error": True}])
    with pytest.raises(ModelHTTPError):
        agent.run_sync("长任务")
    assert state["calls"] == 3, "压缩后重试一次，还超就照常报错"


OVERFLOW = [
    {"tool": True, "input_tokens": 100},
    {"tool": True, "input_tokens": 200},
    {"error": True},
    {"text": "接着做完了", "input_tokens": 100},
]


async def test_context_overflow_is_recovered_on_the_streaming_path_too():

    agent, state = _agent(OVERFLOW)
    events = await _stream(agent, "长任务")
    assert state["calls"] == 4 and len(state["summaries"]) == 1
    assert events[-1].result.output == "接着做完了"
    assert SUMMARY in _prompts(state["seen"][-1])[0]
    text = repr(events)
    assert "CONTEXT_TOO_LONG" not in text and "RetryPrompt" not in text, "界面上看不出重试过"
    history = events[-1].result.all_messages()
    assert "长任务" in _prompts(history) and SUMMARY not in repr(history), "存下来的历史没有变"


async def test_overflow_first_shortens_old_tool_results_without_asking_the_summarizer():
    agent, state = _agent(
        [{"tool": True}, {"tool": True}, {"tool": True}, {"error": True}, {"text": "好"}],
        window=10**9,
        result_size=5000,
    )
    events = await _stream(agent, "长任务")
    assert events[-1].result.output == "好" and state["summaries"] == []
    sent = _returns(state["seen"][-1])
    assert [len(str(r.content)) > 5000 for r in sent] == [False, False, True], "只留最近 1 个完整"
    assert "已缩短" in str(sent[0].content) and str(sent[0].content).startswith("第 1 次")
    assert _calls(state["seen"][-1]) == [r.tool_call_id for r in sent], "调用和结果仍然成对"


async def test_a_second_overflow_on_the_streaming_path_is_an_error():
    agent, state = _agent([{"tool": True, "input_tokens": 100}, {"error": True}])
    with pytest.raises(ModelHTTPError):
        await _stream(agent, "长任务")
    assert state["calls"] == 3


async def test_tool_results_added_since_the_last_response_count_before_the_next_request():

    agent, state = _agent(
        [{"tool": True}, {"tool": True}, {"tool": True}, {"text": "好"}],
        window=3000,
        result_size=2500,
    )
    await _stream(agent, "分析华东")
    assert len(state["summaries"]) >= 1, "按估算已经过了阈值：发之前就压缩"
    assert estimate_tokens(state["seen"][-1]) < 3000


async def test_a_failing_summarizer_falls_back_to_shortening_instead_of_killing_the_run():
    agent, state = _agent(
        [
            {"tool": True},
            {"tool": True},
            {"tool": True},
            {"text": "结论"},
        ],
        result_size=5000,
        window=15_000,
        summarizer_fails=True,
    )
    events = await _stream(agent, "分析华东")
    assert events[-1].result.output == "结论" and state["summaries"], "摘要失败不让整轮失败"
    sent = _returns(state["seen"][-1])
    assert [len(str(r.content)) > 5000 for r in sent] == [False, False, True]


def test_a_failing_summarizer_does_not_raise_when_the_reported_usage_is_over():

    agent, state = _agent(
        [
            {"tool": True, "input_tokens": 100},
            {"tool": True, "input_tokens": 900},
            {"text": "结论", "input_tokens": 200},
        ],
        summarizer_fails=True,
    )
    assert agent.run_sync("分析华东").output == "结论" and len(state["summaries"]) == 1


def _poisoned_history(count: int = 6, size: int = 20_000) -> list[ModelMessage]:

    calls = [ToolCallPart("lookup", {"n": i}, tool_call_id=f"old{i}") for i in range(count)]
    results = [
        ToolReturnPart("lookup", f"query_id: old{i}\n" + "数" * size, f"old{i}")
        for i in range(count)
    ]
    return [
        ModelRequest(parts=[UserPromptPart("上一轮的问题")]),
        ModelResponse(parts=calls),
        ModelRequest(parts=results),
        ModelResponse(parts=[TextPart("上一轮的回答")]),
    ]


async def test_a_turn_after_an_oversized_one_shortens_old_results_on_its_first_request():

    history = _poisoned_history()
    agent, state = _agent([{"text": "好"}], window=130_000)
    events = await _stream(agent, "接着问", message_history=history)
    assert events[-1].result.output == "好" and state["summaries"] == [], "不用摘要器也能缩下来"
    first = state["seen"][0]
    sizes = [len(str(r.content)) for r in _returns(first)]
    assert all(size < TRIM_HEAD + 200 for size in sizes[:-KEEP_RESULTS]), "较早的缩短了"
    assert all(size > 20_000 for size in sizes[-KEEP_RESULTS:]), "最近几个保持完整"
    assert all(
        str(r.content).startswith(f"query_id: old{i}") for i, r in enumerate(_returns(first))
    )
    assert _calls(first) == [r.tool_call_id for r in _returns(first)], "调用和结果仍然成对"
    assert all(len(str(r.content)) > 20_000 for r in _returns(history)), "原来的消息没有被改"
    kept = _returns(events[-1].result.all_messages())
    assert all(len(str(r.content)) > 20_000 for r in kept), "存下来的历史也没有被改"


def test_trimming_keeps_the_latest_results_whole_and_never_touches_the_originals():
    history = _poisoned_history(count=3, size=5000)
    trimmed = trim_tool_results(history, 1)
    assert [len(str(r.content)) > 5000 for r in _returns(trimmed)] == [False, False, True]
    assert "原长" in str(_returns(trimmed)[0].content)
    assert all(len(str(r.content)) > 5000 for r in _returns(history))
    assert trimmed[0] is history[0] and trimmed[1] is history[1], "没动的消息还是原来的对象"
    assert trim_tool_results(history, 3) == history


@pytest.mark.parametrize("outcome", ["failed", "retried"])
def test_a_trimmed_error_result_is_wrapped_once(outcome):

    long = ModelRequest(
        parts=[ToolReturnPart("t", "字段不对：" + "x" * 5000, tool_call_id="c1", outcome=outcome)]
    )
    fresh = ModelRequest(parts=[ToolReturnPart("t", "好", tool_call_id="c2")])
    [trimmed] = _returns(trim_tool_results([long, fresh], 1)[:1])
    sent = trimmed.model_response_str()
    assert sent.startswith('{"error":"字段不对：') and "原长" in sent
    assert '\\"error\\"' not in sent
