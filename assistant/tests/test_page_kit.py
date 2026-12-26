from __future__ import annotations

import json
import re
from pathlib import Path

import pytest

from shuzi_assistant.page_kit import (
    DEFAULT_STYLE,
    PROPS_LIMIT,
    REQUIRED_VARIABLES,
    STYLE_IDS,
    external_problems,
    kit_for_model,
    load_kit,
)


def test_every_style_defines_the_same_variables():
    kit = load_kit()
    assert [s.id for s in kit.styles][0] == DEFAULT_STYLE
    assert tuple(s.id for s in kit.styles) == STYLE_IDS
    names = [set(re.findall(r"(--sz-[a-z0-9-]+)\s*:", s.css)) for s in kit.styles]
    assert names[0] >= REQUIRED_VARIABLES and all(n == names[0] for n in names)

    assert {
        "--sz-font-heading",
        "--sz-heading-weight",
        "--sz-heading-tracking",
        "--sz-border-width",
        "--sz-border-style",
        "--sz-shadow",
        "--sz-card-bg",
        "--sz-backdrop",
        "--sz-texture",
        "--sz-chart-line",
        "--sz-chart-smooth",
        "--sz-chart-area",
        "--sz-bar-radius",
    } <= REQUIRED_VARIABLES
    for style in kit.styles:
        series = re.findall(r"--sz-series-\d:\s*(#[0-9a-f]{6})", style.css)
        assert style.theme["color"] == series and len(series) == 8, style.id
        tokens = style.tokens
        assert style.theme["line"]["lineStyle"]["width"] == float(tokens["chart-line"])
        radius = int(float(tokens["bar-radius"]))
        assert style.theme["bar"]["itemStyle"]["borderRadius"] == [radius, radius, 0, 0]


def _rgb(color: str) -> tuple[float, float, float, float]:
    c = color.lstrip("#")
    if len(c) in (3, 4):
        c = "".join(ch * 2 for ch in c)
    r, g, b = (int(c[i : i + 2], 16) / 255 for i in (0, 2, 4))
    return r, g, b, (int(c[6:8], 16) / 255 if len(c) == 8 else 1.0)


def _over(fg: str, bg: str) -> str:
    r, g, b, a = _rgb(fg)
    br, bgg, bb, _ = _rgb(bg)
    mix = (r * a + br * (1 - a), g * a + bgg * (1 - a), b * a + bb * (1 - a))
    return "#" + "".join(f"{round(v * 255):02x}" for v in mix)


def _contrast(a: str, b: str) -> float:
    def lum(color: str) -> float:
        def ch(v: float) -> float:
            return v / 12.92 if v <= 0.03928 else ((v + 0.055) / 1.055) ** 2.4

        r, g, bl, _ = _rgb(color)
        return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(bl)

    hi, lo = sorted((lum(a), lum(b)), reverse=True)
    return (hi + 0.05) / (lo + 0.05)


def test_every_style_reads_well():

    for style in load_kit().styles:
        t = style.tokens
        backs = (t["bg"], _over(t["surface"], t["bg"]))
        for key in ("text", "muted", "accent"):
            worst = min(_contrast(_over(t[key], back), back) for back in backs)
            assert worst >= 4.5, f"{style.id} 的 {key} 对比度只有 {worst:.2f}"


_ALLOWED_SELECTOR = re.compile(r"^(?::root\s+)?(?:\[data-sz|\.sz-)")


def _selectors(css: str) -> list[str]:
    body = re.sub(r"/\*.*?\*/", "", css, flags=re.S)
    out: list[str] = []
    for head in re.findall(r"([^{}]+)\{", body):
        head = head.strip()
        if head.startswith("@"):
            continue
        if re.fullmatch(r"(?:from|to|\d+%)(?:\s*,\s*(?:from|to|\d+%))*", head):
            continue
        out += [part.strip() for part in head.split(",")]
    return out


def test_style_css_stays_inside_its_lane():

    root = Path(__file__).resolve().parents[1] / "shuzi_assistant" / "page_kit" / "styles"
    for style in load_kit().styles:
        for name in ("page.css", "components.css"):
            path = root / style.id / name
            if not path.exists():
                continue
            css = path.read_text(encoding="utf-8")
            assert "@import" not in css and not re.search(r"url\(\s*['\"]?(?!data:)", css), (
                style.id,
                name,
            )
            if name == "page.css":
                continue
            assert len(css.encode()) <= 3072, (style.id, len(css.encode()))
            bad = [s for s in _selectors(css) if not _ALLOWED_SELECTOR.match(s)]
            assert not bad, (style.id, bad)
            assert not re.search(r"#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(", css), style.id


