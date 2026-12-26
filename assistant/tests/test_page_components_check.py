from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

from shuzi_assistant.page_kit import load_kit
from shuzi_assistant.page_kit.checks import (
    component_problems,
    handwritten_hints,
    normalize_components,
)
from tests.support.needs import requires

NODE = shutil.which("node")

Q_TREND = {
    "source": "model",
    "request": {
        "model_id": "sales",
        "view": "orders",
        "query": {
            "measures": ["orders.gmv", "orders.count"],
            "dimensions": ["orders.region"],
            "timeDimensions": [{"dimension": "orders.day", "granularity": "month"}],
            "filters": [
                {"member": "orders.region", "operator": "equals", "values": {"$param": "region"}}
            ],
        },
    },
}


def page(*tags: str, queries: dict | None = None, raw_queries: str | None = None) -> str:
    declared = raw_queries if raw_queries is not None else json.dumps(queries or {"q": Q_TREND})
    return (
        '<html data-style="light"><head><script>var a = "<section data-sz=\\"x\\">";</script>'
        f'<script type="application/json" id="sz-queries">{declared}</script></head><body>'
        + "".join(tags)
        + "</body></html>"
    )


FILTER = '<section data-sz="filter@1" data-card="f" data-param="region" data-options="华东,华南"></section>'
TREND = (
    '<section data-sz="trend@1" data-card="t" data-card-title="趋势" data-query="q" '
    'data-x="orders.day" data-y="orders.gmv"></section>'
)


def test_a_correct_page_has_no_problems_and_is_left_alone():
    html = page(FILTER, TREND)
    assert normalize_components(html) == (html, [])
    assert component_problems(html) == []


def test_free_html_without_components_is_not_this_checks_business():
    html = '<html><body><section data-card="a"><script>shuzi.query({})</script></section></body></html>'
    assert normalize_components(html) == (html, []) and component_problems(html) == []


def test_a_missing_version_is_filled_in_with_the_latest_and_said_so():
    html = page(FILTER, TREND.replace("trend@1", "trend"))
    fixed, notes = normalize_components(html)
    assert 'data-sz="trend@1"' in fixed and fixed.count("data-sz=") == html.count("data-sz=")
    assert any("trend@1" in note for note in notes)
    assert component_problems(fixed) == []


def test_fields_written_as_a_json_array_are_rewritten_as_a_comma_list():
    html = page(
        FILTER, TREND.replace('data-y="orders.gmv"', 'data-y=\'["orders.gmv", "orders.count"]\'')
    )
    fixed, notes = normalize_components(html)
    assert 'data-y="orders.gmv,orders.count"' in fixed and notes
    assert component_problems(fixed) == []


@pytest.mark.parametrize(
    "tag, expect",
    [
        (TREND.replace("trend@1", "line-chart@1"), ["line-chart", "trend"]),
        (TREND.replace("trend@1", "trend@9"), ["trend@9", "trend@1"]),
        (TREND.replace(' data-x="orders.day"', ""), ["data-x", "t"]),
        (
            TREND.replace("orders.gmv", "orders.profit"),
            ["orders.profit", "orders.gmv", "orders.count"],
        ),
        (TREND.replace('data-query="q"', 'data-query="q9"'), ["q9", "sz-queries"]),
        (TREND + TREND, ["data-card", "t"]),
        (TREND.replace(' data-card="t"', ""), ["data-card"]),
        (TREND.replace("<section ", '<section data-format="money" '), ["data-format", "amount"]),
        (TREND.replace("<section ", '<section data-height="tall" '), ["data-height"]),
    ],
)
def test_mistakes_are_reported_in_a_way_the_model_can_act_on(tag, expect):
    problems = component_problems(page(FILTER, tag))
    assert problems, tag
    text = "\n".join(problems)
    for piece in expect:
        assert piece in text, (piece, text)


def test_time_dimension_is_accepted_with_or_without_its_granularity():
    for x in ("orders.day", "orders.day.month"):
        assert component_problems(page(FILTER, TREND.replace("orders.day", x))) == []


