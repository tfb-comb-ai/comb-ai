from __future__ import annotations

import json
from dataclasses import replace

import pytest
from pydantic_ai import Agent
from pydantic_ai.messages import ToolReturnPart, is_retry

from shuzi_assistant.agent import build_agent
from shuzi_assistant.auth import Principal
from shuzi_assistant.history import TRUNCATION_MARKER, query_reference
from shuzi_assistant.toolsets import (
    QueryCapture,
    compact_schema,
    drop_empty,
    platform_toolset,
    repair_query_args,
)
from shuzi_assistant.types import CapturedQuery
from tests.support.compare import COMPARE_ARGS, COMPARE_RESULT, COMPILED
from tests.support.scripted_model import Script
from tests.support.servers import serve
from tests.support.stub_mcp import make_app

QUERY = ("tool", "cube_query", {"model_id": "valuation"})
ME = Principal(tenant_id="default", actor_id="u1", role="viewer", display_name="u1", token="tok-1")


def returns(script: Script) -> list:

    parts = script.received[-1][-1].parts
    return [p for p in parts if isinstance(p, ToolReturnPart) or is_retry(p)]


async def run(script: Script, url: str, *, limit: int = 30_000):
    capture = QueryCapture()
    toolset = platform_toolset(ME, platform_url=url, limit=limit, capture=capture)
    result = await build_agent(script.model()).run("各区域营收", toolsets=[toolset])
    return result, capture


async def test_small_result_passes_through_unchanged_and_is_captured():
    seen: list = []
    structured = {"data": [{"v.a": "1.5"}], "annotation": {"measures": {"v.a": {}}}}
    app = make_app(seen, call_result={"content": [], "structuredContent": structured})
    with serve(app) as url:
        script = Script(QUERY, ("text", "共 1.5"))
        result, capture = await run(script, url)
    assert result.output == "共 1.5"

    assert returns(script)[0].content == {
        "query_id": "call_1",
        "columns": ["v.a"],
        "rows": [["1.5"]],
        "row_count": 1,
    }
    run_ = capture.runs["call_1"]
    assert (run_.columns, run_.row_count, run_.truncated) == (["v.a"], 1, False)
    assert run_.request == {"model_id": "valuation", "_environment_id": None}
    assert {e["authorization"] for e in seen} == {"Bearer tok-1"}


async def test_each_run_forwards_its_environment_and_captures_it_without_changing_tool_input():
    seen: list = []
    structured = {"data": [{"v.a": "1"}], "annotation": {}}
    with serve(make_app(seen, call_result={"content": [], "structuredContent": structured})) as url:
        for environment in (None, "test-one", "test-two"):
            seen.clear()
            principal = replace(ME, environment_id=environment)
            capture = QueryCapture()
            toolset = platform_toolset(principal, platform_url=url, limit=30_000, capture=capture)
            script = Script(QUERY, ("text", "ok"))
            result = await build_agent(script.model()).run("各区域营收", toolsets=[toolset])
            assert result.output == "ok"
            assert {entry["environment"] for entry in seen} == {environment}
            assert "tools/call" in {entry["method"] for entry in seen}
            assert capture.runs["call_1"].request == {
                "model_id": "valuation",
                "_environment_id": environment,
            }
            assert QUERY[2] == {"model_id": "valuation"}


async def test_cube_query_result_is_captured_and_truncated_for_model():
    rows = [{"v.a": str(i)} for i in range(5000)]
    structured = {"data": rows, "annotation": {"measures": {"v.a": {}}}}
    app = make_app([], call_result={"content": [], "structuredContent": structured})
    with serve(app) as url:
        script = Script(QUERY, ("text", "好"))
        _, capture = await run(script, url, limit=500)
    sent = returns(script)[0].content

    assert (
        sent["truncated"].startswith("共 5000 行，只给了前 ")
        and TRUNCATION_MARKER in sent["truncated"]
    )
    assert sent["rows"] == [[str(i)] for i in range(len(sent["rows"]))] and sent["rows"]

    assert f"query.offset 上加 {len(sent['rows'])} 再查" in sent["truncated"]
    assert len(json.dumps(sent, ensure_ascii=False)) <= 500
    run_ = capture.runs["call_1"]
    assert run_.row_count == 5000 and run_.truncated is True and run_.columns == ["v.a"]
    assert json.loads(run_.llm_text) == sent


