from __future__ import annotations

import asyncio
import json
from typing import Any

import httpx
import pytest

from shuzi_assistant import craft_catalog as cc
from tests.support.scripted_model import Script
from tests.support.servers import serve
from tests.support.stub_mcp import make_app
from tests.test_chat import RESULT, build_app, new_session
from tests.test_office_ai import parts_of, run_turn, upload

REQUEST = {
    "model_id": "valuation",
    "view": "v",
    "query": {"measures": ["v.amount"], "dimensions": ["v.region"], "responseFormat": "compact"},
    "_environment_id": "env-1",
}
ANNOTATION = {
    "measures": {"v.amount": {"title": "V 净销售收入", "shortTitle": "净销售收入"}},
    "dimensions": {"v.region": {"title": "V 区域", "shortTitle": "区域"}},
}


def _rows(n: int, start: int = 0) -> list[dict[str, Any]]:
    return [
        {"v.region": f"区{i:04d}", "v.amount": f"{1000 + i}.250000"}
        for i in range(start, start + n)
    ]


class Platform:
    def __init__(self, *pages: tuple[list[dict[str, Any]], str | None]) -> None:
        self.pages = list(pages)
        self.bodies: list[dict[str, Any]] = []

    async def __call__(self, body: dict[str, Any]) -> dict[str, Any]:
        self.bodies.append(body)
        data, cursor = self.pages[len(self.bodies) - 1]
        return {"data": data, "annotation": ANNOTATION, "next_cursor": cursor}


def test_fetch_rows_cleans_the_request_and_reads_every_page():
    platform = Platform((_rows(3), "c1"), (_rows(2, 3), None))
    got = asyncio.run(cc.fetch_rows("q1", REQUEST, platform))
    assert [r["v.region"] for r in got.rows] == ["区0000", "区0001", "区0002", "区0003", "区0004"]
    first, second = platform.bodies
    assert "_environment_id" not in first and "cursor" not in first
    assert "responseFormat" not in first["query"]
    assert first["query"]["limit"] == cc.MAX_FILL_ROWS
    assert second["cursor"] == "c1"
    assert got.request == first and got.note is None


def test_fetch_rows_refuses_more_than_the_limit():
    platform = Platform((_rows(cc.MAX_FILL_ROWS), "more"))
    with pytest.raises(cc.CraftProposalError, match=f"超过 {cc.MAX_FILL_ROWS} 行"):
        asyncio.run(cc.fetch_rows("q1", REQUEST, platform))

    big = {**REQUEST, "query": {**REQUEST["query"], "limit": 50_000}}
    platform = Platform((_rows(cc.MAX_FILL_ROWS), "more"))
    with pytest.raises(cc.CraftProposalError, match="一次写不下"):
        asyncio.run(cc.fetch_rows("q1", big, platform))
    assert platform.bodies[0]["query"]["limit"] == cc.MAX_FILL_ROWS


def test_a_query_with_its_own_limit_only_writes_that_many_rows():

    top = {**REQUEST, "query": {**REQUEST["query"], "limit": 2}}
    platform = Platform((_rows(2), "more"))
    got = asyncio.run(cc.fetch_rows("q1", top, platform))
    assert len(got.rows) == 2 and len(platform.bodies) == 1
    assert got.request["query"]["limit"] == 2
    assert got.note and "只写了前 2 行" in got.note


def test_fetch_rows_refuses_results_that_are_not_rows():
    async def compact(body: dict[str, Any]) -> dict[str, Any]:
        return {"data": {"members": [], "dataset": []}}

    with pytest.raises(cc.CraftProposalError, match="不是一行一行的表"):
        asyncio.run(cc.fetch_rows("q1", REQUEST, compact))


RUNS = {"q1": {k: v for k, v in REQUEST.items() if k != "_environment_id"}}

SEEN = json.dumps({"columns": ["v.region", "v.amount"], "rows": [["别的", "9999.990000"]]})
SOURCE = {"query_id": "q1", "columns": ["v.region", "v.amount"], "header": True}


def _fetched(rows: list[dict[str, Any]]) -> dict[str, cc.Fetched]:
    return {"q1": cc.Fetched(request={"filled": "request"}, rows=rows, annotation=ANNOTATION)}


def _propose(params: dict[str, Any], rows=None, source=SOURCE, fetched="default", **kw):
    change = {"command": "range.setValues", "params": params, "source": source}
    return cc.check_proposal(
        "xlsx",
        [change],
        RUNS,
        kw.get("cells", {"9999.990000"}),
        kw.get("tables", {"q1": SEEN}),
        _fetched(rows if rows is not None else _rows(3)) if fetched == "default" else fetched,
    )


