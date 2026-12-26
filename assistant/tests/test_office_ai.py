from __future__ import annotations

import json
import uuid
from pathlib import Path

import pytest

from shuzi_assistant import office_doc as od
from shuzi_assistant import office_ops
from shuzi_assistant.office_read import read_docx, read_part, read_pptx, read_xlsx_range
from tests.support.scripted_model import Script
from tests.support.servers import serve
from tests.support.stub_mcp import make_app
from tests.test_branches import submit
from tests.test_chat import AMOUNT, RESULT, build_app, new_session, post, stored

FIXTURES = Path(__file__).resolve().parent / "fixtures" / "office"
CASES = json.loads((Path(__file__).parent / "office_ids.cases.json").read_text(encoding="utf-8"))
API = "/api/v1/assistant"
OK = {"Authorization": "Bearer tok-ok"}


def fixture(name: str) -> bytes:
    return (FIXTURES / name).read_bytes()


def test_ids_match_the_shared_cases():
    for name, case in CASES["xlsx"].items():
        assert [s.name for s in od.read_xlsx(fixture(name)).sheets] == case["sheets"]
    for name, case in CASES["docx"].items():
        assert [p.text for p in od.read_docx(fixture(name)).paragraphs] == case["paragraphs"]
    for name, case in CASES["pptx"].items():
        deck = od.read_pptx(fixture(name))
        assert [
            {"id": s.id, "elements": sorted(e.id for e in s.elements)} for s in deck.slides
        ] == [{"id": s["id"], "elements": sorted(s["elements"])} for s in case["slides"]]


def test_xlsx_range_says_which_formulas_the_browser_cannot_calculate():

    book = od.read_xlsx(fixture("external.xlsx"))
    data = read_xlsx_range(book, "数据", od.parse_box("A1:C5"), 0)
    assert data["values"][1][2] == 0.2
    assert data["values_are"] == "file_results"
    assert "not_computable" not in data
    quotes = read_xlsx_range(book, "行情", od.parse_box("A2:H2"), 0)
    assert quotes["not_computable"] == ["B2"]
    assert "外部工作簿" in quotes["note"]

    assert quotes["values"][0][7] == 0
    summary = read_xlsx_range(book, "汇总", od.parse_box("A2:D2"), 0)
    assert "not_computable" not in summary


def test_xlsx_range_gives_raw_values_and_formulas_and_pages():
    book = od.read_xlsx(fixture("sales.xlsx"))
    out = read_xlsx_range(book, "区域占比", od.parse_box("A1:B5"), 0)
    assert out["values"][0] == ["区域", "全年销售额"]
    assert out["formulas"]["B2"] == "='月度销售'!B15"

    assert "没有存结果" in out["note"]

    big = od.Workbook(
        [
            od.Sheet(
                "大表",
                "x",
                {(r, c): od.Cell(f"值{r}-{c}" * 5) for r in range(400) for c in range(8)},
            )
        ]
    )
    first = read_xlsx_range(big, "大表", od.parse_box("A1:H400"), 0)
    assert "next_offset" in first and len(first["values"]) < 400
    second = read_xlsx_range(big, "大表", od.parse_box("A1:H400"), first["next_offset"])
    assert second["start_row"] == first["next_offset"]
    assert second["values"][0][0] == f"值{first['next_offset'] - 1}-0" * 5


def test_read_part_repairs_lowercase_and_sheet_case_with_notes():
    book = od.read_xlsx(fixture("sales.xlsx"))
    out = read_part(book, "月度销售!a1:b2", None, 0)
    assert out["range"] == "A1:B2" and any("A1:B2" in n for n in out["notes"])
    with pytest.raises(od.OfficeReadError, match="工作表!A1:C3"):
        read_part(book, "A1:B2", None, 0)


def test_docx_and_pptx_reads():
    doc = read_docx(od.read_docx(fixture("report.docx")), 0)
    assert doc["paragraph_count"] == 30
    assert doc["paragraphs"][2] == {
        "n": 3,
        "text": "一、核心指标",
        "style": "heading 1",
        "heading": 1,
    }
    assert doc["tables"] == [{"n": 1, "paragraphs": "4-23", "rows": 5, "columns": 4}]
    deck = read_pptx(od.read_pptx(fixture("review.pptx")), None, 0)
    assert deck["slide_count"] == 3
    one = read_pptx(od.read_pptx(fixture("review.pptx")), "s3", 0)
    table = next(e for e in one["slide"]["elements"] if e["kind"] == "table")
    assert table["cells"][0][0] == "指标"


