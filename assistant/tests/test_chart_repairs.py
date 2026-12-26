from __future__ import annotations

import json
from typing import Any

from shuzi_assistant.artifacts import normalize_report
from shuzi_assistant.chart import (
    StandardChart,
    YSeries,
    lift_title,
    normalize_chart,
    validate_chart,
)
from shuzi_assistant.local_tools import QueryInfo

REQUEST: dict[str, Any] = {
    "query": {
        "dimensions": ["v.region"],
        "measures": ["v.amount"],
        "timeDimensions": [{"dimension": "v.day", "granularity": "month"}],
    },
    "post": {"calculations": [{"name": "x_c0"}]},
}


def column(*, x: str, y: str) -> StandardChart:
    return StandardChart(type="column", x=x, y=[YSeries(member=y)])


def block(*, x: str) -> dict[str, Any]:
    return {"query_id": "q1", "chart": {"type": "line", "x": x, "y": [{"member": "v.amount"}]}}


def lookup_returning(request: dict[str, Any]):
    async def lookup(query_id: str | None) -> QueryInfo | None:
        return (
            QueryInfo("q1", request, ["v.day.month", "v.amount"], 3) if query_id == "q1" else None
        )

    return lookup


def test_granularity_suffix_on_x_is_read_as_the_time_dimension():
    spec, notes = normalize_chart(column(x="v.day.month", y="v.amount"), REQUEST)
    assert isinstance(spec, StandardChart)
    assert spec.x == "v.day" and validate_chart(spec, REQUEST, 3) == []
    assert notes == ["x 已按「v.day」理解（你写的是「v.day.month」：带粒度的时间维度直接写维度名）"]


def test_a_suffix_that_does_not_match_the_granularity_is_not_repaired():
    spec, notes = normalize_chart(column(x="v.day.week", y="v.amount"), REQUEST)
    assert isinstance(spec, StandardChart)
    assert spec.x == "v.day.week" and notes == []
    assert "带粒度的时间维度直接写" in validate_chart(spec, REQUEST, 3)[0]


def test_view_prefix_on_a_post_calculation_column_is_dropped():
    spec, notes = normalize_chart(column(x="v.region", y="v.x_c0"), REQUEST)
    assert isinstance(spec, StandardChart)
    assert spec.y[0].member == "x_c0" and len(notes) == 1
    assert validate_chart(spec, REQUEST, 3) == []


def test_a_correct_chart_is_returned_unchanged():
    original = column(x="v.region", y="v.amount")
    spec, notes = normalize_chart(original, REQUEST)
    assert spec == original and notes == []


async def test_report_blocks_are_rewritten_and_nothing_else_changes():
    content = (
        "前言，（全角）\r\n```chart\n"
        + json.dumps(block(x="v.day.month"))
        + "\n```\n```python\nx = 1\n```\n"
    )
    fixed, notes = await normalize_report(content, lookup_returning(REQUEST))
    assert '"x": "v.day"' in fixed and '"v.day.month"' not in fixed
    assert fixed.startswith("前言，（全角）\r\n```chart\n")
    assert fixed.endswith("\n```\n```python\nx = 1\n```\n")
    assert len(notes) == 1 and "第 1 块" in notes[0]


async def test_a_report_without_repairs_is_byte_identical():
    content = "正文\n```chart\n" + json.dumps(block(x="v.day")) + "\n```\n"
    assert await normalize_report(content, lookup_returning(REQUEST)) == (content, [])


COMPARED: dict[str, Any] = {
    "query": {"dimensions": ["v.region"], "measures": ["v.x_cur", "v.x_prev"]},
    "post": {"calculations": [{"name": "x_c0"}]},
}


def test_a_bare_compare_measure_gets_the_view_prefix():

    spec, notes = normalize_chart(column(x="v.region", y="x_cur"), COMPARED)
    assert isinstance(spec, StandardChart)
    assert spec.y[0].member == "v.x_cur" and validate_chart(spec, COMPARED, 3) == []
    assert notes == ["y 已按「v.x_cur」理解（你写的是「x_cur」：这次查询的度量带视图前缀）"]

    spec, notes = normalize_chart(column(x="v.region", y="x_c0"), COMPARED)
    assert isinstance(spec, StandardChart) and spec.y[0].member == "x_c0" and notes == []


def test_a_bare_measure_matching_two_views_is_not_guessed():
    request = {"query": {"dimensions": ["v.region"], "measures": ["v.amount", "w.amount"]}}
    spec, notes = normalize_chart(column(x="v.region", y="amount"), request)
    assert isinstance(spec, StandardChart) and spec.y[0].member == "amount" and notes == []
    assert "不是这次查询的度量" in validate_chart(spec, request, 3)[0]


def test_a_top_level_title_is_lifted_into_the_chart():
    chart = {"type": "column", "x": "v.region", "y": [{"member": "v.amount"}]}
    fixed, note = lift_title({"chart": chart, "title": "各区域", "query_id": "q1"})
    assert fixed == {"chart": {**chart, "title": "各区域"}, "query_id": "q1"} and note

    both = {"chart": {**chart, "title": "A"}, "title": "B"}
    assert lift_title(both) == (both, None)
    assert lift_title({"chart": "x", "title": "B"}) == ({"chart": "x", "title": "B"}, None)
    assert lift_title({"chart": chart}) == ({"chart": chart}, None)
