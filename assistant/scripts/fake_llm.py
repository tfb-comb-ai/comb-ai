#!/usr/bin/env python


from __future__ import annotations

import json
import os
import re
import time
from collections.abc import Iterator
from typing import Any

import uvicorn
from fastapi import FastAPI, Request, Response
from fastapi.responses import JSONResponse, StreamingResponse

app = FastAPI(title="假大模型（开发用）")


def _last_user_text(messages: list[dict[str, Any]]) -> str:
    for message in reversed(messages):
        if message.get("role") == "user":
            content = message.get("content")
            if isinstance(content, str):
                return content
            return "".join(p.get("text", "") for p in content or [] if isinstance(p, dict))
    return ""


def _has_tool_result(messages: list[dict[str, Any]]) -> bool:
    return any(m.get("role") == "tool" for m in messages)


DRAW = "画个图"
ASK = "问我"
SLOW = "慢速"
SKILL = "用技能"

LAST_TOOLS: list[str] = []


LAST_REQUEST: dict[str, Any] = {}
SLOW_DELAY = float(os.environ.get("FAKE_LLM_SLOW_DELAY", "0.25"))
QUERY = {
    "model_id": "valuation",
    "view": "v",
    "query": {"dimensions": ["v.region"], "measures": ["v.amount"], "limit": 100},
}