def test_not_a_zip_is_a_readable_error():
    with pytest.raises(od.OfficeReadError, match="不是 zip"):
        od.read_xlsx(b"hello")


def test_pptx_overview_lists_the_layouts_of_the_file():
    deck = od.read_pptx(fixture("review.pptx"))
    assert "Title and Content" in deck.layouts
    overview = read_pptx(deck, None, 0)
    assert "Title and Content" in overview["layouts"]
    assert overview["slides"][0]["layout"] == "Title Slide"


def test_unsourced_query_numbers_flags_only_exact_query_values_without_source():

    cells = {"565503.710000", "1,596", "88.5", "2026"}
    changes = [
        {
            "op": "set_values",
            "range": "月度销售!H2:H4",
            "values": [[565503.71], ["565503.710000"], [1596]],
        },
        {
            "op": "set_values",
            "range": "月度销售!I2:I6",
            "values": [["=H3/H2-1"], ["环比"], [88.5], [2026], [123457]],
        },
        {
            "op": "set_values",
            "range": "区域占比!B2",
            "values": [[565503.71]],
            "source": {"query_id": "q1", "columns": ["v.amount"]},
        },
        {"op": "set_format", "range": "月度销售!H2:H4", "bold": True},
    ]
    assert office_ops.unsourced_query_numbers(changes, cells) == {
        "月度销售!H2:H4": ["565503.71", "565503.710000", "1596"]
    }
    assert office_ops.unsourced_query_numbers(changes, set()) == {}


@pytest.fixture
def mcp(clean_database):
    with serve(make_app([])) as url:
        yield url


def upload(client, sid, name="sales.xlsx"):
    fmt = name.rsplit(".", 1)[1]
    response = client.post(
        f"{API}/files",
        files={"file": (name, fixture(name), "application/octet-stream")},
        data={
            "meta": json.dumps(
                {"format": fmt, "name": name, "title": name.split(".")[0], "session_id": str(sid)}
            )
        },
        headers=OK,
    )
    assert response.status_code == 200, response.text
    return response.json()["id"]


def upload_free(client, space, name="sales.xlsx", token="tok-ok"):

    response = client.post(
        f"{API}/files",
        files={"file": (name, fixture(name), "application/octet-stream")},
        data={
            "meta": json.dumps(
                {"format": "xlsx", "name": name, "title": "销售"}
                | ({"space_id": space} if space else {})
            )
        },
        headers={"Authorization": f"Bearer {token}"},
    )
    assert response.status_code == 200, response.text
    return response.json()["id"]


def whole_file(aid):

    return {
        "kind": "office",
        "id": f"{aid}@1",
        "label": "销售",
        "office": {"artifact_id": aid, "version": 1, "format": "xlsx"},
    }


def session_files(client, sid):
    listed = client.get(f"{API}/sessions/{sid}/artifacts", headers=OK).json()
    return [a["id"] for a in listed if a["kind"] == "office"]


def run_turn(client, sid, *steps, text="改一下表格", **extra):
    client.app.state.model_factory = lambda *_: Script(*steps, ("text", "好")).model()
    response = post(client, submit(sid, text, **extra)[0])
    assert response.status_code == 200, response.text
    return response


def parts_of(sid, tool):
    messages, _, _ = stored(sid)
    return [(m.id, p) for m in messages for p in m.parts if p["type"] == f"tool-{tool}"]