async def test_other_tools_are_not_captured():
    with serve(make_app([])) as url:
        script = Script(("tool", "cube_list_models", {}), ("text", "ok"))
        _, capture = await run(script, url)
    assert capture.runs == {}


async def test_an_oversized_result_from_any_other_tool_is_capped_with_a_paging_hint():

    big = {"items": ["数" * 100] * 50}
    app = make_app([], call_result={"content": [], "structuredContent": big})
    with serve(app) as url:
        script = Script(("tool", "cube_list_models", {}), ("text", "ok"))
        await run(script, url, limit=500)
        sent = returns(script)[0].content
        assert isinstance(sent, str) and len(sent) < 1200 and "part / offset" in sent
        script = Script(("tool", "cube_list_models", {}), ("text", "ok"))
        await run(script, url)
        assert returns(script)[0].content == big, "没超的原样给"


async def test_tool_error_text_returns_to_model_and_run_finishes():
    with serve(make_app([], call_error="模型 valuation 不存在或无权访问")) as url:
        script = Script(QUERY, ("text", "没有权限，换个模型试试"))
        result, _ = await run(script, url)
    assert result.output == "没有权限，换个模型试试"
    [retry] = returns(script)
    assert is_retry(retry) and "无权访问" in str(retry.content)


async def test_measure_filter_on_a_dimension_is_retried_not_abandoned():

    reason = "measureFilter 只能用在度量上：['sales_overview.region']"
    bad = {
        "model_id": "valuation",
        "query": {
            "measures": ["sales_overview.net_revenue"],
            "filters": [{"member": "sales_overview.region", "operator": "measureFilter"}],
        },
    }
    seen: list = []
    with serve(make_app(seen, call_error=reason)) as url:
        script = Script(("tool", "cube_query", bad), ("text", "改成按区域筛选"))
        result, _ = await run(script, url)
    assert result.output == "改成按区域筛选"
    [retry] = returns(script)
    assert is_retry(retry) and "只能用在度量上" in str(retry.content)

    [call] = [e["params"] for e in seen if e["method"] == "tools/call"]
    assert call["arguments"]["query"]["filters"] == bad["query"]["filters"]


async def test_engine_failure_is_a_failed_result_that_does_not_burn_the_retry_budget():

    failure = {"content": [{"type": "text", "text": "查询引擎返回 HTTP 500"}], "isError": True}
    with serve(make_app([], call_result=failure)) as url:
        script = Script(QUERY, QUERY, QUERY, QUERY, ("text", "查询服务暂时出错，请联系管理员"))
        result, capture = await run(script, url)

    assert result.output.startswith("查询服务暂时不可用，本轮已停止重复尝试。")
    assert "「cube_query」：查询引擎返回 HTTP 500" in result.output
    assert script.calls == 1, "终止型查询失败后不应再次调用模型或查询工具"
    assert not any(is_retry(p) for p in returns(script))
    assert all("HTTP 500" in str(p.content) for p in returns(script))
    assert capture.runs == {}


@pytest.mark.parametrize(
    "text",
    [
        "该语义模型尚未发布或不可访问",
        "查询引擎返回 HTTP 400",
        "平台以后新加的 cube_ 工具说的别的原因",
        "行权限检查没有通过：查询引擎返回 HTTP 500：Error: 语义模型不存在或不可访问",
    ],
)
async def test_a_cube_failure_that_is_not_an_outage_goes_back_to_the_model(text):

    failure = {"content": [{"type": "text", "text": text}], "isError": True}
    with serve(make_app([], call_result=failure)) as url:
        script = Script(QUERY, ("text", "换个写法接着查"))
        result, _ = await run(script, url)
    assert result.output == "换个写法接着查"
    [failed] = returns(script)
    assert not is_retry(failed) and text in str(failed.content)


async def test_a_query_the_database_keeps_refusing_stops_with_its_reason():

    failure = {"content": [{"type": "text", "text": "查询引擎返回 HTTP 400"}], "isError": True}
    steps = [("tool", "cube_query", {"model_id": f"m{i}"}) for i in range(4)]
    with serve(make_app([], call_result=failure)) as url:
        script = Script(*steps, ("text", "不会走到这里"))
        result, _ = await run(script, url)
    assert script.calls == 2 and "查询引擎返回 HTTP 400" in result.output
    assert not result.output.startswith("查询服务暂时不可用")


