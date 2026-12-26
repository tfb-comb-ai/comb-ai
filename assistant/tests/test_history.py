from __future__ import annotations

import copy
import json
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest

from shuzi_assistant.history import (
    CLEANED,
    DECK_IMAGES_REPLAYED,
    TRUNCATION_MARKER,
    restore_for_replay,
    slim_for_replay,
    strip_for_storage,
    truncate_for_llm,
)
from shuzi_assistant.types import CapturedQuery

AMOUNT = "123456789012345678.129"
RESULT = {
    "data": [
        {"v.region": "华东", "v.amount": AMOUNT},
        {"v.region": "华北", "v.amount": "88.5"},
        {"v.region": "华南", "v.amount": "7"},
    ],
    "annotation": {"measures": {"v.amount": {}}, "dimensions": {"v.region": {}}},
}
REQUEST = {"model_id": "valuation", "view": "v", "query": {"measures": ["v.amount"]}}


def assistant_with(part: dict) -> list[dict]:
    return [
        {"id": "u1", "role": "user", "parts": [{"type": "text", "text": "各区域营收"}]},
        {"id": "a1", "role": "assistant", "parts": [part]},
    ]


def query_part(output) -> dict:
    return {
        "type": "tool-cube_query",
        "toolCallId": "call_1",
        "state": "output-available",
        "input": REQUEST,
        "output": output,
    }


def test_amounts_are_not_persisted_in_message_parts():
    stripped, captured = strip_for_storage(assistant_with(query_part(RESULT)))
    assert AMOUNT not in json.dumps(stripped, ensure_ascii=False)
    part = stripped[1]["parts"][0]
    assert part["input"] == REQUEST
    assert part["output"] == {
        "queryId": "call_1",
        "columns": ["v.region", "v.amount"],
        "rowCount": 3,
        "truncated": False,
    }
    [run] = captured
    assert AMOUNT in run.llm_text and run.request == REQUEST and run.row_count == 3


def test_round_trip_restores_exact_output():
    original = assistant_with(query_part(RESULT))
    stripped, captured = strip_for_storage(copy.deepcopy(original))
    runs = {c.query_id: SimpleNamespace(llm_text=c.llm_text) for c in captured}
    assert restore_for_replay(stripped, runs) == original


def test_missing_run_is_replayed_as_cleaned_placeholder():
    stripped, _ = strip_for_storage(assistant_with(query_part(RESULT)))
    restored = restore_for_replay(stripped, {})
    assert restored[1]["parts"][0]["output"] == "（历史查询结果已清理）"


def test_zero_rows_keep_columns_from_annotation():
    empty = {"data": [], "annotation": RESULT["annotation"]}
    stripped, captured = strip_for_storage(assistant_with(query_part(empty)))
    assert stripped[1]["parts"][0]["output"]["columns"] == ["v.region", "v.amount"]
    assert captured[0].row_count == 0


def test_other_tools_and_unfinished_calls_untouched():
    other = {
        "type": "tool-cube_list_models",
        "toolCallId": "c2",
        "state": "output-available",
        "input": {},
        "output": {"items": [{"id": "valuation"}]},
    }
    pending = {**query_part(None), "state": "input-available"}
    pending.pop("output")
    messages = [{"id": "a", "role": "assistant", "parts": [other, pending]}]
    stripped, captured = strip_for_storage(copy.deepcopy(messages))
    assert stripped == messages and captured == []


def test_captured_info_overrides_derivation_for_truncated_output():

    cut = '{"data":[{"v.region":"华东"' + TRUNCATION_MARKER
    run = CapturedQuery(
        query_id="call_1",
        request=REQUEST,
        columns=["v.region", "v.amount"],
        row_count=120_000,
        truncated=True,
        llm_text=cut,
    )
    stripped, captured = strip_for_storage(assistant_with(query_part(cut)), {"call_1": run})
    assert stripped[1]["parts"][0]["output"] == {
        "queryId": "call_1",
        "columns": ["v.region", "v.amount"],
        "rowCount": 120_000,
        "truncated": True,
    }
    assert captured == [run]

    restored = restore_for_replay(stripped, {"call_1": SimpleNamespace(llm_text=cut)})
    assert restored[1]["parts"][0]["output"] == cut


