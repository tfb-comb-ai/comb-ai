from __future__ import annotations

import importlib.util
import json
from pathlib import Path

from fastapi.testclient import TestClient

spec = importlib.util.spec_from_file_location(
    "fake_llm", Path(__file__).resolve().parents[1] / "scripts" / "fake_llm.py"
)
fake_llm = importlib.util.module_from_spec(spec)  # type: ignore[arg-type]
spec.loader.exec_module(fake_llm)  # type: ignore[union-attr]

client = TestClient(fake_llm.app)
USER = {"role": "user", "content": "有哪些模型"}


def events(text: str) -> list[dict]:
    return [
        json.loads(line.removeprefix("data: "))
        for line in text.splitlines()
        if line.startswith("data: ") and line != "data: [DONE]"
    ]


def test_first_turn_with_tools_calls_cube_list_models():
    body = {
        "stream": True,
        "stream_options": {"include_usage": True},
        "messages": [USER],
        "tools": [{}],
    }
    got = events(client.post("/v1/chat/completions", json=body).text)
    call = got[0]["choices"][0]["delta"]["tool_calls"][0]["function"]
    assert call["name"] == "cube_list_models"
    assert got[-1]["usage"]["completion_tokens"] > 0


def test_after_tool_result_it_answers_in_text_and_streams_in_pieces():
    messages = [USER, {"role": "tool", "tool_call_id": "c", "content": "{}"}]
    text = client.post(
        "/v1/chat/completions", json={"stream": True, "messages": messages, "tools": [{}]}
    ).text
    deltas = [e["choices"][0]["delta"].get("content", "") for e in events(text) if e["choices"]]
    assert len([d for d in deltas if d]) > 1
    assert "有哪些模型" in "".join(deltas)
    assert "usage" not in text


def test_non_stream_returns_plain_json():
    got = client.post("/v1/chat/completions", json={"messages": [USER]}).json()
    assert got["choices"][0]["message"]["content"].startswith("（演示回答）")


def call_of(got: list[dict]) -> dict:
    return got[0]["choices"][0]["delta"]["tool_calls"][0]["function"]


def stream_events(messages: list[dict]) -> list[dict]:
    body = {"stream": True, "messages": messages, "tools": [{}]}
    return events(client.post("/v1/chat/completions", json=body).text)


def tool_result(call_id: str, content: dict) -> dict:
    return {"role": "tool", "tool_call_id": call_id, "content": json.dumps(content)}


def test_drawing_scenario_walks_query_chart_report_then_answers():

    ask = {"role": "user", "content": "画个图"}
    first = call_of(stream_events([ask]))
    assert first["name"] == "cube_query"
    query = json.loads(first["arguments"])
    assert query["query"]["dimensions"] and query["query"]["measures"]

    after_query = [ask, tool_result("c1", {"query_id": "call_9~2", "data": []})]
    second = call_of(stream_events(after_query))
    assert second["name"] == "make_chart"
    assert json.loads(second["arguments"])["chart"]["type"] == "column"

    after_chart = [*after_query, tool_result("c2", {"chart_id": "chart_x", "version": 1})]
    third = call_of(stream_events(after_chart))
    assert third["name"] == "write_artifact"
    args = json.loads(third["arguments"])
    assert args["kind"] == "report" and '"query_id": "call_9~2"' in args["content"]

    done = [*after_chart, tool_result("c3", {"artifact_id": "a", "version": 1})]
    answer = "".join(
        e["choices"][0]["delta"].get("content", "") for e in stream_events(done) if e["choices"]
    )
    assert "画好了" in answer


def test_ask_scenario_asks_a_question_first_then_stays_silent():

    ask = {"role": "user", "content": "问我"}
    first = call_of(stream_events([ask]))
    assert first["name"] == "ask_user"
    args = json.loads(first["arguments"])
    assert args["question"] and len(args["options"]) >= 2

    done = [ask, tool_result("c1", {"asked": True})]
    text = "".join(
        e["choices"][0]["delta"].get("content", "") for e in stream_events(done) if e["choices"]
    )
    assert text == ""


def test_reported_usage_grows_with_the_conversation():

    def prompt_tokens(messages: list[dict]) -> int:
        body = {
            "stream": True,
            "stream_options": {"include_usage": True},
            "messages": messages,
            "tools": [],
        }
        return events(client.post("/v1/chat/completions", json=body).text)[-1]["usage"][
            "prompt_tokens"
        ]

    short = [USER]
    long = [{"role": "user", "content": "问" * 400}, *short]
    assert prompt_tokens(long) > prompt_tokens(short) + 50


def test_slow_scenario_streams_many_small_pieces_so_a_turn_can_be_caught_mid_flight():

    fake_llm.SLOW_DELAY = 0
    messages = [{"role": "user", "content": "慢速来一个"}, tool_result("c1", {})]
    text = client.post(
        "/v1/chat/completions", json={"stream": True, "messages": messages, "tools": [{}]}
    ).text
    deltas = [e["choices"][0]["delta"].get("content", "") for e in events(text) if e["choices"]]
    assert len([d for d in deltas if d]) >= 20


def test_skill_scenario_loads_a_skill_then_quotes_it():

    ask = {"role": "user", "content": "用技能 valuation-glossary 解释一下"}
    first = call_of(stream_events([ask]))
    assert first["name"] == "load_skill"
    assert json.loads(first["arguments"]) == {"name": "valuation-glossary"}

    body = "# 估值口径\n账面价值是账上的价值。"
    done = [ask, {"role": "tool", "tool_call_id": "c1", "content": body}]
    answer = "".join(
        e["choices"][0]["delta"].get("content", "") for e in stream_events(done) if e["choices"]
    )
    assert "账面价值是账上的价值" in answer


def test_the_tools_of_the_last_request_can_be_inspected():

    tools = [{"type": "function", "function": {"name": "make_chart"}}]
    client.post("/v1/chat/completions", json={"stream": True, "messages": [USER], "tools": tools})
    assert client.get("/debug/last-tools").json() == ["make_chart"]


def test_last_request_records_provider_model_and_system_prompt():
    body = {
        "model": "up-1",
        "temperature": 0.4,
        "max_tokens": 100,
        "messages": [{"role": "system", "content": "系统提示词"}, USER],
    }
    client.post("/v1/chat/completions", json=body, headers={"authorization": "Bearer k1"})
    got = client.get("/debug/last-request").json()
    assert got["provider"] == "p1" and got["model"] == "up-1" and got["temperature"] == 0.4
    assert got["max_tokens"] == 100 and got["system"] == "系统提示词"
    assert got["authorization"] == "Bearer k1"
    client.post("/p2/v1/chat/completions", json={**body, "model": "up-2"})
    assert client.get("/debug/last-request").json()["provider"] == "p2"