def test_server_fills_the_values_and_expands_the_range():

    out = _propose({"range": "'销售 明细'!B2"})
    [change] = out["changes"]
    assert change["params"]["range"] == "'销售 明细'!B2:C5"
    assert change["params"]["values"] == [
        ["区域", "净销售收入"],
        ["区0000", 1000.25],
        ["区0001", 1001.25],
        ["区0002", 1002.25],
    ]
    assert change["params"]["parse"] is False
    assert change["source"] == SOURCE
    assert out["sources"] == {"q1": {"filled": "request"}}


def test_header_row_written_by_the_model_is_kept_and_no_header_writes_only_rows():
    out = _propose({"range": "A1", "values": [["地区", "收入"]]})
    assert out["changes"][0]["params"]["values"][0] == ["地区", "收入"]
    with pytest.raises(cc.CraftProposalError, match="表头有 1 列"):
        _propose({"range": "A1", "values": [["地区"]]})
    plain = _propose({"range": "A1"}, source={**SOURCE, "header": False})
    assert plain["changes"][0]["params"]["range"] == "A1:B3"
    assert plain["changes"][0]["params"]["values"][0] == ["区0000", 1000.25]


def test_a_whole_range_must_match_the_size_of_the_result():
    assert _propose({"range": "A1:B4"})["changes"][0]["params"]["range"] == "A1:B4"
    with pytest.raises(cc.CraftProposalError, match=r"要写的是 4 行 × 2 列（A1:B4）：只写起点 A1"):
        _propose({"range": "A1:B3"})
    with pytest.raises(cc.CraftProposalError, match="左上角的格子"):
        _propose({})
    with pytest.raises(cc.CraftProposalError, match="左上角的格子"):
        _propose({"range": "A:B"})


def test_filled_writes_still_follow_the_source_rules():

    with pytest.raises(cc.CraftProposalError, match="缺 v.region"):
        _propose({"range": "A1"}, source={**SOURCE, "columns": ["v.amount"]})
    with pytest.raises(cc.CraftProposalError, match="不在查询 q1 的结果里"):
        _propose({"range": "A1"}, rows=[{"v.region": "华东"}])
    with pytest.raises(cc.CraftProposalError, match="没有返回任何行"):
        _propose({"range": "A1"}, rows=[])
    with pytest.raises(cc.CraftProposalError, match="不能按查询取数"):
        _propose({"range": "A1"}, fetched=None)