def test_a_param_nobody_writes_and_a_chart_filtering_itself_are_both_reported():

    orphan = component_problems(page(TREND))
    assert any("region" in p and "$param" in p for p in orphan), orphan

    bar = (
        '<section data-sz="bar@1" data-card="b" data-query="q" data-x="orders.region" '
        'data-y="orders.gmv" data-filter-param="region"></section>'
    )
    selfish = component_problems(page(bar))
    assert any("data-filter-param" in p and "自己" in p for p in selfish), selfish


def test_broken_query_declaration_is_reported_once_not_per_card():
    problems = component_problems(page(FILTER, TREND, raw_queries="{ 不是 json"))
    assert len(problems) == 1 and "sz-queries" in problems[0]
    missing = component_problems(page(FILTER, TREND, queries={"q": {"source": "excel"}}))
    assert any("source" in p or "request" in p for p in missing), missing


def test_a_filter_needs_somewhere_to_get_its_options():
    bare = '<section data-sz="filter@1" data-card="f" data-param="region"></section>'
    problems = component_problems(page(bare, TREND))
    assert any("data-options" in p and "data-query" in p for p in problems), problems


def test_every_component_ships_an_example_that_passes_the_check():

    for component in load_kit().components:
        assert component.example.strip(), component.key
        assert f'data-sz="{component.key}"' in component.example, component.key
        html = f'<html data-style="light"><body>{component.example}</body></html>'
        assert normalize_components(html) == (html, []), component.key
        assert component_problems(html) == [], (component.key, component_problems(html))


def test_one_of_two_ways_must_be_written_in_full():

    bins = {
        "source": "model",
        "request": {
            "model_id": "s",
            "view": "orders",
            "query": {"measures": ["orders.count"], "dimensions": ["orders.band"]},
        },
    }
    raw = {
        "source": "model",
        "request": {"model_id": "s", "view": "orders", "query": {"dimensions": ["orders.amount"]}},
    }
    queries = {"bins": bins, "raw": raw}
    ok_bins = '<section data-sz="histogram@1" data-card="h" data-query="bins" data-x="orders.band" data-y="orders.count"></section>'
    ok_raw = '<section data-sz="histogram@1" data-card="h" data-query="raw" data-value="orders.amount" data-bins="20"></section>'
    half = '<section data-sz="histogram@1" data-card="h" data-query="bins" data-x="orders.band"></section>'
    assert component_problems(page(ok_bins, queries=queries)) == []
    assert component_problems(page(ok_raw, queries=queries)) == []
    [problem] = component_problems(page(half, queries=queries))
    assert "data-x + data-y" in problem and "data-value" in problem


def test_keyed_lists_name_fields_of_the_query():

    good = '<section data-sz="table@1" data-card="t" data-query="q" data-columns="orders.region,orders.gmv" data-column-labels="orders.gmv=销售额" data-column-decimals="orders.gmv=0"></section>'
    bad = '<section data-sz="table@1" data-card="t" data-query="q" data-columns="orders.region,orders.gmv" data-column-labels="orders.amount=金额"></section>'
    assert component_problems(page(good, FILTER)) == []
    [problem] = component_problems(page(bad, FILTER))
    assert (
        "data-column-labels" in problem and "orders.amount" in problem and "orders.gmv" in problem
    )


