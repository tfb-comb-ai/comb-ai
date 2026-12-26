from __future__ import annotations

import pytest

from tests.support.compare import COMPARE_ARGS, COMPARE_RESULT
from tests.support.scripted_model import Script
from tests.support.servers import serve
from tests.support.stub_mcp import make_app
from tests.test_chat import AMOUNT, RESULT, build_app, payload, post, stored
from tests.test_chat import new_session as _new_session
from tests.test_make_chart import QUERY, chart_step, retries
from tests.test_propose_edit import parts


def new_session(*args, **kwargs):

    return _new_session(*args, space_id="space-1", **kwargs)


pytestmark = pytest.mark.integration

COLUMN = {"type": "column", "x": "v.region", "y": [{"member": "v.amount"}]}
PAGE = (
    "<html><body><div id=a></div><script>"
    "shuzi.query({model_id:'valuation',view:'v',query:{measures:['v.amount']}})"
    ".then(r => { a.textContent = r.data.length + ' 行'; });</script></body></html>"
)


def ok(result: dict) -> dict:
    return {"content": [], "structuredContent": result}


@pytest.fixture
def mcp(clean_database):
    with serve(
        make_app([], call_results={"cube_query": ok(RESULT), "cube_compare": ok(COMPARE_RESULT)})
    ) as url:
        yield url


def write_page(content: str = PAGE, kind: str = "html") -> tuple:
    return ("tool", "write_artifact", {"kind": kind, "title": "页", "content": content})


def outputs(sid, tool: str) -> list[dict]:
    messages, _, _ = stored(sid)
    return [
        p["output"]
        for m in messages
        for p in m.parts
        if p["type"] == f"tool-{tool}" and p.get("state") == "output-available"
    ]


def first_output(sid, tool: str) -> dict:
    return outputs(sid, tool)[0]


def propose(*edits: dict) -> tuple:
    return ("tool", "propose_edit", {"summary": "存进平台", "edits": list(edits)})


def chart_item(chart_id: str, **over) -> dict:
    return {"kind": "chart", "code": "区域收入", "chart_id": chart_id} | over


def page_item(artifact_id: str, **over) -> dict:
    return {"kind": "dataapp", "code": "收入页", "artifact_id": artifact_id} | over


def proposed(sid) -> list[dict]:
    return [p for p in parts(sid) if p["state"] == "output-available"]


def prepare(client, sid, script: Script, *, page: tuple | None = None) -> tuple[str, str]:

    script.steps[:] = [
        QUERY,
        chart_step(COLUMN, query_id="call_1"),
        page or write_page(),
        ("text", "好"),
    ]
    script.calls = 0
    post(client, payload(sid, "查数、画图、写页面"))
    chart_id = first_output(sid, "make_chart")["chart_id"]
    artifact_id = first_output(sid, "write_artifact")["artifact_id"]
    return chart_id, artifact_id


def next_turn(client, sid, script: Script, *steps: tuple, text: str = "存吧") -> None:
    script.steps[:] = [*steps, ("text", "好")]
    script.calls = 0
    post(client, payload(sid, text))


@pytest.fixture
def session(mcp):
    sid = new_session()
    script = Script(("text", "x"))
    with build_app(script, mcp) as client:
        chart_id, artifact_id = prepare(client, sid, script)
        yield client, sid, script, chart_id, artifact_id


def test_real_references_are_accepted(session):
    client, sid, script, chart_id, artifact_id = session
    next_turn(client, sid, script, propose(chart_item(chart_id), page_item(artifact_id)))
    [part] = proposed(sid)
    assert [e["kind"] for e in part["input"]["edits"]] == ["chart", "dataapp"]
    assert script.calls == 1, retries(script)