def test_filled_cells_are_capped_per_proposal():
    rows = _rows(cc.MAX_FILL_CELLS // 2)
    with pytest.raises(cc.CraftProposalError, match="格子超过"):
        _propose({"range": "A1"}, rows=rows)


def test_values_written_by_the_model_are_still_checked_row_by_row():

    text = json.dumps({"columns": ["v.region", "v.amount"], "rows": [["华东", "12.500000"]]})
    ok = _propose(
        {"range": "A1", "values": [["区域", "金额"], ["华东", "12.500000"]]},
        tables={"q1": text},
        cells={"12.500000"},
    )
    assert ok["changes"][0]["params"]["values"][1] == ["华东", 12.5]
    assert ok["sources"] == {"q1": RUNS["q1"]}
    with pytest.raises(cc.CraftProposalError, match="对不上"):
        _propose(
            {"range": "A1", "values": [["区域", "金额"], ["华北", "12.500000"]]},
            tables={"q1": text},
            cells={"12.500000"},
        )


def test_fill_targets_lists_only_the_writes_left_to_the_server():
    changes = [
        {"command": "range.setValues", "params": {"range": "A1"}, "source": SOURCE},
        {
            "command": "range.setValues",
            "params": {"range": "D1", "values": [["a", "b"], ["c", "d"]]},
            "source": {**SOURCE, "query_id": "q2"},
        },
        {"command": "home.bold", "params": {"range": "A1:B1", "on": True}},
    ]
    assert cc.fill_targets("xlsx", changes) == ["q1"]
    assert cc.fill_targets("xlsx", [{"command": "no.such"}]) == []


def test_the_skill_example_for_sourced_writes_passes_the_check():

    import re

    skill = next(s for s in cc.skills() if s.name == "gridcraft")
    [block] = re.findall(r"```jsonc\n(.*?)```", skill.body, re.S)
    changes = json.loads(block)
    source = changes[0]["source"]
    request = {"query": {"measures": [source["columns"][1]], "dimensions": [source["columns"][0]]}}
    rows = [{source["columns"][0]: "华东", source["columns"][1]: "969338.860000"}]
    out = cc.check_proposal(
        "xlsx",
        changes,
        {source["query_id"]: request},
        set(),
        {},
        {source["query_id"]: cc.Fetched(request=request, rows=rows, annotation={})},
    )
    assert out["changes"][0]["params"]["range"] == "Sheet1!A1:B2"


@pytest.fixture
def mcp_query(clean_database):
    with serve(
        make_app([], call_results={"cube_query": {"content": [], "structuredContent": RESULT}})
    ) as url:
        yield url


def _sourced_propose(aid: str, query_id: str) -> tuple[str, str, dict[str, Any]]:
    return (
        "tool",
        "office_propose",
        {
            "summary": "写入各区域收入",
            "artifact_id": aid,
            "base_version": 1,
            "changes": [
                {
                    "command": "range.setValues",
                    "params": {"range": "月度销售!H2"},
                    "source": {
                        "query_id": query_id,
                        "columns": ["v.region", "v.amount"],
                        "header": True,
                    },
                }
            ],
        },
    )


@pytest.mark.integration
def test_office_propose_fills_rows_from_the_platform_with_the_users_token(mcp_query):

    seen: list[httpx.Request] = []

    def query_response(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json={"data": _rows(40), "annotation": ANNOTATION})

    sid = new_session()
    with build_app(Script(("text", "")), mcp_query, query_response=query_response) as client:
        aid = upload(client, sid)
        query = {"measures": ["v.amount"], "dimensions": ["v.region"]}
        run_turn(client, sid, ("tool", "cube_query", {"model_id": "valuation", "query": query}))
        output = parts_of(sid, "cube_query")[-1][1]["output"]
        query_id = output.get("query_id") or output.get("queryId")
        run_turn(client, sid, _sourced_propose(aid, query_id))
        _, part = parts_of(sid, "office_propose")[-1]
        assert part["state"] == "output-available", part
        [change] = part["output"]["changes"]
        assert change["params"]["range"] == "月度销售!H2:I42"
        assert len(change["params"]["values"]) == 41 and change["params"]["values"][0] == [
            "区域",
            "净销售收入",
        ]
        assert part["output"]["sources"][query_id]["query"]["limit"] == cc.MAX_FILL_ROWS
    [request] = seen
    assert request.headers["authorization"] == "Bearer tok-ok"
    body = json.loads(request.content)
    assert body["model_id"] == "valuation" and "_environment_id" not in body


@pytest.mark.integration
def test_platform_refusal_is_told_to_the_model(mcp_query):
    def query_response(request: httpx.Request) -> httpx.Response:
        return httpx.Response(403, json={"error": {"message": "无权查看模型 valuation"}})

    sid = new_session()
    script = Script(("text", ""))
    with build_app(script, mcp_query, query_response=query_response) as client:
        aid = upload(client, sid)
        query = {"measures": ["v.amount"], "dimensions": ["v.region"]}
        run_turn(client, sid, ("tool", "cube_query", {"model_id": "valuation", "query": query}))
        output = parts_of(sid, "cube_query")[-1][1]["output"]
        query_id = output.get("query_id") or output.get("queryId")
        run_turn(client, sid, _sourced_propose(aid, query_id))
        _, part = parts_of(sid, "office_propose")[-1]
        assert part["state"] == "output-error"
        assert "按你的权限重新取查询" in part["errorText"] and "无权查看" in part["errorText"]


@pytest.mark.integration
def test_filled_write_executes_and_records_the_filled_range(mcp_query):

    from shuzi_assistant import office_sources as osrc
    from shuzi_assistant.office_craft import CraftExecutor
    from tests.test_office_craft import API, OK, _call, _settings, _values, needs_cli

    if needs_cli.args[0]:
        pytest.skip(needs_cli.kwargs["reason"])

    def query_response(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"data": _rows(30), "annotation": ANNOTATION})

    sid = new_session()
    with build_app(Script(("text", "")), mcp_query, query_response=query_response) as client:
        client.app.state.craft_executor = CraftExecutor(_settings())
        aid = upload(client, sid)
        query = {"measures": ["v.amount"], "dimensions": ["v.region"]}
        run_turn(client, sid, ("tool", "cube_query", {"model_id": "valuation", "query": query}))
        output = parts_of(sid, "cube_query")[-1][1]["output"]
        query_id = output.get("query_id") or output.get("queryId")
        run_turn(client, sid, _sourced_propose(aid, query_id))
        message_id, part = parts_of(sid, "office_propose")[-1]
        out = _call(client, sid, aid, "execute", str(message_id), part["toolCallId"]).json()
        assert out["status"] == "applied" and out["refreshable"] == ["月度销售!H2:I32"], out
        saved = client.get(f"{API}/files/{aid}/versions/2/file", headers=OK).content
        assert _values(saved, "月度销售!H32:I32") == [["区0029", 1029.25]]
        [src] = osrc.read(saved)
        assert src["range"] == "H2:I32" and src["request"]["query"]["limit"] == cc.MAX_FILL_ROWS


