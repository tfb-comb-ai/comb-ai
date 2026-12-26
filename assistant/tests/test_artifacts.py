from __future__ import annotations

import json
import uuid

import pytest
from pydantic_ai.messages import is_retry
from sqlalchemy import select

from shuzi_assistant import store
from shuzi_assistant.artifacts import parse_report_blocks
from shuzi_assistant.auth import Principal
from shuzi_assistant.models import ArtifactRow, ArtifactVersionRow
from shuzi_assistant.page_kit import set_style
from tests.support.scripted_model import Script
from tests.support.servers import serve
from tests.support.stub_mcp import make_app
from tests.test_chat import RESULT, build_app, new_session, payload, post, run_db, stored
from tests.test_make_chart import QUERY

pytestmark = pytest.mark.integration

COLUMN = {"type": "column", "x": "v.region", "y": [{"member": "v.amount"}]}


def report(*blocks: str) -> str:
    return "# 报告\n\n" + "\n\n".join(blocks)


def chart_block(query_id: str = "call_1", chart: dict | None = None) -> str:
    body = json.dumps({"query_id": query_id, "chart": chart or COLUMN}, ensure_ascii=False)
    return f"```chart\n{body}\n```"


def table_block(query_id: str = "call_1", **extra) -> str:
    return f"```table\n{json.dumps({'query_id': query_id, **extra})}\n```"


def write(content: str, **extra) -> tuple:
    return (
        "tool",
        "write_artifact",
        {"kind": "report", "title": "区域营收", "content": content, **extra},
    )


@pytest.fixture
def mcp(clean_database):
    with serve(make_app([], call_result={"content": [], "structuredContent": RESULT})) as url:
        yield url


def versions(session_id) -> list[tuple[int, str]]:
    async def read(s):
        rows = await s.scalars(
            select(ArtifactVersionRow)
            .join(ArtifactRow, ArtifactRow.id == ArtifactVersionRow.artifact_id)
            .where(ArtifactRow.session_id == session_id)
            .order_by(ArtifactVersionRow.version)
        )
        return [(r.version, r.content) for r in rows]

    return run_db(read)


def tool_parts(session_id, name: str) -> list[dict]:
    messages, _, _ = stored(session_id)
    return [p for m in messages for p in m.parts if p["type"] == f"tool-{name}"]


def retries(script: Script) -> list[str]:
    return [
        str(p.content)
        for messages in script.received
        for m in messages
        for p in getattr(m, "parts", [])
        if is_retry(p)
    ]


def test_parse_report_blocks_finds_chart_and_table_fences_in_order():
    text = report(chart_block(), "中间文字", table_block(), "```python\nprint(1)\n```")
    blocks = parse_report_blocks(text)
    assert [(b.index, b.kind) for b in blocks] == [(1, "chart"), (2, "table")]


def test_unclosed_fence_is_a_problem_not_silently_ignored():
    from shuzi_assistant.artifacts import unclosed_fences

    assert unclosed_fences("# x\n```chart\n{}\n") == ["chart"]
    assert unclosed_fences(report(chart_block())) == []


def test_write_creates_version_one_and_a_second_write_adds_version_two(mcp):
    sid = new_session()
    first = write(report(chart_block()))
    script = Script(QUERY, first, ("text", "写好了"))
    with build_app(script, mcp) as client:
        post(client, payload(sid, "写份报告"))
        [part] = tool_parts(sid, "write_artifact")
        artifact_id = part["output"]["artifact_id"]
        assert part["output"]["version"] == 1 and part["output"]["kind"] == "report"
        script.steps[1:] = [
            write(report(chart_block(), table_block()), artifact_id=artifact_id),
            ("text", "改好了"),
        ]
        script.calls = 1
        post(client, payload(sid, "加个表"))
    rows = versions(sid)
    assert [v for v, _ in rows] == [1, 2]
    assert "```table" not in rows[0][1] and "```table" in rows[1][1]


def test_edit_needs_exactly_one_match_and_one_turn_makes_one_version(mcp):
    sid = new_session()
    content = "# 标题\n\n这里是 数据截至 昨天。\n"
    script = Script(
        ("tool", "write_artifact", {"kind": "html", "title": "页", "content": content}),
        ("text", "好"),
    )
    with build_app(script, mcp) as client:
        post(client, payload(sid, "写"))
        artifact_id = tool_parts(sid, "write_artifact")[0]["output"]["artifact_id"]
        script.steps[:] = [
            (
                "tool",
                "edit_artifact",
                {"artifact_id": artifact_id, "old_str": "昨天", "new_str": "今天"},
            ),
            (
                "tool",
                "edit_artifact",
                {"artifact_id": artifact_id, "old_str": "不存在", "new_str": "x"},
            ),
            (
                "tool",
                "edit_artifact",
                {"artifact_id": artifact_id, "old_str": "数据", "new_str": "数字"},
            ),
            ("text", "改完了"),
        ]
        script.calls = 0
        post(client, payload(sid, "改"))

    assert [v for v, _ in versions(sid)] == [1, 2]
    assert "今天" in versions(sid)[1][1] and "数字" in versions(sid)[1][1]
    assert any("不存在" in text for text in retries(script))


def test_edit_with_several_matches_is_rejected(mcp):
    sid = new_session()
    script = Script(
        ("tool", "write_artifact", {"kind": "svg", "title": "图", "content": "<svg>aa</svg>"}),
        ("text", "好"),
    )
    with build_app(script, mcp) as client:
        post(client, payload(sid, "写"))
        artifact_id = tool_parts(sid, "write_artifact")[0]["output"]["artifact_id"]
        script.steps[:] = [
            ("tool", "edit_artifact", {"artifact_id": artifact_id, "old_str": "a", "new_str": "b"}),
            ("text", "放弃"),
        ]
        script.calls = 0
        post(client, payload(sid, "改"))
    assert [v for v, _ in versions(sid)] == [1]
    assert any("多处" in text or "不唯一" in text for text in retries(script))


@pytest.mark.parametrize(
    "bad_block, expect",
    [
        (chart_block(query_id="nope"), "nope"),
        (chart_block(chart={**COLUMN, "x": "v.nope"}), "v.nope"),
        (table_block(columns=["v.nope"]), "v.nope"),
        (table_block(limit=0), "limit"),
        ("```chart\n不是 JSON\n```", "JSON"),
    ],
)
def test_a_bad_block_rejects_the_whole_report_and_stores_nothing(mcp, bad_block, expect):
    sid = new_session()
    script = Script(QUERY, write(report(chart_block(), bad_block)), ("text", "放弃"))
    with build_app(script, mcp) as client:
        post(client, payload(sid, "写份报告"))
    assert versions(sid) == []
    assert any(expect in text and "第 2 块" in text for text in retries(script))


