from __future__ import annotations

import json
from typing import Any

import pytest

from contracts.errors import InvalidRequestError
from modules.governance.anthropic_compat import (
    OpenAIStreamTranslator,
    StreamTranslator,
    count_tokens,
    error_payload,
    from_openai,
    openai_usage,
    to_anthropic,
    to_openai,
    to_openai_response,
)


def _req(*messages: dict[str, Any], **extra: Any) -> dict[str, Any]:
    return {"model": "7", "max_tokens": 100, "messages": list(messages), **extra}


def test_plain_text_and_passthrough_fields():
    sent = to_openai(
        _req(
            {"role": "user", "content": "你好"},
            temperature=0.2,
            top_p=0.9,
            stream=True,
            stop_sequences=["END"],
        )
    )
    assert sent == {
        "model": "7",
        "max_tokens": 100,
        "temperature": 0.2,
        "top_p": 0.9,
        "stream": True,
        "stop": ["END"],
        "messages": [{"role": "user", "content": "你好"}],
    }


def test_dropped_fields_never_reach_the_upstream():
    sent = to_openai(
        _req(
            {"role": "user", "content": "x"},
            thinking={"type": "enabled", "budget_tokens": 1000},
            output_config={"effort": "high"},
            metadata={"user_id": "u"},
            top_k=5,
            context_management={},
            betas=["x"],
        )
    )
    assert set(sent) == {"model", "max_tokens", "messages"}


def test_system_string_and_blocks_drop_the_billing_header():
    assert to_openai(_req({"role": "user", "content": "x"}, system="你是助手"))["messages"][0] == {
        "role": "system",
        "content": "你是助手",
    }
    sent = to_openai(
        _req(
            {"role": "user", "content": "x"},
            system=[
                {"type": "text", "text": "x-anthropic-billing-header: cc_version=1.2.3"},
                {"type": "text", "text": "甲", "cache_control": {"type": "ephemeral"}},
                {"type": "text", "text": "乙"},
            ],
        )
    )
    assert sent["messages"][0] == {"role": "system", "content": "甲\n\n乙"}


def test_tool_results_come_first_in_order_then_the_rest_of_the_user_turn():
    sent = to_openai(
        _req(
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": "顺便说一句"},
                    {"type": "tool_result", "tool_use_id": "a", "content": "一"},
                    {"type": "tool_result", "tool_use_id": "b", "content": "二"},
                ],
            }
        )
    )
    assert sent["messages"] == [
        {"role": "tool", "tool_call_id": "a", "content": "一"},
        {"role": "tool", "tool_call_id": "b", "content": "二"},
        {"role": "user", "content": "顺便说一句"},
    ]


def test_tool_result_array_content_images_and_is_error():
    sent = to_openai(
        _req(
            {
                "role": "user",
                "content": [
                    {
                        "type": "tool_result",
                        "tool_use_id": "a",
                        "is_error": True,
                        "content": [
                            {"type": "text", "text": "失败了"},
                            {"type": "image", "source": {"type": "base64", "data": "AAAA"}},
                        ],
                    }
                ],
            }
        )
    )
    [tool] = sent["messages"]
    assert tool["role"] == "tool"
    assert tool["content"].startswith("[error] 失败了")
    assert "AAAA" not in tool["content"] and "图片" in tool["content"]


def test_assistant_text_and_tool_use_round_trip():
    sent = to_openai(
        _req(
            {
                "role": "assistant",
                "content": [
                    {"type": "text", "text": "我查一下"},
                    {"type": "tool_use", "id": "t1", "name": "q", "input": {"城市": "上海"}},
                    {"type": "tool_use", "id": "t2", "name": "r", "input": None},
                ],
            }
        )
    )
    [message] = sent["messages"]
    assert message["content"] == "我查一下"
    assert message["tool_calls"] == [
        {
            "id": "t1",
            "type": "function",
            "function": {"name": "q", "arguments": '{"城市": "上海"}'},
        },
        {"id": "t2", "type": "function", "function": {"name": "r", "arguments": "{}"}},
    ]


def test_assistant_with_only_tool_use_has_null_content():
    sent = to_openai(
        _req({"role": "assistant", "content": [{"type": "tool_use", "id": "t", "name": "q"}]})
    )
    assert sent["messages"][0]["content"] is None


