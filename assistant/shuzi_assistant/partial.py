from __future__ import annotations

from typing import Any

from pydantic_ai.ui.vercel_ai.response_types import (
    DataChunk,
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
    ToolOutputErrorChunk,
)

INTERRUPTED_TEXT = "这一步被中断了，没有执行完。"

FRAMEWORK_ERRORED_TEXT = "Tool execution was interrupted by an error."
ERRORED_TEXT = "这一轮中途出错，这次调用没有结果（不是这个工具自己失败）。"


SINGLE_CALL_META: dict[str, dict[str, Any]] = {"shuzi": {"single_call": True}}


class PartialParts:
    def __init__(self) -> None:
        self._parts: list[dict[str, Any]] = []
        self._streaming: dict[str, dict[str, Any]] = {}
        self._tools: dict[str, dict[str, Any]] = {}
        self._reused: set[str] = set()

    @property
    def text(self) -> str:
        return "".join(str(p["text"]) for p in self._parts if p["type"] == "text")

    @property
    def has_tool_error(self) -> bool:
        return any(p.get("state") == "output-error" for p in self._parts)

    def feed(self, event: Any) -> None:
        if isinstance(event, TextStartChunk | ReasoningStartChunk):
            kind = "text" if isinstance(event, TextStartChunk) else "reasoning"
            opened = self._open(kind, event.id)
            if event.provider_metadata:
                opened["providerMetadata"] = event.provider_metadata
        elif isinstance(event, TextDeltaChunk | ReasoningDeltaChunk):
            kind = "text" if isinstance(event, TextDeltaChunk) else "reasoning"
            current = self._streaming.get(f"{kind}:{event.id}") or self._open(kind, event.id)
            current["text"] += event.delta
        elif isinstance(event, TextEndChunk | ReasoningEndChunk):
            kind = "text" if isinstance(event, TextEndChunk) else "reasoning"
            if closed := self._streaming.pop(f"{kind}:{event.id}", None):
                closed["state"] = "done"
                if event.provider_metadata:
                    closed["providerMetadata"] = event.provider_metadata
        elif isinstance(event, ToolInputStartChunk):
            if event.tool_call_id in self._tools:
                self._reused.add(event.tool_call_id)
            self._tool(event.tool_call_id, event.tool_name)
        elif isinstance(event, ToolInputAvailableChunk):
            tool = self._tool(event.tool_call_id, event.tool_name)
            tool["input"], tool["state"] = event.input, "input-available"
        elif isinstance(event, ToolInputErrorChunk):
            tool = self._tool(event.tool_call_id, event.tool_name)
            tool.update(input=event.input, state="output-error", errorText=event.error_text)
        elif isinstance(event, ToolOutputAvailableChunk):
            if known := self._tools.get(event.tool_call_id):
                known["output"], known["state"] = event.output, "output-available"
        elif isinstance(event, ToolOutputErrorChunk):
            if known := self._tools.get(event.tool_call_id):
                known["state"], known["errorText"] = "output-error", event.error_text
        elif isinstance(event, DataChunk) and event.type == "data-steer":
            self._parts.append({"type": event.type, "data": event.data})

    def _open(self, kind: str, event_id: str) -> dict[str, Any]:
        part: dict[str, Any] = {"type": kind, "text": "", "state": "streaming"}
        self._streaming[f"{kind}:{event_id}"] = part
        self._parts.append(part)
        return part

    def _tool(self, call_id: str, name: str) -> dict[str, Any]:
        if call_id not in self._tools:
            tool: dict[str, Any] = {
                "type": f"tool-{name}",
                "toolCallId": call_id,
                "state": "input-streaming",
            }
            self._tools[call_id] = tool
            self._parts.append(tool)
        return self._tools[call_id]

    def finalize(self) -> list[dict[str, Any]]:

        out: list[dict[str, Any]] = []
        for part in self._parts:
            copy = dict(part)
            if copy["type"] in ("text", "reasoning"):
                if not copy["text"]:
                    continue
                copy["state"] = "done"
            elif copy.get("state") in ("input-streaming", "input-available"):
                copy.setdefault("input", {})
                if copy.get("input") is None:
                    copy["input"] = {}
                copy["state"], copy["errorText"] = "output-error", INTERRUPTED_TEXT
            elif copy.get("state") == "output-available" and copy["toolCallId"] not in self._reused:
                copy["callProviderMetadata"] = SINGLE_CALL_META
            out.append(copy)
        return out
