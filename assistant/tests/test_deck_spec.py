from __future__ import annotations

import copy
import json
from pathlib import Path

import pytest
from pydantic import ValidationError

from shuzi_assistant import deck_layout as dl
from shuzi_assistant.deck_spec import DeckSpec, check_sources, text_numbers
from shuzi_assistant.hardcoded import cells_from_llm_text

FIXTURE = json.loads(
    (Path(__file__).parent / "fixtures" / "deck" / "monthly.json").read_text(encoding="utf-8")
)


def spec(**over):
    raw = copy.deepcopy(FIXTURE["spec"])
    raw.update(over)
    return raw


def cells():
    return set().union(*(cells_from_llm_text(t) for t in FIXTURE["texts"].values()))


def sources(raw):
    return check_sources(DeckSpec.model_validate(raw), FIXTURE["runs"], FIXTURE["texts"], cells())


def codes(found):
    return [(f.code, f.slide) for f in found]


def test_the_monthly_fixture_is_valid_and_fully_sourced():
    deck = DeckSpec.model_validate(FIXTURE["spec"])
    assert len(deck.slides) == 10
    assert {s.kind for s in deck.slides} >= {"title", "bullets", "kpi", "section", "chart", "table"}
    assert sources(FIXTURE["spec"]) == []
    assert dl.blocking(dl.layout(deck).findings) == []


@pytest.mark.parametrize(
    "mutate, said",
    [
        (lambda s: s["slides"].append({**s["slides"][1], "bogus": 1}), "Extra inputs"),
        (lambda s: s.update(slides=s["slides"] * 5), "at most 40"),
        (lambda s: s["slides"][1]["bullets"].extend(["a", "b", "c", "d"]), "at most 6"),
        (lambda s: s["slides"][6]["rows"].append(["多一格", 1, 2, 3]), "有 4 格"),
        (lambda s: s["slides"][6].update(header=[f"列{i}" for i in range(9)]), "at most 8"),
        (
            lambda s: s["slides"][5].update(categories=[f"c{i}" for i in range(13)]),
            "最多 12 个分类",
        ),
        (lambda s: s["slides"][5]["series"][0]["values"].pop(), "有 4 个值"),
        (lambda s: s["slides"][5].pop("source"), "source"),
        (lambda s: s["slides"][2]["items"][0].pop("source"), "source"),
        (lambda s: s["slides"][2]["items"][2]["source"]["columns"].append("x"), "写 1 项"),
        (lambda s: s["slides"][7]["series"].append({"name": "b", "values": [1] * 5}), "只能有一条"),
        (lambda s: s["slides"][4]["series"][1].update(type="column"), "柱（column）和线"),
        (lambda s: s["slides"][0].update(kind="hero"), "does not match any"),
        (lambda s: s["slides"][8]["left"].update(image={"url": "http://x/y.png"}), "Extra inputs"),
        (lambda s: s.update(theme="neon"), "ocean"),
    ],
)
def test_spec_limits_and_forbidden_fields(mutate, said):
    raw = spec()
    mutate(raw)
    with pytest.raises(ValidationError, match=said):
        DeckSpec.model_validate(raw)


def test_images_come_only_from_attachments():
    raw = spec()
    raw["slides"].append(
        {
            "kind": "image_text",
            "title": "门店照片",
            "image": {"path": "/etc/passwd"},
            "bullets": ["a"],
        }
    )
    with pytest.raises(ValidationError, match="attachment_id"):
        DeckSpec.model_validate(raw)


def test_a_table_with_numbers_but_no_source_is_rejected():
    raw = spec()
    raw["slides"][6].pop("source")
    found = sources(raw)
    assert codes(found) == [("missing_source", 7)]
    assert "绝不编示意数据" in found[0].message and found[0].severity == "error"

    raw["slides"][6]["rows"] = [["华东", "领跑", "继续"]]
    raw["slides"][6].pop("formats")
    assert sources(raw) == []


