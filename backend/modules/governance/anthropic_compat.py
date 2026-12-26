from __future__ import annotations

import json
import math
import time
import uuid
from dataclasses import dataclass, field
from typing import Any

from contracts.errors import InvalidRequestError

_BILLING_HEADER = "x-anthropic-billing-header"
_IMAGE_PLACEHOLDER = "[图片未传给大模型]"
_DOCUMENT_PLACEHOLDER = "[文档未传给大模型]"

_STOP_REASONS = {
    "stop": "end_turn",
    "length": "max_tokens",
    "tool_calls": "tool_use",
    "function_call": "tool_use",
    "content_filter": "refusal",
}


def _reasoning(part: dict[str, Any]) -> str:

    for key in ("reasoning_content", "reasoning"):
        if isinstance(part.get(key), str) and part[key]:
            return str(part[key])
    return ""


_ERROR_TYPES = {
    400: "invalid_request_error",
    401: "authentication_error",
    403: "permission_error",
    404: "not_found_error",
    413: "request_too_large",
    429: "rate_limit_error",
}


def to_openai(body: Any) -> dict[str, Any]:

    if not isinstance(body, dict):
        raise InvalidRequestError("请求体必须是 JSON 对象")
    messages = body.get("messages")
    if not isinstance(messages, list):
        raise InvalidRequestError("messages 必须是数组")

    out: list[dict[str, Any]] = []
    system = _system_text(body.get("system"))
    if system:
        out.append({"role": "system", "content": system})
    for message in messages:
        if not isinstance(message, dict) or message.get("role") not in ("user", "assistant"):
            raise InvalidRequestError("messages 里每一条都要有 role（user 或 assistant）")
        content = message.get("content")
        if isinstance(content, str):
            out.append({"role": message["role"], "content": content})
        elif isinstance(content, list):
            if message["role"] == "user":
                out.extend(_user_messages(content))
            else:
                out.append(_assistant_message(content))
        else:
            raise InvalidRequestError("消息的 content 必须是字符串或内容块数组")

    sent: dict[str, Any] = {"messages": out}
    for key in ("model", "max_tokens", "temperature", "top_p", "stream"):
        if key in body:
            sent[key] = body[key]
    if isinstance(body.get("stop_sequences"), list):
        sent["stop"] = body["stop_sequences"]
    tools = [
        _tool(t) for t in body.get("tools") or [] if isinstance(t, dict) and "input_schema" in t
    ]
    if tools:
        sent["tools"] = tools
        choice = body.get("tool_choice")
        if isinstance(choice, dict):
            mapped = _tool_choice(choice)
            if mapped is not None:
                sent["tool_choice"] = mapped
            if choice.get("disable_parallel_tool_use"):
                sent["parallel_tool_calls"] = False
    return sent


def _system_text(system: Any) -> str:
    if isinstance(system, str):
        return system
    if not isinstance(system, list):
        return ""
    texts = [
        block["text"]
        for block in system
        if isinstance(block, dict)
        and isinstance(block.get("text"), str)
        and not block["text"].startswith(_BILLING_HEADER)
    ]
    return "\n\n".join(texts)


def _user_messages(blocks: list[Any]) -> list[dict[str, Any]]:

    tools: list[dict[str, Any]] = []
    parts: list[dict[str, Any]] = []
    for block in blocks:
        if not isinstance(block, dict):
            continue
        kind = block.get("type")
        if kind == "tool_result":
            tools.append(
                {
                    "role": "tool",
                    "tool_call_id": str(block.get("tool_use_id") or ""),
                    "content": _tool_result_text(block),
                }
            )
        elif kind == "text" and isinstance(block.get("text"), str):
            parts.append({"type": "text", "text": block["text"]})
        elif kind == "image":
            image = _image_url(block.get("source"))
            parts.append(
                {"type": "image_url", "image_url": {"url": image}}
                if image
                else {"type": "text", "text": _IMAGE_PLACEHOLDER}
            )
        elif kind == "document":
            parts.append({"type": "text", "text": _DOCUMENT_PLACEHOLDER})
    if not parts:
        return tools
    if all(p["type"] == "text" for p in parts):
        user: dict[str, Any] = {"role": "user", "content": "\n\n".join(p["text"] for p in parts)}
    else:
        user = {"role": "user", "content": parts}
    return [*tools, user]