def test_templates_follow_the_card_convention():
    kit = load_kit()
    assert len(kit.templates) == 8 and kit.templates[0].kind == "page"
    for t in kit.templates:
        if t.kind == "analysis":
            continue
        assert not re.search(r"#[0-9a-fA-F]{3,8}\b|rgb\(", t.html), t.id
        assert not re.search(r"https?://", t.html), t.id
        assert set(t.libs) <= {lib.name for lib in kit.libs}, t.id
        if t.kind == "page":
            assert 'data-style="STYLE_ID"' in t.html
            continue
        assert 'data-card="' in t.html and "data-card-title=" in t.html, t.id

        assert t.html.rstrip().endswith("</section>") and t.html.count("</section>") == 1, t.id
        assert t.html.index("<script") > t.html.index('data-card="'), t.id
        calls = t.html.count("shuzi.query(")
        assert calls and calls == len(re.findall(r"shuzi\.query\([^;]*\{\s*card:", t.html)), t.id
        assert "parseFloat" not in t.html and "toFixed" not in t.html, t.id


SOURCES = ["cdn.jsdelivr.net"]


@pytest.mark.parametrize(
    "html",
    [
        '<script src="/page-libs/echarts@5.6.0/echarts.min.js"></script>',
        '<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/x/x.css">',
        "<script src='https://cdn.jsdelivr.net/npm/x/x.js'></script>",
        '<img src="data:image/png;base64,AAAA">',
        "<style>.a{background:url(data:image/svg+xml,AAAA)}</style>",
        "<style>@font-face{src:url(https://cdn.jsdelivr.net/f/a.woff2)}</style>",
        '<a href="https://example.com/doc">链接不是加载</a><script>var src = "x";</script>',
    ],
)
def test_allowed_references(html):
    assert external_problems(html, SOURCES) == []


@pytest.mark.parametrize(
    "html, bad",
    [
        ('<script src="https://cdn.tailwindcss.com"></script>', "https://cdn.tailwindcss.com"),
        ('<script src="//evil.example/x.js"></script>', "//evil.example/x.js"),
        ('<img src="https://cdn.jsdelivr.net/a.png">', "https://cdn.jsdelivr.net/a.png"),
        ("<style>.a{background:url('https://cdn.jsdelivr.net/a.png')}</style>", "a.png"),
        ("<style>@import 'https://fonts.example/x.css';</style>", "https://fonts.example/x.css"),
        ('<script src="http://cdn.jsdelivr.net/x.js"></script>', "http://cdn.jsdelivr.net/x.js"),
        ('<script src="lib/echarts.js"></script>', "lib/echarts.js"),
        ('<iframe src="https://cdn.jsdelivr.net/x.html"></iframe>', "x.html"),
        ("<SCRIPT SRC=https://evil.example/x.js></SCRIPT>", "https://evil.example/x.js"),
    ],
)
def test_rejected_references_name_the_address_and_the_way_out(html, bad):
    [problem] = external_problems(html, SOURCES)
    assert bad in problem and "page_kit" in problem and "cdn.jsdelivr.net" in problem


def test_same_address_is_reported_once_and_no_sources_says_so():
    html = '<script src="https://a.example/x.js"></script>' * 3
    [problem] = external_problems(html, [])
    assert "没有可信来源" in problem


def test_kit_for_model_fits_the_tool_result_limit_and_its_tags_are_usable():
    out = kit_for_model()
    assert len(json.dumps(out, ensure_ascii=False)) <= 12000
    assert external_problems("".join(lib["tag"] for lib in out["libs"]), []) == []

    assert re.findall(r"([a-z0-9-]+) [^｜]+", out["styles"]) == list(STYLE_IDS)
    assert out["style"]["id"] == DEFAULT_STYLE and "{accent," in out["style"]["variables"]
    picked = kit_for_model(style="ink-copper")["style"]
    assert picked["name"] == "墨与铜" and picked["guidance"] and picked["layout_note"]

    assert [t["id"] for t in out["templates"]] == ["columns"] and out["templates"][0]["html"]
    one = kit_for_model(style="dark-board", template="trend")
    assert [t["id"] for t in one["templates"]] == ["trend"] and "shuzi.chart(" in one["templates"][
        0
    ]["html"]
    assert one["style"]["id"] == "dark-board"


def test_kit_for_model_lists_components_briefly():

    out = kit_for_model()
    kit = load_kit()
    assert [c["key"] for c in out["common_components"]] == [f"{i}@1" for i in kit.featured]
    assert "components" not in out
    trend = next(c for c in out["common_components"] if c["key"] == "trend@1")
    assert trend["props"].startswith("query*,x*,y*,") and trend["chart"] is True

    assert "height" not in trend["props"].split(",") and "height" in out["chart_props"]
    note = next(c for c in out["common_components"] if c["key"] == "note@1")
    assert "chart" not in note and note["props"] == "tone"
    assert any("page_kit(component=" in rule for rule in out["rules"])
    assert any("page_kit(category=" in rule for rule in out["rules"])
    trend_line = next(line for line in out["categories"] if line.startswith("趋势与对比"))
    assert "trend" in trend_line and "8 个" in trend_line


