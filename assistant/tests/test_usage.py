from __future__ import annotations

import uuid
from decimal import Decimal

import pytest

from shuzi_assistant import store
from shuzi_assistant.types import NewMessage
from shuzi_assistant.usage import cost_of, total
from tests.support.scripted_model import Script
from tests.test_branches import submit
from tests.test_chat import build_app, new_session, post, run_db, stored
from tests.test_skills import mcp  # noqa: F401

PRICE = {"input": "2.5", "output": "10", "currency": "CNY"}
MODELS = [
    {
        "id": "7",
        "label": "深思",
        "provider": "p",
        "context_window": 128000,
        "max_output_tokens": 8192,
        "is_default": True,
        "price": PRICE,
    }
]


def test_cost_is_tokens_times_price_per_million_in_decimal():
    assert cost_of(1_000_000, 3, PRICE) == ("2.500030", "CNY")
    assert cost_of(1, 1, {"input": "0.1", "output": "0.2", "currency": "USD"}) == (
        "0.000000",
        "USD",
    )
    assert cost_of(10, 10, None) is None


def test_total_counts_each_turn_once_and_drops_cost_when_currencies_mix():
    rows = [
        ("u1", None, "user", None),
        (
            "a1",
            "u1",
            "assistant",
            {"input_tokens": 10, "output_tokens": 2, "cost": "0.1", "currency": "CNY"},
        ),
        (
            "a2",
            "a1",
            "assistant",
            {"input_tokens": 10, "output_tokens": 2, "cost": "0.1", "currency": "CNY"},
        ),
        ("u2", "a2", "user", None),
        (
            "a3",
            "u2",
            "assistant",
            {"input_tokens": 5, "output_tokens": 1, "cost": "0.05", "currency": "CNY"},
        ),
    ]
    assert total(rows) == {
        "input_tokens": 15,
        "output_tokens": 3,
        "cost": "0.15",
        "currency": "CNY",
    }
    mixed = [
        *rows,
        ("u3", "a3", "user", None),
        (
            "a4",
            "u3",
            "assistant",
            {"input_tokens": 1, "output_tokens": 1, "cost": "1", "currency": "USD"},
        ),
    ]
    assert total(mixed)["cost"] is None
    unpriced = [
        *rows,
        ("u3", "a3", "user", None),
        ("a4", "u3", "assistant", {"input_tokens": 1, "output_tokens": 1}),
    ]
    assert total(unpriced)["cost"] is None and total(unpriced)["input_tokens"] == 16


def test_context_size_prefers_the_last_request_and_old_rows_fall_back_to_the_sum():
    from types import SimpleNamespace

    from shuzi_assistant.conversation import branch_tokens

    old = SimpleNamespace(usage={"input_tokens": 9000, "output_tokens": 5})
    new = SimpleNamespace(usage={"input_tokens": 9000, "output_tokens": 5, "context_tokens": 3100})
    assert branch_tokens([old]) == 9000 and branch_tokens([old, new]) == 3100


@pytest.mark.integration
def test_usage_is_stored_once_per_turn_with_the_cost(mcp):  # noqa: F811
    sid = new_session()
    script = Script(("tool", "load_memory", {"title": "x"}), ("text", "好"))
    with build_app(script, mcp, models=MODELS) as client:
        assert post(client, submit(sid, "问")[0]).status_code == 200
        detail = client.get(
            f"/api/v1/assistant/sessions/{sid}", headers={"Authorization": "Bearer tok-ok"}
        ).json()
        context = client.get(
            f"/api/v1/assistant/sessions/{sid}/context", headers={"Authorization": "Bearer tok-ok"}
        ).json()
    replies = [m for m in stored(sid)[0] if m.role == "assistant"]
    assert len(replies) >= 2, "这一轮存成了几行"
    first, rest = replies[0], replies[1:]
    assert all(m.usage is None for m in rest)
    usage = first.usage
    expected = (
        Decimal(usage["input_tokens"]) * Decimal("2.5") + Decimal(usage["output_tokens"]) * 10
    ) / 1_000_000
    assert usage["cost"] == str(expected.quantize(Decimal("0.000001")))
    assert usage["currency"] == "CNY"
    assert detail["usage_total"]["input_tokens"] == usage["input_tokens"]
    assert detail["usage_total"]["cost"] == usage["cost"]
    assert context["usage_total"] == detail["usage_total"]
    assert [m["usage"] for m in detail["messages"] if m["role"] == "assistant"][0] == usage

    assert 0 < usage["context_tokens"] < usage["input_tokens"] + usage["output_tokens"]
    assert context["used_tokens"] == usage["context_tokens"]


@pytest.mark.integration
def test_session_total_includes_abandoned_branches(mcp):  # noqa: F811
    sid = new_session()

    async def seed(s):
        user = uuid.uuid4()
        await store.append_messages(s, sid, None, [NewMessage(id=user, role="user", parts=[])])
        for tokens in (10, 20):
            await store.append_messages(
                s,
                sid,
                user,
                [
                    NewMessage(
                        id=uuid.uuid4(),
                        role="assistant",
                        parts=[],
                        usage={"input_tokens": tokens, "output_tokens": 1},
                    )
                ],
            )

    run_db(seed)
    with build_app(Script(("text", "x")), mcp) as client:
        detail = client.get(
            f"/api/v1/assistant/sessions/{sid}", headers={"Authorization": "Bearer tok-ok"}
        ).json()
    assert detail["usage_total"] == {
        "input_tokens": 30,
        "output_tokens": 2,
        "cost": None,
        "currency": None,
    }
