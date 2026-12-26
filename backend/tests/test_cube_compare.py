from __future__ import annotations

import pytest
from pydantic import ValidationError

from contracts.errors import InvalidRequestError
from contracts.query import CompareRequest
from modules.cube_gateway import compare


def request(**changes) -> CompareRequest:
    body = {
        "model_id": "sales",
        "view": "orders",
        "measure": "orders.amount",
        "dimensions": ["orders.region"],
        "time_dimension": "orders.order_date",
        "current": {"start": "2026-10-01", "end": "2026-10-31"},
        "previous": {"start": "2026-09-01", "end": "2026-09-30"},
    }
    return CompareRequest.model_validate({**body, **changes})


def test_compile_builds_two_period_overlay_measures_and_post_columns() -> None:
    compiled, notes = compare.compile_compare(request(), "sum")

    cur, prev = compiled.overlay.measures
    assert (cur.name, prev.name) == ("x_cur", "x_prev")
    assert (cur.label, prev.label) == ("本期", "对比期")
    assert cur.source == prev.source == "amount" and cur.aggregation == "sum"

    assert [(f.member, f.operator, f.values) for f in cur.filters] == [
        ("order_date", "gte", ["2026-10-01"]),
        ("order_date", "lt", ["2026-11-01"]),
    ]
    assert [(f.operator, f.values) for f in prev.filters] == [
        ("gte", ["2026-09-01"]),
        ("lt", ["2026-10-01"]),
    ]
    query = compiled.query
    assert query.measures == ["orders.x_cur", "orders.x_prev"]
    assert query.dimensions == ["orders.region"]

    assert query.time_dimensions[0].dimension == "orders.order_date"
    assert query.time_dimensions[0].date_range == ["2026-09-01", "2026-10-31"]
    assert (compiled.model_id, compiled.view, query.limit) == ("sales", "orders", 100)

    calculations = {c.name: c for c in compiled.post.calculations}
    assert list(calculations) == ["x_c0", "x_c1", "x_c2", "x_c3"]
    assert {n: c.whole_column for n, c in calculations.items()} == {
        "x_c0": False,
        "x_c1": False,
        "x_c2": True,
        "x_c3": False,
    }
    assert [c.label for c in calculations.values()] == ["差值", "变化率", "贡献占比", "差值绝对值"]
    assert compiled.post.order == [("x_c3", "desc")]
    assert notes == []


def test_periods_may_be_given_in_either_order_and_cover_a_year_end() -> None:
    compiled, _ = compare.compile_compare(
        request(
            current={"start": "2026-01-01", "end": "2026-12-31"},
            previous={"start": "2028-02-01", "end": "2028-02-28"},
        ),
        "count",
    )
    cur, prev = compiled.overlay.measures
    assert cur.filters[1].values == ["2027-01-01"]
    assert prev.filters[1].values == ["2028-02-29"]
    assert compiled.query.time_dimensions[0].date_range == ["2026-01-01", "2028-02-28"]


def test_non_additive_measure_gets_no_share_and_a_note() -> None:
    compiled, notes = compare.compile_compare(request(), "avg")

    assert [c.name for c in compiled.post.calculations] == ["x_c0", "x_c1", "x_c3"]
    assert compiled.overlay.measures[0].aggregation == "avg"
    assert (
        len(notes) == 1
        and "amount" in notes[0]
        and "not additive" in notes[0]
        and "avg" in notes[0]
    )


def test_count_distinct_maps_to_overlay_aggregation() -> None:
    compiled, notes = compare.compile_compare(request(), "countDistinct")

    assert {m.aggregation for m in compiled.overlay.measures} == {"count_distinct"}
    assert "x_c2" not in [c.name for c in compiled.post.calculations]
    assert "not additive" in notes[0]


def test_calculated_measure_is_rejected() -> None:
    with pytest.raises(InvalidRequestError, match="calculated"):
        compare.compile_compare(request(), "number")


def test_an_aggregation_the_overlay_cannot_rebuild_is_rejected() -> None:
    with pytest.raises(InvalidRequestError, match="runningTotal"):
        compare.compile_compare(request(), "runningTotal")


def test_no_dimension_compares_the_totals() -> None:
    compiled, _ = compare.compile_compare(request(dimensions=[]), "sum")

    assert compiled.query.dimensions == []
    assert compiled.query.measures == ["orders.x_cur", "orders.x_prev"]


def test_filters_and_limit_pass_through() -> None:
    compiled, _ = compare.compile_compare(
        request(
            filters=[{"member": "orders.channel", "operator": "equals", "values": ["web"]}],
            limit=500,
        ),
        "sum",
    )

    assert compiled.query.limit == 500
    assert compiled.query.filters[0].member == "orders.channel"