def test_detail_fields_are_checked_against_the_detail_query():
    detail = {
        "source": "model",
        "request": {
            "model_id": "sales",
            "view": "orders",
            "query": {"dimensions": ["orders.id", "orders.region"], "measures": ["orders.gmv"]},
        },
    }
    other = {
        "source": "model",
        "request": {
            "model_id": "sales",
            "view": "refunds",
            "query": {"dimensions": ["refunds.id"]},
        },
    }
    queries = {"q": Q_TREND, "d": detail, "o": other}
    bar = '<section data-sz="bar@1" data-card="b" data-query="q" data-x="orders.region" data-y="orders.gmv" {}></section>'
    ok = page(
        bar.format('data-detail-query="d" data-detail-fields="orders.id,orders.gmv"'),
        FILTER,
        queries=queries,
    )
    assert component_problems(ok) == []
    wrong_field = page(
        bar.format('data-detail-query="d" data-detail-fields="orders.day"'), FILTER, queries=queries
    )
    [problem] = component_problems(wrong_field)
    assert "data-detail-fields" in problem and "查询 d" in problem
    missing = page(
        bar.format('data-detail-query="nope" data-detail-fields="orders.id"'),
        FILTER,
        queries=queries,
    )
    assert any("nope" in p and "没有在" in p for p in component_problems(missing))
    other_view = page(
        bar.format('data-detail-query="o" data-detail-fields="refunds.id"'), FILTER, queries=queries
    )
    assert any("同一个视图" in p for p in component_problems(other_view))


def test_formulas_are_parsed_and_their_fields_checked():
    kpi = '<section data-sz="kpi@1" data-card="k" data-card-title="客单价" data-query="q" data-formula="{}"></section>'
    assert component_problems(page(kpi.format("sum(orders.gmv) / sum(orders.count)"), FILTER)) == []
    [problem] = component_problems(page(kpi.format("orders.gmv / 2"), FILTER))
    assert "data-formula" in problem and "sum(orders.gmv)" in problem
    [problem] = component_problems(page(kpi.format("sum(orders.amount)"), FILTER))
    assert "orders.amount" in problem and "orders.gmv" in problem

    none = '<section data-sz="kpi@1" data-card="k" data-query="q"></section>'
    [problem] = component_problems(page(none, FILTER))
    assert "data-value" in problem and "data-formula" in problem


CASES = json.loads((Path(__file__).parent / "formula.cases.json").read_text(encoding="utf-8"))


@pytest.mark.parametrize("case", CASES["ok"], ids=lambda c: c["formula"])
def test_formula_cases_evaluate_like_the_browser(case):
    from shuzi_assistant.page_kit.formula import evaluate, fields, parse

    node = parse(case["formula"])
    assert fields(node) == case["fields"]
    got = evaluate(node, CASES["rows"])
    assert got == (None if case["want"] is None else pytest.approx(case["want"]))


@pytest.mark.parametrize("case", CASES["bad"], ids=lambda c: c["formula"] or "空")
def test_bad_formulas_say_what_is_wrong(case):
    from shuzi_assistant.page_kit.formula import FormulaError, parse

    with pytest.raises(FormulaError, match=case["error"]):
        parse(case["formula"])


def test_card_level_params_apply_to_every_component_and_have_bounds():

    kit = load_kit()
    assert [p["name"] for p in kit.card_props] == ["title-size"]
    size = kit.card_props[0]
    assert (size["min"], size["max"], size["step"]) == (10, 40, 1)
    ok = TREND.replace('data-query="q"', 'data-query="q" data-title-size="18"')
    assert component_problems(page(FILTER, ok)) == []
    too_big = TREND.replace('data-query="q"', 'data-query="q" data-title-size="80"')
    assert any(
        "data-title-size" in p and "10–40" in p for p in component_problems(page(FILTER, too_big))
    )

    assert component_problems('<section data-card="a" data-title-size="80"></section>') == []


def test_series_types_only_take_line_bar_or_area():
    good = TREND.replace('data-query="q"', 'data-query="q" data-series-types="line,bar"')
    assert component_problems(page(FILTER, good)) == []
    bad = TREND.replace('data-query="q"', 'data-query="q" data-series-types="line,pie"')
    assert any(
        "data-series-types" in p and "pie" in p for p in component_problems(page(FILTER, bad))
    )


def test_set_card_props_accepts_card_level_params():
    from shuzi_assistant.page_kit.checks import set_card_props

    updated, _, changed = set_card_props(page(FILTER, TREND), "t", {"title-size": "20"})
    assert 'data-title-size="20"' in updated and changed == ["标题字号"]


