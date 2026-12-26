from __future__ import annotations

import pytest

from shuzi_assistant.mentions import Mention, MentionError, check_mentions, mentions_in, plain_text
from tests.support.scripted_model import Script
from tests.test_branches import rows, submit
from tests.test_chat import build_app, mcp, new_session, post  # noqa: F401


def test_marks_round_trip_with_brackets_and_escapes_like_the_frontend():

    text = r"看@[表\[终版\](2) \\ 副本.xlsx](file:a\(1\)\\b)和@[环形占比图](component:donut@1)"
    assert mentions_in(text) == [
        Mention("file", r"a(1)\b", r"表[终版](2) \ 副本.xlsx"),
        Mention("component", "donut@1", "环形占比图"),
    ]
    assert plain_text(text) == r"看「表[终版](2) \ 副本.xlsx」和「环形占比图」"

    assert mentions_in(r"a@\[x](style:ink)") == []
    assert plain_text(r"a@\[x](style:ink)") == "a@[x](style:ink)"


def _check(text: str, **fields) -> None:
    base = {
        "style_tag": None,
        "analysis_tag": None,
        "page_template": None,
        "skills": [],
        "attachment_ids": set(),
    }
    check_mentions(text, **{**base, **fields})


def test_marks_must_agree_with_the_request_fields():
    _check("用@[墨](style:ink)", style_tag="ink")
    _check("@[趋势](analysis:trend)", analysis_tag="trend")
    _check("@[周报](template:t1)", page_template="t1")
    _check("@[口径](skill:glossary)", skills=["glossary"])
    _check("@[a.xlsx](file:f1)", attachment_ids={"f1"})
    _check("@[订单](view:m.v)@[元素](element:a#p)@[x](component:x-mine@2)")
    for text, fields in [
        ("@[墨](style:ink)", {}),
        ("@[墨](style:ink)@[纸](style:paper)", {"style_tag": "ink"}),
        ("@[趋势](analysis:trend)@[周报](template:t1)", {"analysis_tag": "trend"}),
        ("@[口径](skill:glossary)", {}),
        ("@[a.xlsx](file:f1)", {"attachment_ids": {"f2"}}),
        ("@[x](component:not a component)", {}),
        ("@[x](bogus:1)", {}),
    ]:
        with pytest.raises(MentionError):
            _check(text, **fields)


@pytest.mark.integration
def test_an_unknown_mark_kind_is_rejected_before_anything_is_stored(mcp):  # noqa: F811
    sid = new_session()
    script = Script(("text", "好"))
    with build_app(script, mcp) as client:
        response = post(client, submit(sid, "看看@[x](bogus:1)")[0])
        assert response.status_code == 422
        assert response.json()["error"]["code"] == "INVALID_MENTION"
        assert rows(sid) == {} and script.received == []

        response = post(client, submit(sid, "用@[墨](style:ink-copper)")[0])
        assert response.status_code == 422 and rows(sid) == {}


@pytest.mark.integration
def test_marked_text_reaches_the_model_and_the_title_shows_names(mcp):  # noqa: F811
    sid = new_session()
    script = Script(("text", "好"))
    text = "用@[环形占比图](component:donut@1)画@[手绘](style:ink-copper)"
    with build_app(script, mcp) as client:
        response = post(client, submit(sid, text, style_tag="ink-copper")[0])
        assert response.status_code == 200
        sessions = client.get(
            "/api/v1/assistant/sessions", headers={"Authorization": "Bearer tok-ok"}
        ).json()
    sent = [str(getattr(p, "content", "")) for m in script.received[-1] for p in m.parts]
    assert any(text in s for s in sent)
    title = next(s["title"] for s in sessions if s["id"] == str(sid))
    assert title == "用「环形占比图」画「手绘」"