def _tool_result_text(block: dict[str, Any]) -> str:
    content = block.get("content")
    if isinstance(content, str):
        text = content
    elif isinstance(content, list):
        text = "\n\n".join(
            item["text"]
            if isinstance(item, dict) and isinstance(item.get("text"), str)
            else _IMAGE_PLACEHOLDER
            for item in content
            if isinstance(item, dict) and item.get("type") in ("text", "image")
        )
    else:
        text = ""
    return f"[error] {text}" if block.get("is_error") else text


def _image_url(source: Any) -> str | None:
    if not isinstance(source, dict):
        return None
    if source.get("type") == "base64" and source.get("data"):
        return f"data:{source.get('media_type') or 'image/png'};base64,{source['data']}"
    if source.get("type") == "url" and isinstance(source.get("url"), str):
        return str(source["url"])
    return None


def _assistant_message(blocks: list[Any]) -> dict[str, Any]:
    texts: list[str] = []
    thinking: list[str] = []
    calls: list[dict[str, Any]] = []
    for block in blocks:
        if not isinstance(block, dict):
            continue
        kind = block.get("type")
        if kind == "text" and isinstance(block.get("text"), str):
            texts.append(block["text"])
        elif kind == "thinking" and isinstance(block.get("thinking"), str):
            thinking.append(block["thinking"])
        elif kind == "tool_use":
            calls.append(
                {
                    "id": str(block.get("id") or ""),
                    "type": "function",
                    "function": {
                        "name": str(block.get("name") or ""),
                        "arguments": json.dumps(block.get("input") or {}, ensure_ascii=False),
                    },
                }
            )

    message: dict[str, Any] = {
        "role": "assistant",
        "content": "".join(texts) or (None if calls else ""),
    }
    if calls:
        message["tool_calls"] = calls
    if thinking:
        message["reasoning_content"] = "".join(thinking)
    return message


def _tool(tool: dict[str, Any]) -> dict[str, Any]:
    function: dict[str, Any] = {"name": tool.get("name"), "parameters": tool["input_schema"]}
    if tool.get("description"):
        function["description"] = tool["description"]
    return {"type": "function", "function": function}


def _tool_choice(choice: dict[str, Any]) -> Any:
    kind = choice.get("type")
    if kind == "tool":
        return {"type": "function", "function": {"name": choice.get("name")}}
    return {"auto": "auto", "any": "required", "none": "none"}.get(str(kind))


def _tool_input(arguments: Any) -> dict[str, Any]:

    if not isinstance(arguments, str) or not arguments.strip():
        return arguments if isinstance(arguments, dict) else {}
    try:
        parsed = json.loads(arguments)
    except ValueError:
        return {"_invalid_json": arguments}
    return parsed if isinstance(parsed, dict) else {"_invalid_json": arguments}


def _tool_id(value: Any) -> str:
    return str(value) if value else f"toolu_{uuid.uuid4().hex[:24]}"


def _stop_reason(finish_reason: Any, has_tools: bool) -> str:
    reason = _STOP_REASONS.get(str(finish_reason), "end_turn")

    return "tool_use" if has_tools and reason == "end_turn" else reason


def _usage(usage: Any) -> dict[str, int]:

    usage = usage if isinstance(usage, dict) else {}
    details = usage.get("prompt_tokens_details") or {}
    cached = int(details.get("cached_tokens") or usage.get("cache_read_input_tokens") or 0)
    prompt = int(usage.get("prompt_tokens") or 0)
    return {
        "input_tokens": max(prompt - cached, 0),
        "output_tokens": int(usage.get("completion_tokens") or 0),
        "cache_read_input_tokens": cached,
        "cache_creation_input_tokens": 0,
    }


def from_openai(response: dict[str, Any], *, model: str) -> dict[str, Any]:

    choices = response.get("choices") or [{}]
    choice = choices[0] if isinstance(choices[0], dict) else {}
    message = choice.get("message") or {}
    content: list[dict[str, Any]] = []
    if _reasoning(message):
        content.append({"type": "thinking", "thinking": _reasoning(message), "signature": ""})
    if message.get("content"):
        content.append({"type": "text", "text": message["content"]})
    for call in message.get("tool_calls") or []:
        function = call.get("function") or {}
        content.append(
            {
                "type": "tool_use",
                "id": _tool_id(call.get("id")),
                "name": function.get("name") or "",
                "input": _tool_input(function.get("arguments")),
            }
        )
    return {
        "id": f"msg_{response.get('id') or uuid.uuid4().hex}",
        "type": "message",
        "role": "assistant",
        "model": model,
        "content": content,
        "stop_reason": _stop_reason(
            choice.get("finish_reason"), any(c["type"] == "tool_use" for c in content)
        ),
        "stop_sequence": None,
        "usage": _usage(response.get("usage")),
    }