@pytest.mark.parametrize(
    "text",
    [
        "无法连接查询引擎",
        "查询引擎未遵守分页上限",
        "查询结果结构包含重复列别名",
        "查询结果行与结构列数不一致",
    ],
)
@pytest.mark.parametrize("tool", ["cube_query", "factory_status"])
async def test_an_outage_stops_the_turn_whatever_the_tool_is_called(text, tool):

    failure = {"content": [{"type": "text", "text": text}], "isError": True}
    args = {"model_id": "m"} if tool == "cube_query" else {"kind": "dataset", "code": "sales"}
    with serve(make_app([], call_result=failure)) as url:
        script = Script(("tool", tool, args), ("text", "不会走到这里"))
        result, _ = await run(script, url)
    assert script.calls == 1 and f"「{tool}」：{text}" in result.output


async def test_a_tool_the_platform_keeps_refusing_stops_before_the_step_limit():

    denied = {"content": [{"type": "text", "text": "没有这个数据集的查看权限"}], "isError": True}
    steps = [("tool", "factory_status", {"kind": "dataset", "code": f"d{i}"}) for i in range(10)]
    with serve(make_app([], call_result=denied)) as url:
        script = Script(*steps, ("text", "不会走到这里"))
        result, _ = await run(script, url)
    assert script.calls == 6
    assert "「factory_status」连续 6 次被拒绝" in result.output and "查看权限" in result.output


ENGINE_TIMEOUT = (
    'Query took too long {"error": {"code": "UPSTREAM_UNAVAILABLE", "message": "x", '
    '"retryable": false, "details": {"reason": "engine_timeout"}}}'
)


STILL_RUNNING = (
    "查询还没算完（视图 v）：这次等了 60 秒，查询引擎已经收下这条查询，还在后台排队或执行。"
)


@pytest.mark.parametrize("text", ["查询超时", STILL_RUNNING, ENGINE_TIMEOUT])
async def test_one_query_timeout_goes_back_to_the_model_a_second_one_stops(text):

    timeout = {"content": [{"type": "text", "text": text}], "isError": True}
    with serve(make_app([], call_result=timeout)) as url:
        script = Script(QUERY, ("text", "那张表太大没算出来，其余视图的范围如下"))
        result, _ = await run(script, url)
        assert result.output == "那张表太大没算出来，其余视图的范围如下"
        [failed] = returns(script)
        assert not is_retry(failed) and text[:4] in str(failed.content)

        script = Script(QUERY, QUERY, ("text", "不会走到这里"))
        result, _ = await run(script, url)

        assert result.output.startswith("这一轮的查询连着超时了") and "缩小" in result.output
        assert script.calls == 2


async def test_truncated_result_still_starts_with_the_query_id():
    rows = [{"v.a": str(i)} for i in range(5000)]
    structured = {"data": rows, "annotation": {}}
    app = make_app([], call_result={"content": [], "structuredContent": structured})
    with serve(app) as url:
        script = Script(QUERY, ("text", "好"))
        await run(script, url, limit=500)
    sent = returns(script)[0].content
    assert next(iter(sent)) == "query_id" and sent["query_id"] == "call_1"


async def test_provider_reusing_a_call_id_gets_a_unique_query_id_the_model_can_cite():

    structured = {"data": [{"v.a": "1"}], "annotation": {"measures": {"v.a": {}}}}
    app = make_app([], call_result={"content": [], "structuredContent": structured})
    with serve(app) as url:
        capture = QueryCapture(taken={"call_1"})
        toolset = platform_toolset(ME, platform_url=url, limit=30_000, capture=capture)
        script = Script(
            ("tool", "cube_query", {"model_id": "a"}, "call_1"),
            ("tool", "cube_query", {"model_id": "b"}, "call_1"),
            ("text", "好"),
        )
        await Agent(script.model()).run("问", toolsets=[toolset])
    assert list(capture.runs) == ["call_1~2", "call_1~3"]
    shown = [
        p.content for m in script.received[-1] for p in m.parts if isinstance(p, ToolReturnPart)
    ]
    assert [s["query_id"] for s in shown] == ["call_1~2", "call_1~3"]
    assert [capture.runs[i].request["model_id"] for i in capture.runs] == ["a", "b"]

    assert [r.query_id for r in capture.by_call["call_1"]] == ["call_1~2", "call_1~3"]