def test_thinking_is_sent_back_and_redacted_thinking_dropped():
    sent = to_openai(
        _req(
            {
                "role": "assistant",
                "content": [
                    {"type": "thinking", "thinking": "先想想", "signature": "sig"},
                    {"type": "redacted_thinking", "data": "secret"},
                    {"type": "text", "text": "好"},
                ],
            }
        )
    )
    assert sent["messages"][0] == {
        "role": "assistant",
        "content": "好",
        "reasoning_content": "先想想",
    }


def test_tools_map_and_server_tools_are_dropped():
    sent = to_openai(
        _req(
            {"role": "user", "content": "x"},
            tools=[
                {"name": "q", "description": "查", "input_schema": {"type": "object"}},
                {"type": "web_search_20250305", "name": "web_search"},
            ],
        )
    )
    assert sent["tools"] == [
        {
            "type": "function",
            "function": {"name": "q", "description": "查", "parameters": {"type": "object"}},
        }
    ]


def test_no_tools_left_means_no_tools_and_no_tool_choice():
    sent = to_openai(
        _req(
            {"role": "user", "content": "x"},
            tools=[{"type": "web_search_20250305", "name": "web_search"}],
            tool_choice={"type": "any", "disable_parallel_tool_use": True},
        )
    )
    assert not {"tools", "tool_choice", "parallel_tool_calls"} & set(sent)


@pytest.mark.parametrize(
    ("choice", "expected"),
    [
        ({"type": "auto"}, "auto"),
        ({"type": "any"}, "required"),
        ({"type": "none"}, "none"),
        ({"type": "tool", "name": "q"}, {"type": "function", "function": {"name": "q"}}),
    ],
)
def test_tool_choice(choice, expected):
    sent = to_openai(
        _req(
            {"role": "user", "content": "x"},
            tools=[{"name": "q", "input_schema": {}}],
            tool_choice=choice,
        )
    )
    assert sent["tool_choice"] == expected
    assert "parallel_tool_calls" not in sent


def test_disable_parallel_tool_use():
    sent = to_openai(
        _req(
            {"role": "user", "content": "x"},
            tools=[{"name": "q", "input_schema": {}}],
            tool_choice={"type": "auto", "disable_parallel_tool_use": True},
        )
    )
    assert sent["parallel_tool_calls"] is False


def test_images_become_image_url_and_documents_a_placeholder():
    sent = to_openai(
        _req(
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": "看图"},
                    {
                        "type": "image",
                        "source": {"type": "base64", "media_type": "image/jpeg", "data": "QUJD"},
                    },
                    {"type": "image", "source": {"type": "url", "url": "https://x/y.png"}},
                    {"type": "document", "source": {"type": "base64", "data": "PDF"}},
                ],
            }
        )
    )
    assert sent["messages"][0]["content"] == [
        {"type": "text", "text": "看图"},
        {"type": "image_url", "image_url": {"url": "data:image/jpeg;base64,QUJD"}},
        {"type": "image_url", "image_url": {"url": "https://x/y.png"}},
        {"type": "text", "text": "[文档未传给大模型]"},
    ]


@pytest.mark.parametrize(
    "body",
    [
        None,
        [],
        {"model": "m"},
        {"messages": "hi"},
        {"messages": [{"role": "system", "content": "x"}]},
        {"messages": [{"role": "user", "content": 3}]},
        {"messages": ["x"]},
    ],
)
def test_malformed_requests_are_invalid(body):
    with pytest.raises(InvalidRequestError):
        to_openai(body)