def _frame(event: str, data: dict[str, Any]) -> bytes:
    payload = json.dumps({"type": event, **data}, ensure_ascii=False)
    return f"event: {event}\ndata: {payload}\n\n".encode()


@dataclass
class _ToolCall:
    id: str = ""
    name: str = ""
    arguments: list[str] = field(default_factory=list)


class StreamTranslator:
    def __init__(self, model: str) -> None:
        self.model = model
        self._buffer = b""
        self._started = False
        self._open: str | None = None
        self._index = 0
        self._tools: dict[int, _ToolCall] = {}
        self._finish_reason: Any = None
        self._usage: Any = None

    def feed(self, chunk: bytes) -> list[bytes]:
        self._buffer += chunk
        *lines, self._buffer = self._buffer.split(b"\n")
        frames: list[bytes] = []
        for line in lines:
            frames.extend(self._line(line))
        return frames

    def finish(self) -> list[bytes]:
        frames = self._line(self._buffer)
        self._buffer = b""
        frames.extend(self._start())
        frames.extend(self._close())

        for _, call in sorted(self._tools.items()):
            index = self._next()
            frames.append(
                _frame(
                    "content_block_start",
                    {
                        "index": index,
                        "content_block": {
                            "type": "tool_use",
                            "id": _tool_id(call.id),
                            "name": call.name,
                            "input": {},
                        },
                    },
                )
            )
            arguments = json.dumps(_tool_input("".join(call.arguments)), ensure_ascii=False)
            frames.append(
                _frame(
                    "content_block_delta",
                    {
                        "index": index,
                        "delta": {"type": "input_json_delta", "partial_json": arguments},
                    },
                )
            )
            frames.append(_frame("content_block_stop", {"index": index}))
        usage = _usage(self._usage)
        frames.append(
            _frame(
                "message_delta",
                {
                    "delta": {
                        "stop_reason": _stop_reason(self._finish_reason, bool(self._tools)),
                        "stop_sequence": None,
                    },
                    "usage": usage,
                },
            )
        )
        frames.append(_frame("message_stop", {}))
        return frames

    def _line(self, raw: bytes) -> list[bytes]:
        line = raw.decode("utf-8", errors="replace").strip()
        if not line.startswith("data:"):
            return []
        text = line.removeprefix("data:").strip()
        if not text or text == "[DONE]":
            return []
        try:
            obj = json.loads(text)
        except ValueError:
            return []
        if not isinstance(obj, dict):
            return []
        frames = self._start()
        if isinstance(obj.get("usage"), dict):
            self._usage = obj["usage"]
        for choice in obj.get("choices") or []:
            if not isinstance(choice, dict):
                continue
            delta = choice.get("delta") or {}
            if _reasoning(delta):
                frames.extend(self._text("thinking", _reasoning(delta)))
            if isinstance(delta.get("content"), str) and delta["content"]:
                frames.extend(self._text("text", delta["content"]))
            for piece in delta.get("tool_calls") or []:
                self._tool_piece(piece)
            if choice.get("finish_reason"):
                self._finish_reason = choice["finish_reason"]
        return frames

    def _start(self) -> list[bytes]:
        if self._started:
            return []
        self._started = True
        message: dict[str, Any] = {
            "id": f"msg_{uuid.uuid4().hex}",
            "type": "message",
            "role": "assistant",
            "model": self.model,
            "content": [],
            "stop_reason": None,
            "stop_sequence": None,
            "usage": _usage(None),
        }
        return [_frame("message_start", {"message": message}), _frame("ping", {})]

    def _next(self) -> int:
        index, self._index = self._index, self._index + 1
        return index

    def _close(self) -> list[bytes]:
        if self._open is None:
            return []
        self._open = None
        return [_frame("content_block_stop", {"index": self._index - 1})]

    def _text(self, kind: str, text: str) -> list[bytes]:
        frames: list[bytes] = []
        if self._open != kind:
            frames.extend(self._close())
            block = (
                {"type": "thinking", "thinking": "", "signature": ""}
                if kind == "thinking"
                else {"type": "text", "text": ""}
            )
            frames.append(
                _frame("content_block_start", {"index": self._next(), "content_block": block})
            )
            self._open = kind
        delta = (
            {"type": "thinking_delta", "thinking": text}
            if kind == "thinking"
            else {"type": "text_delta", "text": text}
        )
        frames.append(_frame("content_block_delta", {"index": self._index - 1, "delta": delta}))
        return frames

    def _tool_piece(self, piece: Any) -> None:
        if not isinstance(piece, dict):
            return
        index = piece.get("index")
        if not isinstance(index, int):
            last = max(self._tools, default=0)
            known = self._tools.get(last)
            new = bool(piece.get("id")) and known is not None and known.id not in ("", piece["id"])
            index = last + 1 if new else last
        call = self._tools.setdefault(index, _ToolCall())
        if piece.get("id") and not call.id:
            call.id = str(piece["id"])
        function = piece.get("function") or {}
        if function.get("name") and not call.name:
            call.name = str(function["name"])
        if isinstance(function.get("arguments"), str):
            call.arguments.append(function["arguments"])