def test_truncate_for_llm_keeps_total_rows_and_marker():
    text, cut = truncate_for_llm("x" * 50, 100, 7)
    assert (text, cut) == ("x" * 50, False)
    text, cut = truncate_for_llm("x" * 500, 100, 120_000)
    assert cut is True
    assert (
        text.startswith("x" * 100) and "共 120000 行" in text and text.endswith(TRUNCATION_MARKER)
    )
    assert len(text) < 200


def test_replay_drops_results_older_than_max_age():

    now = datetime(2026, 10, 18, 12, 0, tzinfo=timezone.utc)
    stripped, captured = strip_for_storage(assistant_with(query_part(RESULT)))
    fresh = {
        c.query_id: SimpleNamespace(llm_text=c.llm_text, executed_at=now - timedelta(hours=1))
        for c in captured
    }
    stale = {
        c.query_id: SimpleNamespace(llm_text=c.llm_text, executed_at=now - timedelta(hours=25))
        for c in captured
    }
    limit = timedelta(hours=24)

    restored = restore_for_replay(copy.deepcopy(stripped), fresh, max_age=limit, now=now)
    assert restored[1]["parts"][0]["output"] == RESULT
    dropped = restore_for_replay(copy.deepcopy(stripped), stale, max_age=limit, now=now)
    assert dropped[1]["parts"][0]["output"] == CLEANED
    assert AMOUNT not in json.dumps(dropped, ensure_ascii=False)


def test_ids_already_taken_are_renamed_and_the_part_follows():

    messages = assistant_with(query_part(RESULT))
    stripped, runs = strip_for_storage(messages, None, taken={"call_1"})
    [run] = runs
    part = stripped[1]["parts"][0]
    assert run.query_id != "call_1" and run.query_id.startswith("call_1")
    assert part["toolCallId"] == run.query_id == part["output"]["queryId"]


@pytest.mark.parametrize(
    "previous,current",
    [(None, "test-one"), ("test-one", None), ("test-one", "test-two")],
)
def test_replay_drops_query_results_from_another_viewing_environment(previous, current):
    stripped, captured = strip_for_storage(assistant_with(query_part(RESULT)))
    run = SimpleNamespace(llm_text=captured[0].llm_text, request={"_environment_id": previous})
    restored = restore_for_replay(stripped, {"call_1": run}, environment_id=current)
    assert restored[1]["parts"][0]["output"] == CLEANED
    assert AMOUNT not in json.dumps(restored, ensure_ascii=False)


@pytest.mark.parametrize("environment", [None, "test-one"])
def test_replay_keeps_query_results_in_the_same_viewing_environment(environment):
    stripped, captured = strip_for_storage(assistant_with(query_part(RESULT)))
    run = SimpleNamespace(llm_text=captured[0].llm_text, request={"_environment_id": environment})
    restored = restore_for_replay(stripped, {"call_1": run}, environment_id=environment)
    assert restored[1]["parts"][0]["output"] == RESULT


def test_legacy_query_without_environment_marker_is_production_only():
    stripped, captured = strip_for_storage(assistant_with(query_part(RESULT)))
    run = SimpleNamespace(llm_text=captured[0].llm_text, request=REQUEST)
    production = restore_for_replay(copy.deepcopy(stripped), {"call_1": run})
    testing = restore_for_replay(stripped, {"call_1": run}, environment_id="test-one")
    assert production[1]["parts"][0]["output"] == RESULT
    assert testing[1]["parts"][0]["output"] == CLEANED


def compare_part(output) -> dict:
    return {
        "type": "tool-cube_compare",
        "toolCallId": "call_1",
        "state": "output-available",
        "input": {"model_id": "valuation", "view": "v"},
        "output": output,
    }


