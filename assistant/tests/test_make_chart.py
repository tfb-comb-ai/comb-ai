from __future__ import annotations

import pytest
from pydantic_ai.messages import is_retry

from shuzi_assistant import store
from tests.support.compare import COMPARE_ARGS, COMPARE_RESULT, COMPILED
from tests.support.scripted_model import Script
from tests.support.servers import serve
from tests.support.stub_mcp import make_app
from tests.test_chat import (
    ME,
    RESULT,
    build_app,
    events,
    new_session,
    payload,
    post,
    run_db,
    stored,
)

pytestmark = pytest.mark.integration

REQUEST = {
    "model_id": "valuation",
    "view": "v",
    "query": {"dimensions": ["v.region"], "measures": ["v.amount"], "limit": 10},
}
QUERY = ("tool", "cube_query", REQUEST)
COLUMN = {"type": "column", "x": "v.region", "y": [{"member": "v.amount"}]}


def chart_step(chart: dict, **extra) -> tuple:
    return ("tool", "make_chart", {"chart": chart, **extra})


@pytest.fixture
def mcp(clean_database):
    seen: list[dict] = []
    with serve(make_app(seen, call_result={"content": [], "structuredContent": RESULT})) as url:
        yield url, seen


def chart_parts(session_id) -> list[dict]:
    messages, _, _ = stored(session_id)
    return [p for m in messages for p in m.parts if p["type"] == "tool-make_chart"]


def retries(script: Script) -> list[str]:
    return [
        str(p.content)
        for messages in script.received
        for m in messages
        for p in getattr(m, "parts", [])
        if is_retry(p)
    ]


def test_a_valid_chart_is_returned_as_a_reference_and_stored_as_a_tool_part(mcp):
    url, _ = mcp
    sid = new_session()
    script = Script(QUERY, chart_step(COLUMN, query_id="call_1"), ("text", "画好了"))
    with build_app(script, url) as client:
        response = post(client, payload(sid, "画个柱状图"))
    assert response.status_code == 200
    [part] = chart_parts(sid)
    assert part["state"] == "output-available"
    assert part["input"]["chart"]["type"] == "column" and part["input"]["chart"]["x"] == "v.region"
    assert part["output"]["query_id"] == "call_1" and part["output"]["version"] == 1
    assert part["output"]["chart_id"]


def test_changing_the_style_makes_a_new_version_without_querying_again(mcp):
    url, seen = mcp
    sid = new_session()
    first = chart_step(COLUMN, query_id="call_1")
    script = Script(QUERY, first, ("text", "好"), ("text", "已改成蓝色"))
    with build_app(script, url) as client:
        post(client, payload(sid, "画个柱状图"))
        [part] = chart_parts(sid)
        chart_id = part["output"]["chart_id"]
        blue = {**COLUMN, "style": {"palette": ["#1f77b4"]}}
        script.steps[1:] = [chart_step(blue, chart_id=chart_id), ("text", "已改成蓝色")]
        script.calls = 1
        post(client, payload(sid, "改成蓝色"))
    versions = [(p["output"]["chart_id"], p["output"]["version"]) for p in chart_parts(sid)]
    assert versions == [(chart_id, 1), (chart_id, 2)]
    assert [e["method"] for e in seen].count("tools/call") == 1


def test_unknown_field_is_sent_back_to_the_model_and_fixed_on_the_next_try(mcp):
    url, _ = mcp
    sid = new_session()
    bad = {**COLUMN, "x": "v.nope"}
    script = Script(QUERY, chart_step(bad, query_id="call_1"), chart_step(COLUMN), ("text", "好了"))
    with build_app(script, url) as client:
        post(client, payload(sid))
    assert any("v.nope" in text and "v.region" in text for text in retries(script))
    outputs = [p for p in chart_parts(sid) if p["state"] == "output-available"]
    assert len(outputs) == 1 and outputs[0]["output"]["version"] == 1


def test_repeated_failures_end_with_a_readable_message_not_a_500(mcp):

    url, _ = mcp
    sid = new_session()
    bad = chart_step({**COLUMN, "x": "v.nope"})
    script = Script(QUERY, bad, bad, bad, ("text", "不会走到这里"))
    with build_app(script, url) as client:
        response = post(client, payload(sid))
    assert response.status_code == 200
    said = "".join(e.get("delta", "") for e in events(response) if e["type"] == "text-delta")
    assert "make_chart" in said and "重复同一步" in said and "v.nope" in said
    assert "不会走到这里" not in said and "max retries" not in response.text


