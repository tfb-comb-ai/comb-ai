from __future__ import annotations

import asyncio
import hashlib
import json

import pytest

from modules.governance import content_guard as cg

DOC_PAYLOAD = json.dumps({"Limit": 1, "Filters": [{"Values": ["未命名"], "Name": "instance-name"}]})
DOC_TS = 1551113065


def test_canonical_request_matches_current_doc_vector():

    headers = {
        "Content-Type": "application/json; charset=utf-8",
        "Host": "cvm.tencentcloudapi.com",
        "X-TC-Action": "DescribeInstances",
    }
    request, signed = cg.canonical_request(DOC_PAYLOAD, headers)
    assert signed == "content-type;host;x-tc-action"
    assert request.endswith("35e9c5b0e3ae67532d3c9f17ead6c90222632e5b1ff7f6e89887f1398934f064")
    assert (
        hashlib.sha256(request.encode()).hexdigest()
        == "7019a55be8395899b900fb5564e4200d984910f34794a27cb3fb7d10ff6a1e84"
    )


def test_signature_matches_doc_example_with_example_key():

    auth = cg.tc3_authorization(
        "AKIDz8krbsJ5yKBZQpn74WFkmLPx3EXAMPLE",
        "Gu5t9xGARNpq86cd98joQYCN3EXAMPLE",
        payload=DOC_PAYLOAD,
        timestamp=DOC_TS,
        headers={
            "Content-Type": "application/json; charset=utf-8",
            "Host": "cvm.tencentcloudapi.com",
        },
        service="cvm",
    )
    assert auth == (
        "TC3-HMAC-SHA256 Credential=AKIDz8krbsJ5yKBZQpn74WFkmLPx3EXAMPLE/2019-02-25/cvm/tc3_request, "
        "SignedHeaders=content-type;host, "
        "Signature=72e494ea809ad7a8c8f7a4507b9bddcbaa8e581f516e8da2f66e2c5a96525168"
    )


def test_inbound_takes_last_user_text_and_bounded_history():
    long = "长" * 5993
    messages = [
        {"role": "system", "content": "系统"},
        {"role": "user", "content": "最早"},
        {"role": "user", "content": long},
        {"role": "assistant", "content": "答"},
        {"role": "user", "content": [{"type": "text", "text": "上一句"}]},
        {"role": "user", "content": "这一句"},
        {"role": "user", "content": [{"type": "tool_result", "tool_use_id": "t", "content": "x"}]},
    ]
    index, content, history = cg.inbound(messages)
    assert (index, content) == (5, "这一句")

    assert history == [long, "上一句"]
    assert cg.inbound([{"role": "assistant", "content": "x"}]) is None


def test_replace_user_text_keeps_images():
    messages = [
        {
            "role": "user",
            "content": [
                {"type": "text", "text": "手机 13800000000"},
                {"type": "image_url", "image_url": {"url": "data:x"}},
                {"type": "text", "text": "第二段"},
            ],
        }
    ]
    out = cg.replace_user_text(messages, 0, "手机 138****0000")
    assert out[0]["content"] == [
        {"type": "text", "text": "手机 138****0000"},
        {"type": "image_url", "image_url": {"url": "data:x"}},
    ]
    assert messages[0]["content"][0]["text"] == "手机 13800000000"


CFG = cg.Config("id", "key", "ap-guangzhou", "s", "i", True, True, False, 3.0, stream_step=300)
IDS = cg.Ids(chat_id="c", session_id="s", user_id="u")


def _chunk(text: str) -> bytes:
    return f"data: {json.dumps({'id': 'c1', 'model': 'm', 'choices': [{'delta': {'content': text}}]})}\n\n".encode()