def test_a_filter_whose_param_no_query_reads_is_reported():

    plain = {
        "q": {**Q_TREND, "request": {**Q_TREND["request"], "query": {"measures": ["orders.gmv"]}}}
    }
    kpi = '<section data-sz="kpi@1" data-card="k" data-card-title="销售额" data-query="q" data-value="orders.gmv"></section>'
    period = '<section data-sz="date-range@1" data-card="p" data-param="period"></section>'
    problems = component_problems(page(FILTER, period, kpi, queries=plain))
    assert any("f" in p and "region" in p and "没有任何查询引用" in p for p in problems), problems
    assert any("period" in p and "dateRange" in p for p in problems), problems

    bar = (
        '<section data-sz="bar@1" data-card="b" data-query="q" data-x="orders.region" '
        'data-y="orders.gmv" data-filter-param="store"></section>'
    )
    clicked = component_problems(page(FILTER, bar, TREND))
    assert any(
        "store" in p and "data-filter-param" in p and "没有任何查询引用" in p for p in clicked
    )


def test_a_chart_filtering_itself_is_judged_by_its_own_query_not_the_last_declared():

    other = {
        "source": "model",
        "request": {
            "model_id": "sales",
            "view": "orders",
            "query": {"measures": ["orders.gmv"], "dimensions": ["orders.city"]},
        },
    }
    bar = (
        '<section data-sz="bar@1" data-card="b" data-query="q" data-x="orders.region" '
        'data-y="orders.gmv" data-filter-param="region"></section>'
    )

    problems = component_problems(page(bar, queries={"q": Q_TREND, "z": other}))
    assert any("自己" in p for p in problems), problems

    clean = bar.replace('data-query="q"', 'data-query="z"').replace("orders.region", "orders.city")
    problems = component_problems(page(clean, TREND, queries={"z": other, "q": Q_TREND}))
    assert not any("自己" in p for p in problems), problems


def _by_param(name: str) -> dict:
    return {
        "source": "model",
        "request": {
            "model_id": "sales",
            "view": "orders",
            "query": {
                "measures": ["orders.gmv"],
                "timeDimensions": [{"dimension": "orders.day", "dateRange": {"$param": name}}],
            },
        },
    }


def _range_page(attrs: str, queries: dict) -> str:
    cards = "".join(
        f'<section data-sz="trend@1" data-card="t_{name}" data-card-title="趋势" data-query="{name}" '
        'data-x="orders.day" data-y="orders.gmv"></section>'
        for name in queries
    )
    return page(
        f'<section data-sz="date-range@1" data-card="f" {attrs}></section>', cards, queries=queries
    )


def test_end_param_counts_as_a_writer():
    html = _range_page(
        'data-precision="month" data-max="2026-10" data-param="period" data-end-param="month"',
        {"period": _by_param("period"), "month": _by_param("month")},
    )
    assert component_problems(html) == []


def test_unused_end_param_is_reported():
    html = _range_page(
        'data-precision="month" data-max="2026-10" data-param="period" data-end-param="month"',
        {"period": _by_param("period")},
    )
    assert any("data-end-param" in p and "month" in p for p in component_problems(html))


def test_fixed_range_must_match_precision():
    wrong = _range_page(
        'data-precision="month" data-range="2026Q1~2026Q3" data-param="period"',
        {"period": _by_param("period")},
    )
    problems = component_problems(wrong)
    assert any("data-range" in p and "2026-10" in p for p in problems), problems
    right = _range_page(
        'data-precision="quarter" data-range="2026Q1~2026Q3" data-min="2025Q1" data-max="2026Q3" '
        'data-param="period"',
        {"period": _by_param("period")},
    )
    assert component_problems(right) == []
    bad_bound = _range_page(
        'data-precision="month" data-max="2026Q3" data-param="period"',
        {"period": _by_param("period")},
    )
    assert any("data-max" in p for p in component_problems(bad_bound))


def test_end_param_without_max_is_reported():

    html = _range_page(
        'data-precision="month" data-param="period" data-end-param="month"',
        {"period": _by_param("period"), "month": _by_param("month")},
    )
    assert any("data-max" in p and "不限" in p for p in component_problems(html)), (
        component_problems(html)
    )


