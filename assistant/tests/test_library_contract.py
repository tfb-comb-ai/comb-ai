from __future__ import annotations

import json

import httpx
import pytest
from fastapi import FastAPI, Request
from fastapi.testclient import TestClient
from pydantic_ai import Agent
from pydantic_ai.mcp import MCPToolset
from pydantic_ai.messages import (
    ModelRequest,
    ModelResponse,
    TextPart,
    UserPromptPart,
)
from pydantic_ai.models.function import AgentInfo, FunctionModel
from pydantic_ai.models.test import TestModel
from pydantic_ai.ui.vercel_ai import VercelAIAdapter

from tests.support.servers import serve
from tests.support.stub_mcp import make_app

NEW_USER_BODY = {
    "id": "s1",
    "trigger": "submit-message",
    "messages": [{"id": "m1", "role": "user", "parts": [{"type": "text", "text": "list models"}]}],
}


@pytest.fixture
def stub():
    seen: list[dict] = []
    with serve(make_app(seen)) as url:
        yield url, seen


async def test_mcp_toolset_sends_each_runs_own_bearer(stub):

    url, seen = stub
    agent = Agent(TestModel(call_tools=["cube_list_models"]))
    for token in ("A", "B"):
        toolset = MCPToolset(f"{url}/api/v1/mcp", headers={"Authorization": f"Bearer {token}"})
        await agent.run("list models", toolsets=[toolset])
    by_token = {"A": [], "B": []}
    for entry in seen:
        by_token[entry["authorization"].removeprefix("Bearer ")].append(entry["method"])

    assert "tools/call" in by_token["A"] and "tools/call" in by_token["B"]
    assert len(seen) == len(by_token["A"]) + len(by_token["B"])


async def test_mcp_tolerates_platform_response_shapes(stub):

    url, seen = stub
    names: list[str] = []

    def model_fn(messages, info: AgentInfo) -> ModelResponse:
        names.extend(t.name for t in info.function_tools)
        return ModelResponse(parts=[TextPart("ok")])

    toolset = MCPToolset(f"{url}/api/v1/mcp", headers={"Authorization": "Bearer A"})
    await Agent(FunctionModel(model_fn)).run("hi", toolsets=[toolset])
    assert {"cube_list_models", "cube_query"} <= set(names)
    methods = [e["method"] for e in seen]
    assert methods[0] == "server/discover" and "initialize" not in methods
    assert {e["version"] for e in seen} == {"2026-07-28"}


def _sse_events(response: httpx.Response) -> list[dict]:
    events = []
    for line in response.text.splitlines():
        if line.startswith("data: ") and line != "data: [DONE]":
            events.append(json.loads(line.removeprefix("data: ")))
    return events


def test_vercel_adapter_stream_events(stub):

    url, _ = stub
    agent = Agent(TestModel(call_tools=["cube_list_models"], custom_output_text="done: 1 model"))
    completed: dict = {}

    async def on_complete(result) -> None:
        completed["kinds"] = [type(m).__name__ for m in result.new_messages()]

    app = FastAPI()

    @app.post("/chat")
    async def chat(request: Request):
        toolset = MCPToolset(f"{url}/api/v1/mcp", headers={"Authorization": "Bearer A"})
        return await VercelAIAdapter.dispatch_request(
            request, agent=agent, sdk_version=6, toolsets=[toolset], on_complete=on_complete
        )

    response = TestClient(app).post("/chat", json=NEW_USER_BODY)
    events = _sse_events(response)
    types = [e["type"] for e in events]
    for expected in ("tool-input-available", "tool-output-available", "text-delta", "finish"):
        assert expected in types
    assert types.index("tool-input-available") < types.index("tool-output-available")
    assert types.index("tool-output-available") < types.index("text-delta")
    output = next(e for e in events if e["type"] == "tool-output-available")["output"]
    assert output == {"items": [{"id": "valuation"}]}
    assert completed["kinds"] == ["ModelResponse", "ModelRequest", "ModelResponse"]


def test_server_owned_history_plus_one_new_user_message():

    received: list[list[str]] = []

    async def stream_fn(messages, info: AgentInfo):
        received.append([_text_of(m) for m in messages])
        yield "ok"

    agent = Agent(FunctionModel(stream_function=stream_fn))
    prior = [
        ModelRequest(parts=[UserPromptPart("上月营收是多少")]),
        ModelResponse(parts=[TextPart("1200 万")]),
    ]
    app = FastAPI()

    @app.post("/chat")
    async def chat(request: Request):
        run_input = VercelAIAdapter.build_run_input(await request.body())
        adapter = VercelAIAdapter(
            agent, run_input, accept=request.headers.get("accept"), sdk_version=6
        )
        return adapter.streaming_response(adapter.run_stream(message_history=prior))

    TestClient(app).post("/chat", json=NEW_USER_BODY)
    assert received == [["上月营收是多少", "1200 万", "list models"]]


def _text_of(message) -> str:
    part = message.parts[0]
    return part.content if hasattr(part, "content") else str(part)