def test_response_with_thinking_text_and_tools_in_order():
    got = from_openai(
        {
            "id": "abc",
            "choices": [
                {
                    "finish_reason": "tool_calls",
                    "message": {
                        "content": "我查一下",
                        "reasoning_content": "想想",
                        "tool_calls": [
                            {"id": "c1", "function": {"name": "q", "arguments": '{"a": 1}'}},
                            {"id": "", "function": {"name": "r", "arguments": "{bad"}},
                            {"id": "c3", "function": {"name": "s", "arguments": ""}},
                        ],
                    },
                }
            ],
            "usage": {
                "prompt_tokens": 100,
                "completion_tokens": 20,
                "prompt_tokens_details": {"cached_tokens": 30},
            },
        },
        model="7",
    )
    assert got["id"] == "msg_abc" and got["model"] == "7" and got["role"] == "assistant"
    assert [c["type"] for c in got["content"]] == [
        "thinking",
        "text",
        "tool_use",
        "tool_use",
        "tool_use",
    ]
    assert got["content"][0] == {"type": "thinking", "thinking": "想想", "signature": ""}
    assert got["content"][2]["input"] == {"a": 1}
    assert got["content"][3]["input"] == {"_invalid_json": "{bad"}
    assert got["content"][3]["id"].startswith("toolu_")
    assert got["content"][4]["input"] == {}
    assert got["stop_reason"] == "tool_use"
    assert got["usage"] == {
        "input_tokens": 70,
        "output_tokens": 20,
        "cache_read_input_tokens": 30,
        "cache_creation_input_tokens": 0,
    }


@pytest.mark.parametrize(
    ("finish", "stop"),
    [
        ("stop", "end_turn"),
        ("length", "max_tokens"),
        ("tool_calls", "tool_use"),
        ("function_call", "tool_use"),
        ("content_filter", "refusal"),
        ("weird", "end_turn"),
        (None, "end_turn"),
    ],
)
def test_finish_reason_mapping(finish, stop):
    got = from_openai(
        {"choices": [{"finish_reason": finish, "message": {"content": "x"}}]}, model="m"
    )
    assert got["stop_reason"] == stop


def test_empty_response_has_no_content_blocks():

    got = from_openai(
        {"choices": [{"finish_reason": "stop", "message": {"content": ""}}]}, model="m"
    )
    assert got["content"] == []
    assert from_openai({}, model="m")["content"] == []


def _chunk(delta: dict[str, Any] | None = None, **extra: Any) -> bytes:
    obj: dict[str, Any] = {"choices": [{"delta": delta or {}}] if delta is not None else []}
    for key in ("finish_reason",):
        if key in extra and obj["choices"]:
            obj["choices"][0][key] = extra.pop(key)
    obj.update(extra)
    return f"data: {json.dumps(obj, ensure_ascii=False)}\n\n".encode()


def _run(chunks: list[bytes]) -> list[tuple[str, dict[str, Any]]]:
    translator = StreamTranslator("7")
    frames: list[bytes] = []
    for chunk in chunks:
        frames.extend(translator.feed(chunk))
    frames.extend(translator.finish())
    events = []
    for frame in frames:
        event_line, data_line, *_ = frame.decode().split("\n")
        name = event_line.removeprefix("event: ")
        data = json.loads(data_line.removeprefix("data: "))
        assert data["type"] == name
        events.append((name, data))
    _assert_valid(events)
    return events


def _assert_valid(events: list[tuple[str, dict[str, Any]]]) -> None:
    names = [n for n, _ in events]
    assert names[0] == "message_start" and names[-1] == "message_stop"
    assert names[-2] == "message_delta"
    assert "usage" in events[-2][1]
    open_index: int | None = None
    expected = 0
    for name, data in events:
        if name == "content_block_start":
            assert open_index is None, "上一个块还没关就开了新块"
            assert data["index"] == expected
            open_index, expected = data["index"], expected + 1
        elif name == "content_block_delta":
            assert data["index"] == open_index
        elif name == "content_block_stop":
            assert data["index"] == open_index
            open_index = None
        elif name == "message_delta":
            assert open_index is None
    assert open_index is None


def _blocks(events: list[tuple[str, dict[str, Any]]]) -> list[dict[str, Any]]:

    blocks: list[dict[str, Any]] = []
    for name, data in events:
        if name == "content_block_start":
            blocks.append(dict(data["content_block"]))
        elif name == "content_block_delta":
            delta, block = data["delta"], blocks[-1]
            if delta["type"] == "text_delta":
                block["text"] += delta["text"]
            elif delta["type"] == "thinking_delta":
                block["thinking"] += delta["thinking"]
            else:
                block["input"] = json.loads(delta["partial_json"])
    return blocks


def _tool_piece(index: int, *, id: str = "", name: str = "", args: str = "") -> dict[str, Any]:
    function: dict[str, Any] = {"arguments": args}
    if name:
        function["name"] = name
    piece: dict[str, Any] = {"index": index, "function": function}
    if id:
        piece["id"] = id
    return piece


