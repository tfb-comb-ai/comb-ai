from __future__ import annotations

import pytest
from pydantic import TypeAdapter, ValidationError

from shuzi_assistant.chart import ChartSpec, validate_chart

SPEC = TypeAdapter(ChartSpec)

REQUEST = {
    "model_id": "valuation",
    "view": "v",
    "query": {
        "dimensions": ["v.region"],
        "timeDimensions": [{"dimension": "v.date", "granularity": "month"}],
        "measures": ["v.amount", "v.cnt"],
    },
}


def parse(**spec) -> object:
    return SPEC.validate_python({"version": 1, **spec})


def problems(row_count: int = 10, **spec) -> list[str]:
    return validate_chart(parse(**spec), REQUEST, row_count)


@pytest.mark.parametrize(
    "spec",
    [
        {"type": "column", "x": "v.region", "y": [{"member": "v.amount"}]},
        {"type": "bar", "x": "v.region", "y": [{"member": "v.amount"}]},
        {"type": "line", "x": "v.date", "y": [{"member": "v.amount"}], "series_by": "v.region"},
        {"type": "area", "x": "v.date", "y": [{"member": "v.amount", "stack": "a"}]},
        {"type": "scatter", "x": "v.cnt", "y": [{"member": "v.amount"}]},
        {
            "type": "combo",
            "x": "v.date",
            "y": [
                {"member": "v.amount", "kind": "bar"},
                {"member": "v.cnt", "kind": "line", "axis": "right"},
            ],
        },
        {"type": "pie", "x": "v.region", "y": [{"member": "v.amount"}]},
        {"type": "funnel", "x": "v.region", "y": [{"member": "v.cnt"}]},
        {"type": "big_number", "y": [{"member": "v.amount"}]},
        {"type": "table"},
        {"type": "custom", "spec": {"mark": "bar", "encoding": {}}},
    ],
)
def test_valid_specs_pass(spec):
    assert problems(**spec) == []


def test_unknown_field_is_named_with_the_choices():
    [message] = problems(type="column", x="v.nope", y=[{"member": "v.amount"}])
    assert "v.nope" in message and "v.region" in message and "v.date" in message


def test_y_must_be_a_measure_and_series_by_a_dimension_other_than_x():
    assert problems(type="column", x="v.region", y=[{"member": "v.region"}])
    assert problems(type="column", x="v.region", y=[{"member": "v.amount"}], series_by="v.amount")
    assert problems(type="column", x="v.region", y=[{"member": "v.amount"}], series_by="v.region")


def test_combo_needs_a_kind_for_every_series():
    assert problems(
        type="combo",
        x="v.date",
        y=[{"member": "v.amount", "kind": "bar"}, {"member": "v.cnt"}],
    )


def test_pie_and_funnel_need_exactly_one_measure_and_a_category():
    assert problems(type="pie", x="v.region", y=[{"member": "v.amount"}, {"member": "v.cnt"}])
    assert problems(type="pie", y=[{"member": "v.amount"}])
    assert problems(type="funnel", x="v.region", y=[])


def test_big_number_has_no_x_and_one_measure():
    assert problems(type="big_number", x="v.region", y=[{"member": "v.amount"}])
    assert problems(type="big_number", y=[])


def test_table_takes_no_mapping():
    assert problems(type="table", x="v.region")
    assert problems(type="table", y=[{"member": "v.amount"}])


def test_too_many_rows_for_the_chart_type():
    assert problems(row_count=31, type="pie", x="v.region", y=[{"member": "v.amount"}])
    assert problems(row_count=201, type="column", x="v.region", y=[{"member": "v.amount"}])
    assert problems(row_count=201, type="table") == []


def test_custom_spec_must_not_carry_data_or_links():
    assert problems(type="custom", spec={"data": {"values": [{"a": 1}]}, "mark": "bar"})
    assert problems(type="custom", spec={"layer": [{"data": {"name": "x"}}]})
    assert problems(type="custom", spec={"data": {"url": "http://evil/x.csv"}})
    assert problems(type="custom", spec={"mark": "image", "encoding": {"url": {"value": "x"}}})
    assert problems(type="custom", spec={"title": "http://evil.example/a.png"})
    assert problems(type="custom", spec={"mark": "bar", "pad": "x" * 20_001})