def test_param_placeholder_in_a_handwritten_script_is_reported():

    script = (
        '<section data-card="gap"><script>shuzi.query({"model_id":"m","view":"v","query":'
        '{"filters":[{"member":"v.month","operator":"equals","values":{"$param":"month"}}]}})'
        "</script></section>"
    )
    for html in (page(FILTER, TREND, script), f"<html><body>{script}</body></html>"):
        [problem] = [p for p in component_problems(html) if "$param" in p]
        assert "gap" in problem and "sz-queries" in problem


def test_param_placeholder_inside_declared_queries_is_fine():
    assert component_problems(page(FILTER, TREND)) == []


def test_undefined_style_variable_is_reported_with_the_ones_that_exist():
    html = '<html><body><div style="background:var(--sz-good)">x</div></body></html>'
    [problem] = component_problems(html)
    assert "--sz-good" in problem and "--sz-positive" in problem


def test_style_variables_the_styles_define_or_the_page_declares_are_fine():
    html = (
        "<html><head><style>.x{--sz-mine:#000;color:var(--sz-mine)}</style></head><body>"
        '<div style="color:var(--sz-positive);background:var(--sz-series-3)">x</div>'
        '<div style="color:var(--sz-nope, #111)">fallback</div></body></html>'
    )
    assert component_problems(html) == []


def test_unknown_attribute_on_a_component_is_reported_not_silently_ignored():

    group = (
        '<section data-sz="kpi-group@1" data-card="k" data-query="q" '
        'data-fields="orders.gmv,orders.count" data-format="percent" '
        'data-field-formats="orders.gmv=amount"></section>'
    )
    [problem] = [p for p in component_problems(page(FILTER, group)) if "data-field-formats" in p]
    assert "data-format" in problem and "kpi-group@1" in problem


def test_derived_columns_from_post_and_overlay_can_be_bound():

    q = {
        "source": "model",
        "request": {
            "model_id": "m",
            "view": "v",
            "query": {"measures": ["v.actual", "v.budget"], "dimensions": ["v.region"]},
            "overlay": {
                "calculations": [
                    {"name": "x_share", "kind": "percent_of_total", "measure": "actual"}
                ]
            },
            "post": {"calculations": [{"name": "x_c0", "sql": '"v.actual" - "v.budget"'}]},
        },
    }
    fall = (
        '<section data-sz="waterfall@1" data-card="w" data-query="q" '
        'data-name="v.region" data-value="x_c0"></section>'
    )
    share = (
        '<section data-sz="bar@1" data-card="b" data-query="q" '
        'data-x="v.region" data-y="v.x_share"></section>'
    )
    assert component_problems(page(fall, share, queries={"q": q})) == []


GROUP = (
    '<section data-sz="kpi-group@1" data-card="k" data-query="q" '
    'data-fields="orders.gmv,orders.count" data-units="million" {extra}></section>'
)


def test_kpi_group_formats_per_field_are_checked():

    ok = GROUP.format(extra='data-formats="orders.count=percent"')
    assert component_problems(page(FILTER, ok)) == []
    bad_format = GROUP.format(extra='data-formats="orders.count=pct"')
    assert any("data-formats" in p for p in component_problems(page(FILTER, bad_format)))
    bad_field = GROUP.format(extra='data-formats="orders.nope=percent"')
    assert any("orders.nope" in p for p in component_problems(page(FILTER, bad_field)))


def test_waterfall_start_field_must_be_in_its_query():

    q = {
        "source": "model",
        "request": {
            "model_id": "m",
            "view": "v",
            "query": {"measures": ["v.opening", "v.delta"], "dimensions": ["v.item"]},
        },
    }
    tag = (
        '<section data-sz="waterfall@1" data-card="w" data-query="q" '
        'data-name="v.item" data-value="v.delta" data-start-field="{f}"></section>'
    )
    assert component_problems(page(tag.format(f="v.opening"), queries={"q": q})) == []
    bad = component_problems(page(tag.format(f="v.nope"), queries={"q": q}))
    assert any("v.nope" in p for p in bad)


