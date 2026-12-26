from __future__ import annotations

import pytest

from tests.support.scripted_model import Script
from tests.test_branches import rows, submit
from tests.test_chat import build_app, new_session, post
from tests.test_skills import mcp  # noqa: F401

MODELS = [
    {
        "id": "7",
        "label": "深思",
        "provider": "p",
        "context_window": 128000,
        "max_output_tokens": 8192,
        "is_default": True,
        "thinking": [{"id": "low", "label": "低"}, {"id": "high", "label": "高"}],
        "thinking_default": "low",
    },
    {
        "id": "8",
        "label": "快答",
        "provider": "p",
        "context_window": 128000,
        "max_output_tokens": 8192,
        "is_default": False,
    },
]


@pytest.mark.integration
def test_thinking_is_validated_sent_and_recorded(mcp):  # noqa: F811
    sid = new_session()
    script = Script(("text", "好"))
    with build_app(script, mcp, models=MODELS) as client:
        assert post(client, submit(sid, "问", thinking="high")[0]).status_code == 200
        options = client.get(
            "/api/v1/assistant/options", headers={"Authorization": "Bearer tok-ok"}
        ).json()
    assert script.settings[0]["extra_body"] == {"thinking": "high"}
    [reply] = [m for m in rows(sid).values() if m.role == "assistant"]
    assert reply.thinking == "高"
    deep = next(m for m in options["models"] if m["id"] == "7")
    assert deep["thinking"] == [{"id": "low", "label": "低"}, {"id": "high", "label": "高"}]
    assert deep["thinking_default"] == "low"


@pytest.mark.integration
@pytest.mark.parametrize("extra", [{"thinking": "max"}, {"thinking": "high", "model": "8"}])
def test_unknown_thinking_level_is_rejected_before_anything_is_stored(mcp, extra):  # noqa: F811
    sid = new_session()
    script = Script(("text", "好"))
    with build_app(script, mcp, models=MODELS) as client:
        response = post(client, submit(sid, "问", **extra)[0])
    assert response.status_code == 422 and response.json()["error"]["code"] == "INVALID_THINKING"
    assert rows(sid) == {} and script.received == []


@pytest.mark.integration
def test_without_thinking_nothing_extra_is_sent(mcp):  # noqa: F811
    sid = new_session()
    script = Script(("text", "好"))
    with build_app(script, mcp, models=MODELS) as client:
        post(client, submit(sid, "问")[0])
    assert "extra_body" not in (script.settings[0] or {})