def test_a_query_from_another_session_cannot_be_charted(mcp):
    url, _ = mcp
    mine, other = new_session(), new_session(ME.__class__("default", "u2", "viewer", "李四", "t"))
    from shuzi_assistant.types import CapturedQuery

    async def seed(s):
        await store.save_query_runs(
            s, other, None, [CapturedQuery("secret_q", REQUEST, ["v.region"], 1, False, "{}")]
        )

    run_db(seed)
    script = Script(chart_step(COLUMN, query_id="secret_q"), ("text", "好"))
    with build_app(script, url) as client:
        post(client, payload(mine))
    assert any("secret_q" in text for text in retries(script))
    assert not [p for p in chart_parts(mine) if p["state"] == "output-available"]


def test_without_query_id_the_latest_query_is_used(mcp):
    url, _ = mcp
    sid = new_session()
    script = Script(QUERY, chart_step(COLUMN), ("text", "好"))
    with build_app(script, url) as client:
        post(client, payload(sid))
    [part] = chart_parts(sid)
    assert part["output"]["query_id"] == "call_1"


def test_no_query_at_all_is_a_clear_retry(mcp):
    url, _ = mcp
    sid = new_session()
    script = Script(chart_step(COLUMN), ("text", "先查数"))
    with build_app(script, url) as client:
        post(client, payload(sid))
    assert any("还没有查询" in text for text in retries(script))


def test_a_chart_after_a_reused_call_id_cites_its_own_query_not_the_earlier_one(mcp):

    url, _ = mcp
    sid = new_session()
    first = {**REQUEST, "model_id": "first"}
    second = {**REQUEST, "model_id": "second"}
    script = Script(
        ("tool", "cube_query", first, "call_1"),
        ("text", "第一轮"),
        ("tool", "cube_query", second, "call_1"),
        chart_step(COLUMN),
        ("text", "第二轮"),
    )
    with build_app(script, url) as client:
        post(client, payload(sid, "第一问"))
        post(client, payload(sid, "第二问"))
    messages, _, runs = stored(sid)
    by_id = {r.query_id: r for r in runs}
    [part] = chart_parts(sid)
    cited = part["output"]["query_id"]
    assert by_id[cited].request["model_id"] == "second"
    ids = [p["toolCallId"] for m in messages for p in m.parts if p["type"] == "tool-cube_query"]
    assert ids[0] == "call_1" and ids[1] == cited and cited != "call_1"


@pytest.fixture
def compare_mcp(clean_database):
    with serve(
        make_app([], call_result={"content": [], "structuredContent": COMPARE_RESULT})
    ) as url:
        yield url


def test_a_chart_can_plot_the_computed_columns_of_a_compare_and_the_part_keeps_its_request(
    compare_mcp,
):

    sid = new_session()
    column = {"type": "bar", "x": "v.region", "y": [{"member": "x_c0"}]}
    script = Script(
        ("tool", "cube_compare", COMPARE_ARGS),
        chart_step({**column, "y": [{"member": "x_c9"}]}, query_id="call_1"),
        chart_step(column, query_id="call_1"),
        ("text", "华东涨得最多"),
    )
    with build_app(script, compare_mcp) as client:
        response = post(client, payload(sid, "为什么涨了"))
    assert response.status_code == 200
    assert any("x_c9" in message for message in retries(script))
    assert [p["state"] for p in chart_parts(sid)] == ["output-error", "output-available"]
    messages, _, _ = stored(sid)
    [compare] = [p for m in messages for p in m.parts if p["type"] == "tool-cube_compare"]
    assert (
        compare["output"]["request"] == COMPILED
        and "_environment_id" not in compare["output"]["request"]
    )
    assert compare["output"]["rowCount"] == 2 and "13.5" not in str(messages[-1].parts)
    streamed = next(
        e["output"]
        for e in events(response)
        if e["type"] == "tool-output-available" and "request" in (e.get("output") or {})
    )
    assert streamed["request"] == COMPILED and streamed["queryId"] == "call_1"
    assert "13.5" not in response.text