USAGE = {"prompt_tokens": 10, "completion_tokens": 3}


def test_stream_text_then_tool():
    events = _run(
        [
            _chunk({"role": "assistant", "content": ""}),
            _chunk({"content": "我查"}),
            _chunk({"content": "一下"}),
            _chunk({"tool_calls": [_tool_piece(0, id="c1", name="q", args='{"a":')]}),
            _chunk({"tool_calls": [_tool_piece(0, args=" 1}")]}),
            _chunk({}, finish_reason="tool_calls"),
            _chunk(None, usage=USAGE),
            b"data: [DONE]\n\n",
        ]
    )
    assert _blocks(events) == [
        {"type": "text", "text": "我查一下"},
        {"type": "tool_use", "id": "c1", "name": "q", "input": {"a": 1}},
    ]
    delta = events[-2][1]
    assert delta["delta"]["stop_reason"] == "tool_use"
    assert delta["usage"]["input_tokens"] == 10 and delta["usage"]["output_tokens"] == 3
    assert [n for n, _ in events[:2]] == ["message_start", "ping"]
    assert events[0][1]["message"]["model"] == "7"


def test_stream_thinking_then_text():
    events = _run(
        [
            _chunk({"reasoning_content": "想"}),
            _chunk({"reasoning_content": "想"}),
            _chunk({"content": "好"}),
            _chunk({}, finish_reason="stop", usage=USAGE),
        ]
    )
    assert _blocks(events) == [
        {"type": "thinking", "thinking": "想想", "signature": ""},
        {"type": "text", "text": "好"},
    ]
    assert events[-2][1]["delta"]["stop_reason"] == "end_turn"


def test_stream_two_parallel_tools_with_interleaved_pieces():
    events = _run(
        [
            _chunk({"tool_calls": [_tool_piece(0, id="a", name="q", args="{")]}),
            _chunk({"tool_calls": [_tool_piece(1, id="b", name="r", args='{"x"')]}),
            _chunk({"tool_calls": [_tool_piece(0, args='"y": 2}')]}),
            _chunk({"tool_calls": [_tool_piece(1, args=": 3}")]}),
            _chunk({}, finish_reason="tool_calls"),
        ]
    )
    assert _blocks(events) == [
        {"type": "tool_use", "id": "a", "name": "q", "input": {"y": 2}},
        {"type": "tool_use", "id": "b", "name": "r", "input": {"x": 3}},
    ]


def test_stream_tool_id_and_name_only_on_the_first_piece_are_kept():

    events = _run(
        [
            _chunk({"tool_calls": [_tool_piece(0, id="c1", name="q", args="")]}),
            _chunk(
                {
                    "tool_calls": [
                        {"index": 0, "id": "", "function": {"name": "", "arguments": "{}"}}
                    ]
                }
            ),
            _chunk({}, finish_reason="tool_calls"),
        ]
    )
    assert _blocks(events) == [{"type": "tool_use", "id": "c1", "name": "q", "input": {}}]


def test_stream_finish_reason_and_usage_in_separate_chunks():
    events = _run(
        [
            _chunk({"content": "x"}),
            _chunk({}, finish_reason="length"),
            _chunk(None, usage={**USAGE, "prompt_tokens_details": {"cached_tokens": 4}}),
        ]
    )
    delta = events[-2][1]
    assert delta["delta"]["stop_reason"] == "max_tokens"
    assert delta["usage"] == {
        "input_tokens": 6,
        "output_tokens": 3,
        "cache_read_input_tokens": 4,
        "cache_creation_input_tokens": 0,
    }


def test_stream_chunk_split_in_the_middle_of_a_line_and_a_character():
    raw = b"".join(
        [_chunk({"content": "你好"}), _chunk({"content": "世界"}), _chunk({}, finish_reason="stop")]
    )

    events = _run([raw[i : i + 5] for i in range(0, len(raw), 5)])
    assert _blocks(events) == [{"type": "text", "text": "你好世界"}]


def test_stream_last_line_without_a_trailing_newline():
    events = _run([b'data: {"choices":[{"delta":{"content":"x"},"finish_reason":"stop"}]}'])
    assert _blocks(events) == [{"type": "text", "text": "x"}]


def test_stream_upstream_returned_nothing():
    events = _run([])
    assert [n for n, _ in events] == ["message_start", "ping", "message_delta", "message_stop"]
    assert _blocks(events) == []