def test_signed_coloring_is_opt_in_and_checked():

    ok = [
        '<section data-sz="table@1" data-card="t" data-query="q" '
        'data-columns="orders.region,orders.gmv" data-signed="orders.gmv"></section>',
        GROUP.format(extra='data-signed="orders.gmv"'),
        '<section data-sz="kpi@1" data-card="p" data-query="q" '
        'data-value="orders.gmv" data-signed="true"></section>',
    ]
    for tag in ok:
        assert component_problems(page(FILTER, tag)) == [], tag
    bad = GROUP.format(extra='data-signed="orders.nope"')
    assert any("orders.nope" in p for p in component_problems(page(FILTER, bad)))


def test_style_variable_built_in_a_script_is_not_a_missing_variable():

    html = (
        '<html><body><section data-card="c"><script>'
        'var colors = [0, 1, 2].map(function (i) { return "var(--sz-series-" + (i + 1) + ")"; });'
        "</script></section></body></html>"
    )
    assert component_problems(html) == []

    bad = html.replace("</section>", '<i style="color:var(--sz-good)"></i></section>')
    assert any("--sz-good" in p for p in component_problems(bad))


def test_param_mentioned_in_a_comment_or_text_is_not_a_placeholder():

    html = (
        '<html><body><section data-card="c"><script>'
        "// 这里不用 $param，月份直接写进 values\n"
        'var tip = "组件里才能写 $param";'
        "</script></section></body></html>"
    )
    assert component_problems(html) == []
    for key in ("{'$param': 'm'}", "{$param: 'm'}"):
        quoted = html.replace('var tip = "组件里才能写 $param";', f"var v = {key};")
        assert any("$param" in p for p in component_problems(quoted)), key


def test_param_problem_names_the_card_that_contains_the_script():

    html = (
        '<html><body><section data-card="a"><div>x</div></section>'
        '<script>shuzi.query({"values": {"$param": "m"}})</script></body></html>'
    )
    [problem] = [p for p in component_problems(html) if "$param" in p]
    assert "页面里的脚本" in problem and "图卡 a" not in problem


PARAMS = json.loads((Path(__file__).parent / "page_params.cases.json").read_text(encoding="utf-8"))


def _params_page(query: dict) -> str:
    request = {"model_id": "m", "view": "v", "query": {"measures": ["v.n"], **query}}
    return page(
        '<section data-sz="kpi@1" data-card="k" data-query="q" data-value="v.n"></section>',
        *(
            f'<section data-sz="filter@1" data-card="f_{name}" data-param="{name}" '
            'data-options="华东,华南"></section>'
            for name in PARAMS["values"]
            if f'"$param": "{name}"' in json.dumps(query)
        ),
        queries={"q": {"source": "model", "request": request}},
    )


@pytest.mark.parametrize("case", PARAMS["cases"], ids=lambda c: c["name"])
def test_params_count_only_where_the_browser_replaces_them(case):
    html = _params_page(case["query"])
    problems = component_problems(html)
    assert bool(problems) == bool(case["left"]), problems
    for name in case["left"]:
        assert any(f'{{"$param": "{name}"}}' in p and "不会替换" in p for p in problems)
    fixed, notes = normalize_components(html)
    if case.get("fixable"):
        assert notes and component_problems(fixed) == []
    else:
        assert (fixed, notes) == (html, [])


def test_unwrapping_a_param_leaves_the_rest_of_the_declaration_alone():
    raw = (
        '{ "q": {"source": "model", "request": {"model_id": "m", "view": "v",\n  "query": '
        '{"measures": ["v.n"], "filters": [{"member": "v.大区", "operator": "equals", '
        '"values": [ {"$param": "region"} ]}]}}} }'
    )
    kpi = '<section data-sz="kpi@1" data-card="k" data-query="q" data-value="v.n"></section>'
    script = '<script>var a = {"values": [{"$param": "region"}]};</script>'
    html = page(FILTER, kpi, script, raw_queries=raw)
    fixed, notes = normalize_components(html)
    assert fixed == html.replace('[ {"$param": "region"} ]', '{"$param": "region"}')
    assert len(notes) == 1 and "values" in notes[0] and "region" in notes[0]