def test_a_repaired_chart_comes_back_in_the_output_with_notes(mcp):

    url, _ = mcp
    sid = new_session()
    monthly = {
        **REQUEST,
        "query": {
            "measures": ["v.amount"],
            "timeDimensions": [{"dimension": "v.day", "granularity": "month"}],
        },
    }
    line = {"type": "line", "x": "v.day.month", "y": [{"member": "v.amount"}]}
    script = Script(("tool", "cube_query", monthly), chart_step(line), ("text", "好"))
    with build_app(script, url) as client:
        post(client, payload(sid))
    [part] = [p for p in chart_parts(sid) if p["state"] == "output-available"]
    assert part["output"]["chart"]["x"] == "v.day"
    assert "v.day" in part["output"]["notes"][0]
    assert part["input"]["chart"]["x"] == "v.day.month"
    assert retries(script) == []


def test_a_bare_compare_measure_and_a_top_level_title_are_repaired_without_a_retry(compare_mcp):

    sid = new_session()
    column = {"type": "column", "x": "v.region", "y": [{"member": "x_cur"}]}
    script = Script(
        ("tool", "cube_compare", COMPARE_ARGS),
        chart_step(column, query_id="call_1", title="本期各区域"),
        ("text", "好"),
    )
    with build_app(script, compare_mcp) as client:
        post(client, payload(sid))
    assert retries(script) == []
    [part] = chart_parts(sid)
    assert part["state"] == "output-available"
    assert part["output"]["chart"]["title"] == "本期各区域"
    assert [s["member"] for s in part["output"]["chart"]["y"]] == ["v.x_cur"]
    notes = part["output"]["notes"]
    assert any("chart.title" in n for n in notes) and any("v.x_cur" in n for n in notes)
    assert part["input"]["title"] == "本期各区域"


def test_a_title_written_in_both_places_is_still_an_error(mcp):
    url, _ = mcp
    sid = new_session()
    script = Script(
        QUERY,
        chart_step({**COLUMN, "title": "A"}, query_id="call_1", title="B"),
        chart_step({**COLUMN, "title": "A"}, query_id="call_1"),
        ("text", "好"),
    )
    with build_app(script, url) as client:
        post(client, payload(sid))
    assert any("title" in r for r in retries(script))
    assert [p["state"] for p in chart_parts(sid)][-1] == "output-available"


def test_editing_a_chart_without_query_id_keeps_its_own_query(mcp):

    url, _ = mcp
    sid = new_session()
    other = ("tool", "cube_query", {**REQUEST, "query": {**REQUEST["query"], "limit": 5}})
    script = Script(QUERY, other, ("text", "好"))
    with build_app(script, url) as client:
        post(client, payload(sid, "查一下"))
        second = [p for m in stored(sid)[0] for p in m.parts if p["type"] == "tool-cube_query"][-1]
        query_id = second["output"]["queryId"]
        script.steps[:] = [chart_step(COLUMN, query_id=query_id), ("text", "好")]
        script.calls = 0
        post(client, payload(sid, "画个柱状图"))
        [part] = chart_parts(sid)
        chart_id = part["output"]["chart_id"]
        script.steps[:] = [chart_step(COLUMN, chart_id=chart_id), ("text", "改好了")]
        script.calls = 0
        post(client, payload(sid, "加个标题"))
    assert [p["output"]["query_id"] for p in chart_parts(sid)] == [query_id, query_id]


def test_editing_a_chart_after_a_new_query_in_the_same_turn_must_name_the_query(mcp):

    url, _ = mcp
    sid = new_session()
    script = Script(QUERY, chart_step(COLUMN), ("text", "好"))
    with build_app(script, url) as client:
        post(client, payload(sid, "画个柱状图"))
        [part] = chart_parts(sid)
        chart_id, old = part["output"]["chart_id"], part["output"]["query_id"]
        other = ("tool", "cube_query", {**REQUEST, "query": {**REQUEST["query"], "limit": 5}})
        script.steps[:] = [other, chart_step(COLUMN, chart_id=chart_id), ("text", "改好了")]
        script.calls = 0
        post(client, payload(sid, "只看前 5"))
    assert any("query_id" in r and old in r for r in retries(script)), retries(script)
