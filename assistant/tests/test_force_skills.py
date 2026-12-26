# ruff: noqa: F811
from __future__ import annotations

import pytest

from tests.support.scripted_model import Script
from tests.test_branches import rows, submit
from tests.test_chat import build_app, new_session, post
from tests.test_skills import BASE, GLOSSARY, auth, create, mcp, tool_result  # noqa: F401


def _enabled(client) -> None:
    skill = create(client, GLOSSARY).json()
    client.patch(f"{BASE}/{skill['id']}", json={"enabled": True}, headers=auth("tok-admin"))


@pytest.mark.integration
def test_forced_skill_is_a_real_load_skill_call_before_the_first_reply(mcp):
    sid = new_session()
    script = Script(("text", "按口径回答"))
    with build_app(script, mcp) as client:
        _enabled(client)
        response = post(client, submit(sid, "估值是什么", skills=["valuation-glossary"])[0])
        assert response.status_code == 200
    assert len(script.received) == 1, "顶掉的那一次不调大模型"
    assert "账面价值是账上的价值" in tool_result(script, "load_skill")
    stored = sorted(
        (m for m in rows(sid).values() if m.role == "assistant"), key=lambda m: m.created_at
    )
    assert stored[0].parts[0]["type"] == "tool-load_skill"
    assert stored[0].parts[0]["state"] == "output-available"


@pytest.mark.integration
@pytest.mark.parametrize("names", [["no-such"], ["valuation-glossary"]])
def test_unknown_or_disabled_skill_is_rejected_before_anything_is_stored(mcp, names):
    sid = new_session()
    script = Script(("text", "好"))
    with build_app(script, mcp) as client:
        create(client, GLOSSARY)
        response = post(client, submit(sid, "问", skills=names)[0])
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "UNKNOWN_SKILL"
    assert rows(sid) == {} and script.received == []


@pytest.mark.integration
def test_a_skill_cannot_be_forced_when_load_skill_is_turned_off(mcp):
    sid = new_session()
    script = Script(("text", "好"))
    with build_app(script, mcp) as client:
        _enabled(client)
        client.put(
            "/api/v1/assistant/config/capabilities/tool/load_skill",
            json={"enabled": False},
            headers=auth("tok-admin"),
        )
        response = post(client, submit(sid, "问", skills=["valuation-glossary"])[0])
    assert response.status_code == 422 and response.json()["error"]["code"] == "UNKNOWN_SKILL"
    assert rows(sid) == {}