@pytest.mark.integration
def test_office_read_reads_the_stored_version(mcp):
    sid = new_session()
    with build_app(Script(("text", "")), mcp) as client:
        aid = upload(client, sid)
        run_turn(
            client, sid, ("tool", "office_read", {"artifact_id": aid, "range": "区域占比!a1:b3"})
        )
        _, part = parts_of(sid, "office_read")[-1]
        assert part["state"] == "output-available", part
        out = part["output"]
        assert out["version"] == 1 and out["values"][0] == ["区域", "全年销售额"]
        assert out["formulas"]["B2"] == "='月度销售'!B15"

        run_turn(client, sid, ("tool", "office_read", {"artifact_id": str(uuid.uuid4())}))
        _, bad = parts_of(sid, "office_read")[-1]
        assert "本会话的 Office 文件" in json.dumps(bad, ensure_ascii=False)


@pytest.mark.integration
def test_office_propose_ends_the_turn_and_keeps_the_fixed_commands(mcp):
    sid = new_session()
    with build_app(Script(("text", "")), mcp) as client:
        aid = upload(client, sid)
        args = {
            "summary": "加一列同比",
            "artifact_id": aid,
            "base_version": 1,
            "changes": [
                {
                    "command": "range.setValues",
                    "params": '{"range": "月度销售!H2", "values": [["同比"]]}',
                }
            ],
        }
        client.app.state.model_factory = lambda *_: Script(
            ("tool", "office_propose", args), ("text", "不该说出来的话")
        ).model()
        response = post(client, submit(sid, "加一列同比")[0])
        assert "不该说出来的话" not in response.text
        _, part = parts_of(sid, "office_propose")[-1]
        assert part["state"] == "output-available"
        assert part["output"]["changes"][0]["params"]["range"] == "月度销售!H2"
        assert part["output"]["app"] == "gridcraft" and part["output"]["notes"]


@pytest.mark.integration
def test_office_propose_checks_base_version_and_sourced_numbers(mcp):
    sid = new_session()
    with build_app(Script(("text", "")), mcp) as client:
        aid = upload(client, sid)
        stale = {
            "summary": "改",
            "artifact_id": aid,
            "base_version": 9,
            "changes": [
                {"command": "range.setValues", "params": {"range": "月度销售!H2", "values": [[1]]}}
            ],
        }
        run_turn(client, sid, ("tool", "office_propose", stale))
        _, part = parts_of(sid, "office_propose")[-1]
        assert "最新是第 1 版" in json.dumps(part, ensure_ascii=False)

        made_up = {
            **stale,
            "base_version": 1,
            "changes": [
                {
                    "command": "range.setValues",
                    "params": {"range": "月度销售!H2", "values": [[123456.78]]},
                    "source": {"query_id": "q_made_up", "columns": ["v.amount"]},
                }
            ],
        }
        run_turn(client, sid, ("tool", "office_propose", made_up))
        _, part = parts_of(sid, "office_propose")[-1]
        assert "不是本会话 cube_query 的查询" in json.dumps(part, ensure_ascii=False)

        for bad, said in (
            ({"command": "file.saveAs", "params": {"path": "/tmp/x.xlsx"}}, "不在允许"),
            ({"command": "cell.setValue", "params": {}}, "没有命令"),
        ):
            run_turn(
                client,
                sid,
                ("tool", "office_propose", {**stale, "base_version": 1, "changes": [bad]}),
            )
            _, part = parts_of(sid, "office_propose")[-1]
            assert said in json.dumps(part, ensure_ascii=False)


@pytest.mark.integration
def test_plan_mode_has_no_office_propose_and_prompt_mentions_the_file(mcp):
    sid = new_session()
    script = Script(("text", "好"))
    with build_app(script, mcp) as client:
        upload(client, sid, "report.docx")
        client.app.state.model_factory = lambda *_: script.model()
        assert post(client, submit(sid, "先出个计划", plan=True)[0]).status_code == 200
        assert "office_propose" not in script.tool_names[-1]
        assert "office_read" in script.tool_names[-1]
        assert "只给改法" in (script.instructions[-1] or "")
        assert post(client, submit(sid, "改一下")[0]).status_code == 200
        assert "office_propose" in script.tool_names[-1]
        assert "表格里的数来自语义模型" in (script.instructions[-1] or "")

        assert "只有回执里写了“能刷新”的区域才能对用户说以后能刷新" in (
            script.instructions[-1] or ""
        )


