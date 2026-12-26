from __future__ import annotations

import json

import pytest

from shuzi_assistant.page_kit import DEFAULT_SOURCES
from shuzi_assistant.page_kit.checks import (
    component_problems,
    normalize_components,
    set_card_props,
)
from shuzi_assistant.page_kit.custom import (
    ComponentDraft,
    embedded_components,
    inject_components,
    preview_page,
    validate_draft,
)

KEY = "x-gauge@1"
Q = {
    "source": "model",
    "request": {
        "model_id": "sales",
        "view": "orders",
        "query": {"measures": ["orders.gmv", "orders.target"]},
    },
}
QUERIES = f'<script type="application/json" id="sz-queries">{json.dumps({"q": Q})}</script>'
TAG = (
    '<section data-sz="x-gauge@1" data-card="g" data-card-title="达成" data-query="q" '
    'data-value="orders.gmv" data-target="orders.target"></section>'
)
RUNTIME = (
    'shuzi.components.register("x-gauge@1", function (host, api, body) {\n'
    '  host.classList.add("sz-card");\n'
    '  body.style.height = "220px";\n'
    "  var chart = api.chart(body);\n"
    "  return { update: function (rows, props) {\n"
    "    chart.setOption({ series: [{ type: 'gauge', data: [{ value: Number(rows[0][props.value]) }] }] });\n"
    "  } };\n"
    "});"
)
PROPS = [
    {"name": "query", "type": "string", "required": True, "description": "页面里声明的查询名"},
    {"name": "value", "type": "field", "required": True, "description": "实际值"},
    {"name": "target", "type": "field", "description": "目标值"},
    {"name": "tone", "type": "enum", "enum": ["calm", "loud"], "description": "配色"},
]


def draft(**over) -> ComponentDraft:
    base = {
        "key": KEY,
        "name": "仪表盘",
        "description": "一个度量对目标的达成，画成仪表盘",
        "props": PROPS,
        "libs": ["echarts"],
        "runtime": RUNTIME,
        "css": ".sz-gauge{color:var(--sz-accent)}",
        "example": QUERIES + TAG,
    }
    base.update(over)
    return ComponentDraft.model_validate(base)


def ok(**over):
    return validate_draft(draft(**over), mine={}, team=set(), sources=DEFAULT_SOURCES)


def refused(why: str, *, mine=None, team=None, **over) -> None:
    with pytest.raises(ValueError) as error:
        validate_draft(draft(**over), mine=mine or {}, team=team or set(), sources=DEFAULT_SOURCES)
    assert why in str(error.value), str(error.value)


def page(*tags: str, head: str = "") -> str:
    return (
        f'<html data-style="light"><head>{head}{QUERIES}</head><body>{"".join(tags)}</body></html>'
    )


def test_a_good_draft_becomes_a_component():
    component = ok()
    assert (component.id, component.version, component.key) == ("x-gauge", 1, KEY)
    assert component.libs == ("echarts",) and component.props[1]["name"] == "value"


@pytest.mark.parametrize(
    ("over", "why"),
    [
        ({"key": "gauge@1"}, "x-"),
        ({"key": "x-Gauge@1"}, "x-"),
        ({"key": "x-gauge"}, "@版本"),
        ({"key": "x-gauge@2"}, "x-gauge@1"),
        ({"props": [{"name": "v", "type": "color", "description": "颜色"}]}, "类型"),
        ({"props": [{"name": "t", "type": "enum", "description": "配色"}]}, "enum"),
        ({"props": [{"name": "card", "type": "string", "description": "图卡"}]}, "card"),
        ({"props": [PROPS[0], PROPS[0]]}, "重复"),
        ({"runtime": RUNTIME.replace("x-gauge@1", "x-gauge@9")}, 'register("x-gauge@1"'),
        ({"runtime": "var a = 1;"}, 'register("x-gauge@1"'),
        ({"runtime": RUNTIME + "\n// </script><script>alert(1)"}, "</script"),
        ({"css": "a{}</style><script>1</script>"}, "</style"),
        ({"css": ".a{background:url(https://evil.example/x.png)}"}, "evil.example"),
        ({"libs": ["tabulator"]}, "echarts"),
        ({"libs": ["d3"]}, "echarts"),
        ({"example": QUERIES + TAG.replace("x-gauge@1", "kpi@1")}, "例子"),
        ({"example": QUERIES + TAG.replace('data-value="orders.gmv"', "")}, "data-value"),
        ({"example": QUERIES + TAG.replace("orders.target", "orders.cost")}, "orders.cost"),
        ({"runtime": "x" * 20_001 + RUNTIME}, "20000"),
    ],
)
def test_drafts_with_mistakes_are_refused_with_a_way_out(over, why):
    refused(why, **over)


