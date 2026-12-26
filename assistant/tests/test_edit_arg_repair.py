from __future__ import annotations

import json

import pytest

from shuzi_assistant.proposals import json_problem, repair_edit_args
from tests.support.scripted_model import Script
from tests.test_chat import build_app, payload, post
from tests.test_make_chart import retries
from tests.test_propose_edit import creation, edit, mcp, new_session, parts  # noqa: F401

GOOD = {"summary": "把订单表改成取 2", "edits": [edit()]}
RAW = json.dumps(GOOD, ensure_ascii=False)


@pytest.mark.parametrize("extra", ["}", "]}", " \n}]} \t"])
def test_only_extra_closing_brackets_are_cut_and_noted(extra):
    fixed, notes = repair_edit_args(RAW + extra)
    assert fixed == RAW, "前缀一个字都不动"
    assert len(notes) == 1 and "括号" in notes[0]


@pytest.mark.parametrize(
    "raw",
    [
        RAW,
        RAW + " \n",
        RAW + RAW,
        RAW + ', "edits": []}',
        RAW + "}{",
        RAW + "}。",
        RAW[:-1],
        RAW[:-2] + "}]}",
        '{"summary": "改",, "edits": []}',
        "[1]]",
        '{"summary": "甲", "edits": [], "summary": "乙"}}',
        "",
        None,
    ],
)
def test_anything_else_is_left_alone(raw):
    assert repair_edit_args(raw) == (raw, [])


def test_a_stray_summary_on_a_definition_edit_is_dropped_and_quoted_in_the_note():
    args = {"summary": "改", "edits": [edit(summary="只改 SQL"), creation()]}
    fixed, notes = repair_edit_args(args)
    assert fixed == {"summary": "改", "edits": [edit(), creation()]}
    assert args["edits"][0]["summary"] == "只改 SQL", "不改传进来的那一份"
    assert len(notes) == 1 and "只改 SQL" in notes[0] and "sales" in notes[0]

    fixed, notes = repair_edit_args(json.dumps(args, ensure_ascii=False) + "}")
    assert fixed == {"summary": "改", "edits": [edit(), creation()]} and len(notes) == 2


@pytest.mark.parametrize(
    "args",
    [
        {"summary": "改", "edits": [edit(note="只改 SQL")]},
        {"summary": "改", "edits": [edit(summary={"zh": "改"})]},
        {"edits": [edit(summary="只改 SQL")]},
        {
            "summary": "存",
            "edits": [{"kind": "chart", "code": "a", "chart_id": "c", "summary": "x"}],
        },
    ],
)
def test_other_unknown_keys_are_not_dropped(args):
    assert repair_edit_args(args) == (args, [])


@pytest.mark.parametrize(
    "raw, before, after",
    [
        ('{"summary": "把订单表改好", "edits": []}, "x"', '"edits": []}', ', "x"'),
        ('{"edits": ["订单" "客户"]}', '"订单" ', '"客户"]}'),
        ('{"summary": "订单",\n"edits": [{"名": 1,, "b": 2}]}', '{"名": 1,', ', "b": 2}]}'),
    ],
)
def test_the_error_quotes_the_text_around_the_broken_spot(raw, before, after):

    said = json_problem(raw)
    left, right = said.split("【出错处】")
    assert left.endswith(before) and right.startswith(after), said
    assert "line" in said and "column" in said


def test_the_quoted_text_is_short_however_long_the_arguments_are():
    assert len(json_problem(json.dumps({"summary": "字" * 9000}, ensure_ascii=False) + ",")) < 500


@pytest.mark.integration
def test_a_proposal_with_extra_brackets_becomes_a_card_without_a_retry(mcp):  # noqa: F811
    sid = new_session()
    script = Script(("tool", "propose_edit", RAW + "]}"), ("text", "不该出现"))
    with build_app(script, mcp) as client:
        sent = post(client, payload(sid, "改")).text
    assert script.calls == 1, retries(script)
    [part] = parts(sid)
    assert part["state"] == "output-available" and part["output"]["proposed"] is True
    assert "括号" in part["output"]["notes"][0]
    assert part["input"] == GOOD, "卡片靠存下来的入参显示：不能是 INVALID_JSON"
    assert "INVALID_JSON" not in sent


@pytest.mark.integration
def test_a_stray_summary_does_not_cost_a_retry(mcp):  # noqa: F811
    sid = new_session()
    args = {"summary": "改", "edits": [edit(summary="只改 SQL")]}
    script = Script(("tool", "propose_edit", args), ("text", "不该出现"))
    with build_app(script, mcp) as client:
        post(client, payload(sid, "改"))
    assert script.calls == 1, retries(script)
    [part] = parts(sid)
    assert part["input"]["edits"] == [edit()] and "只改 SQL" in part["output"]["notes"][0]


@pytest.mark.integration
def test_other_broken_json_is_sent_back_with_the_spot_and_a_clean_retry_has_no_notes(mcp):  # noqa: F811
    sid = new_session()
    script = Script(
        ("tool", "propose_edit", RAW + ', "再来一段": 1}', "same"),
        ("tool", "propose_edit", RAW, "same2"),
    )
    with build_app(script, mcp) as client:
        post(client, payload(sid, "改"))
    [told] = retries(script)
    assert "trailing characters" in told and '【出错处】, "再来一段": 1}' in told
    done = [p for p in parts(sid) if p["state"] == "output-available"]
    assert [p["output"] for p in done] == [{"proposed": True}]