async def test_a_conversation_bound_to_a_space_sends_it_on_every_platform_call():

    seen: list = []
    structured = {"data": [{"v.a": "1"}], "annotation": {}}
    with serve(make_app(seen, call_result={"content": [], "structuredContent": structured})) as url:
        for space in ("space-1", None):
            seen.clear()
            toolset = platform_toolset(
                ME, platform_url=url, limit=30_000, capture=QueryCapture(), space_id=space
            )
            script = Script(QUERY, ("text", "ok"))
            assert (await build_agent(script.model()).run("各区域营收", toolsets=[toolset])).output
            assert {entry["space"] for entry in seen} == {space}


COMPARE = ("tool", "cube_compare", COMPARE_ARGS)


async def test_compare_is_captured_with_its_compiled_request():

    with serve(
        make_app([], call_result={"content": [], "structuredContent": COMPARE_RESULT})
    ) as url:
        script = Script(COMPARE, ("text", "华东涨得最多"))
        result, capture = await run(script, url)
    assert result.output == "华东涨得最多"
    run_ = capture.runs["call_1"]
    assert run_.request == {**COMPILED, "_environment_id": None}
    assert (run_.columns, run_.row_count, run_.truncated) == (
        ["v.region", "v.x_cur", "v.x_prev", "x_c0", "x_c3"],
        2,
        False,
    )

    shown = returns(script)[0].content
    assert shown["query_id"] == "call_1"
    assert [dict(zip(shown["columns"], row, strict=True)) for row in shown["rows"]] == (
        COMPARE_RESULT["data"]
    )
    assert "request" not in shown and shown["notes"] == []
    assert run_.llm_text and "overlay" not in run_.llm_text


async def test_compare_without_request_is_a_tool_failure():

    broken = {k: v for k, v in COMPARE_RESULT.items() if k != "request"}
    with serve(make_app([], call_result={"content": [], "structuredContent": broken})) as url:
        script = Script(COMPARE, ("text", "这次对比没有拿到结果"))
        result, capture = await run(script, url)

    assert result.output == "这次对比没有拿到结果"
    [failed] = returns(script)
    assert not is_retry(failed) and "无法保存和重跑" in str(failed.content)
    assert capture.runs == {}


async def test_a_failed_factory_tool_result_is_shown_as_a_failure_not_retried():

    denied = {"content": [{"type": "text", "text": "没有这个数据集的查看权限"}], "isError": True}
    step = ("tool", "factory_status", {"kind": "dataset", "code": "sales"})
    with serve(make_app([], call_result=denied)) as url:
        script = Script(step, step, ("text", "你没有这个数据集的查看权限"))
        result, _ = await run(script, url)
    assert result.output == "你没有这个数据集的查看权限"
    assert not any(is_retry(p) for p in returns(script))
    assert all("查看权限" in str(p.content) for p in returns(script))


WRONG_LEVEL = {
    "model_id": "m",
    "view": "v",
    "query": {"measures": ["v.a"], "overlay": {"calculations": [{"name": "x_share"}]}},
}


async def test_overlay_written_inside_query_is_moved_to_the_top_level():

    seen: list = []
    structured = {"data": [{"v.a": "1"}], "annotation": {}}
    with serve(make_app(seen, call_result={"content": [], "structuredContent": structured})) as url:
        script = Script(("tool", "cube_query", WRONG_LEVEL), ("text", "好"))
        _, capture = await run(script, url)
    [call] = [e["params"] for e in seen if e["method"] == "tools/call"]
    assert call["arguments"]["overlay"] == {"calculations": [{"name": "x_share"}]}
    assert "overlay" not in call["arguments"]["query"]
    sent = returns(script)[0].content
    assert "overlay" in sent["notes"][0]
    run_ = capture.runs["call_1"]
    assert run_.repaired and "overlay" in run_.request and "overlay" not in run_.request["query"]


def test_repair_query_args_leaves_a_correct_call_alone():
    args = {"model_id": "m", "view": "v", "query": {"measures": ["v.a"]}, "overlay": {}}
    assert repair_query_args("cube_query", args) == (args, [])
    assert repair_query_args("code_get", {"query": {"overlay": {}}}) == (
        {"query": {"overlay": {}}},
        [],
    )


def test_both_places_given_is_not_repaired():
    both = {**WRONG_LEVEL, "overlay": {"calculations": []}}
    assert repair_query_args("cube_query", both) == (both, [])


