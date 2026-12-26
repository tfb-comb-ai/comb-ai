from __future__ import annotations

import json
import re
from typing import Any

import pytest

from shuzi_assistant.page_kit import Component, check_props, load_kit
from shuzi_assistant.page_kit.checks import component_problems, set_card_props

UNBOUNDED = {"axis-min", "axis-max", "x-split", "y-split", "start"}
_BOUND_WORDS = re.compile(r"超出范围|太长|写法不对|要是整数|步长")


def _bounded(component: Component) -> list[tuple[str, dict[str, Any]]]:
    return [(component.key, prop) for prop in component.props]


ALL = [item for component in load_kit().components for item in _bounded(component)]


def _card_of(component: Component) -> tuple[str, str]:

    html = component.example
    match = re.search(rf'data-sz="{re.escape(component.key)}"[^>]*?data-card="([^"]+)"', html)
    if not match:
        match = re.search(rf'data-card="([^"]+)"[^>]*?data-sz="{re.escape(component.key)}"', html)
    assert match, f"{component.key} 的例子里找不到它自己的图卡"
    return html, match[1]


def _problems_about(component: Component, name: str, value: str) -> list[str]:
    html, card = _card_of(component)
    changed, _, _ = set_card_props(html, card, {name: value})
    return [
        p for p in component_problems(changed) if f"data-{name}" in p and _BOUND_WORDS.search(p)
    ]


def _number(value: float) -> str:
    return str(int(value)) if float(value).is_integer() else str(value)


def test_every_number_and_text_prop_declares_its_bounds():

    missing = []
    for key, prop in ALL:
        unbounded = "min" not in prop or "max" not in prop
        if prop["type"] == "number" and prop["name"] not in UNBOUNDED and unbounded:
            missing.append(f"{key} {prop['name']}：没有 min / max")
        if prop["type"] in ("string", "list") and "maxLength" not in prop:
            missing.append(f"{key} {prop['name']}：没有 maxLength")
    assert missing == []


NUMBER_CASES = [
    (key, prop) for key, prop in ALL if prop["type"] == "number" and "min" in prop and "max" in prop
]


@pytest.mark.parametrize(
    ("key", "prop"), NUMBER_CASES, ids=lambda x: str(x.get("name", x)) if isinstance(x, dict) else x
)
def test_number_bounds_are_checked_before_saving(key, prop):
    component = next(c for c in load_kit().components if c.key == key)
    low, high = prop["min"], prop["max"]
    step = prop.get("step") or 1
    for ok in (low, high):
        assert _problems_about(component, prop["name"], _number(ok)) == [], (key, prop["name"], ok)
    for bad in (low - step, high + step):
        found = _problems_about(component, prop["name"], _number(bad))
        assert found and "超出范围" in found[0], (key, prop["name"], bad, found)
        assert f"{_number(low)}–{_number(high)}" in found[0]
    if prop.get("step") == 1 and high - low >= 1:
        found = _problems_about(component, prop["name"], _number(low + 0.5))
        assert found and "整数" in found[0], (key, prop["name"])
    html, card = _card_of(component)
    changed, _, _ = set_card_props(html, card, {prop["name"]: "不是数"})
    assert any(f"data-{prop['name']}" in p and "要是数字" in p for p in component_problems(changed))


TEXT_CASES = [
    (key, prop) for key, prop in ALL if prop["type"] in ("string", "list") and "maxLength" in prop
]


@pytest.mark.parametrize(
    ("key", "prop"), TEXT_CASES, ids=lambda x: str(x.get("name", x)) if isinstance(x, dict) else x
)
def test_text_length_is_checked_before_saving(key, prop):
    component = next(c for c in load_kit().components if c.key == key)
    limit = prop["maxLength"]
    sample = _valid_text(prop, limit)
    if sample is not None:
        assert _problems_about(component, prop["name"], sample) == [], (key, prop["name"])
        too_long = sample + sample[-1]
    else:
        too_long = "x" * (limit + 1)
    found = _problems_about(component, prop["name"], too_long)
    assert found and "太长" in found[0], (key, prop["name"], found)