def test_stream_tool_arguments_that_are_not_valid_json():
    events = _run(
        [
            _chunk({"tool_calls": [_tool_piece(0, id="c", name="q", args='{"a": ')]}),
            _chunk({}, finish_reason="tool_calls"),
        ]
    )
    assert _blocks(events)[0]["input"] == {"_invalid_json": '{"a": '}


def test_stream_tool_without_an_id_gets_one_and_stop_reason_is_tool_use():
    events = _run(
        [
            _chunk({"tool_calls": [_tool_piece(0, name="q", args="{}")]}),
            _chunk({}, finish_reason="stop"),
        ]
    )
    assert _blocks(events)[0]["id"].startswith("toolu_")
    assert events[-2][1]["delta"]["stop_reason"] == "tool_use"


def test_stream_ignores_comments_and_garbage_lines():
    events = _run(
        [b": keep-alive\n\n", b"data: not json\n\n", _chunk({"content": "x"}), b"event: x\n\n"]
    )
    assert _blocks(events) == [{"type": "text", "text": "x"}]


@pytest.mark.parametrize(
    ("status", "kind"),
    [
        (400, "invalid_request_error"),
        (401, "authentication_error"),
        (403, "permission_error"),
        (404, "not_found_error"),
        (413, "request_too_large"),
        (429, "rate_limit_error"),
        (500, "api_error"),
        (502, "api_error"),
    ],
)
def test_error_payload(status, kind):
    assert error_payload(status, "坏了") == {
        "type": "error",
        "error": {"type": kind, "message": "坏了"},
    }


def test_count_tokens_is_two_chars_per_token_and_skips_image_bytes():
    small = count_tokens(_req({"role": "user", "content": "你好"}))
    assert small > 0
    image = {"type": "image", "source": {"type": "base64", "data": "A" * 100_000}}
    with_image = count_tokens(
        _req({"role": "user", "content": [{"type": "text", "text": "你好"}, image]})
    )
    assert with_image < 1000
    with_tools = count_tokens(
        _req({"role": "user", "content": "你好"}, tools=[{"name": "q", "input_schema": {}}])
    )
    assert with_tools > small


def test_stream_tool_pieces_without_index_split_on_a_new_id():

    events = _run(
        [
            _chunk({"tool_calls": [{"id": "a", "function": {"name": "q", "arguments": '{"y"'}}]}),
            _chunk({"tool_calls": [{"function": {"arguments": ": 2}"}}]}),
            _chunk({"tool_calls": [{"id": "b", "function": {"name": "r", "arguments": "{}"}}]}),
            _chunk({}, finish_reason="tool_calls"),
        ]
    )
    assert _blocks(events) == [
        {"type": "tool_use", "id": "a", "name": "q", "input": {"y": 2}},
        {"type": "tool_use", "id": "b", "name": "r", "input": {}},
    ]


def test_reasoning_field_is_also_read_as_thinking():

    events = _run([_chunk({"reasoning": "想"}), _chunk({"content": "答"}, finish_reason="stop")])
    assert [b["type"] for b in _blocks(events)] == ["thinking", "text"]
    message = {"role": "assistant", "reasoning": "想", "content": "答"}
    out = from_openai({"choices": [{"message": message, "finish_reason": "stop"}]}, model="7")
    assert out["content"][0] == {"type": "thinking", "thinking": "想", "signature": ""}


def test_assistant_with_only_thinking_has_empty_string_content():

    sent = to_openai(
        _req(
            {"role": "user", "content": "x"},
            {"role": "assistant", "content": [{"type": "thinking", "thinking": "想"}]},
            {"role": "user", "content": "y"},
        )
    )
    assert sent["messages"][1] == {"role": "assistant", "content": "", "reasoning_content": "想"}


def _sse(event: str, data: dict[str, Any]) -> bytes:
    payload = json.dumps({"type": event, **data}, ensure_ascii=False)
    return f"event: {event}\ndata: {payload}\n\n".encode()


def _call(id: str, name: str, arguments: str) -> dict[str, Any]:
    return {"id": id, "type": "function", "function": {"name": name, "arguments": arguments}}