def test_source_must_be_a_query_of_this_conversation_and_its_columns():
    raw = spec()
    raw["slides"][5]["source"]["query_id"] = "q_made_up"
    raw["slides"][6]["source"]["columns"][1] = "sales_v.profit"
    found = sources(raw)
    assert codes(found) == [("unknown_query", 6), ("bad_source_columns", 7)]
    assert "不是本会话 cube_query 的查询；有的：q_region" in found[0].message
    assert "sales_v.profit 不是这次查询的列" in found[1].message


def test_each_row_must_match_one_row_of_the_query():

    raw = spec()
    rows = raw["slides"][6]["rows"]
    rows[3][1], rows[1][1] = rows[1][1], rows[3][1]
    found = sources(raw)
    assert codes(found) == [("row_mismatch", 7)]
    assert (
        "第 2 行（华南、5120880.2、0.3125）和查询 q_region 的任何一行都对不上" in found[0].message
    )

    raw = spec()
    raw["slides"][6]["rows"] = list(reversed(raw["slides"][6]["rows"]))[:3]
    raw["slides"][4]["categories"] = [
        f"{m[-2:].lstrip('0')} 月" for m in raw["slides"][4]["categories"]
    ]
    assert sources(raw) == []


def test_rounded_or_converted_numbers_are_not_query_values():
    raw = spec()
    raw["slides"][2]["items"][0]["value"] = 3852.35
    found = sources(raw)
    assert codes(found) == [("row_mismatch", 3)]

    texts = {k: "not json" for k in FIXTURE["texts"]}
    found = check_sources(DeckSpec.model_validate(raw), FIXTURE["runs"], texts, cells())
    assert codes(found) == [("number_not_queried", 3)]
    assert "带 source 写进去的这些数不在本会话的查询结果里：3852.35" in found[0].message
    assert "不四舍五入、不换算" in found[0].message


def test_numbers_written_in_text_are_only_a_warning():
    found = text_numbers(DeckSpec.model_validate(FIXTURE["spec"]), cells())
    assert codes(found) == [("unverified_text_number", 3), ("unverified_text_number", 5)]
    assert all(f.severity == "warning" for f in found) and "3,852" in found[0].message


def test_wrap_counts_cjk_as_one_em_and_keeps_latin_words_together():
    assert dl.text_em("经营分析") == 4.0
    assert dl.text_em("ab") == pytest.approx(1.1)
    width = 10 * 20 / dl.SLACK + 1
    assert dl.wrap("一二三四五六七八九十", 20, width) == 1
    assert dl.wrap("一二三四五六七八九十一", 20, width) == 2
    assert dl.wrap("Revenue", 20, 4.2 * 20 / dl.SLACK) == 1
    assert dl.wrap("a\nb", 20, width) == 2


def test_long_chinese_title_gets_a_smaller_font():
    short = dl.fit([dl.Para("营收增长")], 864, 76, 28, 20)
    long = dl.fit([dl.Para("营" * 40)], 864, 76, 28, 20)
    assert short.size == 28
    assert long.size is not None and long.size < 28


def test_text_that_cannot_fit_at_the_minimum_size_is_an_error_naming_the_slide():
    raw = spec()
    long = "很长的一条要点" * 14
    raw["slides"][1]["bullets"] = [{"text": long, "sub": [long] * 4}] * 6
    laid = dl.layout(DeckSpec.model_validate(raw))
    [error] = dl.blocking(laid.findings)
    assert (error.code, error.slide, error.field) == ("overflow", 2, "slides[1].bullets")
    assert "最小字号 14pt" in error.message and "拆成两页" in error.message


def test_a_table_too_long_for_the_page_is_an_error_not_a_tiny_font():
    raw = spec()
    raw["slides"][6]["header"] = ["说明"]
    raw["slides"][6]["rows"] = [["很长的说明文字" * 12] for _ in range(12)]
    for key in ("formats", "source"):
        raw["slides"][6].pop(key)
    laid = dl.layout(DeckSpec.model_validate(raw))
    assert [(f.code, f.slide) for f in dl.blocking(laid.findings)] == [("overflow", 7)]