@pytest.mark.integration
def test_next_turn_replays_skill_note_and_no_thinking_but_this_turn_keeps_the_body(mcp_query):

    from pydantic_ai.messages import ThinkingPart, ToolReturnPart
    from sqlalchemy import update

    from shuzi_assistant.history import SKILL_REPLAYED
    from shuzi_assistant.models import MessageRow
    from tests.test_branches import submit
    from tests.test_chat import post, run_db, stored

    sid = new_session()
    with build_app(Script(("text", "")), mcp_query) as client:
        upload(client, sid)
        run_turn(client, sid, ("tool", "load_skill", {"name": "gridcraft"}), text="怎么改")
        messages, _, _ = stored(sid)
        reply = next(m for m in messages if m.role == "assistant")
        thought = {"type": "reasoning", "text": "上一轮想了很久" * 200, "state": "done"}

        async def think(s):
            await s.execute(
                update(MessageRow)
                .where(MessageRow.id == reply.id)
                .values(parts=[thought, *reply.parts])
            )

        run_db(think)
        script = Script(("tool", "load_skill", {"name": "gridcraft"}), ("text", "好"))
        client.app.state.model_factory = lambda *_: script.model()
        assert post(client, submit(sid, "接着改")[0]).status_code == 200

    def returns(messages):
        return [p for m in messages for p in m.parts if isinstance(p, ToolReturnPart)], [
            p for m in messages for p in m.parts if isinstance(p, ThinkingPart)
        ]

    first, thinking = returns(script.received[0])
    assert [r.content for r in first] == [SKILL_REPLAYED.format(name="gridcraft")]
    assert thinking == []
    second, _ = returns(script.received[1])
    assert second[0].content == SKILL_REPLAYED.format(name="gridcraft")
    assert "GridCraft" in str(second[1].content) and len(str(second[1].content)) > 3000


def test_a_header_row_without_header_true_gets_a_hint_instead_of_a_mismatch():

    no_header = {k: v for k, v in SOURCE.items() if k != "header"}
    with pytest.raises(cc.CraftProposalError, match="看起来是表头：表头要写 source.header: true"):
        _propose({"range": "A1", "values": [["地区", "收入"]]}, source=no_header)
    with pytest.raises(cc.CraftProposalError, match="的任何一行都对不上"):
        _propose({"range": "A1", "values": [["华东", "12.5"]]}, source=no_header)


def test_auto_fill_with_a_sheet_qualified_range_is_refused_at_proposal_time():

    fill = {"command": "edit.autoFill", "params": {"source": "Sheet1!C3", "target": "Sheet1!C3:C9"}}
    with pytest.raises(cc.CraftProposalError, match="不能带表名.*sheet.activate"):
        cc.validate("xlsx", [fill])
    plain = {"command": "edit.autoFill", "params": {"source": "C3", "target": "C3:C9"}}
    assert cc.validate("xlsx", [plain])[0][0]["params"] == plain["params"]

    bold = {"command": "home.bold", "params": {"range": "Sheet1!A1:B1", "on": True}}
    assert cc.validate("xlsx", [bold])[0][0]["params"] == bold["params"]


def test_auto_fill_target_must_hold_the_source_in_a_corner():

    bad = {"command": "edit.autoFill", "params": {"source": "C2", "target": "C3:C362"}}
    with pytest.raises(cc.CraftProposalError, match="target 要从 source 那一格起"):
        cc.validate("xlsx", [bad])
    for source, target in (("C2", "C2:C362"), ("C2:D2", "C2:D9"), ("D9", "D2:D9")):
        good = {"command": "edit.autoFill", "params": {"source": source, "target": target}}
        assert cc.validate("xlsx", [good])[0][0]["params"]["target"] == target