@pytest.mark.integration
def test_office_mentions_must_point_at_a_file_i_can_read(mcp):
    sid = new_session()
    with build_app(Script(("text", "好")), mcp) as client:
        aid = upload(client, sid)
        foreign = upload_free(client, None, token="tok-other")
        good = f"看看 @[销售 · 月度销售!B2](office:{aid}@1#月度销售!B2)"
        item = {
            "kind": "office",
            "id": f"{aid}@1#x",
            "label": "销售 · 月度销售!B2",
            "office": {
                "artifact_id": aid,
                "version": 1,
                "format": "xlsx",
                "sheet": "月度销售",
                "range": "B2",
                "text": "华东",
            },
        }
        assert post(client, submit(sid, good, context=[item])[0]).status_code == 200
        for text, context in (
            (f"看看 @[x](office:{foreign}@1#B2)", []),
            (f"看看 @[x](office:{aid}@9#B2)", []),
            ("看看 @[x](office:not-an-id)", []),
            ("看看", [{**item, "office": {**item["office"], "artifact_id": foreign}}]),
        ):
            refused = post(client, submit(sid, text, context=context)[0])
            assert refused.status_code == 422, (text, refused.text)


@pytest.fixture
def mcp_with_query(clean_database):
    result = {"content": [], "structuredContent": RESULT}
    with serve(make_app([], call_results={"cube_query": result})) as url:
        yield url


@pytest.mark.integration
def test_office_propose_reminds_when_queried_numbers_have_no_source(mcp_with_query):

    sid = new_session()
    with build_app(Script(("text", "")), mcp_with_query) as client:
        aid = upload(client, sid)
        args = {
            "summary": "填一列金额、加一列环比",
            "artifact_id": aid,
            "base_version": 1,
            "changes": [
                {
                    "command": "range.setValues",
                    "params": {"range": "月度销售!H2:H3", "values": [[AMOUNT], ["=H2*2"]]},
                },
                {
                    "command": "range.setValues",
                    "params": {"range": "月度销售!I2", "values": [["=H3/H2-1"]]},
                },
            ],
        }
        run_turn(client, sid, ("tool", "cube_query", {"model_id": "valuation"}))
        run_turn(client, sid, ("tool", "office_propose", args))
        _, part = parts_of(sid, "office_propose")[-1]
        assert part["state"] == "output-available", part
        assert part["output"]["no_source"]["ranges"] == ["月度销售!H2:H3"]
        assert "写死的数" in part["output"]["no_source"]["note"]

        run_turn(client, sid, ("tool", "office_propose", {**args, "changes": args["changes"][1:]}))
        _, part = parts_of(sid, "office_propose")[-1]
        assert "no_source" not in part["output"]


@pytest.mark.integration
def test_context_item_links_my_file_into_the_conversation(mcp):

    with build_app(Script(("text", "好")), mcp) as client:
        aid = upload_free(client, "sp1")
        sid = new_session(space_id="sp1")
        assert session_files(client, sid) == []
        script = Script(("tool", "office_read", {"artifact_id": aid}), ("text", "好"))
        client.app.state.model_factory = lambda *_: script.model()
        sent = post(client, submit(sid, "看看这份表", context=[whole_file(aid)])[0])
        assert sent.status_code == 200, sent.text
        assert session_files(client, sid) == [aid]
        assert "整份文件" in (script.instructions[-1] or "")
        _, part = parts_of(sid, "office_read")[-1]
        assert part["state"] == "output-available", part

        other = new_session(space_id="sp1")
        mention = f"看看 @[销售 · 月度销售!B2](office:{aid}@1#月度销售!B2)"
        assert post(client, submit(other, mention)[0]).status_code == 200
        assert session_files(client, other) == [aid]


@pytest.mark.integration
def test_file_from_another_space_is_refused(mcp):
    with build_app(Script(("text", "好")), mcp) as client:
        aid = upload_free(client, "sp1")
        sid = new_session(space_id="sp2")
        refused = post(client, submit(sid, "看看", context=[whole_file(aid)])[0])
        assert refused.status_code == 422, refused.text
        assert refused.json()["error"]["code"] == "SPACE_MISMATCH"
        assert session_files(client, sid) == []