def test_kpi_values_that_do_not_fit_ask_for_a_unit():
    raw = spec()
    raw["slides"][2]["items"][0]["format"] = None
    raw["slides"][2]["items"][0]["unit"] = "元人民币"
    raw["slides"][2]["items"][0]["value"] = 123456789012.5
    laid = dl.layout(DeckSpec.model_validate(raw))
    [error] = dl.blocking(laid.findings)
    assert error.field == "slides[2].items[0].value" and "万 / 亿" in error.message


def test_layout_warnings_do_not_block():
    raw = spec()
    raw["slides"][8]["title"] = raw["slides"][5]["title"]
    raw["slides"][7]["categories"] = ["家电", "数码", "家居", "服饰", "其他"]
    laid = dl.layout(DeckSpec.model_validate(raw))
    assert ("duplicate_title", 9) in codes(laid.findings)
    assert dl.blocking(laid.findings) == []


def test_number_formats():
    assert dl.format_number(38523461.45, "wan") == "3,852.3万"
    assert dl.format_number(0.3156, "percent1") == "31.6%"
    assert dl.format_number(219604.0, None) == "219,604"
    assert dl.format_number(175.42, "decimal1") == "175.4"
    assert dl.format_number(2.5e9, "yi") == "25.00亿"


def test_every_built_in_theme_passes_the_contrast_check():
    for name in dl.THEMES:
        assert dl.contrast_findings(dl.THEMES[name]) == [], name
    assert dl.contrast("FFFFFF", "000000") == pytest.approx(21.0)


def test_low_contrast_brand_colours_are_an_error(monkeypatch):
    monkeypatch.setattr(dl, "BRAND_COLORS", {"text": "BBBBBB"})
    laid = dl.layout(DeckSpec.model_validate(FIXTURE["spec"]))
    assert ("low_contrast", None) in codes(dl.blocking(laid.findings))


def test_plan_uses_title_placeholders_and_sections():
    deck = DeckSpec.model_validate(FIXTURE["spec"])
    plan = dl.layout(deck).plan(deck)
    assert set(plan["masters"]) == {"TITLE", "SECTION", "CONTENT", "CLOSING"}
    titles = [
        next(i for i in page["items"] if i.get("placeholder") == "title") for page in plan["slides"]
    ]
    assert [t["paragraphs"][0]["text"] for t in titles] == [s.title for s in deck.slides]
    for page, title in zip(plan["slides"], titles, strict=True):
        assert (
            tuple(title[k] for k in ("x", "y", "w", "h"))
            == plan["masters"][page["master"]]["title"]
        )
    assert [p["section"] for p in plan["slides"] if p["section"]] == [deck.title, "区域与品类"]


@pytest.mark.parametrize(
    "cell",
    [
        "¥1,234,567",
        "123.4万元",
        "约 98765",
        "1.2e6",
        "１２３４５",
        "￥3,852万",
        "12%",
        "88.5",
        88.5,
        "3,852.3万元",
    ],
)
def test_number_like_table_cells_without_source_are_rejected(cell):
    raw = spec()
    raw["slides"][6] = {
        "kind": "table",
        "title": "各区",
        "header": ["区域", "说明"],
        "rows": [["华东", cell]],
    }
    assert codes(sources(raw)) == [("missing_source", 7)], cell


@pytest.mark.parametrize(
    "cell",
    [
        "2026",
        2026,
        "2026年",
        "2026-10",
        "2026 年 10 月",
        "10月5日",
        "第 3 季度",
        "Q3",
        "H1",
        "3 个区域",
        "华东",
        "09:30",
    ],
)
def test_years_dates_and_ordinals_are_not_data(cell):
    raw = spec()
    raw["slides"][6] = {
        "kind": "table",
        "title": "日程",
        "header": ["时间", "事项"],
        "rows": [[cell, "复盘"]],
    }
    assert sources(raw) == [], cell


def test_numbers_are_also_looked_for_in_categories_kpi_labels_and_source_notes():
    raw = spec()
    raw["slides"][5]["source_note"] = "口径：营收 12,345,678 元（已含税）"
    raw["slides"][2]["items"][2]["label"] = "客单价 175.42"
    found = text_numbers(DeckSpec.model_validate(raw), cells())
    said = " ".join(f.message for f in found)
    assert "12,345,678" in said and ("unverified_text_number", 6) in codes(found)
    assert "175.42" not in said


