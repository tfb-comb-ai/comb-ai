from __future__ import annotations

import json

import pytest
from pydantic import TypeAdapter, ValidationError

from shuzi_assistant.proposals import Edits

BASE = {"chart.yaml": "a" * 40}
OP = {"op": "replace", "path": "/config/description", "value": "新说明"}


def parse(*edits: dict):
    return TypeAdapter(Edits).validate_python(list(edits))


def chart(**over) -> dict:
    return {"kind": "chart", "code": "区域收入", "chart_id": "chart_ab12cd34"} | over


def dataapp(**over) -> dict:
    return {
        "kind": "dataapp",
        "code": "收入页",
        "artifact_id": "7d1c0a52-0000-4000-8000-000000000001",
    } | over


def dashboard(**over) -> dict:
    return {"kind": "dashboard", "code": "新看板", "tiles": [{"chart": "区域收入"}]} | over


@pytest.mark.parametrize(
    "item",
    [
        chart(),
        chart(name="各区域收入", code="evalx_chart"),
        dataapp(),
        dataapp(name="收入页", description="按区域看收入"),
        dashboard(),
        dashboard(name="销售看板", description="说明", tiles=[{"chart": "a"}, {"chart": "b"}]),
        dashboard(code="销售经营总览", base=BASE),
        {"kind": "dashboard", "code": "销售经营总览", "base": BASE, "ops": [OP]},
        {"kind": "chart", "code": "区域收入", "base": BASE, "ops": [OP]},
        {"kind": "dataapp", "code": "收入页", "base": BASE, "ops": [OP]},
        dataapp(base=BASE),
    ],
    ids=[
        "chart", "chart-named", "dataapp", "dataapp-named", "dashboard", "dashboard-full",
        "dashboard-add-tiles", "dashboard-ops", "chart-ops", "dataapp-ops", "dataapp-replace",
    ],
)  # fmt: skip
def test_the_report_item_shapes_that_are_allowed(item):
    [parsed] = parse(item)
    assert parsed.kind == item["kind"] and parsed.code == item["code"]


def test_tiles_written_as_a_json_string_or_a_single_object_are_understood_and_stored_as_sent():
    for tiles in (json.dumps([{"chart": "a"}]), {"chart": "a"}, json.dumps({"chart": "a"})):
        [parsed] = parse(dashboard(tiles=tiles))
        assert [t.chart for t in parsed.tiles] == ["a"]


@pytest.mark.parametrize(
    "item, expect",
    [
        ({"kind": "chart", "code": "区域收入"}, "chart_id"),
        (chart(chart_id=""), "chart_id"),
        (chart(base=BASE, ops=[OP]), "chart_id"),
        (chart(create={"name": "x"}), "chart_id"),
        (chart(artifact_id="x"), "chart_id"),
        (chart(tiles=[{"chart": "a"}]), "chart_id"),
        (dataapp(chart_id="x"), "artifact_id"),
        (dataapp(create={"config": {"html": "<p>"}}), "artifact_id"),
        ({"kind": "dataapp", "code": "收入页"}, "artifact_id"),
        (dashboard(tiles=[]), "tiles"),
        (dashboard(tiles=[{"chart": "a"}] * 13), "tiles"),
        (dashboard(tiles=[{"chart": ""}]), "tiles"),
        (dashboard(tiles=[{"chart": "a", "x": 0}]), "tiles"),
        (dashboard(create={"name": "x"}), "tiles"),
        (dashboard(chart_id="x"), "tiles"),
        (dashboard(tiles=None), "tiles"),
        (dashboard(code="已有看板", base=BASE, ops=[OP]), "tiles"),
        (dashboard(code="已有看板", base=BASE, name="改名"), "name"),
        ({"kind": "chart", "code": "a", "base": BASE}, "ops"),
        ({"kind": "chart", "code": "a", "ops": [OP]}, "base"),
        (dataapp(base=BASE, name="改名"), "name"),
        (dataapp(base=BASE, ops=[OP]), "artifact_id"),
        (chart(base=BASE), "chart_id"),
        (chart(name="x" * 201), "name"),
        (chart(description="x" * 2001), "description"),
    ],
    ids=lambda v: None,
)
def test_the_report_item_shapes_that_are_refused(item, expect):
    with pytest.raises(ValidationError) as caught:
        parse(item)

    said = " ".join(f"{e['msg']} {e['loc']}" for e in caught.value.errors())
    assert expect in said, said


@pytest.mark.parametrize(
    "code",
    ["a/b", "a\\b", "有 空格", "a:b", "a*b", "a?b", 'a"b', "a<b", "a>b", "a|b", ".hidden", "_x", "x_", "x.", "", "a" * 101, "a\tb", "a\x00b"],
)  # fmt: skip
def test_report_codes_follow_the_directory_name_rules(code):

    with pytest.raises(ValidationError) as caught:
        parse(chart(code=code))
    assert "code" in str(caught.value)


@pytest.mark.parametrize(
    "code", ["月度退款趋势", "evalx_rates", "a-b", "a.b", "销售经营总览 2"[:4], "A1"]
)
def test_report_codes_may_be_chinese_and_may_contain_dots_and_dashes(code):
    parse(chart(code=code))


def test_datasets_and_models_keep_their_stricter_ascii_codes():
    base = {"kind": "dataset", "create": {"name": "x"}}
    with pytest.raises(ValidationError):
        parse(base | {"code": "月度"})
    with pytest.raises(ValidationError):
        parse(base | {"code": "a-b"})
    parse(base | {"code": "a_b"})


def test_the_old_kinds_are_unchanged_by_the_new_fields():
    with pytest.raises(ValidationError) as caught:
        parse({"kind": "model", "code": "m", "chart_id": "x"})
    assert "chart_id" in str(caught.value) or "create" in str(caught.value)
    with pytest.raises(ValidationError):
        parse({"kind": "graphic", "code": "g", "base": BASE, "ops": [OP]})