def test_html_and_svg_only_check_size_and_encoding(mcp):
    sid = new_session()
    too_big = "x" * 100_001
    script = Script(
        ("tool", "write_artifact", {"kind": "html", "title": "大", "content": too_big}),
        ("tool", "write_artifact", {"kind": "html", "title": "坏", "content": "a\x00b"}),
        (
            "tool",
            "write_artifact",
            {"kind": "mermaid", "title": "图", "content": "graph TD; A-->B"},
        ),
        ("text", "好"),
    )
    with build_app(script, mcp) as client:
        post(client, payload(sid, "写"))
    assert [c for _, c in versions(sid)] == ["graph TD; A-->B"]
    assert len(set(retries(script))) == 2


def test_kind_cannot_change_on_an_existing_artifact(mcp):
    sid = new_session()
    script = Script(
        ("tool", "write_artifact", {"kind": "svg", "title": "图", "content": "<svg/>"}),
        ("text", "好"),
    )
    with build_app(script, mcp) as client:
        post(client, payload(sid, "写"))
        artifact_id = tool_parts(sid, "write_artifact")[0]["output"]["artifact_id"]
        script.steps[:] = [
            (
                "tool",
                "write_artifact",
                {"kind": "html", "title": "图", "content": "<p/>", "artifact_id": artifact_id},
            ),
            ("text", "放弃"),
        ]
        script.calls = 0
        post(client, payload(sid, "改"))
    assert [v for v, _ in versions(sid)] == [1]
    assert any("kind" in text for text in retries(script))


def seed_artifact(principal: Principal, content: str = "# 报告"):
    async def make(s):
        session = await store.create_session(s, principal)
        artifact = await store.create_artifact(s, session.id, "report", "区域营收", content)
        await store.add_artifact_version(s, artifact.id, content + "（改）")
        return session.id, artifact.id

    return run_db(make)


def get(client, path: str, token: str = "tok-ok"):
    return client.get(f"/api/v1/assistant{path}", headers={"Authorization": f"Bearer {token}"})


def test_artifact_endpoints_list_and_detail_with_all_versions(mcp):
    from tests.test_chat import ME

    sid, aid = seed_artifact(ME)
    with build_app(Script(("text", "x")), mcp) as client:
        listing = get(client, f"/sessions/{sid}/artifacts").json()
        detail = get(client, f"/sessions/{sid}/artifacts/{aid}").json()
    assert [(a["id"], a["kind"], a["latest_version"]) for a in listing] == [(str(aid), "report", 2)]
    assert [(v["version"], v["content"]) for v in detail["versions"]] == [
        (1, "# 报告"),
        (2, "# 报告（改）"),
    ]


def test_other_users_and_missing_artifacts_are_404_and_anonymous_is_401(mcp):
    from tests.test_chat import ME

    sid, aid = seed_artifact(ME)
    with build_app(Script(("text", "x")), mcp) as client:
        assert get(client, f"/sessions/{sid}/artifacts", "tok-other").status_code == 404
        assert get(client, f"/sessions/{sid}/artifacts/{aid}", "tok-other").status_code == 404
        assert get(client, f"/sessions/{sid}/artifacts/{sid}").status_code == 404
        assert client.get(f"/api/v1/assistant/sessions/{sid}/artifacts").status_code == 401


def test_deleting_the_session_removes_its_artifacts(mcp):
    from tests.test_chat import ME

    sid, _ = seed_artifact(ME)

    async def remove(s):
        return await store.delete_session(s, ME, sid)

    assert run_db(remove) is True
    assert versions(sid) == []


def test_an_edit_that_breaks_a_block_is_rejected_like_a_bad_write(mcp):

    sid = new_session()
    script = Script(QUERY, write(report(chart_block())), ("text", "好"))
    with build_app(script, mcp) as client:
        post(client, payload(sid, "写份报告"))
        artifact_id = tool_parts(sid, "write_artifact")[0]["output"]["artifact_id"]
        script.steps[:] = [
            (
                "tool",
                "edit_artifact",
                {"artifact_id": artifact_id, "old_str": '"call_1"', "new_str": '"zzz"'},
            ),
            ("text", "放弃"),
        ]
        script.calls = 0
        post(client, payload(sid, "改"))
    assert [v for v, _ in versions(sid)] == [1]
    assert any("zzz" in text and "第 1 块" in text for text in retries(script))


def test_edit_accepts_whitespace_and_quote_differences_and_says_so(mcp):

    sid = new_session()
    content = "# 标题  \n口径：“含税”\n"
    script = Script(
        ("tool", "write_artifact", {"kind": "html", "title": "页", "content": content}),
        ("text", "好"),
    )
    with build_app(script, mcp) as client:
        post(client, payload(sid, "写"))
        artifact_id = tool_parts(sid, "write_artifact")[0]["output"]["artifact_id"]
        step = {
            "artifact_id": artifact_id,
            "old_str": '# 标题\n口径："含税"',
            "new_str": "# 新标题",
        }
        script.steps[:] = [("tool", "edit_artifact", step), ("text", "改完了")]
        script.calls = 0
        post(client, payload(sid, "改"))
    assert versions(sid)[1][1] == "# 新标题\n"
    assert "近似" in tool_parts(sid, "edit_artifact")[0]["output"]["notes"][0]


def test_a_made_up_artifact_id_lists_the_artifacts_of_this_session(mcp):
    sid = new_session()
    script = Script(
        ("tool", "write_artifact", {"kind": "html", "title": "经营页", "content": "<p>1</p>"}),
        ("text", "好"),
    )
    with build_app(script, mcp) as client:
        post(client, payload(sid, "写"))
        artifact_id = tool_parts(sid, "write_artifact")[0]["output"]["artifact_id"]
        script.steps[:] = [
            ("tool", "edit_artifact", {"artifact_id": "a1b2c3", "old_str": "1", "new_str": "2"}),
            ("text", "放弃"),
        ]
        script.calls = 0
        post(client, payload(sid, "改"))
    assert any(artifact_id in text and "经营页" in text for text in retries(script))


STYLE = "/api/v1/assistant/sessions/{sid}/artifacts/{aid}/style"


def html_artifact(client, script: Script, content: str, sid=None, **extra):
    sid = sid or new_session()
    script.steps[:] = [
        ("tool", "write_artifact", {"kind": "html", "title": "页", "content": content, **extra}),
        ("text", "好"),
    ]
    script.calls = 0
    post(client, payload(sid, "写个页面"))
    return sid, tool_parts(sid, "write_artifact")[-1]["output"]["artifact_id"]


def switch(client, sid, aid, style: str, token: str = "tok-ok"):
    return client.post(
        STYLE.format(sid=sid, aid=aid),
        json={"style": style},
        headers={"Authorization": f"Bearer {token}"},
    )