def test_a_repaired_query_reference_carries_the_request_for_rerunning():
    run_ = CapturedQuery(
        "q1",
        {"model_id": "m", "overlay": {}, "_environment_id": None},
        [],
        0,
        False,
        "{}",
        repaired=True,
    )
    assert query_reference(run_)["request"] == {"model_id": "m", "overlay": {}}
    assert "request" not in query_reference(replace(run_, repaired=False))


def test_a_time_dimension_written_into_dimensions_moves_to_time_dimensions():

    args = {
        "model_id": "m",
        "view": "v",
        "query": {
            "measures": ["v.a"],
            "dimensions": ["v.region", {"dimension": "v.day", "granularity": "month"}],
        },
    }
    fixed, notes = repair_query_args("cube_query", args)
    assert fixed["query"]["dimensions"] == ["v.region"]
    assert fixed["query"]["timeDimensions"] == [{"dimension": "v.day", "granularity": "month"}]
    assert len(notes) == 1 and "timeDimensions" in notes[0]
    assert args["query"]["dimensions"][1] == {"dimension": "v.day", "granularity": "month"}


def test_a_time_dimension_already_in_time_dimensions_is_left_for_the_platform():
    args = {
        "query": {
            "dimensions": [{"dimension": "v.day", "granularity": "month"}],
            "timeDimensions": [{"dimension": "v.day", "dateRange": ["2026-01-01", "2026-01-31"]}],
        }
    }
    assert repair_query_args("cube_query", args) == (args, [])


def test_moving_a_time_dimension_keeps_its_date_range():

    obj = {"dimension": "v.day", "granularity": "month", "dateRange": ["2026-08-01", "2026-09-30"]}
    fixed, _ = repair_query_args(
        "cube_query", {"query": {"measures": ["v.a"], "dimensions": [obj]}}
    )
    assert fixed["query"]["timeDimensions"] == [obj]


def test_overlay_measures_become_the_output_when_the_query_selects_nothing():

    args = {
        "model_id": "m",
        "view": "yeji_all_view",
        "query": {
            "limit": 5,
            "filters": [{"member": "yeji_all_view.month_key", "operator": "set"}],
        },
        "overlay": {
            "measures": [
                {"name": "x_parks", "aggregation": "count_distinct", "base": "park_code"},
                {"name": "x_subregions", "aggregation": "count_distinct", "base": "sub"},
            ]
        },
    }
    fixed, notes = repair_query_args("cube_query", args)
    assert fixed["query"]["measures"] == ["yeji_all_view.x_parks", "yeji_all_view.x_subregions"]
    assert (
        fixed["query"]["filters"] == args["query"]["filters"]
        and fixed["overlay"] == args["overlay"]
    )
    assert len(notes) == 1 and "query.measures" in notes[0]
    assert "measures" not in args["query"]

    chosen = {**args, "query": {**args["query"], "dimensions": ["yeji_all_view.region"]}}
    assert repair_query_args("cube_query", chosen) == (chosen, [])


def test_query_result_for_the_model_is_columnar_with_one_line_field_labels():

    from shuzi_assistant.history import compact_result

    result = {
        "data": [
            {"v.month": "2026-09-01T00:00:00.000", "v.rev": "3222.310000", "v.rate": "0.3954"},
            {"v.month": "2026-08-01T00:00:00.000", "v.rev": "-539.250000", "v.rate": None},
        ],
        "annotation": {
            "measures": {
                "v.rev": {
                    "title": "销售 收入",
                    "shortTitle": "收入",
                    "format": "currency",
                    "drillMembers": [],
                    "drillMembersGrouped": {"measures": []},
                },
                "v.rate": {"title": "销售 毛利率", "shortTitle": "毛利率", "format": "percent"},
            },
            "timeDimensions": {
                "v.month": {"shortTitle": "日期", "type": "time", "granularity": {"name": "month"}}
            },
        },
        "release_id": "r" * 64,
        "snapshot_set_id": "s" * 64,
        "next_cursor": None,
    }
    shown, truncated = compact_result(result, {"query_id": "q1"}, 10_000)
    assert not truncated
    assert shown == {
        "query_id": "q1",
        "columns": ["v.month", "v.rev", "v.rate"],
        "rows": [
            ["2026-09-01T00:00:00.000", "3222.310000", "0.3954"],
            ["2026-08-01T00:00:00.000", "-539.250000", None],
        ],
        "row_count": 2,
        "fields": {
            "v.month": "日期（month）",
            "v.rev": "收入（currency）",
            "v.rate": "毛利率（percent）",
        },
    }
    old = len(json.dumps({"query_id": "q1", **result}, ensure_ascii=False))
    assert len(json.dumps(shown, ensure_ascii=False)) < old * 0.6
    paged, _ = compact_result({**result, "next_cursor": "c"}, {"query_id": "q1"}, 10_000)
    assert paged["next_cursor"] == "c" and paged["release_id"] == "r" * 64