def test_compare_output_becomes_a_reference_that_carries_the_compiled_request():

    from tests.support.compare import COMPARE_RESULT, COMPILED

    stripped, captured = strip_for_storage(assistant_with(compare_part(COMPARE_RESULT)))
    part = stripped[1]["parts"][0]
    assert part["output"] == {
        "queryId": "call_1",
        "columns": ["v.region", "v.x_cur", "v.x_prev", "x_c0", "x_c3"],
        "rowCount": 2,
        "truncated": False,
        "request": COMPILED,
    }
    assert "13.5" not in json.dumps(stripped, ensure_ascii=False)
    assert captured[0].request == COMPILED


def test_compare_without_a_captured_summary_or_request_is_not_stored_as_a_rerunnable_query():
    from tests.support.compare import COMPARE_RESULT

    broken = {k: v for k, v in COMPARE_RESULT.items() if k != "request"}
    stripped, _ = strip_for_storage(assistant_with(compare_part(broken)))
    assert "request" not in stripped[1]["parts"][0]["output"]


def test_replay_drops_page_kit_results_and_superseded_page_texts_but_keeps_pairs():

    from shuzi_assistant.history import KIT_REPLAYED, OLD_PAGE, slim_for_replay

    def write(call: str, artifact: str, content: str) -> dict:
        return {
            "type": "tool-write_artifact",
            "toolCallId": call,
            "state": "output-available",
            "input": {"kind": "html", "title": "看板", "content": content},
            "output": {"artifact_id": artifact, "version": 1, "kind": "html", "title": "看板"},
        }

    kit = {
        "type": "tool-page_kit",
        "toolCallId": "k1",
        "state": "output-available",
        "input": {"component": "kpi"},
        "output": {"components": [{"key": "kpi@1", "props": ["很长"]}]},
    }
    messages = [
        {"id": "a1", "role": "assistant", "parts": [kit, write("w1", "A", "<html>v1</html>")]},
        {"id": "u2", "role": "user", "parts": [{"type": "text", "text": "改一下"}]},
        {
            "id": "a2",
            "role": "assistant",
            "parts": [write("w2", "A", "<html>v2</html>"), write("w3", "B", "<html>b</html>")],
        },
    ]
    out = slim_for_replay(messages)
    parts = [p for m in out for p in m["parts"] if p["type"] != "text"]
    assert [p["toolCallId"] for p in parts] == ["k1", "w1", "w2", "w3"]
    assert parts[0]["output"] == KIT_REPLAYED and parts[0]["input"] == {"component": "kpi"}
    assert parts[1]["input"]["content"] == OLD_PAGE and parts[1]["output"]["artifact_id"] == "A"
    assert parts[2]["input"]["content"] == "<html>v2</html>"
    assert parts[3]["input"]["content"] == "<html>b</html>"


def _tool(kind: str, call: str, args, output, state: str = "output-available") -> dict:
    part = {"type": f"tool-{kind}", "toolCallId": call, "state": state, "input": args}
    if state == "output-error":
        part["errorText"] = output
    else:
        part["output"] = output
    return part


def _calls(messages: list[dict]) -> list[tuple[str, str]]:
    return [(p["type"], p["toolCallId"]) for m in messages for p in m["parts"] if "toolCallId" in p]


def test_replay_drops_earlier_skill_bodies_and_command_lists_but_keeps_pairs():

    from shuzi_assistant.history import COMMANDS_REPLAYED, SKILL_REPLAYED, slim_for_replay

    skill = _tool("load_skill", "s1", {"name": "gridcraft"}, "# 表格（GridCraft）怎么改\n" * 400)
    forced = _tool("load_skill", "skill-ab12", {"name": "wordcraft"}, "正文" * 4000)
    commands = _tool("office_commands", "c1", {"format": "xlsx", "search": "sort"}, {"hits": "长"})
    messages = [{"id": "a1", "role": "assistant", "parts": [skill, forced, commands]}]
    out = slim_for_replay(copy.deepcopy(messages))
    assert _calls(out) == _calls(messages)
    parts = out[0]["parts"]
    assert parts[0]["output"] == SKILL_REPLAYED.format(name="gridcraft")
    assert parts[0]["input"] == {"name": "gridcraft"}
    assert parts[1]["output"] == SKILL_REPLAYED.format(name="wordcraft")
    assert parts[2]["output"] == COMMANDS_REPLAYED