def _tool_results(messages: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [m for m in messages if m.get("role") == "tool"]


def _drawing_step(messages: list[dict[str, Any]]) -> tuple[str, dict[str, Any]] | None:

    last_user = max((i for i, m in enumerate(messages) if m.get("role") == "user"), default=-1)
    results = _tool_results(messages[last_user + 1 :])
    if len(results) == 0:
        return "cube_query", QUERY
    if len(results) == 1:
        return "make_chart", {
            "chart": {
                "type": "column",
                "x": "v.region",
                "y": [{"member": "v.amount"}],
                "title": "各区域金额",
            }
        }
    if len(results) == 2:
        try:
            query_id = json.loads(results[0]["content"]).get("query_id", "call_fake_1")
        except (ValueError, AttributeError, TypeError):
            query_id = "call_fake_1"
        block = {
            "query_id": query_id,
            "chart": {"type": "column", "x": "v.region", "y": [{"member": "v.amount"}]},
        }
        content = (
            f"# 区域营收\n\n先看总体。\n\n```chart\n{json.dumps(block, ensure_ascii=False)}\n```\n"
        )
        return "write_artifact", {"kind": "report", "title": "区域营收", "content": content}
    return None


def _prompt_tokens(messages: list[dict[str, Any]]) -> int:

    return 20 + sum(len(json.dumps(m, ensure_ascii=False)) for m in messages) // 4


def _chunk(delta: dict[str, Any], finish: str | None = None) -> str:
    body = {
        "id": "fake-1",
        "object": "chat.completion.chunk",
        "created": 0,
        "model": "fake",
        "choices": [{"index": 0, "delta": delta, "finish_reason": finish}],
    }
    return f"data: {json.dumps(body, ensure_ascii=False)}\n\n"


def _stream(messages: list[dict[str, Any]], tools: list[Any], with_usage: bool) -> Iterator[str]:
    drawing = tools and DRAW in _last_user_text(messages)
    asking = tools and ASK in _last_user_text(messages)
    skilling = tools and SKILL in _last_user_text(messages)
    step = _drawing_step(messages) if drawing else None
    if skilling:
        last_user = max(i for i, m in enumerate(messages) if m.get("role") == "user")
        results = _tool_results(messages[last_user + 1 :])
        if not results:
            found = re.search(r"用技能\s+([a-z0-9][a-z0-9-]*)", _last_user_text(messages))
            call = {
                "index": 0,
                "id": "call_fake_1",
                "type": "function",
                "function": {
                    "name": "load_skill",
                    "arguments": json.dumps(
                        {"name": found.group(1) if found else "valuation-glossary"},
                        ensure_ascii=False,
                    ),
                },
            }
            yield _chunk({"role": "assistant", "tool_calls": [call]})
            yield _chunk({}, "tool_calls")
        else:
            body = str(results[-1].get("content", "")).strip().replace("\n", " ")
            yield _chunk({"role": "assistant", "content": ""})
            yield _chunk({"content": f"（演示回答）技能内容：{body[:80]}"})
            yield _chunk({}, "stop")
        output = 8
    elif asking:
        last_user = max(i for i, m in enumerate(messages) if m.get("role") == "user")
        if not _tool_results(messages[last_user + 1 :]):
            call = {
                "index": 0,
                "id": "call_fake_1",
                "type": "function",
                "function": {
                    "name": "ask_user",
                    "arguments": json.dumps(
                        {"question": "按哪个口径？", "options": ["账面价值", "公允价值"]},
                        ensure_ascii=False,
                    ),
                },
            }
            yield _chunk({"role": "assistant", "tool_calls": [call]})
            yield _chunk({}, "tool_calls")
        else:
            yield _chunk({"role": "assistant", "content": ""})
            yield _chunk({}, "stop")
        output = 8
    elif drawing and step is not None:
        name, arguments = step
        count = len(
            _tool_results(
                messages[max(i for i, m in enumerate(messages) if m.get("role") == "user") + 1 :]
            )
        )
        call = {
            "index": 0,
            "id": f"call_fake_{count + 1}",
            "type": "function",
            "function": {"name": name, "arguments": json.dumps(arguments, ensure_ascii=False)},
        }
        yield _chunk({"role": "assistant", "tool_calls": [call]})
        yield _chunk({}, "tool_calls")
        output = 12
    elif drawing:
        text = "（演示回答）图和报告都画好了。"
        yield _chunk({"role": "assistant", "content": ""})
        yield _chunk({"content": text})
        yield _chunk({}, "stop")
        output = len(text) // 2
    elif tools and not _has_tool_result(messages):
        call = {
            "index": 0,
            "id": "call_fake_1",
            "type": "function",
            "function": {"name": "cube_list_models", "arguments": "{}"},
        }
        yield _chunk({"role": "assistant", "tool_calls": [call]})
        yield _chunk({}, "tool_calls")
        output = 8
    else:
        asked = _last_user_text(messages)
        text = f"（演示回答）我收到了你的问题：{asked}。这是一条来自假大模型的固定回复。"
        slow = SLOW in asked
        if slow:
            text = "（演示回答）" + "慢速输出，" * 30
        yield _chunk({"role": "assistant", "content": ""})
        for word in [text[i : i + 6] for i in range(0, len(text), 6)]:
            if slow:
                time.sleep(SLOW_DELAY)
            yield _chunk({"content": word})
        yield _chunk({}, "stop")
        output = len(text) // 2
    if with_usage:
        prompt = _prompt_tokens(messages)
        usage = {
            "prompt_tokens": prompt,
            "completion_tokens": output,
            "total_tokens": prompt + output,
        }
        yield f"data: {json.dumps({'id': 'fake-1', 'choices': [], 'usage': usage})}\n\n"
    yield "data: [DONE]\n\n"


@app.get("/debug/last-tools")
async def last_tools() -> list[str]:
    return LAST_TOOLS


@app.get("/debug/last-request")
async def last_request() -> dict[str, Any]:
    return LAST_REQUEST


@app.post("/v1/chat/completions")
async def chat_completions(request: Request) -> Response:
    return await _complete(request, "p1")


@app.post("/p2/v1/chat/completions")
async def chat_completions_second_provider(request: Request) -> Response:
    """第二个“服务商”：同一个假大模型，换个路径前缀，端到端用它验证网关按模型路由到不同地址。"""
    return await _complete(request, "p2")


async def _complete(request: Request, provider: str) -> Response:
    body = await request.json()
    messages, tools = body.get("messages", []), body.get("tools") or []
    LAST_TOOLS[:] = [t.get("function", {}).get("name", "") for t in tools if isinstance(t, dict)]
    system = next((m.get("content") for m in messages if m.get("role") == "system"), "")
    LAST_REQUEST.clear()
    LAST_REQUEST.update(
        provider=provider,
        model=body.get("model"),
        temperature=body.get("temperature"),
        max_tokens=body.get("max_tokens"),
        authorization=request.headers.get("authorization", ""),
        system=system if isinstance(system, str) else "",
    )
    if body.get("stream"):
        with_usage = bool((body.get("stream_options") or {}).get("include_usage"))
        return StreamingResponse(
            _stream(messages, tools, with_usage), media_type="text/event-stream"
        )
    reply = f"（演示回答）{_last_user_text(messages)}"
    return JSONResponse(
        {
            "id": "fake-1",
            "object": "chat.completion",
            "model": "fake",
            "choices": [
                {
                    "index": 0,
                    "message": {"role": "assistant", "content": reply},
                    "finish_reason": "stop",
                }
            ],
            "usage": {"prompt_tokens": 20, "completion_tokens": 10, "total_tokens": 30},
        }
    )


if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=int(os.environ.get("FAKE_LLM_PORT", "18080")))