def test_to_anthropic_system_max_tokens_and_native_fields():
    sent = to_anthropic(
        {
            "model": "deepseek-chat",
            "max_completion_tokens": 512,
            "temperature": 0.3,
            "stream": True,
            "stream_options": {"include_usage": True},
            "metadata": {"k": "v"},
            "stop": "END",
            "thinking": {"type": "enabled", "budget_tokens": 1024},
            "messages": [
                {"role": "system", "content": "你是助手"},
                {"role": "developer", "content": [{"type": "text", "text": "说中文"}]},
                {"role": "user", "content": "你好"},
            ],
        }
    )
    assert sent == {
        "model": "deepseek-chat",
        "max_tokens": 512,
        "system": "你是助手\n\n说中文",
        "temperature": 0.3,
        "stream": True,
        "thinking": {"type": "enabled", "budget_tokens": 1024},
        "stop_sequences": ["END"],
        "messages": [{"role": "user", "content": [{"type": "text", "text": "你好"}]}],
    }


def test_to_anthropic_tool_round_trip_merges_tool_results_with_the_next_user_turn():
    sent = to_anthropic(
        {
            "model": "m",
            "max_tokens": 10,
            "messages": [
                {"role": "user", "content": "查两个"},
                {
                    "role": "assistant",
                    "content": None,
                    "reasoning_content": "先想想",
                    "tool_calls": [_call("c1", "q", '{"a": 1}'), _call("c2", "q", "坏")],
                },
                {"role": "tool", "tool_call_id": "c1", "content": "一"},
                {"role": "tool", "tool_call_id": "c2", "content": [{"type": "text", "text": "二"}]},
                {"role": "user", "content": "接着说"},
                {"role": "assistant", "content": ""},
                {"role": "user", "content": "嗯"},
            ],
        }
    )
    assert sent["messages"] == [
        {"role": "user", "content": [{"type": "text", "text": "查两个"}]},
        {
            "role": "assistant",
            "content": [
                {"type": "tool_use", "id": "c1", "name": "q", "input": {"a": 1}},
                {"type": "tool_use", "id": "c2", "name": "q", "input": {"_invalid_json": "坏"}},
            ],
        },
        {
            "role": "user",
            "content": [
                {"type": "tool_result", "tool_use_id": "c1", "content": "一"},
                {"type": "tool_result", "tool_use_id": "c2", "content": "二"},
                {"type": "text", "text": "接着说"},
                {"type": "text", "text": "嗯"},
            ],
        },
    ]
    assert "先想想" not in json.dumps(sent, ensure_ascii=False)


def test_to_anthropic_images():
    sent = to_anthropic(
        {
            "model": "m",
            "max_tokens": 10,
            "messages": [
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": "看图"},
                        {"type": "image_url", "image_url": {"url": "data:image/jpeg;base64,AAAA"}},
                        {"type": "image_url", "image_url": {"url": "https://x.example/a.png"}},
                    ],
                }
            ],
        }
    )
    assert sent["messages"][0]["content"] == [
        {"type": "text", "text": "看图"},
        {"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": "AAAA"}},
        {"type": "image", "source": {"type": "url", "url": "https://x.example/a.png"}},
    ]


@pytest.mark.parametrize(
    ("choice", "parallel", "expected"),
    [
        ("auto", None, {"type": "auto"}),
        ("required", None, {"type": "any"}),
        ("none", None, {"type": "none"}),
        ({"type": "function", "function": {"name": "q"}}, None, {"type": "tool", "name": "q"}),
        (None, False, {"type": "auto", "disable_parallel_tool_use": True}),
        ("required", False, {"type": "any", "disable_parallel_tool_use": True}),
    ],
)
def test_to_anthropic_tools_and_tool_choice(choice, parallel, expected):
    body: dict[str, Any] = {
        "model": "m",
        "max_tokens": 10,
        "messages": [],
        "tools": [
            {
                "type": "function",
                "function": {"name": "q", "description": "查", "parameters": {"type": "object"}},
            },
            {"type": "function", "function": {"name": "p"}},
        ],
    }
    if choice is not None:
        body["tool_choice"] = choice
    if parallel is not None:
        body["parallel_tool_calls"] = parallel
    sent = to_anthropic(body)
    assert sent["tools"] == [
        {"name": "q", "description": "查", "input_schema": {"type": "object"}},
        {"name": "p", "input_schema": {"type": "object", "properties": {}}},
    ]
    assert sent["tool_choice"] == expected