def test_hardcoded_check_reads_cells_from_both_the_old_and_the_compact_shape():
    from shuzi_assistant.hardcoded import cells_from_llm_text

    old = json.dumps({"query_id": "q", "data": [{"v.a": "86197.010000", "v.n": "华东"}]})
    new = json.dumps(
        {
            "query_id": "q",
            "columns": ["v.a", "v.n"],
            "rows": [["86197.010000", "华东"]],
            "row_count": 1,
            "fields": {"v.a": "收入（currency）"},
        }
    )
    assert cells_from_llm_text(old) == cells_from_llm_text(new) == {"86197.010000"}


def test_metadata_results_drop_empty_fields_but_keep_list_positions():
    raw = {
        "items": [
            {
                "name": "rev",
                "sql": "",
                "unit": None,
                "localizations": {},
                "label": "收入",
                "views": ["a", ""],
                "decimals": 0,
            }
        ]
    }
    assert drop_empty(raw) == {
        "items": [{"name": "rev", "label": "收入", "views": ["a", ""], "decimals": 0}]
    }


def test_platform_tool_schemas_lose_titles_and_null_unions_but_keep_constraints():
    schema = {
        "properties": {
            "limit": {"default": 1000, "maximum": 100000, "title": "Limit", "type": "integer"},
            "view": {
                "anyOf": [{"maxLength": 64, "type": "string"}, {"type": "null"}],
                "default": None,
                "title": "View",
                "description": "视图",
            },
            "title": {"type": "string", "title": "Title"},
        },
        "required": ["title"],
        "title": "NativeQueryRequest",
        "type": "object",
    }
    assert compact_schema(schema) == {
        "properties": {
            "limit": {"default": 1000, "maximum": 100000, "type": "integer"},
            "view": {"maxLength": 64, "type": "string", "description": "视图"},
            "title": {"type": "string"},
        },
        "required": ["title"],
        "type": "object",
    }


def test_tool_schemas_also_lose_openapi_noise_but_keep_meaningful_patterns():

    ident = "^[A-Za-z_][A-Za-z0-9_]*(\\.[A-Za-z_][A-Za-z0-9_]*)*$"
    schema = {
        "properties": {
            "member": {"maxLength": 256, "pattern": ident, "type": "string"},
            "name": {"pattern": "^x_[A-Za-z0-9_]{1,100}$", "maxLength": 60, "type": "string"},
            "label": {"default": "", "type": "string"},
            "other": {"default": "其他", "type": "string"},
            "change": {
                "discriminator": {"propertyName": "action", "mapping": {"a": "#/$defs/A"}},
                "oneOf": [{"$ref": "#/$defs/A"}],
            },
        },
        "type": "object",
    }
    assert compact_schema(schema) == {
        "properties": {
            "member": {"type": "string"},
            "name": {"pattern": "^x_[A-Za-z0-9_]{1,100}$", "maxLength": 60, "type": "string"},
            "label": {"type": "string"},
            "other": {"default": "其他", "type": "string"},
            "change": {"oneOf": [{"$ref": "#/$defs/A"}]},
        },
        "type": "object",
    }


async def test_the_assistant_never_sees_the_platform_write_tools(monkeypatch):

    from tests.support import stub_mcp

    extra = [
        {"name": n, "description": n, "inputSchema": {"type": "object", "properties": {}}}
        for n in ("code_save", "code_apply_check", "code_apply", "code_apply_status")
    ]
    monkeypatch.setattr(stub_mcp, "TOOLS", [*stub_mcp.TOOLS, *extra])
    seen: list = []
    with serve(make_app(seen, call_result={"content": [], "structuredContent": {}})) as url:
        script = Script(("text", "好的"))
        await run(script, url)
    names = set(script.tool_names[0])
    assert "cube_query" in names
    assert not names & {"code_save", "code_apply_check", "code_apply", "code_apply_status"}
    assert seen and {e["via"] for e in seen} == {"assistant"}

    assert {e["assistant_tools"] for e in seen} == {"source_query"}