@pytest.mark.parametrize(
    "html, want",
    [
        (
            '<html data-style="light"><body>a</body></html>',
            '<html data-style="dark-board"><body>a</body></html>',
        ),
        (
            "<!doctype html><html lang='zh' data-style='light'><body>a</body></html>",
            "<!doctype html><html lang='zh' data-style=\"dark-board\"><body>a</body></html>",
        ),
        (
            '<!doctype html><html lang="zh"><body>a</body></html>',
            '<!doctype html><html lang="zh" data-style="dark-board"><body>a</body></html>',
        ),
        (
            '<div data-style="x">a</div>',
            '<html data-style="dark-board"><div data-style="x">a</div>',
        ),
    ],
)
def test_set_style_touches_only_the_root_attribute(html, want):
    assert set_style(html, "dark-board") == want


def test_style_switch_adds_a_version_with_its_origin_and_is_idempotent(mcp):
    script = Script(("text", "好"))
    with build_app(script, mcp) as client:
        sid, aid = html_artifact(client, script, '<html data-style="light"><body>x</body></html>')
        got = switch(client, sid, aid, "dark-board")
        assert got.status_code == 200
        last = max(got.json()["versions"], key=lambda v: v["version"])
        assert (last["version"], last["source"]) == (2, "style")
        assert last["note"] == "换风格：浅色简洁 → 深色数据大屏" and last["message_id"] is None
        assert last["content"] == '<html data-style="dark-board"><body>x</body></html>'

        assert len(switch(client, sid, aid, "dark-board").json()["versions"]) == 2


def test_consecutive_style_switches_make_one_version(mcp):

    script = Script(("text", "好"))
    with build_app(script, mcp) as client:
        sid, aid = html_artifact(client, script, '<html data-style="light"><body>x</body></html>')
        switch(client, sid, aid, "dark-board")
        got = switch(client, sid, aid, "business-blue").json()["versions"]
        assert [v["version"] for v in got] == [1, 2]
        last = got[-1]
        assert last["source"] == "style" and last["note"] == "换风格：浅色简洁 → 商务蓝"
        assert last["content"] == '<html data-style="business-blue"><body>x</body></html>'
        assert got[0]["content"] == '<html data-style="light"><body>x</body></html>'

        assert mark(client, sid, aid, 2, True).status_code == 200
        got = switch(client, sid, aid, "dark-board").json()["versions"]
        assert [v["version"] for v in got] == [1, 2, 3]
        assert got[1]["content"] == '<html data-style="business-blue"><body>x</body></html>'


def test_style_switch_refusals(mcp):
    script = Script(("text", "好"))
    with build_app(script, mcp) as client:
        sid, aid = html_artifact(client, script, "<html><body>x</body></html>")
        assert switch(client, sid, aid, "nope").status_code == 422
        for token in ("tok-other", "tok-admin2"):
            assert switch(client, sid, aid, "dark-board", token).status_code == 404

        script.steps[:] = [write(report("正文")), ("text", "好")]
        script.calls = 0
        post(client, payload(sid, "写报告"))
        report_id = tool_parts(sid, "write_artifact")[-1]["output"]["artifact_id"]
        assert switch(client, sid, report_id, "dark-board").status_code == 422

        run_db(lambda s: store.try_acquire_busy(s, sid))
        busy = switch(client, sid, aid, "dark-board")
        assert busy.status_code == 409 and busy.json()["error"]["code"] == "SESSION_BUSY"
        run_db(lambda s: store.release_busy(s, sid))
        assert len(versions(sid)) == 2


COMPONENT_PAGE = (
    '<html data-style="light"><head><script type="application/json" id="sz-queries">'
    '{"q": {"source": "model", "request": {"model_id": "sales", "view": "orders", "query": '
    '{"measures": ["orders.gmv", "orders.count"], "dimensions": ["orders.region"]}}}}</script></head>'
    '<body><section class="sz-col-6 wide" data-sz="bar@1" data-card="by_region" '
    'data-card-title="各区域" data-query="q" data-x="orders.region" data-y="orders.gmv"></section>'
    '<section data-card="free"><p>手写的</p></section></body></html>'
)


def set_props(client, sid, aid, card, props, token="tok-ok"):
    return client.post(
        f"/api/v1/assistant/sessions/{sid}/artifacts/{aid}/props",
        json={"card": card, "props": props},
        headers={"Authorization": f"Bearer {token}"},
    )


def test_card_props_rewrite_only_that_tag_and_add_a_version(mcp):
    script = Script(("text", "好"))
    with build_app(script, mcp) as client:
        sid, aid = html_artifact(client, script, COMPONENT_PAGE)
        got = set_props(
            client,
            sid,
            aid,
            "by_region",
            {
                "y": "orders.gmv,orders.count",
                "horizontal": "true",
                "card-title": '区域 "对比" & 排名',
                "col": "8",
                "x": "orders.region",
            },
        )
        assert got.status_code == 200, got.text
        last = max(got.json()["versions"], key=lambda v: v["version"])
        assert (last["version"], last["source"], last["message_id"]) == (2, "props", None)
        assert last["note"] == "调整「各区域」：度量、横向、标题、宽度"
        content = last["content"]
        assert 'data-y="orders.gmv,orders.count"' in content and 'data-horizontal="true"' in content
        assert 'data-card-title="区域 &quot;对比&quot; &amp; 排名"' in content
        assert 'class="wide sz-col-8"' in content

        assert content.replace(
            content[content.index("<section class") : content.index("<section data-card")], ""
        ) == (
            COMPONENT_PAGE.replace(
                COMPONENT_PAGE[
                    COMPONENT_PAGE.index("<section class") : COMPONENT_PAGE.index(
                        "<section data-card"
                    )
                ],
                "",
            )
        )

        cleared = set_props(client, sid, aid, "by_region", {"horizontal": None, "col": None})
        text = max(cleared.json()["versions"], key=lambda v: v["version"])["content"]
        assert "data-horizontal" not in text and 'class="wide"' in text
        again = set_props(client, sid, aid, "by_region", {"horizontal": None})
        assert len(again.json()["versions"]) == 3


def test_card_props_refusals(mcp):
    script = Script(("text", "好"))
    with build_app(script, mcp) as client:
        sid, aid = html_artifact(client, script, COMPONENT_PAGE)

        def refused(card, props, code, hint=""):
            got = set_props(client, sid, aid, card, props)
            assert got.status_code == 422, got.text
            assert got.json()["error"]["code"] == code and hint in got.json()["error"]["message"]

        refused("nope", {"y": "orders.gmv"}, "INVALID_PROPS", "nope")
        refused("free", {"y": "orders.gmv"}, "INVALID_PROPS", "不是组件")
        refused("by_region", {"color": "red"}, "INVALID_PROPS", "color")

        refused("by_region", {"y": "orders.profit"}, "INVALID_PROPS", "orders.gmv")
        refused("by_region", {"legend": "middle"}, "INVALID_PROPS", "bottom")
        refused("by_region", {"height": "5000"}, "INVALID_PROPS", "160–1200")
        refused("by_region", {"x": None}, "INVALID_PROPS", "data-x")
        refused("by_region", {"col": "13"}, "INVALID_PROPS", "1–12")
        assert set_props(client, sid, aid, "by_region", {"Y": "x"}).status_code == 422
        for token in ("tok-other", "tok-admin2"):
            assert set_props(client, sid, aid, "by_region", {"col": "4"}, token).status_code == 404
        run_db(lambda s: store.try_acquire_busy(s, sid))
        busy = set_props(client, sid, aid, "by_region", {"col": "4"})
        assert busy.status_code == 409 and busy.json()["error"]["code"] == "SESSION_BUSY"
        run_db(lambda s: store.release_busy(s, sid))
        assert len(versions(sid)) == 1