def test_a_chart_id_that_is_not_in_this_conversation_is_sent_back(session):
    client, sid, script, _, _ = session
    next_turn(
        client,
        sid,
        script,
        propose(chart_item("chart_ffffffff")),
        propose(chart_item("chart_ffffffff")),
    )
    assert not proposed(sid)
    assert any("chart_id" in text and "chart_ffffffff" in text for text in retries(script)), (
        retries(script)
    )


def test_an_artifact_id_that_is_unknown_or_not_a_page_is_sent_back(mcp):
    sid = new_session()
    script = Script(("text", "x"))
    with build_app(script, mcp) as client:
        prepare(client, sid, script)
        next_turn(
            client, sid, script,
            write_page("# 报告\n\n正文", kind="mermaid"),
        )  # fmt: skip
        mermaid_id = outputs(sid, "write_artifact")[-1]["artifact_id"]
        unknown = "7d1c0a52-0000-4000-8000-0000000000aa"
        next_turn(
            client, sid, script,
            propose(page_item(unknown)),
            propose(page_item(mermaid_id)),
            propose(page_item("不是 uuid")),
        )  # fmt: skip
    assert not proposed(sid)
    texts = " ".join(retries(script))
    assert "artifact_id" in texts and "html" in texts


def test_a_chart_made_from_a_comparison_cannot_be_saved(mcp):

    sid = new_session()
    script = Script(("text", "x"))
    column = {"type": "bar", "x": "v.region", "y": [{"member": "x_c0"}]}
    with build_app(script, mcp) as client:
        script.steps[:] = [
            ("tool", "cube_compare", COMPARE_ARGS),
            chart_step(column, query_id="call_1"),
            ("text", "好"),
        ]
        script.calls = 0
        post(client, payload(sid, "为什么涨了"))
        chart_id = first_output(sid, "make_chart")["chart_id"]
        next_turn(client, sid, script, propose(chart_item(chart_id)), propose(chart_item(chart_id)))
    assert not proposed(sid)
    assert any("对比" in text for text in retries(script)), retries(script)


def test_a_chart_of_a_joined_query_cannot_be_saved(mcp):

    sid = new_session()
    script = Script(("text", "x"))
    joined = {
        **QUERY[2],
        "join": {"table": "tbl_targets", "on": [{"member": "v.region", "column": "region"}]},
    }
    with build_app(script, mcp) as client:
        script.steps[:] = [
            ("tool", "cube_query", joined),
            chart_step(COLUMN, query_id="call_1"),
            ("text", "好"),
        ]
        script.calls = 0
        post(client, payload(sid, "各区域收入，关联目标表"))
        chart_id = first_output(sid, "make_chart")["chart_id"]
        next_turn(client, sid, script, propose(chart_item(chart_id)), propose(chart_item(chart_id)))
    assert not proposed(sid)
    assert any("关联了数据表" in text for text in retries(script)), retries(script)


def test_a_page_with_the_conversations_numbers_written_in_is_sent_back_until_it_fetches_at_runtime(
    mcp,
):

    sid = new_session()
    script = Script(("text", "x"))
    hardcoded = f"<html><body><table><tr><td>华东</td><td>{AMOUNT}</td></tr></table></body></html>"
    with build_app(script, mcp) as client:
        _, bad_id = prepare(client, sid, script, page=write_page(hardcoded))

        script.steps[:] = [
            write_page(hardcoded.replace(AMOUNT, "123,456,789,012,345,678.1")),
            ("text", "好"),
        ]
        script.calls = 0
        post(client, payload(sid, "换个写法"))
        bad_again = outputs(sid, "write_artifact")[-1]["artifact_id"]
        script.steps[:] = [write_page(PAGE), ("text", "好")]
        script.calls = 0
        post(client, payload(sid, "运行时取数的版本"))
        good_id = outputs(sid, "write_artifact")[-1]["artifact_id"]
        next_turn(
            client,
            sid,
            script,
            propose(page_item(bad_id)),
            propose(page_item(bad_again, code="另一页")),
            propose(page_item(good_id)),
        )
    texts = retries(script)
    assert (
        sum("shuzi.query" in t and ("123456789012345678" in t or "123,456" in t) for t in texts)
        >= 2
    ), texts
    [part] = proposed(sid)
    assert part["input"]["edits"][0]["artifact_id"] == good_id