@pytest.mark.parametrize(
    "changes",
    [
        {"current": {"start": "2026-10-31", "end": "2026-10-01"}},
        {"measure": "other.amount"},
        {"dimensions": ["other.region"]},
        {"time_dimension": "other.order_date"},
        {"dimensions": ["orders.a", "orders.b", "orders.c"]},
        {"dimensions": ["orders.region", "orders.region"]},
        {"limit": 501},
        {"measure": "amount"},
    ],
)
def test_malformed_requests_are_refused(changes) -> None:
    with pytest.raises(ValidationError):
        request(**changes)


def test_unknown_fields_are_refused() -> None:
    with pytest.raises(ValidationError):
        request(granularity="month")


AGG = {"amount": "sum", "area": "sum", "leased": "sum", "units": "count", "avg_price": "avg"}


BEFORE_ATTRIBUTION = {
    "model_id": "sales",
    "view": "orders",
    "query": {
        "measures": ["orders.x_cur", "orders.x_prev"],
        "dimensions": ["orders.region"],
        "timeDimensions": [
            {"dimension": "orders.order_date", "dateRange": ["2026-09-01", "2026-10-31"]}
        ],
        "segments": [],
        "filters": [],
        "order": [],
        "limit": 100,
    },
    "overlay": {
        "measures": [
            {
                "name": "x_cur",
                "label": "本期",
                "aggregation": "sum",
                "source": "amount",
                "filters": [
                    {"member": "order_date", "operator": "gte", "values": ["2026-10-01"]},
                    {"member": "order_date", "operator": "lt", "values": ["2026-11-01"]},
                ],
            },
            {
                "name": "x_prev",
                "label": "对比期",
                "aggregation": "sum",
                "source": "amount",
                "filters": [
                    {"member": "order_date", "operator": "gte", "values": ["2026-09-01"]},
                    {"member": "order_date", "operator": "lt", "values": ["2026-10-01"]},
                ],
            },
        ],
        "bins": [],
        "calculations": [],
    },
    "post": {
        "calculations": [
            {
                "name": "x_c0",
                "sql": 'coalesce("orders.x_cur", 0) - coalesce("orders.x_prev", 0)',
                "whole_column": False,
                "label": "差值",
            },
            {
                "name": "x_c1",
                "sql": 'shuzi_div("x_c0", abs("orders.x_prev"))',
                "whole_column": False,
                "label": "变化率",
            },
            {
                "name": "x_c2",
                "sql": 'shuzi_div("x_c0", SUM("x_c0") OVER ())',
                "whole_column": True,
                "label": "贡献占比",
            },
            {
                "name": "x_c3",
                "sql": 'abs("x_c0")',
                "whole_column": False,
                "label": "差值绝对值",
            },
        ],
        "order": [["x_c3", "desc"]],
    },
}


@pytest.mark.parametrize("extra", [{}, {"agg_types": AGG, "labels": {"amount": "金额"}}])
def test_without_the_new_fields_the_compiled_request_is_unchanged(extra) -> None:

    compiled, notes = compare.compile_compare(request(), "sum", **extra)
    dumped = compiled.model_dump(mode="json", by_alias=True, exclude_none=True)
    assert dumped == BEFORE_ATTRIBUTION and notes == []
    assert "ratio" not in request().model_dump() and "factors" not in request().model_dump()


def test_new_attribution_columns_use_display_names_when_given() -> None:
    labels = {"amount": "租金收入", "area": "面积", "leased": "出租面积"}
    compiled, notes = compare.compile_compare(
        request(factors=["orders.area"]), "sum", agg_types=AGG, labels=labels
    )
    assert [c.label for c in compiled.post.calculations[5:]] == ["面积贡献", "租金收入/面积贡献"]
    assert compiled.overlay.measures[2].label == "本期·面积"
    assert compiled.overlay.measures[2].source == "area"
    assert any("租金收入 = 面积 × 租金收入/面积" in n for n in notes)
    req = request(measure=None, ratio={"numerator": "orders.leased", "denominator": "orders.area"})
    compiled, notes = compare.compile_compare(req, agg_types=AGG, labels=labels)
    assert compiled.overlay.measures[0].label == "本期·出租面积"
    assert "比率 = 出租面积 / 面积" in notes[0]


def test_ratio_builds_four_spans_and_effect_columns() -> None:
    req = request(measure=None, ratio={"numerator": "orders.leased", "denominator": "orders.area"})
    compiled, notes = compare.compile_compare(req, agg_types=AGG)

    assert [(m.name, m.source, m.aggregation) for m in compiled.overlay.measures] == [
        ("x_n1", "leased", "sum"),
        ("x_n0", "leased", "sum"),
        ("x_d1", "area", "sum"),
        ("x_d0", "area", "sum"),
    ]
    assert compiled.query.measures == ["orders.x_n1", "orders.x_n0", "orders.x_d1", "orders.x_d0"]
    assert compiled.overlay.measures[1].filters[0].values == ["2026-09-01"]
    labels = {c.name: c.label for c in compiled.post.calculations}
    assert labels == {
        "x_c10": "本期比率",
        "x_c11": "对比期比率",
        "x_c12": "比率差值",
        "x_c13": "本期分母占比",
        "x_c14": "对比期分母占比",
        "x_c15": "结构效应",
        "x_c16": "比率效应",
        "x_c17": "合计效应",
        "x_c18": "整体本期比率",
        "x_c19": "整体对比期比率",
        "x_c20": "整体比率变化",
        "x_c21": "合计效应绝对值",
    }

    assert not {"x_c1", "x_c2"} & set(labels)
    assert compiled.post.order == [("x_c21", "desc")]
    assert any("结构效应" in n for n in notes)