def test_a_new_version_follows_the_latest_and_team_names_are_not_reused():
    refused("x-gauge@3", mine={"x-gauge": 2})
    component = validate_draft(
        draft(
            key="x-gauge@3",
            runtime=RUNTIME.replace("x-gauge@1", "x-gauge@3"),
            example=QUERIES + TAG.replace("x-gauge@1", "x-gauge@3"),
        ),
        mine={"x-gauge": 2},
        team=set(),
        sources=DEFAULT_SOURCES,
    )
    assert component.version == 3
    refused("团队", team={"x-gauge"})
    refused("30", mine={f"x-c{n}": 1 for n in range(30)})


def test_injection_writes_the_definition_once_and_keeps_the_rest_byte_for_byte():
    component = ok()
    html = page(TAG)
    injected, problems = inject_components(html, {KEY: component})
    assert problems == []
    assert injected.count('data-sz-component="x-gauge@1"') == 2
    assert injected.count("/page-libs/echarts@") == 1
    assert 'shuzi.components.schema("x-gauge@1",' in injected

    assert (
        injected.replace(injected[injected.index("<head>") + 6 : injected.index(QUERIES)], "")
        == html
    )
    again, _ = inject_components(injected, {KEY: component})
    assert again == injected

    gone, _ = inject_components(again.replace(TAG, ""), {KEY: component})
    assert "data-sz-component" not in gone and gone == page()


def test_a_page_without_custom_components_is_left_alone():
    html = page(
        '<section data-sz="kpi@1" data-card="k" data-query="q" data-value="orders.gmv"></section>'
    )
    assert inject_components(html, {KEY: ok()}) == (html, [])


def test_a_definition_already_in_the_page_survives_when_the_library_no_longer_has_it():
    injected, _ = inject_components(page(TAG), {KEY: ok()})
    kept, problems = inject_components(injected, {})
    assert problems == [] and kept == injected
    assert [c.key for c in embedded_components(kept)] == [KEY]


def test_an_unknown_custom_component_is_refused_with_the_list_of_yours():
    _, problems = inject_components(page(TAG.replace("x-gauge@1", "x-dial@1")), {KEY: ok()})
    assert problems and "x-dial@1" in problems[0] and "x-gauge@1" in problems[0]


def test_the_definition_cannot_break_out_of_its_script_tag():
    component = ok(
        props=[*PROPS, {"name": "note", "type": "string", "description": "</script><b>"}]
    )
    injected, _ = inject_components(page(TAG), {KEY: component})
    assert "</script><b>" not in injected


def test_checks_use_the_custom_components_props():
    component = ok()
    lib = [component]
    assert component_problems(page(TAG), lib) == []
    assert any(
        "data-value" in p
        for p in component_problems(page(TAG.replace('data-value="orders.gmv"', "")), lib)
    )
    assert any(
        "orders.cost" in p
        for p in component_problems(page(TAG.replace("orders.target", "orders.cost")), lib)
    )
    assert any(
        "calm" in p
        for p in component_problems(page(TAG.replace("<section", '<section data-tone="red"')), lib)
    )

    assert any("x-gauge" in p for p in component_problems(page(TAG)))


def test_checks_also_read_the_definition_injected_in_the_page():
    injected, _ = inject_components(page(TAG), {KEY: ok()})
    assert component_problems(injected) == []
    broken = injected.replace('data-value="orders.gmv" ', "")
    assert any("data-value" in p for p in component_problems(broken))

    changed, _, names = set_card_props(injected, "g", {"tone": "loud"})
    assert 'data-tone="loud"' in changed and names


def test_a_missing_version_of_a_custom_component_is_filled_in_from_the_library():
    fixed, notes = normalize_components(page(TAG.replace("x-gauge@1", "x-gauge")), [ok()])
    assert 'data-sz="x-gauge@1"' in fixed and notes


def test_the_preview_page_draws_the_example_with_the_definition():
    component = ok()
    html = preview_page(component)
    assert 'shuzi.components.schema("x-gauge@1",' in html and TAG in html
    assert component_problems(html) == []


FIXTURE = (
    __import__("pathlib").Path(__file__).resolve().parent
    / "fixtures"
    / "page-custom-component.fixture.html"
)
FIXTURE_COMPONENT = ComponentDraft.model_validate(
    {
        "key": KEY,
        "name": "仪表盘",
        "description": "一个度量画成仪表盘",
        "props": PROPS[:2],
        "libs": ["echarts"],
        "runtime": RUNTIME,
        "example": QUERIES.replace("orders.target", "orders.count")
        + '<section data-sz="x-gauge@1" data-card="g" data-card-title="达成" data-query="q" '
        'data-value="orders.gmv"></section>',
    }
)


def fixture_head() -> str:
    from shuzi_assistant.page_kit.custom import validate_shape

    component = validate_shape(FIXTURE_COMPONENT, sources=DEFAULT_SOURCES)
    injected, _ = inject_components(
        '<html><head></head><body><section data-sz="x-gauge@1"></section></body></html>',
        {KEY: component},
    )
    return injected[len("<html><head>") : injected.index("</head>")] + "\n"


def test_the_browser_smoke_fixture_is_the_current_injection():
    assert FIXTURE.read_text(encoding="utf-8") == fixture_head(), (
        "注入格式变了：重新生成 tests/fixtures/page-custom-component.fixture.html"
    )