def test_to_anthropic_without_tools_has_no_tool_choice():
    sent = to_anthropic({"model": "m", "max_tokens": 1, "messages": [], "tool_choice": "auto"})
    assert "tools" not in sent and "tool_choice" not in sent


def test_openai_usage_counts_cache_in_the_input():
    usage = openai_usage(
        {
            "input_tokens": 10,
            "cache_read_input_tokens": 100,
            "cache_creation_input_tokens": 5,
            "output_tokens": 7,
        }
    )
    assert usage == {
        "prompt_tokens": 115,
        "completion_tokens": 7,
        "total_tokens": 122,
        "prompt_tokens_details": {"cached_tokens": 100},
        "cache_creation_input_tokens": 5,
    }


def test_to_openai_response_thinking_text_tools_and_stop_reason():
    got = to_openai_response(
        {
            "id": "msg_1",
            "model": "deepseek-chat",
            "content": [
                {"type": "thinking", "thinking": "想", "signature": "sig"},
                {"type": "redacted_thinking", "data": "xx"},
                {"type": "text", "text": "查一下"},
                {"type": "tool_use", "id": "t1", "name": "q", "input": {"a": 1}},
            ],
            "stop_reason": "tool_use",
            "usage": {"input_tokens": 3, "output_tokens": 2},
        }
    )
    assert got["id"] == "msg_1" and got["object"] == "chat.completion"
    assert got["model"] == "deepseek-chat"
    assert got["choices"][0] == {
        "index": 0,
        "message": {
            "role": "assistant",
            "content": "查一下",
            "reasoning_content": "想",
            "tool_calls": [_call("t1", "q", '{"a": 1}')],
        },
        "finish_reason": "tool_calls",
    }
    assert got["usage"]["prompt_tokens"] == 3 and got["usage"]["completion_tokens"] == 2


@pytest.mark.parametrize(
    ("stop", "finish"),
    [
        ("end_turn", "stop"),
        ("stop_sequence", "stop"),
        ("max_tokens", "length"),
        ("tool_use", "tool_calls"),
        ("refusal", "content_filter"),
        ("whatever", "stop"),
        (None, "stop"),
    ],
)
def test_to_openai_response_finish_reason(stop, finish):
    got = to_openai_response({"content": [{"type": "text", "text": "x"}], "stop_reason": stop})
    assert got["choices"][0]["finish_reason"] == finish
    assert "usage" not in got


def test_to_openai_response_tools_only_has_null_content():
    tool = {"type": "tool_use", "id": "t", "name": "q", "input": {}}
    got = to_openai_response({"content": [tool], "stop_reason": "end_turn"})
    assert got["choices"][0]["message"]["content"] is None
    assert got["choices"][0]["finish_reason"] == "tool_calls"


def _openai_chunks(chunks: list[bytes]) -> tuple[list[dict[str, Any]], bytes]:
    translator = OpenAIStreamTranslator()
    out = b"".join(translator.feed(c) for c in chunks) + translator.finish()
    objs = [
        json.loads(line.removeprefix("data: "))
        for line in out.decode().split("\n")
        if line.startswith("data: ") and line != "data: [DONE]"
    ]
    return objs, out


def _block_start(index: int, block: dict[str, Any]) -> bytes:
    return _sse("content_block_start", {"index": index, "content_block": block})


def _block_delta(index: int, delta: dict[str, Any]) -> bytes:
    return _sse("content_block_delta", {"index": index, "delta": delta})


def _text(index: int, text: str) -> bytes:
    return _block_delta(index, {"type": "text_delta", "text": text})


def _args(index: int, partial: str) -> bytes:
    return _block_delta(index, {"type": "input_json_delta", "partial_json": partial})


def _end(stop: str, output: int) -> bytes:
    return _sse(
        "message_delta", {"delta": {"stop_reason": stop}, "usage": {"output_tokens": output}}
    )


_START = _sse(
    "message_start",
    {
        "message": {
            "id": "msg_9",
            "model": "deepseek-chat",
            "usage": {"input_tokens": 10, "cache_read_input_tokens": 4, "output_tokens": 1},
        }
    },
)