def error_event(status: int, message: str) -> bytes:

    return _frame("error", {"error": error_payload(status, message)["error"]})


def error_payload(status: int, message: str) -> dict[str, Any]:
    return {
        "type": "error",
        "error": {"type": _ERROR_TYPES.get(status, "api_error"), "message": message},
    }


def count_tokens(body: Any) -> int:

    sent = to_openai(body)
    messages = [
        {
            **m,
            "content": [p for p in m["content"] if p.get("type") != "image_url"],
        }
        if isinstance(m.get("content"), list)
        else m
        for m in sent["messages"]
    ]
    chars = len(json.dumps(messages, ensure_ascii=False)) + len(
        json.dumps(sent.get("tools", []), ensure_ascii=False)
    )
    return math.ceil(chars / 2)


_FINISH_REASONS = {
    "end_turn": "stop",
    "stop_sequence": "stop",
    "pause_turn": "stop",
    "max_tokens": "length",
    "model_context_window_exceeded": "length",
    "tool_use": "tool_calls",
    "refusal": "content_filter",
}


_NATIVE_KEYS = ("temperature", "top_p", "top_k", "stream", "thinking", "output_config")


def to_anthropic(sent: dict[str, Any]) -> dict[str, Any]:

    system: list[str] = []
    messages: list[dict[str, Any]] = []
    for message in sent.get("messages") or []:
        if not isinstance(message, dict):
            continue
        role = message.get("role")
        if role in ("system", "developer"):
            if text := _plain_text(message.get("content")):
                system.append(text)
        elif role == "tool":
            block = {
                "type": "tool_result",
                "tool_use_id": str(message.get("tool_call_id") or ""),
                "content": _plain_text(message.get("content")),
            }
            _append(messages, "user", [block])
        elif role == "assistant":
            _append(messages, "assistant", _assistant_blocks(message))
        elif role == "user":
            _append(messages, "user", _user_blocks(message.get("content")))

    body: dict[str, Any] = {
        "model": sent.get("model"),
        "max_tokens": sent.get("max_tokens") or sent.get("max_completion_tokens"),
        "messages": messages,
    }
    if system:
        body["system"] = "\n\n".join(system)
    for key in _NATIVE_KEYS:
        if key in sent:
            body[key] = sent[key]
    stop = sent.get("stop")
    if isinstance(stop, str):
        body["stop_sequences"] = [stop]
    elif isinstance(stop, list) and stop:
        body["stop_sequences"] = stop
    tools = [t for t in (_anthropic_tool(t) for t in sent.get("tools") or []) if t is not None]
    if tools:
        body["tools"] = tools
        choice = _anthropic_tool_choice(sent.get("tool_choice"))
        if sent.get("parallel_tool_calls") is False:
            choice = {**(choice or {"type": "auto"}), "disable_parallel_tool_use": True}
        if choice is not None:
            body["tool_choice"] = choice
    return body


def _plain_text(content: Any) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n\n".join(
            part["text"]
            for part in content
            if isinstance(part, dict) and isinstance(part.get("text"), str)
        )
    return ""


def _append(messages: list[dict[str, Any]], role: str, blocks: list[dict[str, Any]]) -> None:

    if not blocks:
        return
    if messages and messages[-1]["role"] == role:
        messages[-1]["content"].extend(blocks)
    else:
        messages.append({"role": role, "content": blocks})