_RESOLVE = """
const vm = require("vm"), fs = require("fs");
const [core, file] = process.argv.slice(-2);
const ctx = { window: { shuzi: {} }, document: { readyState: "complete", querySelector: () => null } };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(core, "utf8"), ctx);
const { resolveRequest, paramsIn } = ctx.window.shuzi.components._test;
const { cases, values } = JSON.parse(fs.readFileSync(file, "utf8"));
console.log(JSON.stringify(cases.map((c) => paramsIn(resolveRequest({ query: c.query }, values)))));
"""


@requires(NODE is None, "没有 Node")
def test_param_cases_match_the_browser_runtime():
    here = Path(__file__).resolve().parent
    core = here.parent / "shuzi_assistant" / "page_kit" / "components" / "core.js"
    run = subprocess.run(
        [NODE, "-e", _RESOLVE, str(core), str(here / "page_params.cases.json")],
        capture_output=True,
        text=True,
        check=True,
    )
    assert json.loads(run.stdout) == [case["left"] for case in PARAMS["cases"]]


ECHARTS = next(lib.tag for lib in load_kit().libs if lib.name == "echarts")
PLACE = '<section data-card="gap"><div class="sz-chart"></div></section>'
CANVAS = '<section data-card="gap"><canvas></canvas></section>'
DRAWN = PLACE.replace("</section>", "<script>shuzi.chart(el).setOption({});</script></section>")


def saved(body: str, head: str = "") -> list[str]:

    from shuzi_assistant.component_store import Library
    from shuzi_assistant.local_tools import prepare_page

    html = f"<html><head>{head}</head><body>{body}</body></html>"
    content, notes, problems = prepare_page(html, Library())
    assert content == html and problems == [] and component_problems(content) == []
    return notes


@pytest.mark.parametrize(
    "head, body, expect",
    [
        ("", DRAWN, ["图卡 gap 的脚本", ECHARTS]),
        ("", "<script>echarts.init(el);</script>", ["图卡外的脚本", ECHARTS]),
        (f"<!-- {ECHARTS} -->", DRAWN, [ECHARTS]),
        ('<link rel="help" href="https://echarts.apache.org/">', DRAWN, [ECHARTS]),
        ('<script>s.src = "https://cdn.jsdelivr.net/npm/" + "echarts@5";</script>', DRAWN, []),
        ("", '<script>tip.textContent = "用 echarts.init(el) 画图";</script>', []),
        ("", PLACE, ["图卡 gap", "空的画图位置"]),
        ('<script type="application/json">{}</script>', CANVAS, ["图卡 gap", "空的画图位置"]),
    ],
)
def test_cards_that_may_stay_blank_are_saved_with_a_conditional_note(head, body, expect):
    [note] = saved(body, head)
    assert "如果确实" in note and "不用改" in note and all(piece in note for piece in expect)


@pytest.mark.parametrize(
    "head, body",
    [
        (ECHARTS, DRAWN),
        ('<script src="https://cdn.jsdelivr.net/npm/echarts@5"></script>', DRAWN),
        (ECHARTS.replace("<script ", '<script type=" Text/ECMAScript " '), DRAWN),
        ("", CANVAS + '<script type="application/x-javascript">draw();</script>'),
        ("", f"<!-- {DRAWN} --><textarea>{CANVAS}</textarea><template>{DRAWN}</template>"),
        ("", "<p>用 <code>echarts.init(el)</code> 画图</p>"),
        ("", '<section data-card="s"><div class="sz-chart"><svg></svg></div></section>'),
    ],
)
def test_normal_pages_are_saved_without_a_note(head, body):
    assert saved(body, head) == []


def test_a_component_that_brings_echarts_counts_as_the_tag():
    assert handwritten_hints(TREND + DRAWN) == []
