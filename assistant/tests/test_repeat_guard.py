from __future__ import annotations

import asyncio
from typing import Any

import pytest
from pydantic_ai.exceptions import ToolFailed
from pydantic_ai.messages import ModelMessage, ModelResponse, TextPart, ToolCallPart
from pydantic_ai.models.function import AgentInfo, FunctionModel

from shuzi_assistant.agent import (
    CHECK_FAILURE_LIMIT,
    CHECK_STOP_TEXT,
    QUERY_FIX_STOP_TEXT,
    REFUSED_LIMIT,
    REPEAT_LIMIT,
    REPEAT_STOP_TEXT,
    SPIN_LIMIT,
    build_agent,
)


def _agent(*steps: tuple[str, Any]):

    state: dict[str, Any] = {"calls": 0, "executed": []}

    def respond(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        kind, value = steps[min(state["calls"], len(steps) - 1)]
        state["calls"] += 1
        part = (
            ToolCallPart("lookup", value, tool_call_id=f"call_{state['calls']}")
            if kind == "tool"
            else TextPart(value)
        )
        return ModelResponse(parts=[part])

    agent = build_agent(FunctionModel(respond))

    @agent.tool_plain
    def lookup(path: str, offset: int = 0) -> str:
        state["executed"].append((path, offset))
        if path == "bad":
            from pydantic_ai import ModelRetry

            raise ModelRetry("指针不存在")
        return "ok"

    return agent, state


def test_a_repeated_successful_call_is_refused_but_the_run_goes_on():

    agent, state = _agent(
        ("tool", {"path": "/tables"}),
        ("tool", {"path": "/tables"}),
        ("tool", {"path": "/tables"}),
        ("text", "好了"),
    )
    result = agent.run_sync("看看")
    assert result.output == "好了"
    assert state["executed"] == [("/tables", 0)] * (REPEAT_LIMIT - 1)


def test_the_same_successful_call_over_and_over_is_a_spin_and_stops():
    agent, state = _agent(("tool", {"path": "/tables"}))
    result = agent.run_sync("看看")
    assert state["executed"] == [("/tables", 0)] * (REPEAT_LIMIT - 1)
    assert result.output == REPEAT_STOP_TEXT.format(name="lookup", n=SPIN_LIMIT)


def test_key_order_and_json_string_arguments_count_as_the_same_call():
    agent, state = _agent(
        ("tool", {"path": "/t", "offset": 1}),
        ("tool", '{"offset": 1, "path": "/t"}'),
        ("tool", {"offset": 1, "path": "/t"}),
    )
    result = agent.run_sync("看看")
    assert len(state["executed"]) == REPEAT_LIMIT - 1
    assert "lookup" in str(result.output)


def test_paging_with_different_arguments_is_not_a_repeat():

    steps = [("tool", {"path": "/tables", "offset": i}) for i in range(12)]
    agent, state = _agent(*steps, ("text", "读完了"))
    result = agent.run_sync("读全")
    assert len(state["executed"]) == 12
    assert result.output == "读完了"


def test_several_different_mistakes_in_a_row_do_not_end_the_run():

    steps = [("tool", {"path": "bad", "offset": i}) for i in range(4)]
    agent, state = _agent(*steps, ("tool", {"path": "/ok"}), ("text", "找到了"))
    result = agent.run_sync("找")
    assert result.output == "找到了"
    assert state["executed"][-1] == ("/ok", 0)


def test_stopping_on_a_repeated_failure_says_why_it_kept_failing():
    agent, state = _agent(("tool", {"path": "bad"}))
    result = agent.run_sync("找")
    assert "lookup" in str(result.output) and "指针不存在" in str(result.output)


def _checker(*definitions: Any):

    state: dict[str, Any] = {"calls": 0, "executed": []}
    steps = [*definitions, None]

    def respond(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        definition = steps[min(state["calls"], len(steps) - 1)]
        state["calls"] += 1
        if definition is None:
            return ModelResponse(parts=[TextPart("不该走到这里")])
        args = {"kind": "model", "code": "m", "definition": definition}
        return ModelResponse(parts=[ToolCallPart("code_validate", args, tool_call_id="c")])

    agent = build_agent(FunctionModel(respond))

    @agent.tool_plain
    def code_validate(kind: str, code: str, definition: dict[str, Any]) -> dict[str, Any]:
        state["executed"].append(definition)
        if definition.get("boom"):
            from pydantic_ai.exceptions import ToolFailed

            raise ToolFailed("平台出错了：连接没有登记")
        if "name" not in definition:
            return {"ok": False, "errors": [f"第 {len(state['executed'])} 次：name 必填"]}
        return {"ok": True, "errors": [], "before_live": []}

    return agent, state


def test_the_same_check_failing_twice_stops_and_says_why_and_who():

    agent, state = _checker({"a": 1}, {"b": 2}, {"c": 3})
    result = agent.run_sync("建模型")
    output = str(result.output)
    assert len(state["executed"]) == CHECK_FAILURE_LIMIT == 2
    assert output.startswith(CHECK_STOP_TEXT.format(name="code_validate", n=2, reason="")[:20])
    assert "第 2 次：name 必填" in output
    assert "管理员" in output
    assert "不该走到这里" not in output


def test_a_platform_error_on_a_check_counts_as_a_failure():
    agent, state = _checker({"a": 1}, {"boom": True})
    output = str(agent.run_sync("建模型").output)
    assert len(state["executed"]) == 2
    assert "连接没有登记" in output


def test_a_pass_in_between_resets_the_count():
    agent, state = _checker({"a": 1}, {"name": "m"}, {"b": 2}, {"name": "m", "x": 1})
    result = agent.run_sync("建模型")
    assert len(state["executed"]) == 4
    assert result.output == "不该走到这里"


VIEWS = {"sales_overview": {"measures": {"net_revenue"}, "dimensions": {"region"}}}


def _query_model(*queries: dict[str, Any] | list[dict[str, Any]], fix: bool = False):

    state: dict[str, Any] = {"calls": 0, "executed": []}
    steps = [q if isinstance(q, list) else [q] for q in queries]

    def respond(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        step = state["calls"]
        state["calls"] += 1
        if fix and step == 1:
            retry = str(messages[-1].parts[-1].content)  # type: ignore[union-attr]
            query = dict(state["executed"][-1])
            if "你能用的视图：" in retry:
                query["view"] = retry.split("你能用的视图：")[1].split("、")[0].strip()
            if "请放进 measures" in retry:
                query["measures"] = query.pop("dimensions")
            return ModelResponse(parts=[ToolCallPart("cube_query", query, tool_call_id="fix")])
        if step >= len(steps) or (fix and step > 1):
            return ModelResponse(parts=[TextPart("查到了")])
        return ModelResponse(
            parts=[
                ToolCallPart("cube_query", q, tool_call_id=f"q{step}_{i}")
                for i, q in enumerate(steps[step])
            ]
        )

    agent = build_agent(FunctionModel(respond))

    @agent.tool_plain
    def cube_query(
        view: str, measures: list[str] | None = None, dimensions: list[str] | None = None
    ) -> dict[str, Any]:
        from pydantic_ai import ModelRetry

        state["executed"].append(
            {"view": view}
            | ({"measures": measures} if measures else {})
            | ({"dimensions": dimensions} if dimensions else {})
        )
        if view not in VIEWS:
            raise ModelRetry(
                f"指定的语义视图不存在或不可访问：{view}；你能用的视图：sales_overview"
            )
        for name in dimensions or []:
            if name in VIEWS[view]["measures"]:
                raise ModelRetry(f"{name} 是度量，不是维度：请放进 measures")
        for name in measures or []:
            if name not in VIEWS[view]["measures"]:
                raise ModelRetry(f"{name} 不存在或你看不到，最接近的度量：net_revenue")
        return {"rows": [{"net_revenue": 1}]}

    return agent, state


def test_a_misspelled_view_is_fixed_from_the_candidates():
    agent, state = _query_model({"view": "sales_overveiw", "measures": ["net_revenue"]}, fix=True)
    assert agent.run_sync("收入多少").output == "查到了"
    assert [q["view"] for q in state["executed"]] == ["sales_overveiw", "sales_overview"]


def test_a_measure_put_in_dimensions_is_moved_to_measures():
    agent, state = _query_model({"view": "sales_overview", "dimensions": ["net_revenue"]}, fix=True)
    assert agent.run_sync("收入多少").output == "查到了"
    assert state["executed"][-1] == {"view": "sales_overview", "measures": ["net_revenue"]}


def test_a_query_rejected_again_after_one_fix_stops_and_says_why():
    agent, state = _query_model(
        {"view": "sales_overview", "measures": ["revenue"]},
        {"view": "sales_overview", "measures": ["net_revenu"]},
        {"view": "sales_overview", "measures": ["netrevenue"]},
    )
    output = str(agent.run_sync("收入多少").output)
    assert len(state["executed"]) == CHECK_FAILURE_LIMIT == 2
    assert output.startswith(QUERY_FIX_STOP_TEXT.format(name="cube_query", n=2, reason="")[:30])
    assert "net_revenu 不存在或你看不到" in output
    assert "管理员" in output


def test_parallel_queries_failing_in_one_step_count_once():

    agent, state = _query_model(
        [
            {"view": "sales_overview", "measures": ["revenue"]},
            {"view": "sales", "measures": ["net_revenue"]},
        ],
        {"view": "sales_overview", "measures": ["net_revenue"]},
    )
    assert agent.run_sync("做个页面").output == "查到了"
    assert len(state["executed"]) == 3


def test_a_success_in_between_resets_the_query_count():
    agent, state = _query_model(
        {"view": "sales_overview", "measures": ["revenue"]},
        {"view": "sales_overview", "measures": ["net_revenue"]},
        {"view": "sales", "measures": ["net_revenue"]},
        {"view": "sales_overview", "measures": ["net_revenue"], "dimensions": ["region"]},
    )
    assert agent.run_sync("收入多少").output == "查到了"
    assert len(state["executed"]) == 4


def _parallel(name: str, *steps: list[str]):

    calls: list[int] = []
    finished: list[tuple[int, int]] = []

    def respond(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        step = len(calls)
        calls.append(step)
        if step >= len(steps):
            return ModelResponse(parts=[TextPart("说完了")])
        order = sorted(range(len(steps[step])), key=lambda i: steps[step][i])
        return ModelResponse(
            parts=[
                ToolCallPart(name, {"step": step, "turn": i}, tool_call_id=f"c{step}_{i}")
                for i in order
            ]
        )

    agent = build_agent(FunctionModel(respond))

    @agent.tool_plain(name=name)
    async def tool(step: int, turn: int) -> str:
        async with asyncio.timeout(5):
            while turn and (step, turn - 1) not in finished:
                await asyncio.sleep(0.01)

        await asyncio.sleep(0.01)
        finished.append((step, turn))
        if steps[step][turn] != "ok":
            raise ToolFailed(steps[step][turn])
        return "ok"

    return agent, calls


DENIED = "没有查看权限"
DOWN = "无法连接查询引擎"
SLOW = "查询超时"


@pytest.mark.parametrize(
    ("name", "limit"), [("factory_status", REFUSED_LIMIT), ("cube_query", CHECK_FAILURE_LIMIT)]
)
@pytest.mark.parametrize("last", [[DENIED, "ok"], ["ok", DENIED]])
def test_a_success_in_the_same_step_resets_whichever_call_finishes_first(name, limit, last):

    agent, calls = _parallel(name, *[[DENIED]] * (limit - 1), last, *[[DENIED]] * (limit - 1))
    assert agent.run_sync("看看").output == "说完了"
    assert len(calls) == 2 * limit

    agent, calls = _parallel(name, *[[DENIED]] * (limit - 1), [DENIED, DENIED])
    assert DENIED in agent.run_sync("看看").output and len(calls) == limit


def test_a_success_in_a_later_step_resets_the_refusals():
    refused = [[DENIED]] * (REFUSED_LIMIT - 1)
    agent, calls = _parallel("factory_status", *refused, ["ok"], *refused)
    assert agent.run_sync("看看").output == "说完了"
    assert len(calls) == 2 * REFUSED_LIMIT


@pytest.mark.parametrize(
    "step",
    [[DOWN, "ok"], ["ok", DOWN], [DOWN, DENIED], [DENIED, DOWN], [DOWN, SLOW, SLOW]],
)
def test_an_outage_in_a_parallel_step_still_stops_with_its_own_reason(step):
    agent, calls = _parallel("cube_query", step)
    output = agent.run_sync("看看").output
    assert len(calls) == 1 and f"「cube_query」：{DOWN}" in output