@pytest.mark.integration
def test_spaceless_file_or_session_is_not_a_mismatch(mcp):
    with build_app(Script(("text", "好")), mcp) as client:
        old_file = upload_free(client, None)
        sid = new_session(space_id="sp2")
        assert (
            post(client, submit(sid, "看看", context=[whole_file(old_file)])[0]).status_code == 200
        )
        aid = upload_free(client, "sp1")
        old_session = new_session()
        sent = post(client, submit(old_session, "看看", context=[whole_file(aid)])[0])
        assert sent.status_code == 200, sent.text


@pytest.mark.integration
def test_assistant_change_needs_a_session_that_references_the_file(mcp):
    with build_app(Script(("text", "好")), mcp) as client:
        aid = upload_free(client, "sp1")
        sid = new_session(space_id="sp1")
        saved = client.post(
            f"{API}/sessions/{sid}/office/{aid}/assistant/execute",
            json={"message_id": str(uuid.uuid4()), "call_id": "call_1"},
            headers=OK,
        )
        assert saved.status_code == 404, saved.text
        assert saved.json()["error"]["message"] == "Office 文件不存在"


@pytest.mark.integration
def test_context_pointing_at_a_deleted_file_is_422(mcp):

    with build_app(Script(("text", "好")), mcp) as client:
        sid = new_session(space_id="sp1")
        aid = upload(client, sid)
        assert client.delete(f"{API}/files/{aid}", headers=OK).status_code == 204
        refused = post(client, submit(sid, "再看看", context=[whole_file(aid)])[0])
        assert refused.status_code == 422, refused.text
        mention = f"看看 @[销售 · 月度销售!B2](office:{aid}@1#月度销售!B2)"
        assert post(client, submit(sid, mention)[0]).status_code == 422
        assert post(client, submit(sid, "不带它就照常")[0]).status_code == 200


def test_markdown_reads_as_numbered_lines_and_pages_when_large():

    from shuzi_assistant.office_tools import parse

    doc = parse("md", "# 标题\n\n正文第一段\n".encode())
    out = read_part(doc, None, None, 0)
    assert out == {
        "lines": [
            {"n": 1, "text": "# 标题"},
            {"n": 2, "text": ""},
            {"n": 3, "text": "正文第一段"},
            {"n": 4, "text": ""},
        ],
        "total_lines": 4,
    }
    big = "\n".join(f"第 {i} 行 " + "字" * 200 for i in range(1, 200))
    first = read_part(big, None, None, 0)
    assert first["lines"][0]["n"] == 1 and "next_offset" in first
    rest = read_part(big, None, None, first["next_offset"])
    assert rest["lines"][0]["n"] == first["next_offset"] + 1


def test_markdown_changes_are_checked_against_the_lines_read():

    from shuzi_assistant import office_ops

    text = "# 周会\n\n- 营收 120 万\n- 成本 80 万\n"
    ok = office_ops.check(
        "md",
        [
            {"op": "replace_text", "line": 3, "old": "120", "new": "125"},
            {"op": "replace_lines", "start": 4, "end": 4, "text": "- 成本 82 万\n- 毛利 43 万"},
            {"op": "insert_lines", "after": 0, "text": "> 草稿"},
        ],
        text,
    )
    assert [c["op"] for c in ok.changes] == ["replace_text", "replace_lines", "insert_lines"]

    def error(changes):
        with pytest.raises(office_ops.OfficeProposalError) as caught:
            office_ops.check("md", changes, text)
        return str(caught.value)

    assert "找不到「130」" in error([{"op": "replace_text", "line": 3, "old": "130", "new": "1"}])
    assert "出现了 3 次" in error([{"op": "replace_text", "line": 3, "old": " ", "new": ""}])
    assert "没有第 9 行" in error([{"op": "replace_lines", "start": 2, "end": 9, "text": ""}])
    assert "after 最大是 5" in error([{"op": "insert_lines", "after": 6, "text": "x"}])
    assert "和第 1 条改的行重叠" in error(
        [
            {"op": "replace_lines", "start": 3, "end": 4, "text": ""},
            {"op": "replace_text", "line": 4, "old": "成本", "new": "费用"},
        ]
    )
    assert "不认识的改法「set_text」" in error([{"op": "set_text", "slide": "s1"}])
