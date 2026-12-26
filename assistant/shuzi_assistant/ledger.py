from __future__ import annotations

import json
from collections import Counter
from typing import Any

from pydantic_ai.capabilities import AbstractCapability
from pydantic_ai.messages import (
    ModelRequest,
    ModelResponse,
    TextPart,
    ThinkingPart,
    ToolCallPart,
    ToolReturnPart,
    UserPromptPart,
    is_retry,
)
from pydantic_ai.models import ModelRequestContext
from pydantic_ai.tools import RunContext


def _chars(value: Any) -> int:
    if isinstance(value, str):
        return len(value)
    if isinstance(value, list | tuple):
        return sum(_chars(item) for item in value)
    try:
        return len(json.dumps(value, ensure_ascii=False, default=str))
    except (TypeError, ValueError):
        return 0


def breakdown(messages: list[Any], params: Any) -> dict[str, int]:

    count: Counter[str] = Counter()
    for n, part in enumerate(params.instruction_parts or []):
        count[f"instr{n}"] += len(part.content)
    for tool in params.function_tools:
        count["tools"] += _chars([tool.name, tool.description, tool.parameters_json_schema])
    names: dict[str, str] = {}
    for message in messages:
        if isinstance(message, ModelResponse):
            for piece in message.parts:
                if isinstance(piece, TextPart):
                    count["text"] += len(piece.content)
                elif isinstance(piece, ThinkingPart):
                    count["thinking"] += len(piece.content)
                elif isinstance(piece, ToolCallPart):
                    names[piece.tool_call_id] = piece.tool_name
                    count[f"call:{piece.tool_name}"] += _chars(piece.args)
        elif isinstance(message, ModelRequest):
            for part in message.parts:
                if isinstance(part, UserPromptPart):
                    count["user"] += _chars(part.content)
                elif isinstance(part, ToolReturnPart):
                    name = names.get(part.tool_call_id, part.tool_name)
                    key = "retry" if is_retry(part) else f"result:{name}"
                    count[key] += len(part.model_response_str())
                elif is_retry(part):
                    count["retry"] += _chars(part.content)
    return dict(count)


class RequestLedger(AbstractCapability[None]):
    def __init__(self) -> None:
        self.steps: list[dict[str, Any]] = []
        self._pending: dict[str, int] | None = None

    async def before_model_request(
        self, ctx: RunContext[None], request_context: ModelRequestContext
    ) -> ModelRequestContext:
        self._pending = breakdown(
            list(request_context.messages), request_context.model_request_parameters
        )
        return request_context

    async def after_model_request(
        self,
        ctx: RunContext[None],
        *,
        request_context: ModelRequestContext,
        response: ModelResponse,
    ) -> ModelResponse:
        usage = response.usage
        self.steps.append(
            {
                "in": usage.input_tokens,
                "cached": usage.cache_read_tokens,
                "out": usage.output_tokens,
                "chars": self._pending or {},
            }
        )
        self._pending = None
        return response