def _user_blocks(content: Any) -> list[dict[str, Any]]:
    if isinstance(content, str):
        return [{"type": "text", "text": content}] if content else []
    blocks: list[dict[str, Any]] = []
    for part in content if isinstance(content, list) else []:
        if not isinstance(part, dict):
            continue
        if part.get("type") == "text" and isinstance(part.get("text"), str) and part["text"]:
            blocks.append({"type": "text", "text": part["text"]})
        elif part.get("type") == "image_url":
            image = part.get("image_url")
            url = image.get("url") if isinstance(image, dict) else image
            if isinstance(url, str) and (source := _image_source(url)):
                blocks.append({"type": "image", "source": source})
    return blocks


def _image_source(url: str) -> dict[str, Any] | None:
    if url.startswith("data:"):
        header, _, data = url.partition(",")
        if not header.endswith(";base64") or not data:
            return None
        media_type = header.removeprefix("data:").removesuffix(";base64") or "image/png"
        return {"type": "base64", "media_type": media_type, "data": data}
    return {"type": "url", "url": url}


def _assistant_blocks(message: dict[str, Any]) -> list[dict[str, Any]]:
    blocks: list[dict[str, Any]] = []
    if text := _plain_text(message.get("content")):
        blocks.append({"type": "text", "text": text})
    for call in message.get("tool_calls") or []:
        if not isinstance(call, dict):
            continue
        function = call.get("function") or {}
        blocks.append(
            {
                "type": "tool_use",
                "id": _tool_id(call.get("id")),
                "name": str(function.get("name") or ""),
                "input": _tool_input(function.get("arguments")),
            }
        )
    return blocks


def _anthropic_tool(tool: Any) -> dict[str, Any] | None:
    function = tool.get("function") if isinstance(tool, dict) else None
    if not isinstance(function, dict):
        return None
    out: dict[str, Any] = {
        "name": function.get("name"),
        "input_schema": function.get("parameters") or {"type": "object", "properties": {}},
    }
    if function.get("description"):
        out["description"] = function["description"]
    return out


def _anthropic_tool_choice(choice: Any) -> dict[str, Any] | None:
    if isinstance(choice, dict):
        return {"type": "tool", "name": (choice.get("function") or {}).get("name")}
    return {"auto": {"type": "auto"}, "required": {"type": "any"}, "none": {"type": "none"}}.get(
        str(choice)
    )


def openai_usage(usage: Any) -> dict[str, Any]:

    usage = usage if isinstance(usage, dict) else {}
    plain = int(usage.get("input_tokens") or 0)
    read = int(usage.get("cache_read_input_tokens") or 0)
    write = int(usage.get("cache_creation_input_tokens") or 0)
    output = int(usage.get("output_tokens") or 0)
    prompt = plain + read + write
    return {
        "prompt_tokens": prompt,
        "completion_tokens": output,
        "total_tokens": prompt + output,
        "prompt_tokens_details": {"cached_tokens": read},
        "cache_creation_input_tokens": write,
    }


def _finish_reason(stop_reason: Any, has_tools: bool) -> str:
    reason = _FINISH_REASONS.get(str(stop_reason), "stop")
    return "tool_calls" if has_tools and reason == "stop" else reason


def to_openai_response(message: dict[str, Any]) -> dict[str, Any]:

    texts: list[str] = []
    thinking: list[str] = []
    calls: list[dict[str, Any]] = []
    for block in message.get("content") or []:
        if not isinstance(block, dict):
            continue
        kind = block.get("type")
        if kind == "text" and isinstance(block.get("text"), str):
            texts.append(block["text"])
        elif kind == "thinking" and isinstance(block.get("thinking"), str):
            thinking.append(block["thinking"])
        elif kind == "tool_use":
            calls.append(
                {
                    "id": _tool_id(block.get("id")),
                    "type": "function",
                    "function": {
                        "name": str(block.get("name") or ""),
                        "arguments": json.dumps(block.get("input") or {}, ensure_ascii=False),
                    },
                }
            )
    reply: dict[str, Any] = {
        "role": "assistant",
        "content": "".join(texts) or (None if calls else ""),
    }
    if thinking:
        reply["reasoning_content"] = "".join(thinking)
    if calls:
        reply["tool_calls"] = calls
    out: dict[str, Any] = {
        "id": str(message.get("id") or f"chatcmpl-{uuid.uuid4().hex}"),
        "object": "chat.completion",
        "created": int(time.time()),
        "model": str(message.get("model") or ""),
        "choices": [
            {
                "index": 0,
                "message": reply,
                "finish_reason": _finish_reason(message.get("stop_reason"), bool(calls)),
            }
        ],
    }
    if isinstance(message.get("usage"), dict):
        out["usage"] = openai_usage(message["usage"])
    return out