def test_ratio_without_dimensions_gives_only_the_overall_ratio() -> None:
    req = request(
        measure=None,
        dimensions=[],
        ratio={"numerator": "orders.leased", "denominator": "orders.area"},
    )
    compiled, _ = compare.compile_compare(req, agg_types=AGG)
    assert [c.name for c in compiled.post.calculations] == ["x_c10", "x_c11", "x_c12"]
    assert compiled.post.order == [("x_c12", "desc")]


@pytest.mark.parametrize("member", ["orders.avg_price", "orders.ghost"])
def test_ratio_needs_additive_measures_that_exist(member) -> None:
    req = request(measure=None, ratio={"numerator": member, "denominator": "orders.area"})
    with pytest.raises(InvalidRequestError, match=member):
        compare.compile_compare(req, agg_types=AGG)


def test_factors_add_one_span_pair_per_factor_and_a_column_per_link() -> None:
    compiled, notes = compare.compile_compare(
        request(factors=["orders.area", "orders.units"]), "sum", agg_types=AGG
    )
    assert [m.name for m in compiled.overlay.measures] == [
        "x_cur",
        "x_prev",
        "x_f1_cur",
        "x_f1_prev",
        "x_f2_cur",
        "x_f2_prev",
    ]
    assert compiled.overlay.measures[4].aggregation == "count"
    calculations = {c.name: c for c in compiled.post.calculations}
    assert list(calculations) == ["x_c0", "x_c1", "x_c2", "x_c3", "x_c4", "x_c5", "x_c6", "x_c7"]
    assert [calculations[n].label for n in ("x_c5", "x_c6", "x_c7")] == [
        "area贡献",
        "units/area贡献",
        "amount/units贡献",
    ]

    assert not any(calculations[n].whole_column for n in ("x_c4", "x_c5", "x_c6", "x_c7"))
    assert compiled.post.order == [("x_c3", "desc")]
    assert any("amount = area × units/area × amount/units" in n for n in notes)


@pytest.mark.parametrize(
    ("agg_type", "factors"),
    [("avg", ["orders.area"]), ("sum", ["orders.avg_price"]), ("sum", ["orders.ghost"])],
)
def test_factors_need_additive_measures(agg_type, factors) -> None:
    with pytest.raises(InvalidRequestError, match="因子拆解|不存在"):
        compare.compile_compare(request(factors=factors), agg_type, agg_types=AGG)


@pytest.mark.parametrize(
    "changes",
    [
        {"ratio": {"numerator": "orders.a", "denominator": "orders.b"}},
        {"measure": None},
        {"measure": None, "factors": ["orders.area"]},
        {
            "measure": None,
            "ratio": {"numerator": "orders.a", "denominator": "orders.b"},
            "factors": ["orders.area"],
        },
        {"measure": None, "ratio": {"numerator": "orders.a", "denominator": "orders.a"}},
        {"measure": None, "ratio": {"numerator": "other.a", "denominator": "orders.b"}},
        {"factors": []},
        {"factors": ["orders.a", "orders.b", "orders.c", "orders.d"]},
        {"factors": ["orders.amount"]},
        {"factors": ["other.area"]},
    ],
)
def test_malformed_attribution_requests_are_refused(changes) -> None:
    with pytest.raises(ValidationError):
        request(**changes)


def test_result_notes_name_rows_whose_factors_cannot_be_logged() -> None:
    req = request(factors=["orders.area"])
    assert compare.result_notes(req, [{"x_c4": "1.0"}]) == []
    (note,) = compare.result_notes(req, [{"x_c4": "1.0"}, {"x_c4": None}])
    assert "1 行" in note and "≤0" in note
    whole = request(factors=["orders.area"], dimensions=[])
    (note,) = compare.result_notes(whole, [{"x_c4": None}])
    assert note.startswith("整体")


def test_result_notes_flag_numerators_whose_denominator_is_zero() -> None:
    req = request(measure=None, ratio={"numerator": "orders.leased", "denominator": "orders.area"})
    ok = {"orders.x_n1": "1", "orders.x_d1": "2", "orders.x_n0": None, "orders.x_d0": None}
    assert compare.result_notes(req, [ok]) == []
    leak = {"orders.x_n1": "5", "orders.x_d1": "0", "orders.x_n0": "0", "orders.x_d0": None}
    (note,) = compare.result_notes(req, [ok, leak])
    assert "1 处" in note