def test_custom_spec_must_not_carry_usermeta_or_input_bindings():
    sel = {"name": "s", "select": "point"}
    assert problems(type="custom", spec={"usermeta": {"embedOptions": {"renderer": "svg"}}})
    assert problems(type="custom", spec={"layer": [{"usermeta": {}}]})
    assert problems(type="custom", spec={"params": [{"name": "p", "bind": {"input": "range"}}]})
    assert problems(type="custom", spec={"config": {"signals": [{"name": "q", "bind": {}}]}})
    nested = {"vconcat": [{"params": [{**sel, "bind": {"input": "text"}}]}]}
    assert problems(type="custom", spec=nested)

    kept = {"params": [{**sel, "bind": "legend"}, {**sel, "bind": "scales"}]}
    assert problems(type="custom", spec=kept) == []
    bind_named = {
        "title": "bind",
        "mark": "bar",
        "encoding": {"x": {"field": "bind"}, "tooltip": [{"field": "bind", "title": "bind"}]},
    }
    assert problems(type="custom", spec=bind_named) == []


def test_style_palette_must_be_hex_and_extra_keys_are_rejected():
    with pytest.raises(ValidationError):
        parse(type="column", x="v.region", y=[{"member": "v.amount"}], style={"palette": ["blue"]})
    with pytest.raises(ValidationError):
        parse(type="column", x="v.region", y=[{"member": "v.amount"}], style={"colour": "red"})
    with pytest.raises(ValidationError):
        parse(type="column", x="v.region", y=[{"member": f"v.m{i}"} for i in range(7)])


def test_json_schema_discriminates_on_type():
    schema = SPEC.json_schema()
    assert schema["discriminator"]["propertyName"] == "type"


def test_chart_can_use_post_columns_of_a_compare_query():

    from tests.support.compare import COMPILED

    def check(**spec):
        return validate_chart(parse(**spec), COMPILED, 2)

    assert check(type="bar", x="v.region", y=[{"member": "x_c0"}]) == []
    assert (
        check(type="column", x="v.region", y=[{"member": "v.x_cur"}, {"member": "v.x_prev"}]) == []
    )
    [message] = check(type="bar", x="v.region", y=[{"member": "x_c9"}])
    assert "x_c9" in message and "x_c0" in message


def test_a_time_dimension_without_granularity_is_only_a_filter_not_an_axis():

    from tests.support.compare import COMPILED

    [message] = validate_chart(parse(type="line", x="v.date", y=[{"member": "x_c0"}]), COMPILED, 2)
    assert "v.date" in message and "v.region" in message

    assert problems(type="line", x="v.date", y=[{"member": "v.amount"}]) == []


JOINED = {
    **REQUEST,
    "join": {
        "table": "tbl_targets",
        "on": [{"member": "v.region", "column": "region"}],
        "columns": ["target", "area"],
    },
}


def joined_problems(request: dict, **spec) -> list[str]:
    return validate_chart(parse(**spec), request, 10)


def test_model_fields_of_a_joined_query_still_chart():

    assert joined_problems(JOINED, type="column", x="v.region", y=[{"member": "v.amount"}]) == []


@pytest.mark.parametrize(
    "spec",
    [
        {"type": "column", "x": "tbl_targets.area", "y": [{"member": "v.amount"}]},
        {"type": "column", "x": "v.region", "y": [{"member": "tbl_targets.target"}]},
        {
            "type": "line",
            "x": "v.date",
            "y": [{"member": "v.amount"}],
            "series_by": "tbl_targets.area",
        },
    ],
)
def test_joined_table_columns_cannot_be_charted_and_say_so(spec):

    found = joined_problems(JOINED, **spec)
    assert found and all("关联带进来的数据表列" in p and "结果表格" in p for p in found), found


def test_a_table_chart_of_a_joined_query_points_to_the_result_table():
    found = joined_problems(JOINED, type="table")
    assert len(found) == 1 and "结果表格" in found[0]
    no_columns = {**JOINED, "join": {**JOINED["join"], "columns": []}}
    assert joined_problems(no_columns, type="table") == []


def test_regrouping_keeps_only_the_group_by_dimensions():

    regrouped = {
        **JOINED,
        "join": {**JOINED["join"], "group_by": ["tbl_targets.area", "v.date.month"]},
    }
    assert joined_problems(regrouped, type="line", x="v.date", y=[{"member": "v.amount"}]) == []
    found = joined_problems(regrouped, type="column", x="v.region", y=[{"member": "v.amount"}])
    assert found and "v.region" in found[0] and "可用的维度：v.date" in found[0]