def test_control_characters_are_cleaned_at_validation():
    raw = spec()
    raw["slides"][1]["title"] = "要点\x0b第二行\x07 ￾\ud800\x01完"
    raw["slides"][1]["notes"] = "备注\x02"
    deck = DeckSpec.model_validate(raw)
    assert deck.slides[1].title == "要点\n第二行  完"
    assert deck.slides[1].notes == "备注"


def test_wan_values_are_rounded_and_the_divisor_is_recorded():
    deck = DeckSpec.model_validate(FIXTURE["spec"])
    laid = dl.layout(deck)
    chart = next(i for i in laid.pages[5].items if i["type"] == "chart")
    assert chart["series"][0]["values"][0] == 1285.64
    assert {
        "slide": 6,
        "query_id": "q_region",
        "number_format": "wan",
        "divisor": 10000,
    } in laid.scaled
    combo = next(i for i in laid.pages[4].items if i["type"] == "chart")
    assert combo["series"][1]["values"][0] == 182340


def test_bold_latin_is_measured_wider():
    title = "QUARTERLY REVENUE REVIEW FOR ALL REGIONS AND MAJOR PRODUCT LINES"
    plain = dl.wrap(title, 28, 856)
    bold = dl.wrap(title, 28, 856, bold=True)
    assert bold >= plain and dl.text_em("WM", bold=True) > dl.text_em("WM")
    assert dl.text_em("经营", bold=True) == dl.text_em("经营")


def table_of(header, *rows):
    raw = spec()
    raw["slides"][6] = {
        "kind": "table",
        "title": "表",
        "header": header,
        "rows": [list(r) for r in rows],
    }
    return raw


@pytest.mark.parametrize(
    "cell",
    [
        "4321.75",
        "1234.56",
        "9876.5",
        "1999.99",
        "1234-56",
        "1 234 567",
        "1 234 567",
        "1 234 567",
        "3千万",
        "约3.2亿元",
        "100-200",
        "三千万",
        "¥1,234,567",
        "1.2e6",
        "约 98765",
    ],
)
def test_fabricated_figures_in_a_column_are_blocked(cell):
    found = sources(table_of(["区域", "说明"], ["华东", cell]))
    assert codes(found) == [("missing_source", 7)], cell
    assert "「说明」" in found[0].message


def test_a_mostly_numeric_column_is_data_unless_the_header_says_identifier():
    found = sources(table_of(["门店", "数量"], ["a", "12"], ["b", "15"], ["c", "9"]))
    assert "「数量」（大多数格子是数）" in found[0].message
    assert sources(table_of(["序号", "门店"], [1, "a"], [2, "b"], [3, "c"])) == []


@pytest.mark.parametrize(
    "header, cells",
    [
        ("电话", ["010-12345678", "13800138000"]),
        ("邮编", ["100080", "200000"]),
        ("客户", ["ID 20230045", "A-1023"]),
        ("排名", ["1", "2", "3"]),
        ("年份", ["2026", "2025"]),
        ("年", [2026, 2025]),
        ("时间", ["2026", "2025"]),
        ("时间", ["2026-10", "2026-09-30", "2026/09/30", "2026.10.01"]),
        ("时间", ["10月5日", "第 3 季度", "Q3", "2026Q4", "2026 年 10 月"]),
        ("事项", ["华东复盘", "3 个区域"]),
    ],
)
def test_identifiers_dates_and_text_columns_are_not_data(header, cells):
    assert sources(table_of([header, "备注"], *[[c, "—"] for c in cells])) == [], (header, cells)


def test_calendar_values_are_anchored_and_valid():
    for bad in ("2026-13-01", "1999.99", "2026.75"):
        assert codes(sources(table_of(["时间"], [bad]))) == [("missing_source", 7)], bad


def test_the_demo_deck_passes_and_a_sourceless_copy_names_the_columns():
    assert sources(FIXTURE["spec"]) == []
    raw = spec()
    raw["slides"][6].pop("source")
    [found] = sources(raw)
    assert "「营收」" in found.message
    assert "「毛利率」" in found.message and "「大区」" not in found.message