def test_card_props_do_not_blame_the_user_for_problems_already_on_the_page(mcp):

    broken = COMPONENT_PAGE.replace(
        '<section data-card="free">',
        '<section data-sz="kpi@1" data-card="bad" data-query="q9" data-value="a.b"></section>'
        '<section data-card="free">',
    )
    script = Script(("text", "好"))
    with build_app(script, mcp) as client:
        sid, aid = html_artifact(client, script, COMPONENT_PAGE)
        run_db(lambda s: store.add_artifact_version(s, uuid.UUID(aid), broken, source="import"))
        got = set_props(client, sid, aid, "by_region", {"horizontal": "true"})
        assert got.status_code == 200, got.text


def test_assistant_versions_record_the_message_and_the_summary(mcp):
    script = Script(("text", "好"))
    with build_app(script, mcp) as client:
        sid, aid = html_artifact(client, script, "<html><body>x</body></html>", summary="先搭骨架")
        script.steps[:] = [
            (
                "tool",
                "edit_artifact",
                {"artifact_id": aid, "old_str": "x", "new_str": "y", "summary": "加一张趋势图"},
            ),
            ("text", "改了"),
        ]
        script.calls = 0
        post(client, payload(sid, "加一张趋势图"))
        detail = client.get(
            f"/api/v1/assistant/sessions/{sid}/artifacts/{aid}",
            headers={"Authorization": "Bearer tok-ok"},
        ).json()
    messages, _, _ = stored(sid)
    users = [str(m.id) for m in messages if m.role == "user"]
    first, second = sorted(detail["versions"], key=lambda v: v["version"])
    assert (first["source"], first["note"], first["message_id"]) == (
        "assistant",
        "先搭骨架",
        users[0],
    )
    assert (second["source"], second["note"], second["message_id"]) == (
        "assistant",
        "加一张趋势图",
        users[1],
    )
    assert first["marked"] is False


ARTIFACT = "/api/v1/assistant/sessions/{sid}/artifacts/{aid}"


def rollback(client, sid, aid, version: int, token: str = "tok-ok"):
    return client.post(
        ARTIFACT.format(sid=sid, aid=aid) + "/rollback",
        json={"version": version},
        headers={"Authorization": f"Bearer {token}"},
    )


def mark(client, sid, aid, version: int, marked: bool, token: str = "tok-ok"):
    return client.put(
        ARTIFACT.format(sid=sid, aid=aid) + f"/versions/{version}/mark",
        json={"marked": marked},
        headers={"Authorization": f"Bearer {token}"},
    )


def edit(client, script: Script, sid, aid, old: str, new: str, ask: str, summary: str = ""):
    script.steps[:] = [
        (
            "tool",
            "edit_artifact",
            {"artifact_id": aid, "old_str": old, "new_str": new, "summary": summary},
        ),
        ("text", "改了"),
    ]
    script.calls = 0
    post(client, payload(sid, ask))


def test_rollback_saves_the_old_content_as_a_new_version_and_is_idempotent(mcp):
    script = Script(("text", "好"))
    with build_app(script, mcp) as client:
        sid, aid = html_artifact(client, script, "<html><body>x</body></html>")
        edit(client, script, sid, aid, "x", "y", "改成 y")
        got = rollback(client, sid, aid, 1)
        assert got.status_code == 200
        detail = got.json()
        assert [v["version"] for v in detail["versions"]] == [1, 2, 3]
        last = detail["versions"][-1]
        assert (last["source"], last["note"], last["message_id"]) == (
            "rollback",
            "回滚到第 1 版",
            None,
        )
        assert last["content"] == "<html><body>x</body></html>"
        assert detail["latest_version"] == 3 and detail["title"] == "页"

        again = rollback(client, sid, aid, 1)
        assert again.status_code == 200 and again.json()["latest_version"] == 3
        assert len(again.json()["versions"]) == 3

        assert len(rollback(client, sid, aid, 3).json()["versions"]) == 3
    assert [c for _, c in versions(sid)] == [
        "<html><body>x</body></html>",
        "<html><body>y</body></html>",
        "<html><body>x</body></html>",
    ]


def test_any_kind_can_be_rolled_back(mcp):
    script = Script(("text", "好"))
    with build_app(script, mcp) as client:
        script.steps[:] = [write(report("第一版")), ("text", "好")]
        script.calls = 0
        sid = new_session()
        post(client, payload(sid, "写报告"))
        aid = tool_parts(sid, "write_artifact")[-1]["output"]["artifact_id"]
        script.steps[:] = [write(report("第二版"), artifact_id=aid), ("text", "好")]
        script.calls = 0
        post(client, payload(sid, "改报告"))
        got = rollback(client, sid, aid, 1)
        assert got.status_code == 200
        assert got.json()["versions"][-1]["content"] == report("第一版")


def test_rollback_refusals(mcp):
    script = Script(("text", "好"))
    with build_app(script, mcp) as client:
        sid, aid = html_artifact(client, script, "<html><body>x</body></html>")
        edit(client, script, sid, aid, "x", "y", "改")
        assert rollback(client, sid, aid, 9).status_code == 404
        assert (
            client.post(
                ARTIFACT.format(sid=sid, aid=aid) + "/rollback",
                json={"version": 0},
                headers={"Authorization": "Bearer tok-ok"},
            ).status_code
            == 422
        )
        for token in ("tok-other", "tok-admin2"):
            assert rollback(client, sid, aid, 1, token).status_code == 404

        run_db(lambda s: store.try_acquire_busy(s, sid))
        busy = rollback(client, sid, aid, 1)
        assert busy.status_code == 409 and busy.json()["error"]["code"] == "SESSION_BUSY"
        run_db(lambda s: store.release_busy(s, sid))

        assert len(versions(sid)) == 2
        assert rollback(client, sid, aid, 1).status_code == 200
        assert len(versions(sid)) == 3