def test_replay_compresses_office_proposals_to_what_was_proposed():

    from shuzi_assistant.history import slim_for_replay

    values = [["日期", "收盘价"]] + [[f"2026-01-{i:02d}", f"{i}.500000"] for i in range(1, 300)]
    change = {
        "command": "range.setValues",
        "params": {"range": "Sheet1!A1:B300", "values": values, "parse": False},
        "source": {"query_id": "q1", "columns": ["v.day", "v.close"], "header": True},
    }
    bold = {"command": "home.bold", "params": {"range": "A1:B1", "on": True}}
    args = {
        "summary": "写入行情",
        "artifact_id": "f1",
        "base_version": 3,
        "changes": [change, bold],
    }
    output = {
        "proposed": True,
        "artifact_id": "f1",
        "format": "xlsx",
        "base_version": 3,
        "app": "gridcraft",
        "changes": [change, bold],
        "sources": {"q1": {"model_id": "m", "view": "v", "query": {"measures": ["v.close"]}}},
    }
    failed = _tool("office_propose", "p0", json.dumps(args), "第 120 行对不上", "output-error")
    messages = [
        {
            "id": "a1",
            "role": "assistant",
            "parts": [failed, _tool("office_propose", "p1", copy.deepcopy(args), output)],
        }
    ]
    before = len(json.dumps(messages, ensure_ascii=False))
    out = slim_for_replay(copy.deepcopy(messages))
    assert _calls(out) == _calls(messages)
    bad, good = out[0]["parts"]
    assert len(bad["input"]) < 300 and bad["errorText"] == "第 120 行对不上"
    for brief in (good["input"]["changes"], good["output"]["changes"]):
        assert brief[0]["params"]["values"] == "（300 行 × 2 列，值不再重放）"
        assert brief[0]["params"]["range"] == "Sheet1!A1:B300"
        assert brief[0]["source"] == change["source"] and brief[1] == bold
    assert good["input"]["summary"] == "写入行情" and good["input"]["base_version"] == 3
    assert good["output"]["sources"] == ["q1"]
    assert len(json.dumps(out, ensure_ascii=False)) < before / 10

    assert messages[0]["parts"][1]["output"]["changes"][0]["params"]["values"] == values


def test_replay_drops_office_reads_of_superseded_versions_and_repeats():

    from shuzi_assistant.history import READ_REPEATED, slim_for_replay

    def read(call, version, latest, rng, cells):
        out = {"artifact_id": "f1", "format": "xlsx", "version": version, "latest_version": latest}
        return _tool("office_read", call, {"artifact_id": "f1", "range": rng}, {**out, **cells})

    messages = [
        {
            "id": "a1",
            "role": "assistant",
            "parts": [
                read("r1", 1, 1, "S!A1:B9", {"cells": "旧"}),
                read("r2", 2, 2, "S!A1:B9", {"cells": "新"}),
                read("r3", 2, 2, "S!A1:B9", {"cells": "新"}),
                read("r4", 2, 2, "S!C1:C9", {"cells": "别处"}),
            ],
        }
    ]
    out = slim_for_replay(copy.deepcopy(messages))
    parts = out[0]["parts"]
    assert _calls(out) == _calls(messages)
    assert "第 1 版" in parts[0]["output"]["replayed"] and parts[0]["output"]["version"] == 1
    assert parts[1]["output"]["replayed"] == READ_REPEATED
    assert parts[2]["output"]["cells"] == "新" and parts[3]["output"]["cells"] == "别处"