@pytest.mark.parametrize("anthropic", [False])
def test_stream_guard_launches_checks_and_holds_terminal_frames(monkeypatch, anthropic):
    seen: list[str] = []

    async def fake_check(cfg, *, direction, content, ids, **_):
        seen.append(content)
        return cg.Verdict(action="")

    monkeypatch.setattr(cg, "check", fake_check)

    async def run():
        guard = cg.StreamGuard(CFG, anthropic=anthropic, ids=IDS)
        out = guard.feed(_chunk("甲" * 200 + "。" + "乙" * 150))
        out += guard.feed(
            b'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'
        )
        assert len(out) == 1
        tail = await guard.finish()
        return out, tail

    out, tail = asyncio.run(run())
    assert tail[-1] == b"data: [DONE]\n\n"

    assert seen == ["甲" * 200 + "。", "甲" * 200 + "。" + "乙" * 150]


def test_stream_step_is_configurable(monkeypatch):

    seen: list[str] = []

    async def fake_check(cfg, *, direction, content, ids, **_):
        seen.append(content)
        return cg.Verdict(action="")

    monkeypatch.setattr(cg, "check", fake_check)
    default = cg.Config("id", "key", "ap-guangzhou", "s", "i", True, True, False, 3.0)
    assert default.stream_step == 1000

    async def run():
        guard = cg.StreamGuard(default, anthropic=False, ids=IDS)
        guard.feed(_chunk("甲" * 200 + "。" + "乙" * 150))
        guard.feed(b'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n')
        await guard.finish()

    asyncio.run(run())
    assert seen == ["甲" * 200 + "。" + "乙" * 150]


def test_stream_step_bounds():
    from pydantic import ValidationError

    from contracts.ai_agent import AiContentGuardBase

    assert AiContentGuardBase().stream_step == 1000
    for bad in (199, 6001):
        with pytest.raises(ValidationError):
            AiContentGuardBase(stream_step=bad)


def test_tool_results_only_after_last_assistant():
    old_tool = {"role": "tool", "tool_call_id": "a", "content": "旧结果"}
    messages = [
        {"role": "user", "content": "查一下"},
        {"role": "assistant", "content": None, "tool_calls": [{"id": "a"}]},
        old_tool,
        {"role": "assistant", "content": None, "tool_calls": [{"id": "b"}, {"id": "c"}]},
        {"role": "tool", "tool_call_id": "b", "content": "新结果"},
        {"role": "tool", "tool_call_id": "c", "content": [{"type": "text", "text": "块"}]},
        {"role": "tool", "tool_call_id": "d", "content": ""},
    ]
    assert cg.tool_results(messages) == ["新结果", "块"]
    claude = [
        {"role": "user", "content": "查一下"},
        {"role": "assistant", "content": [{"type": "tool_use", "id": "a"}]},
        {
            "role": "user",
            "content": [
                {"type": "tool_result", "tool_use_id": "a", "content": "结果一"},
                {
                    "type": "tool_result",
                    "tool_use_id": "b",
                    "content": [{"type": "text", "text": "结果二"}],
                },
                {"type": "text", "text": "用户的话不算工具结果"},
            ],
        },
    ]
    assert cg.tool_results(claude) == ["结果一", "结果二"]
    assert cg.tool_results([{"role": "user", "content": "你好"}]) == []


def test_long_tool_result_checks_head_and_tail():
    text = "头" * cg.MAX_CHARS + "中" * 10 + "尾" * cg.TAIL_CHARS
    assert cg.pieces(text) == ["头" * cg.MAX_CHARS, "尾" * cg.TAIL_CHARS]
    assert cg.pieces("短") == ["短"]


def test_clean_session_and_ip():
    assert cg.clean_session("3f2b-9a") == "3f2b-9a"
    assert cg.clean_session("x" * 65) is None and cg.clean_session("a b") is None
    assert cg.clean_ip(" 203.0.113.7 ") == "203.0.113.7" and cg.clean_ip("::1") == "::1"
    assert cg.clean_ip("testclient") is None and cg.clean_ip(None) is None


def test_risk_summary_has_no_payload():
    risk = cg._risk(
        {
            "Payload": "原文片段",
            "SensitiveResult": [{"Label": "politics", "Level": 300}],
            "PromptInjectionResult": {"Result": "prompt_injection", "Confidence": 100},
            "KeyWordsResult": [{"Id": "k1", "Name": "词库"}],
        }
    )
    assert risk == "politics:300, prompt_injection:100, keyword:词库"