def test_marking_a_version_changes_only_that_flag(mcp):
    script = Script(("text", "好"))
    with build_app(script, mcp) as client:
        sid, aid = html_artifact(client, script, "<html><body>x</body></html>")
        edit(client, script, sid, aid, "x", "y", "改")

        run_db(lambda s: store.try_acquire_busy(s, sid))
        on = mark(client, sid, aid, 1, True)
        run_db(lambda s: store.release_busy(s, sid))
        assert on.status_code == 200
        flags = {v["version"]: v["marked"] for v in on.json()["versions"]}
        assert flags == {1: True, 2: False}
        assert [v["content"] for v in on.json()["versions"]] == [
            "<html><body>x</body></html>",
            "<html><body>y</body></html>",
        ]
        off = mark(client, sid, aid, 1, False)
        assert [v["marked"] for v in off.json()["versions"]] == [False, False]
        assert mark(client, sid, aid, 7, True).status_code == 404
        for token in ("tok-other", "tok-admin2"):
            assert mark(client, sid, aid, 1, True, token).status_code == 404
    assert len(versions(sid)) == 2


def test_each_version_carries_the_sentence_that_caused_it(mcp):
    script = Script(("text", "好"))
    with build_app(script, mcp) as client:
        sid, aid = html_artifact(client, script, "<html><body>x</body></html>")
        edit(client, script, sid, aid, "x", "y", "把 x 改成 y\n再加一行")
        switch(client, sid, aid, "dark-board")
        rollback(client, sid, aid, 1)

        edit(client, script, sid, aid, "x", "z", "很长" * 150)
        detail = client.get(
            ARTIFACT.format(sid=sid, aid=aid), headers={"Authorization": "Bearer tok-ok"}
        ).json()
    by_version = {v["version"]: v for v in detail["versions"]}
    assert by_version[1]["request"] == "写个页面"
    assert by_version[2]["request"] == "把 x 改成 y 再加一行"

    assert by_version[3]["source"] == "style" and by_version[3]["request"] is None
    assert by_version[4]["source"] == "rollback" and by_version[4]["request"] is None
    assert len(by_version[5]["request"]) == 200 and by_version[5]["request"].startswith("很长很长")


def test_a_receipt_or_carried_summary_is_not_a_request(mcp):
    script = Script(("text", "好"))
    with build_app(script, mcp) as client:
        sid, aid = html_artifact(client, script, "<html><body>x</body></html>")
        edit(client, script, sid, aid, "x", "AAA", '[[edit-receipt]]{"items":[]}')
        edit(client, script, sid, aid, "AAA", "BBB", "[[carried-summary]]{}\n摘要正文")
        detail = client.get(
            ARTIFACT.format(sid=sid, aid=aid), headers={"Authorization": "Bearer tok-ok"}
        ).json()
    assert [v["request"] for v in detail["versions"]] == ["写个页面", None, None]


def test_version_requests_are_read_in_one_query_not_one_per_version(mcp):

    from sqlalchemy import event

    script = Script(("text", "好"))
    with build_app(script, mcp) as client:
        sid, aid = html_artifact(client, script, "<html><body>0</body></html>")
        for n in range(3):
            edit(client, script, sid, aid, str(n), str(n + 1), f"第 {n + 1} 次")
        statements: list[str] = []
        engine = client.app.state.db.engine.sync_engine

        def record(conn, cursor, statement, *rest):
            statements.append(statement)

        event.listen(engine, "before_cursor_execute", record)
        try:
            got = client.get(
                ARTIFACT.format(sid=sid, aid=aid), headers={"Authorization": "Bearer tok-ok"}
            )
        finally:
            event.remove(engine, "before_cursor_execute", record)
    assert got.status_code == 200 and len(got.json()["versions"]) == 4
    assert (
        sum('FROM assistant."message"' in s or "FROM assistant.message" in s for s in statements)
        == 1
    )


IMPORT = "/api/v1/assistant/sessions/{sid}/artifacts/import"
PAGE = '<html data-style="light"><body><section data-card="trend">趋势</section></body></html>'
ORIGIN = {"space_id": "sp1", "kind": "dataapp", "code": "ops_board", "name": "经营看板"}


def take_copy(client, sid, token: str = "tok-ok", **override):
    body = {"title": "经营看板", "html": PAGE, "origin": ORIGIN, **override}
    return client.post(
        IMPORT.format(sid=sid), json=body, headers={"Authorization": f"Bearer {token}"}
    )


def test_import_creates_a_copy_with_origin(mcp):
    with build_app(Script(("text", "好")), mcp) as client:
        sid = new_session(space_id="sp1")
        made = take_copy(client, sid)
        assert made.status_code == 200, made.text
        body = made.json()
        assert body["kind"] == "html" and body["title"] == "经营看板"
        assert body["origin"] == ORIGIN
        (only,) = body["versions"]
        assert only["content"] == PAGE
        assert only["source"] == "import" and only["note"] == "取自数据应用《经营看板》"

        listed = client.get(
            f"/api/v1/assistant/sessions/{sid}/artifacts",
            headers={"Authorization": "Bearer tok-ok"},
        ).json()
        assert [a["origin"] for a in listed] == [ORIGIN]


def test_import_twice_returns_the_same_copy(mcp):

    with build_app(Script(("text", "好")), mcp) as client:
        sid = new_session(space_id="sp1")
        first = take_copy(client, sid).json()
        again = take_copy(client, sid, html="<html><body>线上后来变了</body></html>")
        assert again.status_code == 200
        assert again.json()["id"] == first["id"] and again.json()["latest_version"] == 1
        assert again.json()["versions"][0]["content"] == PAGE
        assert len(versions(sid)) == 1


def test_import_refusals(mcp):
    with build_app(Script(("text", "好")), mcp) as client:
        sid = new_session(space_id="sp1")

        other = take_copy(client, sid, origin={**ORIGIN, "space_id": "sp2"})
        assert other.status_code == 422 and other.json()["error"]["code"] == "SPACE_MISMATCH"
        assert take_copy(client, sid, html="x" * 100_001).status_code == 422
        assert take_copy(client, sid, html="").status_code == 422
        assert take_copy(client, sid, origin={**ORIGIN, "kind": "dashboard"}).status_code == 422
        for token in ("tok-other", "tok-admin2"):
            assert take_copy(client, sid, token).status_code == 404
        run_db(lambda s: store.try_acquire_busy(s, sid))
        busy = take_copy(client, sid)
        assert busy.status_code == 409 and busy.json()["error"]["code"] == "SESSION_BUSY"
        run_db(lambda s: store.release_busy(s, sid))
        assert versions(sid) == []


def test_import_keeps_addresses_the_page_cannot_load(mcp):

    old = '<html><head><script src="https://cdn.bootcdn.net/x.js"></script></head><body>老页面</body></html>'
    with build_app(Script(("text", "好")), mcp) as client:
        sid = new_session(space_id="sp1")
        made = take_copy(client, sid, html=old)
        assert made.status_code == 200 and made.json()["versions"][0]["content"] == old