def test_replay_drops_earlier_reasoning_and_outlines_listed_models():

    from shuzi_assistant.history import MODELS_REPLAYED, slim_for_replay

    models = {
        "items": [
            {
                "id": "valuation",
                "name": "估值",
                "description": "很长的说明" * 50,
                "space_id": "s1",
                "space_name": "经营",
                "timezone": "Asia/Shanghai",
                "views": [
                    {
                        "name": "sales",
                        "title": "销售",
                        "description": "说明" * 30,
                        "measures": 12,
                        "dimensions": 8,
                    }
                ],
            }
        ]
    }
    messages = [
        {
            "id": "a1",
            "role": "assistant",
            "parts": [
                {"type": "step-start"},
                {"type": "reasoning", "text": "先想一想" * 500, "state": "done"},
                _tool("cube_list_models", "m1", {}, models),
                {"type": "text", "text": "好的"},
            ],
        },
        {"id": "u2", "role": "user", "parts": [{"type": "text", "text": "继续"}]},
    ]
    out = slim_for_replay(copy.deepcopy(messages))
    assert [p["type"] for p in out[0]["parts"]] == ["step-start", "tool-cube_list_models", "text"]
    listed = out[0]["parts"][1]["output"]
    assert listed == {
        "items": [
            {
                "id": "valuation",
                "name": "估值",
                "space_name": "经营",
                "timezone": "Asia/Shanghai",
                "views": [{"name": "sales", "title": "销售"}],
            }
        ],
        "note": MODELS_REPLAYED,
    }

    odd = [{"id": "x", "role": "assistant", "parts": [_tool("cube_list_models", "m2", {}, "坏")]}]
    assert slim_for_replay(copy.deepcopy(odd)) == odd


def test_earlier_query_results_are_replayed_only_up_to_the_replay_limit():

    rows = [[f"2025-10-{i:02d}", f"{i}00.000000"] for i in range(1, 300)]
    text = json.dumps(
        {"query_id": "call_1", "columns": ["v.d", "v.a"], "rows": rows, "row_count": 299}
    )
    stripped = [
        {
            "role": "assistant",
            "parts": [
                {
                    "type": "tool-cube_query",
                    "state": "output-available",
                    "output": {"queryId": "call_1"},
                }
            ],
        }
    ]
    run = SimpleNamespace(llm_text=text, request={})

    plain = restore_for_replay(copy.deepcopy(stripped), {"call_1": run}, limit=1000)
    assert plain[0]["parts"][0]["output"] == json.loads(text)
    stripped[0]["parts"].append(
        {
            "type": "tool-office_propose",
            "state": "output-available",
            "input": {
                "changes": [{"command": "range.setValues", "source": {"query_id": "call_1"}}]
            },
            "output": {},
        }
    )
    out = restore_for_replay(copy.deepcopy(stripped), {"call_1": run}, limit=1000)
    shown = out[0]["parts"][0]["output"]
    assert len(json.dumps(shown, ensure_ascii=False)) <= 1000
    assert shown["rows"] == rows[: len(shown["rows"])] and shown["rows"]
    assert "共 299 行" in shown["truncated"] and "office_read" in shown["truncated"]

    whole = restore_for_replay(copy.deepcopy(stripped), {"call_1": run})
    assert whole[0]["parts"][0]["output"] == json.loads(text)
    roomy = restore_for_replay(copy.deepcopy(stripped), {"call_1": run}, limit=10**6)
    assert roomy[0]["parts"][0]["output"] == json.loads(text)


def test_failed_calls_from_earlier_turns_keep_only_the_start_of_their_arguments_and_error():

    from shuzi_assistant.history import slim_for_replay

    raw = '{"changes": [' + ", ".join(['{"command": "range.setValues"}'] * 400)
    messages = [
        {
            "role": "assistant",
            "parts": [
                {
                    "type": "tool-office_propose",
                    "state": "output-error",
                    "input": {"INVALID_JSON": raw},
                    "errorText": "1 validation error: Invalid JSON ... input: " + raw,
                },
                {
                    "type": "tool-cube_values",
                    "state": "output-available",
                    "input": {"view": "v"},
                    "output": {"values": ["x" * 2000]},
                },
            ],
        }
    ]
    out = slim_for_replay(copy.deepcopy(messages))
    failed, ok = out[0]["parts"]
    assert (
        len(failed["input"]["INVALID_JSON"]) < 400 and "不再重放" in failed["input"]["INVALID_JSON"]
    )
    assert len(failed["errorText"]) < 700 and failed["errorText"].startswith("1 validation error")
    assert ok == messages[0]["parts"][1]