class OpenAIStreamTranslator:
    def __init__(self) -> None:
        self._buffer = b""
        self._id = f"chatcmpl-{uuid.uuid4().hex}"
        self._model = ""
        self._created = int(time.time())
        self._started = False
        self._tools: dict[int, int] = {}
        self._stop_reason: Any = None
        self._usage: dict[str, Any] | None = None

    def feed(self, chunk: bytes) -> bytes:
        self._buffer += chunk
        *lines, self._buffer = self._buffer.split(b"\n")
        return b"".join(self._line(line) for line in lines)

    def finish(self) -> bytes:
        out = self._line(self._buffer)
        self._buffer = b""
        if not self._started:
            return out
        out += self._chunk({}, _finish_reason(self._stop_reason, bool(self._tools)))
        if self._usage is not None:
            usage = openai_usage(self._usage)
            out += self._data({**self._envelope(), "choices": [], "usage": usage})
        return out + b"data: [DONE]\n\n"

    def _line(self, raw: bytes) -> bytes:
        line = raw.decode("utf-8", errors="replace").strip()
        if not line.startswith("data:"):
            return b""
        try:
            event = json.loads(line.removeprefix("data:").strip())
        except ValueError:
            return b""
        if not isinstance(event, dict):
            return b""
        kind = event.get("type")
        if kind == "message_start":
            message = event.get("message") or {}
            self._id = str(message.get("id") or self._id)
            self._model = str(message.get("model") or "")
            if isinstance(message.get("usage"), dict):
                self._usage = dict(message["usage"])
            return self._begin()
        if kind == "message_delta":
            self._stop_reason = (event.get("delta") or {}).get("stop_reason") or self._stop_reason
            usage = event.get("usage")
            if isinstance(usage, dict):
                fresh = {k: v for k, v in usage.items() if v is not None}
                self._usage = {**(self._usage or {}), **fresh}
            return b""
        if kind == "content_block_start":
            return self._block_start(event)
        if kind == "content_block_delta":
            return self._block_delta(event)
        if kind == "error":
            error = event.get("error") or {}
            message = str(error.get("message") or "")
            return self._data({"error": {"message": message, "type": error.get("type")}})
        return b""

    def _block_start(self, event: dict[str, Any]) -> bytes:
        block = event.get("content_block") or {}
        if block.get("type") == "tool_use":
            index = self._tools.setdefault(_int(event.get("index")), len(self._tools))
            piece = {
                "index": index,
                "id": _tool_id(block.get("id")),
                "type": "function",
                "function": {"name": str(block.get("name") or ""), "arguments": ""},
            }
            return self._begin() + self._chunk({"tool_calls": [piece]})
        if block.get("type") == "text" and block.get("text"):
            return self._begin() + self._chunk({"content": block["text"]})
        return b""

    def _block_delta(self, event: dict[str, Any]) -> bytes:
        delta = event.get("delta") or {}
        kind = delta.get("type")
        if kind == "text_delta" and delta.get("text"):
            return self._begin() + self._chunk({"content": delta["text"]})
        if kind == "thinking_delta" and delta.get("thinking"):
            return self._begin() + self._chunk({"reasoning_content": delta["thinking"]})
        if kind == "input_json_delta" and delta.get("partial_json"):
            index = self._tools.get(_int(event.get("index")))
            if index is None:
                return b""
            piece = {"index": index, "function": {"arguments": delta["partial_json"]}}
            return self._begin() + self._chunk({"tool_calls": [piece]})
        return b""

    def _begin(self) -> bytes:
        if self._started:
            return b""
        self._started = True
        return self._chunk({"role": "assistant", "content": ""})

    def _envelope(self) -> dict[str, Any]:
        return {
            "id": self._id,
            "object": "chat.completion.chunk",
            "created": self._created,
            "model": self._model,
        }

    def _chunk(self, delta: dict[str, Any], finish_reason: str | None = None) -> bytes:
        choice = {"index": 0, "delta": delta, "finish_reason": finish_reason}
        return self._data({**self._envelope(), "choices": [choice]})

    @staticmethod
    def _data(obj: dict[str, Any]) -> bytes:
        return f"data: {json.dumps(obj, ensure_ascii=False)}\n\n".encode()


def _int(value: Any) -> int:
    return value if isinstance(value, int) else -1