def put_content(client, sid, aid, content, base, edit_id="edit-aaaa-0001", token="tok-ok", **extra):
    return client.put(
        ARTIFACT.format(sid=sid, aid=aid) + "/content",
        json={"content": content, "base_version": base, "edit_id": edit_id, **extra},
        headers={"Authorization": f"Bearer {token}"},
    )


def latest_of(response) -> dict:
    return max(response.json()["versions"], key=lambda v: v["version"])


def test_one_edit_session_makes_one_version_and_later_saves_rewrite_it(mcp):
    script = Script(("text", "好"))
    with build_app(script, mcp) as client:
        sid, aid = html_artifact(client, script, COMPONENT_PAGE)
        first = COMPONENT_PAGE.replace(
            'data-card-title="各区域"', 'data-card-title="各区域" data-height="320"'
        )
        got = put_content(client, sid, aid, first, 1, note="「各区域」图表高度")
        assert got.status_code == 200, got.text
        last = latest_of(got)
        assert (last["version"], last["source"], last["content"]) == (2, "edit", first)
        assert last["note"] == "「各区域」图表高度" and last["message_id"] is None

        second = first.replace('data-height="320"', 'data-height="360"')
        again = put_content(client, sid, aid, second, 2)
        assert len(again.json()["versions"]) == 2
        assert latest_of(again)["content"] == second
        assert latest_of(again)["note"] == "在编辑模式里修改"

        assert (
            len(
                put_content(client, sid, aid, second, 2, edit_id="edit-bbbb-0002").json()[
                    "versions"
                ]
            )
            == 2
        )
        third = second.replace('data-height="360"', 'data-height="400"')
        assert (
            latest_of(put_content(client, sid, aid, third, 2, edit_id="edit-bbbb-0002"))["version"]
            == 3
        )
        assert [v for v, _ in versions(sid)] == [1, 2, 3]


def test_edit_saves_are_refused_when_someone_else_wrote_first_or_the_page_got_worse(mcp):
    script = Script(("text", "好"))
    with build_app(script, mcp) as client:
        sid, aid = html_artifact(client, script, COMPONENT_PAGE)

        def refused(content, base, code, hint="", status=422, **extra):
            got = put_content(client, sid, aid, content, base, **extra)
            assert got.status_code == status, got.text
            assert got.json()["error"]["code"] == code and hint in got.json()["error"]["message"]

        refused(
            COMPONENT_PAGE.replace("<section class", '<section data-sz-src="n3" class'),
            1,
            "INVALID_CONTENT",
            "data-sz-src",
        )

        refused(
            COMPONENT_PAGE.replace('data-query="q"', 'data-query="q" data-height="5000"'),
            1,
            "INVALID_CONTENT",
            "160–1200",
        )
        refused(
            COMPONENT_PAGE.replace(
                "</head>", '<script src="https://evil.example.com/x.js"></script></head>'
            ),
            1,
            "INVALID_CONTENT",
            "evil.example.com",
        )

        edit(client, script, sid, aid, "手写的", "手写的内容", "改一下")
        refused(COMPONENT_PAGE, 1, "EDIT_CONFLICT", status=409)
        for token in ("tok-other", "tok-admin2"):
            assert put_content(client, sid, aid, COMPONENT_PAGE, 2, token=token).status_code == 404
        run_db(lambda s: store.try_acquire_busy(s, sid))
        busy = put_content(client, sid, aid, COMPONENT_PAGE, 2)
        assert busy.status_code == 409 and busy.json()["error"]["code"] == "SESSION_BUSY"
        run_db(lambda s: store.release_busy(s, sid))
        assert put_content(client, sid, aid, COMPONENT_PAGE, 2, edit_id="短").status_code == 422

        script.steps[:] = [write(report("正文")), ("text", "好")]
        script.calls = 0
        post(client, payload(sid, "写报告"))
        report_id = tool_parts(sid, "write_artifact")[-1]["output"]["artifact_id"]
        assert put_content(client, sid, report_id, "# 改", 1).status_code == 422
        assert len(versions(sid)) == 3


def test_an_edit_is_only_blamed_for_problems_it_introduced(mcp):

    broken = COMPONENT_PAGE.replace(
        '<section data-card="free">',
        '<section data-sz="kpi@1" data-card="bad" data-query="q9" data-value="a.b"></section>'
        '<section data-card="free">',
    )
    script = Script(("text", "好"))
    with build_app(script, mcp) as client:
        sid, aid = html_artifact(client, script, COMPONENT_PAGE)
        run_db(lambda s: store.add_artifact_version(s, uuid.UUID(aid), broken, source="import"))
        tweaked = broken.replace("手写的", "手写的说明")
        assert put_content(client, sid, aid, tweaked, 2).status_code == 200

        worse = tweaked.replace('data-query="q"', 'data-query="q" data-height="5000"')
        assert put_content(client, sid, aid, worse, 3).status_code == 422
        assert (
            put_content(client, sid, aid, tweaked.replace("说明", "说明二"), 3).status_code == 200
        )


FROM_ATTACHMENT = "/api/v1/assistant/sessions/{sid}/artifacts/from-attachment"


def upload_html(client, sid, name="第三方.html", data=b"<html><body><h1>hi</h1></body></html>"):
    made = client.post(
        f"/api/v1/assistant/sessions/{sid}/attachments",
        files={"file": (name, data, "text/html" if name.endswith("html") else "image/png")},
        data={"kind": "document", "source": "upload", "text": data.decode("latin-1")},
        headers={"Authorization": "Bearer tok-ok"},
    )
    assert made.status_code == 200, made.text
    return made.json()["id"]


def save_as(client, sid, attachment_id, token="tok-ok", **override):
    body = {"attachment_id": attachment_id, "title": "第三方", "html": PAGE, **override}
    return client.post(
        FROM_ATTACHMENT.format(sid=sid), json=body, headers={"Authorization": f"Bearer {token}"}
    )


def test_save_attachment_as_page_keeps_the_edited_copy(mcp):
    with build_app(Script(("text", "好")), mcp) as client:
        sid = new_session()
        att = upload_html(client, sid)
        made = save_as(
            client, sid, att, html='<html><body><h1 style="color: #ff0000">hi</h1></body></html>'
        )
        assert made.status_code == 200, made.text
        body = made.json()
        assert body["kind"] == "html" and body["origin"] is None
        (only,) = body["versions"]

        assert only["content"] == '<html><body><h1 style="color: #ff0000">hi</h1></body></html>'
        assert only["source"] == "import" and only["note"] == "另存自附件《第三方.html》"


