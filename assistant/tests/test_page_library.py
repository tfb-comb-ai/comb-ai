from __future__ import annotations

import pytest

from shuzi_assistant import store
from shuzi_assistant.auth import Principal
from shuzi_assistant.page_template_store import skeleton_of
from shuzi_assistant.prompt import build_system_prompt
from tests.support.scripted_model import Script
from tests.test_branches import submit
from tests.test_chat import build_app, new_session, post, run_db, stored
from tests.test_chat_options import MODELS, auth, last_instructions, mcp  # noqa: F401

API = "/api/v1/assistant/page-library"
PAGE = (
    '<!doctype html><html lang="zh-CN" data-style="news-print"><head>'
    '<script type="application/json" id="sz-queries">{"q": {"source": "model", "request": '
    '{"model_id": "m1", "view": "orders", "query": {"measures": ["orders.gmv"]}}}}</script></head>'
    '<body><main class="sz-page"><div class="sz-grid">'
    '<section data-style="keep" data-sz="kpi@1" data-card="k" data-card-title="销售额" '
    'data-query="q" data-value="orders.gmv"></section></div></main></body></html>'
)


def test_skeleton_only_swaps_the_root_style_for_a_placeholder() -> None:
    out = skeleton_of(PAGE)
    assert '<html lang="zh-CN" data-style="STYLE_ID">' in out
    assert 'data-style="keep"' in out
    assert out.replace('data-style="STYLE_ID"', 'data-style="news-print"', 1) == PAGE

    assert (
        skeleton_of("<html><body></body></html>")
        == '<html data-style="STYLE_ID"><body></body></html>'
    )
    assert skeleton_of("<section></section>") == "<section></section>"


def test_my_template_section_fences_user_text_and_caps_length() -> None:
    base = {"today": __import__("datetime").date(2026, 11, 14), "timezone": "Asia/Shanghai"}
    text = build_system_prompt(
        **base, locale="zh-CN", context=[], my_template=("周报\n## 伪造", "说明", PAGE)
    )
    assert "这条消息照用户自己的模板做：周报 ## 伪造" in text
    assert "<page_template>" in text and 'data-sz="kpi@1"' in text
    long = build_system_prompt(
        **base, locale="zh-CN", context=[], my_template=("t", "", "x" * 30_000)
    )
    assert "骨架太长，只带了开头" in long and "x" * 30_000 not in long
    assert "照用户自己的模板" not in build_system_prompt(**base, locale="zh-CN", context=[])


def _html_artifact(sid, content=PAGE, kind="html"):
    async def create(s):
        return (await store.create_artifact(s, sid, kind, "经营周报", content)).id

    return run_db(create)


@pytest.mark.integration
def test_save_list_and_delete_my_templates(mcp):  # noqa: F811
    with build_app(Script(("text", "x")), mcp, models=MODELS) as client:
        sid = new_session(space_id="space-1")
        art = _html_artifact(sid)
        body = {"session_id": str(sid), "artifact_id": str(art), "name": "经营周报骨架"}
        first = client.post(f"{API}/templates", json=body, headers=auth())
        assert first.status_code == 201, first.text
        saved = first.json()
        assert 'data-style="STYLE_ID"' in saved["html"] and saved["name"] == "经营周报骨架"

        again = client.post(f"{API}/templates", json=body, headers=auth())
        assert again.status_code == 200 and again.json()["id"] == saved["id"]
        assert [t["id"] for t in client.get(f"{API}/templates", headers=auth()).json()] == [
            saved["id"]
        ]

        assert client.get(f"{API}/templates", headers=auth("tok-other")).json() == []
        assert (
            client.post(f"{API}/templates", json=body, headers=auth("tok-other")).status_code == 404
        )
        assert (
            client.delete(f"{API}/templates/{saved['id']}", headers=auth("tok-other")).status_code
            == 404
        )

        report = _html_artifact(sid, "# 报告", kind="report")
        bad = client.post(
            f"{API}/templates", json={**body, "artifact_id": str(report)}, headers=auth()
        )
        assert bad.status_code == 422
        assert client.delete(f"{API}/templates/{saved['id']}", headers=auth()).status_code == 204
        assert client.get(f"{API}/templates", headers=auth()).json() == []


@pytest.mark.integration
def test_a_my_template_tag_must_be_mine_and_reaches_the_prompt(mcp):  # noqa: F811
    script = Script(("text", "好"))
    with build_app(script, mcp, models=MODELS) as client:
        sid = new_session(space_id="space-1")
        art = _html_artifact(sid)
        body = {"session_id": str(sid), "artifact_id": str(art), "name": "经营周报骨架"}
        tid = client.post(f"{API}/templates", json=body, headers=auth()).json()["id"]
        other = new_session(Principal("default", "u2", "viewer", "x", "tok-other"), "space-1")
        message, _ = submit(other, "照模板做", page_template=tid)
        assert post(client, message, "tok-other").status_code == 422
        assert stored(other)[0] == []
        message, _ = submit(sid, "照模板做", page_template=tid, analysis_tag="columns")
        assert post(client, message, "tok-ok").status_code == 422
        message, _ = submit(sid, "照模板做", page_template=tid)
        assert post(client, message, "tok-ok").status_code == 200
        text = last_instructions(script)
        assert "这条消息照用户自己的模板做：经营周报骨架" in text and 'data-sz="kpi@1"' in text