def test_overlay_calculations_are_listed_as_output():

    calc = {
        "name": "x_mom",
        "kind": "percent_change_from_previous",
        "measure": "net_revenue",
        "time_dimension": "event_date",
        "granularity": "month",
    }
    args = {
        "model_id": "m",
        "view": "sales",
        "query": {"measures": ["sales.net_revenue"]},
        "overlay": {"calculations": [calc]},
    }
    fixed, notes = repair_query_args("cube_query", args)
    assert fixed["query"]["measures"] == ["sales.net_revenue", "sales.x_mom"]
    assert fixed["overlay"] == args["overlay"] and "x_mom" in notes[0]

    listed = {**args, "query": {"measures": ["sales.net_revenue", "sales.x_mom"]}}
    assert repair_query_args("cube_query", listed) == (listed, [])


def test_overlay_members_written_with_the_view_prefix_become_short_names():

    args = {
        "model_id": "m",
        "view": "sales",
        "query": {"measures": ["sales.net_revenue", "sales.x_mom"]},
        "overlay": {
            "calculations": [
                {
                    "name": "x_mom",
                    "kind": "percent_change_from_previous",
                    "measure": "sales.net_revenue",
                    "time_dimension": "sales.event_date",
                    "granularity": "month",
                    "partition": ["sales.region"],
                }
            ],
            "measures": [
                {
                    "name": "x_east",
                    "aggregation": "sum",
                    "source": "sales.net_revenue",
                    "filters": [
                        {"member": "sales.region", "operator": "equals", "values": ["华东"]}
                    ],
                },
                {"name": "x_other", "aggregation": "sum", "base": "other.amount"},
            ],
        },
    }
    fixed, notes = repair_query_args("cube_query", args)
    [calc] = fixed["overlay"]["calculations"]
    assert (calc["measure"], calc["time_dimension"], calc["partition"]) == (
        "net_revenue",
        "event_date",
        ["region"],
    )
    east, other = fixed["overlay"]["measures"]
    assert east["source"] == "net_revenue" and east["filters"][0]["member"] == "region"
    assert other["base"] == "other.amount"
    assert any("短名" in n for n in notes)
    assert fixed["query"] == args["query"]


def test_query_keys_written_at_the_top_level_move_into_the_query():

    args = {
        "model_id": "m",
        "view": "v",
        "offset": 161,
        "limit": 200,
        "query": {"measures": ["v.a"], "limit": 1000},
    }
    fixed, notes = repair_query_args("cube_query", args)
    assert fixed == {
        "model_id": "m",
        "view": "v",
        "limit": 200,
        "query": {"measures": ["v.a"], "limit": 1000, "offset": 161},
    }
    assert notes == ["offset 已挪进 query（它是查询本身的参数）"]

    paged = {"model_id": "m", "view": "v", "cursor": "c", "query": {"measures": ["v.a"]}}
    assert repair_query_args("cube_query", paged) == (paged, [])


def test_a_result_column_name_with_a_grain_in_dimensions_becomes_a_time_dimension():

    args = {
        "model_id": "m",
        "view": "v",
        "query": {
            "measures": ["v.amount"],
            "dimensions": ["v.region", "v.event_date.month"],
            "timeDimensions": [
                {"dimension": "v.event_date", "dateRange": ["2025-10-01", "2026-09-30"]}
            ],
        },
    }
    fixed, notes = repair_query_args("cube_query", args)
    assert fixed["query"]["dimensions"] == ["v.region"]
    assert fixed["query"]["timeDimensions"] == [
        {
            "dimension": "v.event_date",
            "dateRange": ["2025-10-01", "2026-09-30"],
            "granularity": "month",
        }
    ]
    assert notes and "按 month" in notes[0]
    assert args["query"]["timeDimensions"][0].get("granularity") is None
    fresh = {"model_id": "m", "view": "v", "query": {"dimensions": ["v.event_date.day"]}}
    assert repair_query_args("cube_query", fresh)[0]["query"] == {
        "dimensions": [],
        "timeDimensions": [{"dimension": "v.event_date", "granularity": "day"}],
    }
    clash = {
        "model_id": "m",
        "view": "v",
        "query": {
            "dimensions": ["v.event_date.month"],
            "timeDimensions": [{"dimension": "v.event_date", "granularity": "day"}],
        },
    }
    assert repair_query_args("cube_query", clash) == (clash, [])