def test_save_attachment_as_page_refusals(mcp):
    with build_app(Script(("text", "好")), mcp) as client:
        sid = new_session()
        att = upload_html(client, sid)
        png = upload_html(client, sid, name="图.png", data=b"\x89PNG")
        assert save_as(client, sid, png).status_code == 422
        assert save_as(client, sid, str(uuid.uuid4())).status_code == 404
        assert save_as(client, sid, att, html="x" * 100_001).status_code == 422
        for token in ("tok-other", "tok-admin2"):
            assert save_as(client, sid, att, token).status_code == 404

        other = new_session()
        assert save_as(client, other, att).status_code == 404
        run_db(lambda s: store.try_acquire_busy(s, sid))
        busy = save_as(client, sid, att)
        assert busy.status_code == 409 and busy.json()["error"]["code"] == "SESSION_BUSY"
        run_db(lambda s: store.release_busy(s, sid))
        assert versions(sid) == []


def test_edit_miss_after_user_edit_shows_the_current_text(mcp):
    page = '<html><body><h1 class="sz-title">经营看板</h1><p>说明</p></body></html>'
    script = Script(("text", "好"))
    with build_app(script, mcp) as client:
        sid, aid = html_artifact(client, script, page)
        edited = page.replace('class="sz-title">', 'class="sz-title" style="font-size: 26px">')
        assert put_content(client, sid, aid, edited, 1).status_code == 200
        script.steps[:] = [
            (
                "tool",
                "edit_artifact",
                {
                    "artifact_id": aid,
                    "old_str": '<h1 class="sz-title">经营看板</h1>',
                    "new_str": '<h1 class="sz-title">看板</h1>',
                },
            ),
            ("text", "放弃"),
        ]
        script.calls = 0
        post(client, payload(sid, "标题改短"))
    hints = [text for text in retries(script) if "找不到" in text]
    assert hints, retries(script)
    assert 'style="font-size: 26px">经营看板</h1>' in hints[0]
    assert [v for v, _ in versions(sid)] == [1, 2]


def test_edit_with_several_matches_lists_where_they_are(mcp):
    sid = new_session()
    script = Script(
        ("tool", "write_artifact", {"kind": "svg", "title": "图", "content": "<svg>左aa右</svg>"}),
        ("text", "好"),
    )
    with build_app(script, mcp) as client:
        post(client, payload(sid, "写"))
        artifact_id = tool_parts(sid, "write_artifact")[0]["output"]["artifact_id"]
        script.steps[:] = [
            ("tool", "edit_artifact", {"artifact_id": artifact_id, "old_str": "a", "new_str": "b"}),
            ("text", "放弃"),
        ]
        script.calls = 0
        post(client, payload(sid, "改"))
    many = [text for text in retries(script) if "多处" in text]
    assert many and "1. <<<" in many[0] and "左" in many[0]


def test_edit_on_a_copy_is_not_blocked_by_problems_the_page_already_had(mcp):

    orphan = COMPONENT_PAGE.replace(
        "<body>",
        '<body><section data-sz="filter@1" data-card="f_region" data-param="region" '
        'data-options="华东,华南"></section>',
    )
    script = Script(("text", "好"))
    with build_app(script, mcp) as client:
        sid = new_session(space_id="sp1")
        made = take_copy(client, sid, html=orphan)
        assert made.status_code == 200, made.text
        aid = made.json()["id"]
        script.steps[:] = [
            (
                "tool",
                "edit_artifact",
                {
                    "artifact_id": aid,
                    "old_str": 'data-card-title="各区域"',
                    "new_str": 'data-card-title="区域对比"',
                },
            ),
            ("text", "改好了"),
        ]
        script.calls = 0
        post(client, payload(sid, "标题改一下"))
    assert [v for v, _ in versions(sid)] == [1, 2]
    assert 'data-card-title="区域对比"' in versions(sid)[1][1]
    (part,) = tool_parts(sid, "edit_artifact")
    assert any("原来就有" in n and "region" in n for n in part["output"]["notes"])

    script2 = Script(("text", "好"))
    with build_app(script2, mcp) as client:
        script2.steps[:] = [
            (
                "tool",
                "edit_artifact",
                {
                    "artifact_id": aid,
                    "old_str": 'data-y="orders.gmv"',
                    "new_str": 'data-y="orders.nope"',
                },
            ),
            ("text", "放弃"),
        ]
        post(client, payload(sid, "换个度量"))
    assert any("orders.nope" in text for text in retries(script2))
    assert [v for v, _ in versions(sid)] == [1, 2]


def test_one_assistant_turn_writes_one_version_and_keeps_the_steps(mcp):

    script = Script(("text", "好"))
    with build_app(script, mcp) as client:
        sid, aid = html_artifact(client, script, "<html><body>甲</body></html>", summary="搭骨架")
        script.steps[:] = [
            (
                "tool",
                "edit_artifact",
                {"artifact_id": aid, "old_str": "甲", "new_str": "乙", "summary": "改成乙"},
            ),
            (
                "tool",
                "edit_artifact",
                {"artifact_id": aid, "old_str": "乙", "new_str": "丙", "summary": "改成丙"},
            ),
            (
                "tool",
                "write_artifact",
                {
                    "kind": "html",
                    "title": "新标题",
                    "artifact_id": aid,
                    "content": "<html><body>丁</body></html>",
                    "summary": "整份重写",
                },
            ),
            ("text", "改了"),
        ]
        script.calls = 0
        post(client, payload(sid, "改三次"))
        outs = [p["output"] for p in tool_parts(sid, "edit_artifact")]
        outs += [tool_parts(sid, "write_artifact")[-1]["output"]]

        assert [(o["version"], o["step"]) for o in outs] == [(2, 1), (2, 2), (2, 3)]
        detail = client.get(
            ARTIFACT.format(sid=sid, aid=aid), headers={"Authorization": "Bearer tok-ok"}
        ).json()
        assert detail["title"] == "新标题" and detail["latest_version"] == 2
        first, second = detail["versions"]
        assert first["content"] == "<html><body>甲</body></html>" and first["note"] == "搭骨架"
        assert second["content"] == "<html><body>丁</body></html>"
        assert second["note"] == "本轮写了 3 次：改成乙；改成丙；整份重写"
        assert second["request"] == "改三次" and second["source"] == "assistant"

        edit(client, script, sid, aid, "丁", "戊", "再改")
        assert [v for v, _ in versions(sid)] == [1, 2, 3]