def _valid_text(prop: dict[str, Any], length: int) -> str | None:

    pattern = prop.get("pattern")
    if length >= 11 and pattern and re.fullmatch(pattern, "var(--sz-a)"):
        return "var(--sz-" + "a" * (length - 10) + ")"
    for char in ("x", "1", "a", "A"):
        text = char * length
        item = text
        if prop.get("keyed"):
            item = "k=" + char * max(1, length - 2)
        if pattern is None or re.fullmatch(pattern, item):
            return item
    return None


ENUM_CASES = [(key, prop) for key, prop in ALL if prop["type"] == "enum"]


@pytest.mark.parametrize(
    ("key", "prop"), ENUM_CASES, ids=lambda x: str(x.get("name", x)) if isinstance(x, dict) else x
)
def test_enum_values_outside_the_list_are_reported(key, prop):
    component = next(c for c in load_kit().components if c.key == key)
    html, card = _card_of(component)
    for value in prop["enum"]:
        changed, _, _ = set_card_props(html, card, {prop["name"]: value})
        assert not any(
            f"data-{prop['name']}" in p and "不认识" in p for p in component_problems(changed)
        )
    changed, _, _ = set_card_props(html, card, {prop["name"]: "不在列表里"})
    assert any(f"data-{prop['name']}" in p and "不认识" in p for p in component_problems(changed))


PATTERN_CASES = [(key, prop) for key, prop in ALL if prop.get("pattern") and not prop.get("keyed")]


@pytest.mark.parametrize(
    ("key", "prop"),
    PATTERN_CASES,
    ids=lambda x: str(x.get("name", x)) if isinstance(x, dict) else x,
)
def test_values_that_do_not_match_the_pattern_are_reported(key, prop):
    component = next(c for c in load_kit().components if c.key == key)
    found = _problems_about(component, prop["name"], "<坏>")
    assert found and "写法不对" in found[0], (key, prop["name"])


def test_colors_accept_hex_or_a_style_variable():
    trend = next(c for c in load_kit().components if c.key == "trend@1")
    assert _problems_about(trend, "axis-color", "#1F2937") == []
    assert _problems_about(trend, "axis-color", "var(--sz-muted)") == []
    assert _problems_about(trend, "colors", "#112233,var(--sz-accent)") == []
    assert _problems_about(trend, "axis-color", "red")
    assert _problems_about(trend, "colors", "#112233,url(x)")


@pytest.mark.parametrize(
    ("prop", "why"),
    [
        ({"name": "a", "type": "string", "min": 1}, "min"),
        ({"name": "a", "type": "number", "min": 5, "max": 1}, "min"),
        ({"name": "a", "type": "number", "min": 0, "max": 9, "step": 0}, "step"),
        ({"name": "a", "type": "number", "min": 0, "max": 9, "default": 12}, "默认值"),
        ({"name": "a", "type": "number", "maxLength": 3}, "maxLength"),
        ({"name": "a", "type": "string", "maxLength": 0}, "maxLength"),
        ({"name": "a", "type": "string", "pattern": "("}, "pattern"),
        ({"name": "a", "type": "string", "pattern": "[a-z]+", "default": "AB"}, "默认值"),
        ({"name": "a", "type": "number", "min": "1", "max": 3}, "min"),
    ],
)
def test_malformed_bounds_in_a_param_table_are_refused(prop, why):
    with pytest.raises(ValueError, match=why):
        check_props("x@1", [prop])


def test_exported_param_tables_carry_the_bounds():

    from shuzi_assistant.page_kit import frontend_files

    index = json.loads(frontend_files()["index.json"])
    trend = next(c for c in index["components"] if c["id"] == "trend")
    height = next(p for p in trend["props"] if p["name"] == "height")
    assert (height["min"], height["max"]) == (160, 1200)