def test_stream_reverse_text_thinking_and_usage():
    objs, raw = _openai_chunks(
        [
            _START,
            _sse("ping", {}),
            _block_start(0, {"type": "thinking", "thinking": ""}),
            _block_delta(0, {"type": "thinking_delta", "thinking": "想"}),
            _block_delta(0, {"type": "signature_delta", "signature": "s"}),
            _sse("content_block_stop", {"index": 0}),
            _block_start(1, {"type": "text", "text": ""}),
            _text(1, "你"),
            _text(1, "好"),
            _sse("content_block_stop", {"index": 1}),
            _end("end_turn", 9),
            _sse("message_stop", {}),
        ]
    )
    assert raw.endswith(b"data: [DONE]\n\n")
    assert all(o["id"] == "msg_9" and o["model"] == "deepseek-chat" for o in objs)
    deltas = [o["choices"][0]["delta"] for o in objs if o["choices"]]
    assert deltas[0] == {"role": "assistant", "content": ""}
    assert deltas[1:4] == [{"reasoning_content": "想"}, {"content": "你"}, {"content": "好"}]
    assert objs[-2]["choices"][0]["finish_reason"] == "stop"
    assert objs[-1]["choices"] == []
    assert objs[-1]["usage"]["prompt_tokens"] == 14
    assert objs[-1]["usage"]["prompt_tokens_details"]["cached_tokens"] == 4
    assert objs[-1]["usage"]["completion_tokens"] == 9


def test_stream_reverse_parallel_tools_with_argument_pieces():
    objs, _ = _openai_chunks(
        [
            _START,
            _block_start(0, {"type": "text", "text": ""}),
            _text(0, "查"),
            _sse("content_block_stop", {"index": 0}),
            _block_start(1, {"type": "tool_use", "id": "t1", "name": "a", "input": {}}),
            _args(1, '{"x":'),
            _args(1, " 1}"),
            _sse("content_block_stop", {"index": 1}),
            _block_start(2, {"type": "tool_use", "id": "t2", "name": "b", "input": {}}),
            _args(2, "{}"),
            _sse("content_block_stop", {"index": 2}),
            _end("tool_use", 5),
            _sse("message_stop", {}),
        ]
    )
    pieces = [
        p for o in objs if o["choices"] for p in o["choices"][0]["delta"].get("tool_calls", [])
    ]

    assert pieces == [
        {"index": 0, "id": "t1", "type": "function", "function": {"name": "a", "arguments": ""}},
        {"index": 0, "function": {"arguments": '{"x":'}},
        {"index": 0, "function": {"arguments": " 1}"}},
        {"index": 1, "id": "t2", "type": "function", "function": {"name": "b", "arguments": ""}},
        {"index": 1, "function": {"arguments": "{}"}},
    ]
    finish = [o["choices"][0]["finish_reason"] for o in objs if o["choices"]]
    assert finish[-1] == "tool_calls"


def test_stream_reverse_split_in_the_middle_of_a_line_and_a_character():
    whole = b"".join([_START, _text(0, "你好"), _end("end_turn", 2)])
    cut = whole.index("你".encode()) + 1
    split, _ = _openai_chunks([whole[:7], whole[7:cut], whole[cut:]])
    together, _ = _openai_chunks([whole])
    for o in split + together:
        o.pop("created", None)
    assert split == together
    assert any(o["choices"] and o["choices"][0]["delta"].get("content") == "你好" for o in split)


def test_stream_reverse_last_line_without_trailing_newline():
    objs, _ = _openai_chunks([_START.rstrip(b"\n")])
    assert objs[0]["choices"][0]["delta"] == {"role": "assistant", "content": ""}


def test_stream_reverse_upstream_returned_nothing():
    objs, raw = _openai_chunks([])
    assert objs == [] and raw == b""


def test_stream_reverse_without_usage_sends_no_usage_chunk():
    start = _sse("message_start", {"message": {"id": "m", "model": "x"}})
    objs, _ = _openai_chunks([start, _sse("message_stop", {})])
    assert all("usage" not in o for o in objs)


def test_stream_reverse_upstream_error_event_is_passed_on():
    error = _sse("error", {"error": {"type": "overloaded_error", "message": "忙"}})
    objs, _ = _openai_chunks([_START, error])
    assert {"error": {"message": "忙", "type": "overloaded_error"}} in objs
