from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

from pydantic_ai.exceptions import ModelHTTPError
from pydantic_ai.messages import ModelMessage, ModelResponse, TextPart, ToolCallPart
from pydantic_ai.models.function import AgentInfo, DeltaToolCall, FunctionModel


def _call_id(step: tuple[Any, ...], calls: int) -> str:

    return step[3] if len(step) > 3 else f"call_{calls}"


class _Model(FunctionModel):
    script: Script

    @asynccontextmanager
    async def request_stream(self, *args: Any, **kwargs: Any) -> AsyncIterator[Any]:
        async with super().request_stream(*args, **kwargs) as stream:
            step = self.script.steps[min(self.script.calls, len(self.script.steps)) - 1]
            if step[0] == "tool" and len(step) > 4:
                stream.finish_reason = step[4]
            yield stream


class Script:
    def __init__(self, *steps: tuple[Any, ...]) -> None:
        self.steps = list(steps)
        self.calls = 0
        self.received: list[list[ModelMessage]] = []
        self.tool_names: list[list[str]] = []
        self.instructions: list[str | None] = []
        self.settings: list[Any] = []

    def model(self) -> FunctionModel:
        model = _Model(self._call, stream_function=self._stream)
        model.script = self
        return model

    def _next(self, messages: list[ModelMessage], info: AgentInfo) -> tuple[Any, ...]:
        self.received.append(list(messages))
        self.tool_names.append([t.name for t in info.function_tools])
        self.instructions.append(info.instructions)
        self.settings.append(info.model_settings)
        step = self.steps[min(self.calls, len(self.steps) - 1)]
        self.calls += 1
        if step[0] == "overflow":
            raise ModelHTTPError(413, "m", {"error": {"code": "CONTEXT_TOO_LONG"}})
        if step[0] == "http":
            raise ModelHTTPError(step[1], "m", step[2])
        return step

    def _call(self, messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        step = self._next(messages, info)
        if step[0] == "boom":
            raise RuntimeError(step[1])
        if step[0] == "tools":
            return ModelResponse(
                parts=[
                    ToolCallPart(name, args, tool_call_id=(*given, f"call_{self.calls}_{i}")[0])
                    for i, (name, args, *given) in enumerate(step[1])
                ]
            )
        if step[0] == "tool":
            part: ToolCallPart | TextPart = ToolCallPart(
                step[1], step[2], tool_call_id=_call_id(step, self.calls)
            )
        else:
            part = TextPart(step[1])
        return ModelResponse(parts=[part])

    async def _stream(
        self, messages: list[ModelMessage], info: AgentInfo
    ) -> AsyncIterator[str | dict[int, DeltaToolCall]]:
        step = self._next(messages, info)
        if step[0] == "tools":
            yield {
                i: DeltaToolCall(
                    name=name,
                    json_args=json.dumps(args),
                    tool_call_id=(*given, f"call_{self.calls}_{i}")[0],
                )
                for i, (name, args, *given) in enumerate(step[1])
            }
        elif step[0] == "deltas":
            for chunk in step[1]:
                if isinstance(chunk, Exception):
                    raise chunk
                if isinstance(chunk, int | float):
                    await asyncio.sleep(chunk)
                else:
                    yield chunk
        elif step[0] == "tool":
            yield {
                0: DeltaToolCall(
                    name=step[1],
                    json_args=step[2] if isinstance(step[2], str) else json.dumps(step[2]),
                    tool_call_id=_call_id(step, self.calls),
                )
            }
        elif step[0] == "slow":
            yield step[1]
            await asyncio.sleep(step[2])
            yield "（后半段）"
        elif step[0] == "boom":
            raise RuntimeError(step[1])
        else:
            yield step[1]