def test_kit_for_model_gives_the_props_and_an_example_of_the_components_asked_for():
    out = kit_for_model(component="trend, table@1")
    assert [c["key"] for c in out["components"]] == ["trend@1", "table@1"]
    trend = out["components"][0]
    x = next(p for p in trend["props"] if p["name"] == "x")
    assert x["type"] == "field" and x["required"] and x["description"]
    assert 'data-sz="trend@1"' in trend["example"] and "sz-queries" in trend["example"]
    assert all(p["name"] != "height" for p in trend["props"])
    assert any(p["name"] == "height" for p in out["chart_props"])
    assert "templates" not in out and "libs" not in out

    everything = kit_for_model(component=",".join(c.key for c in load_kit().components))
    assert len(json.dumps(everything, ensure_ascii=False)) <= PROPS_LIMIT
    assert all(
        c.get("example") or "page_kit(component=" in c["more"] for c in everything["components"]
    )
    assert all(
        "pattern" not in p and "patternHint" not in p
        for c in everything["components"]
        for p in c.get("props", [])
    )


def test_a_dashboard_gets_every_props_table_in_one_call():

    asked = "kpi,kpi-trend,trend,bar,table,filter,date-range"
    out = kit_for_model(component=asked)
    assert [c["key"] for c in out["components"]] == [f"{k}@1" for k in asked.split(",")]
    assert all("props" in c for c in out["components"]), [
        c["key"] for c in out["components"] if "props" not in c
    ]


@pytest.mark.parametrize(
    ("asked", "meant"),
    [("pie", "donut"), ("line-chart", "trend"), ("Bar Chart", "bar"), ("tabel", "table")],
)
def test_an_unknown_component_name_points_at_the_one_meant(asked, meant):

    with pytest.raises(ValueError) as error:
        kit_for_model(component=asked)
    assert f"你要的多半是 {meant}；" in str(error.value)


@pytest.mark.parametrize(
    "kwargs",
    [
        {"style": "深色数据大屏"},
        {"template": "nope"},
        {"component": "line-chart"},
        {"component": "trend@9"},
    ],
)
def test_kit_for_model_unknown_ids_list_what_exists(kwargs):
    with pytest.raises(ValueError) as error:
        kit_for_model(**kwargs)
    assert "dark-board" in str(error.value) or "trend" in str(error.value)


def test_components_are_loaded_and_exported():
    from shuzi_assistant.page_kit import frontend_files

    kit = load_kit()
    keys = [c.key for c in kit.components]
    assert keys[:2] == ["kpi@1", "trend@1"] and len(keys) == len(set(keys))
    assert "shuzi.components" in kit.core_js
    trend = kit.components[1]
    assert set(trend.libs) <= {lib.name for lib in kit.libs} and "echarts" in trend.libs
    x = next(p for p in trend.props if p["name"] == "x")
    assert x["type"] == "field" and x["required"] is True

    for component in kit.components:
        assert f'register("{component.key}"' in component.runtime, component.key
        assert not re.search(r"https?://|fetch\(|XMLHttpRequest", component.runtime), component.key
    files = frontend_files()

    assert files["components/core.js"].startswith(kit.core_js)
    tail = files["components/core.js"][len(kit.core_js) :]
    assert tail.startswith('shuzi.components.schema("card",[{"name":"title-size"')
    assert json.loads(files["index.json"])["card"][0]["name"] == "title-size"

    exported = files["components/trend@1.js"]
    assert exported.startswith('shuzi.components.schema("trend@1",[{"name":"query"')
    assert exported.endswith(trend.runtime)
    listed = json.loads(files["index.json"])["components"]
    assert [c["id"] for c in listed][:2] == ["kpi", "trend"] and listed[1]["version"] == 1
    assert "runtime" not in listed[1] and listed[1]["props"] == list(trend.props)


@pytest.mark.parametrize(
    "manifest, why",
    [
        ({"id": "x", "name": "n", "description": "d", "libs": [], "query": {}}, "props"),
        (
            {
                "id": "x",
                "name": "n",
                "description": "d",
                "libs": [],
                "query": {},
                "props": [{"name": "a", "type": "color", "label": "颜色"}],
            },
            "color",
        ),
        (
            {
                "id": "y",
                "name": "n",
                "description": "d",
                "libs": [],
                "query": {},
                "props": [],
            },
            "x",
        ),
    ],
)
def test_a_malformed_component_package_is_refused(tmp_path, manifest, why):

    from shuzi_assistant.page_kit import read_component

    folder = tmp_path / "x" / "v1"
    folder.mkdir(parents=True)
    (folder / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False))
    (folder / "runtime.js").write_text('shuzi.components.register("x@1", function () {});')
    with pytest.raises(ValueError, match=why):
        read_component(tmp_path, "x@1")