def test_a_dashboard_must_come_after_the_charts_it_shows_in_the_same_proposal(session):
    client, sid, script, chart_id, _ = session
    board = {"kind": "dashboard", "code": "新看板", "tiles": [{"chart": "区域收入"}]}
    next_turn(
        client,
        sid,
        script,
        propose(board, chart_item(chart_id)),
        propose(chart_item(chart_id), board),
    )
    assert any("排在" in text and "区域收入" in text for text in retries(script)), retries(script)
    [part] = proposed(sid)
    assert [e["kind"] for e in part["input"]["edits"]] == ["chart", "dashboard"]


def test_a_dashboard_may_show_charts_that_already_exist(session):
    client, sid, script, _, _ = session
    board = {"kind": "dashboard", "code": "新看板", "tiles": [{"chart": "平台里早就有的图"}]}
    next_turn(client, sid, script, propose(board))
    assert len(proposed(sid)) == 1 and script.calls == 1, retries(script)


def take_copy(client, sid, html: str) -> str:
    made = client.post(
        f"/api/v1/assistant/sessions/{sid}/artifacts/import",
        json={
            "title": "收入页",
            "html": html,
            "origin": {
                "space_id": "space-1",
                "kind": "dataapp",
                "code": "收入页",
                "name": "收入页",
            },
        },
        headers={"Authorization": "Bearer tok-ok"},
    )
    assert made.status_code == 200, made.text
    return made.json()["id"]


def rewrite(artifact_id: str, content: str) -> tuple:
    return (
        "tool",
        "write_artifact",
        {"kind": "html", "title": "页", "content": content, "artifact_id": artifact_id},
    )


def test_a_copy_can_be_published_with_the_numbers_the_live_page_already_had(mcp):

    sid = new_session()
    script = Script(("text", "x"))
    old = f"<html><body><h1>收入</h1><b>{AMOUNT}</b></body></html>"
    with build_app(script, mcp) as client:
        copy_id = take_copy(client, sid, old)
        next_turn(client, sid, script, QUERY, rewrite(copy_id, old.replace("收入", "营收")))
        next_turn(client, sid, script, propose(page_item(copy_id)))
    [part] = proposed(sid)
    assert part["input"]["edits"][0]["artifact_id"] == copy_id
    assert script.calls == 1, retries(script)


def test_a_number_newly_written_into_a_copy_is_still_sent_back(mcp):
    sid = new_session()
    script = Script(("text", "x"))
    with build_app(script, mcp) as client:
        copy_id = take_copy(client, sid, PAGE)
        next_turn(
            client,
            sid,
            script,
            QUERY,
            rewrite(copy_id, PAGE.replace("</body>", f"{AMOUNT}</body>")),
        )
        next_turn(client, sid, script, propose(page_item(copy_id)), propose(page_item(copy_id)))
    assert not proposed(sid)
    assert any(AMOUNT in text for text in retries(script)), retries(script)


def test_the_model_is_told_which_artifact_is_a_copy_of_which_data_app(mcp):

    sid = new_session()
    script = Script(("text", "好"))
    with build_app(script, mcp) as client:
        post(client, payload(sid, "你好"))
        assert "## 副本" not in script.instructions[-1]
        copy_id = take_copy(client, sid, PAGE)
        post(client, payload(sid, "发布吧"))
        told = script.instructions[-1]
        assert "## 副本" in told and copy_id in told and "收入页" in told
        assert "code_get" in told.split("## 副本")[1]

        post(client, payload(sid, "发布吧", plan=True))
        assert "不能替你发布" in script.instructions[-1].split("## 副本")[1]