async def test_a_failed_call_replays_short_even_with_the_structured_retry_errors_alongside():

    from pydantic import TypeAdapter
    from pydantic_ai import Agent
    from pydantic_ai.messages import ModelResponse, TextPart, ToolCallPart, ToolReturnPart
    from pydantic_ai.models.function import FunctionModel
    from pydantic_ai.ui.vercel_ai import VercelAIAdapter
    from pydantic_ai.ui.vercel_ai.request_types import UIMessage

    from shuzi_assistant.history import slim_for_replay

    raw = '{"changes": [' + ", ".join(['{"command": "range.setValues"}'] * 400)
    calls = iter(
        [
            ModelResponse(parts=[ToolCallPart("office_propose", raw, tool_call_id="c1")]),
            ModelResponse(parts=[TextPart("好")]),
        ]
    )
    agent = Agent(FunctionModel(lambda _m, _i: next(calls)), output_type=[str, type(None)])

    @agent.tool_plain
    def office_propose(changes: list[dict]) -> str:  # noqa: ARG001
        """提议"""
        return "ok"

    result = await agent.run("改一下")
    ui = [
        m.model_dump(by_alias=True, exclude_none=True)
        for m in VercelAIAdapter.dump_messages(result.new_messages(), sdk_version=6)
    ]
    replayed = VercelAIAdapter.load_messages(
        TypeAdapter(list[UIMessage]).validate_python(slim_for_replay(copy.deepcopy(ui)))
    )
    [failed] = [p for m in replayed for p in m.parts if isinstance(p, ToolReturnPart)]
    sent = failed.model_response_str()
    assert len(sent) < 800 and "不再重放" in sent, sent[:200]
    assert sent.startswith('{"error":')


def test_deck_thumbnails_are_not_replayed_but_the_findings_are():

    from pydantic_ai.messages import BinaryContent

    from shuzi_assistant.deck_tools import drop_images

    result = {
        "created": True,
        "slides": 3,
        "render": {"status": "ok", "visual_check": "已渲染每一页"},
        "thumbnails": [{"slide": 1, "sha256": "a" * 64, "url": "/x"}],
        "findings": [{"code": "tight", "slide": 2, "message": "第 2 页字很挤"}],
        "images": "附上第 1、2 页的渲染图",
    }
    part = {
        "type": "tool-deck_create",
        "toolCallId": "d1",
        "state": "output-available",
        "input": {"spec": {"title": "回顾"}},
        "output": [result, BinaryContent(b"\x89PNG", media_type="image/png")],
    }
    stored = drop_images(assistant_with(part))
    replayed = slim_for_replay(copy.deepcopy(stored))
    out = replayed[1]["parts"][0]["output"]
    assert isinstance(out, dict) and "PNG" not in json.dumps(out, default=str)
    assert out["findings"] == result["findings"] and out["render"] == result["render"]
    assert out["thumbnails"] == result["thumbnails"] and out["images"] == DECK_IMAGES_REPLAYED


def test_fidelity_losses_in_receipts_and_propose_results_survive_replay():

    receipt = (
        '[[edit-receipt]] {"kind": "office", "status": "applied", "problems": '
        '["存出的新一版里丢了：图表 2 个（月度销售）"], "fidelity": "lossy", '
        '"lost": [{"kind": "chart", "count": 2, "where": "月度销售"}], "warnings": ["dropped x14"]}'
    )
    propose = {
        "type": "tool-office_propose",
        "toolCallId": "p1",
        "state": "output-available",
        "input": {"changes": [{"command": "home.bold", "params": {"range": "A1"}}]},
        "output": {"proposed": True, "fidelity": "lossy", "lost": [{"kind": "chart"}],
                   "warnings": ["w"], "changes": [{"command": "home.bold", "params": {}}]},
    }  # fmt: skip
    messages = [
        *assistant_with(propose),
        {"id": "u2", "role": "user", "parts": [{"type": "text", "text": receipt}]},
    ]
    replayed = slim_for_replay(copy.deepcopy(messages))
    assert replayed[2]["parts"][0]["text"] == receipt
    out = replayed[1]["parts"][0]["output"]
    assert out["fidelity"] == "lossy" and out["lost"] and out["warnings"] == ["w"]