def test_chart_components_share_one_set_of_common_props(tmp_path):

    from shuzi_assistant.page_kit import ROOT, read_component

    common = json.loads((ROOT / "components" / "common" / "chart.json").read_text())
    names = [p["name"] for p in common]
    assert {"legend", "format", "decimals", "units", "labels", "filter-param", "height"} <= set(
        names
    )
    trend = next(c for c in load_kit().components if c.id == "trend")
    own = [p["name"] for p in trend.props]
    assert own[:3] == ["query", "x", "y"] and own[-len(names) :] == names

    folder = tmp_path / "x" / "v1"
    folder.mkdir(parents=True)
    (tmp_path / "common").mkdir()
    (tmp_path / "common" / "chart.json").write_text(json.dumps(common, ensure_ascii=False))
    (folder / "runtime.js").write_text('shuzi.components.register("x@1", function () {});')
    manifest = {
        "id": "x",
        "name": "n",
        "description": "d",
        "libs": [],
        "query": {},
        "common": "chart",
        "props": [{"name": "height", "type": "number", "label": "高"}],
    }
    (folder / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False))
    with pytest.raises(ValueError, match="height"):
        read_component(tmp_path, "x@1")


def test_internal_libs_are_not_offered_to_the_model_and_component_styles_are_exported():

    from shuzi_assistant.page_kit import frontend_files

    kit = load_kit()
    assert any(lib.name == "tabulator" and lib.internal for lib in kit.libs)
    offered = [lib["name"] for lib in kit_for_model()["libs"]]
    assert "tabulator" not in offered and "echarts" in offered
    css = frontend_files()["components/core.css"]
    assert ".tabulator" in css and "var(--sz-border)" in css
    assert "sourceMappingURL" not in css and "url(" not in css
    table = next(c for c in kit.components if c.id == "table")
    assert "tabulator" in table.libs


def test_rules_say_components_are_the_default_not_a_limit():

    from shuzi_assistant.page_kit import RULES

    text = "\n".join(RULES)
    assert "没有明确设计时" in text and "用户给了自己的设计" in text
    assert "组件没有的图才手写" not in text

    assert "shuzi.query" in text and "不要把查到的数值写死" in text


ANALYSIS_COMPONENTS = (
    "cohort@1",
    "funnel-compare@1",
    "event-axis@1",
    "quadrant@1",
    "stage-flow@1",
    "tile-map@1",
    "frontier@1",
    "score-matrix@1",
    "findings@1",
)


def test_analysis_components_are_registered_and_aggregate_only_complete_results():
    kit = load_kit()
    keys = [c.key for c in kit.components]
    assert set(ANALYSIS_COMPONENTS) <= set(keys)
    for component in kit.components:
        if component.key not in ANALYSIS_COMPONENTS:
            continue

        if re.search(r"\+=\s*Number\(|\.reduce\(", component.runtime):
            assert re.search(r"info\.complete|api\.complete\(", component.runtime), component.key
        assert component.example and component.css is not None
    findings = next(c for c in kit.components if c.key == "findings@1")
    assert {p["name"] for p in findings.props} >= {"query", "fields", "labels", "highlight"}


async def test_page_kit_does_not_hand_out_the_same_thing_twice_in_one_run():

    import uuid as _uuid

    from shuzi_assistant.local_tools import KitMemo, build_local_toolset

    async def nothing(_query_id):
        return None

    memo = KitMemo()
    toolset = build_local_toolset(
        lookup=nothing,
        chart_versions={},
        db=None,  # type: ignore[arg-type]
        session_id=_uuid.uuid4(),
        kit_memo=memo,
    )
    kit = toolset.tools["page_kit"].function

    first = await kit()
    assert "rules" in first
    assert set(await kit()) == {"already"}, "目录第二次只回一句"
    full = await kit(component="kpi,trend")
    assert all("example" in c for c in full["components"])
    again = await kit(component="trend,table")
    by_key = {c["key"]: c for c in again["components"]}
    assert (
        set(by_key["trend@1"]) == {"key", "already"} and "第 3 次" in by_key["trend@1"]["already"]
    )
    assert "example" in by_key["table@1"], "新要的照给"
    memo.forget()
    assert "rules" in await kit()
    assert (
        "example" in {c["key"]: c for c in (await kit(component="trend"))["components"]}["trend@1"]
    )