def test_a_named_version_is_pinned_and_never_rewritten(mcp):

    script = Script(("text", "好"))
    with build_app(script, mcp) as client:
        sid, aid = html_artifact(client, script, '<html data-style="light"><body>x</body></html>')
        url = ARTIFACT.format(sid=sid, aid=aid) + "/versions/1/mark"
        auth = {"Authorization": "Bearer tok-ok"}
        assert (
            client.put(url, json={"marked": False, "name": "终版"}, headers=auth).status_code == 422
        )
        got = client.put(
            url, json={"marked": True, "name": " 给老板的版本 ", "remark": "周会用"}, headers=auth
        )
        assert got.status_code == 200
        v1 = got.json()["versions"][0]
        assert (v1["marked"], v1["name"], v1["remark"]) == (True, "给老板的版本", "周会用")

        switch(client, sid, aid, "dark-board")
        got = switch(client, sid, aid, "business-blue").json()["versions"]
        assert [v["version"] for v in got] == [1, 2]
        assert got[0]["content"] == '<html data-style="light"><body>x</body></html>'

        client.put(
            ARTIFACT.format(sid=sid, aid=aid) + "/versions/2/mark",
            json={"marked": True, "name": "暗色"},
            headers=auth,
        )
        got = switch(client, sid, aid, "dark-board").json()["versions"]
        assert [v["version"] for v in got] == [1, 2, 3]
        assert got[1]["content"] == '<html data-style="business-blue"><body>x</body></html>'

        assert mark(client, sid, aid, 1, True).json()["versions"][0]["name"] == "给老板的版本"
        cleared = mark(client, sid, aid, 1, False).json()["versions"][0]
        assert (cleared["marked"], cleared["name"], cleared["remark"]) == (False, None, "")


def test_an_edit_session_does_not_rewrite_a_version_saved_by_name(mcp):

    script = Script(("text", "好"))
    with build_app(script, mcp) as client:
        sid, aid = html_artifact(client, script, COMPONENT_PAGE)
        first = COMPONENT_PAGE.replace('data-card-title="各区域"', 'data-card-title="甲"')
        put_content(client, sid, aid, first, 1)
        client.put(
            ARTIFACT.format(sid=sid, aid=aid) + "/versions/2/mark",
            json={"marked": True, "name": "甲"},
            headers={"Authorization": "Bearer tok-ok"},
        )
        second = first.replace('data-card-title="甲"', 'data-card-title="乙"')
        got = put_content(client, sid, aid, second, 2)
        assert got.status_code == 200, got.text
        assert [v["version"] for v in got.json()["versions"]] == [1, 2, 3]
        assert got.json()["versions"][1]["content"] == first


def test_parallel_edits_in_one_reply_all_land_in_one_version(mcp):

    script = Script(("text", "好"))
    with build_app(script, mcp) as client:
        sid, aid = html_artifact(client, script, "<html><body>甲 乙 丙</body></html>")
        script.steps[:] = [
            (
                "tools",
                [
                    ("edit_artifact", {"artifact_id": aid, "old_str": old, "new_str": new})
                    for old, new in (("甲", "一"), ("乙", "二"), ("丙", "三"))
                ],
            ),
            ("text", "三处都改了"),
        ]
        script.calls = 0
        post(client, payload(sid, "按批注改"))
        assert all(p["state"] == "output-available" for p in tool_parts(sid, "edit_artifact"))
    assert versions(sid) == [
        (1, "<html><body>甲 乙 丙</body></html>"),
        (2, "<html><body>一 二 三</body></html>"),
    ]


PAT = "pat_" + "Q2w3E4r5T6y7U8i9O0p1A2s3D4f5G6h7J8k9L0z1X2c3"
LEAKY = f"<html><body>\n<h1>看板</h1>\n<script>var t = '{PAT}';</script>\n</body></html>"


def test_assistant_writes_with_a_secret_are_sent_back_without_echoing_it(mcp):
    script = Script(("text", "好"))
    with build_app(script, mcp) as client:
        sid = new_session()
        script.steps[:] = [
            ("tool", "write_artifact", {"kind": "html", "title": "页", "content": LEAKY}),
            ("text", "放弃"),
        ]
        post(client, payload(sid, "写个页面"))
        assert versions(sid) == []
        text = "\n".join(retries(script))
        assert "第 3 行（平台访问令牌）" in text and "shuzi.query" in text
        assert PAT not in text

        script.steps[:] = [write("# 报告\n\npassword: hunter2xyz123"), ("text", "放弃")]
        script.calls = 0
        post(client, payload(sid, "写报告"))
        assert versions(sid) == []
        assert any("密码或密钥字面量" in t for t in retries(script))

        sid2, aid = html_artifact(client, script, "<html><body>x</body></html>")
        edit(client, script, sid2, aid, "x", f"x <script>var t='{PAT}'</script>", "加令牌")
        assert [v for v, _ in versions(sid2)] == [1]
        assert any("平台访问令牌" in t for t in retries(script))


def test_a_copy_that_already_had_a_secret_is_kept_warned_and_still_editable(mcp):

    script = Script(("text", "好"))
    with build_app(script, mcp) as client:
        sid = new_session(space_id="sp1")
        made = take_copy(client, sid, html=LEAKY)
        assert made.status_code == 200, made.text
        body = made.json()
        assert body["versions"][0]["content"] == LEAKY
        assert (
            "第 3 行（平台访问令牌）" in body["secret_warning"]
            and PAT not in body["secret_warning"]
        )
        aid = body["id"]
        edit(client, script, sid, aid, "<h1>看板</h1>", "<h1>经营看板</h1>", "改标题")
        assert [v for v, _ in versions(sid)] == [1, 2]
        (part,) = tool_parts(sid, "edit_artifact")
        assert any("原来就疑似带着密钥" in n for n in part["output"]["notes"])
        edit(
            client,
            script,
            sid,
            aid,
            "<h1>经营看板</h1>",
            "<h1>经营看板</h1>\npassword: hunter2xyz123",
            "加",
        )
        assert [v for v, _ in versions(sid)] == [1, 2]

        clean = take_copy(client, new_session(space_id="sp1"))
        assert clean.json()["secret_warning"] is None


def test_user_saves_only_refuse_secrets_they_introduce(mcp):

    script = Script(("text", "好"))
    with build_app(script, mcp) as client:
        sid = new_session(space_id="sp1")
        aid = take_copy(client, sid, html=LEAKY).json()["id"]
        kept = put_content(client, sid, aid, LEAKY.replace("看板", "经营看板"), 1)
        assert kept.status_code == 200, kept.text
        added = put_content(
            client, sid, aid, LEAKY + "\npassword: hunter2xyz123", 2, edit_id="edit-aaaa-0002"
        )
        assert added.status_code == 422 and added.json()["error"]["code"] == "INVALID_CONTENT"
        assert "密码或密钥字面量" in added.text and "hunter2xyz123" not in added.text
        assert switch(client, sid, aid, "dark-board").status_code == 200

        latest = max(v for v, _ in versions(sid))
        cleaned = put_content(
            client, sid, aid, "<html><body>干净</body></html>", latest, edit_id="edit-aaaa-0003"
        )
        assert cleaned.status_code == 200 and cleaned.json()["secret_warning"] is None
        back = rollback(client, sid, aid, 1)
        assert back.status_code == 422 and PAT not in back.text
        assert max(v for v, _ in versions(sid)) == latest + 1
