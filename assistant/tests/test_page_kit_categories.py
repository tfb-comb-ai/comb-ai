from __future__ import annotations

import dataclasses
import json

import pytest

from shuzi_assistant import page_kit
from shuzi_assistant.page_kit import (
    DIRECTORY_LIMIT,
    KIT_LIMIT,
    Category,
    check_categories,
    kit_for_model,
    load_kit,
)


def size(out: object) -> int:
    return len(json.dumps(out, ensure_ascii=False))


def test_every_component_is_in_exactly_one_category():
    kit = load_kit()
    placed = [i for c in kit.categories for i in c.components]
    assert sorted(placed) == sorted(c.id for c in kit.components)
    assert len(placed) == len(set(placed))

    seen: list[str] = []
    for c in kit.categories:
        [listed] = kit_for_model(category=c.id)["categories"]
        keys = [item["key"].partition("@")[0] for item in listed["components"]]
        assert keys == list(c.components)
        seen += keys
    assert sorted(seen) == sorted(c.id for c in kit.components)


@pytest.mark.parametrize(
    ("categories", "featured", "message"),
    [
        ([Category("a", "甲", ("kpi",))], (), "没有类别"),
        ([Category("a", "甲", ("kpi", "trend")), Category("b", "乙", ("trend",))], (), "同时在"),
        ([Category("a", "甲", ("kpi", "trend", "nope"))], (), "不是内置组件"),
        ([Category("a", "甲", ("kpi", "trend"))], ("pie",), "常用组件"),
        ([Category("a", "甲", ("kpi", "trend")), Category("a", "乙", ())], (), "重复"),
    ],
)
def test_loading_rejects_a_bad_category_table(categories, featured, message):
    with pytest.raises(ValueError, match=message):
        check_categories(categories, ["kpi", "trend"], featured)


def test_every_result_fits():
    kit = load_kit()
    assert size(kit_for_model()) <= DIRECTORY_LIMIT
    for c in kit.categories:
        assert size(kit_for_model(category=c.name)) <= KIT_LIMIT, c.id
    everything = ",".join(c.id for c in kit.categories)
    assert size(kit_for_model(category=everything)) <= KIT_LIMIT


def _grown(extra: int):

    kit = load_kit()
    by_id = {c.id: c for c in kit.components}
    components = list(kit.components)
    categories = []
    for c in kit.categories:
        clones = []
        for n in range(extra):
            source = by_id[c.components[n % len(c.components)]]
            clone = dataclasses.replace(source, id=f"{source.id}-extra{n}")
            components.append(clone)
            clones.append(clone.id)
        categories.append(dataclasses.replace(c, components=(*c.components, *clones)))
    return dataclasses.replace(kit, components=tuple(components), categories=tuple(categories))


def test_thirty_more_components_still_fit(monkeypatch):
    grown = _grown(30)
    monkeypatch.setattr(page_kit, "load_kit", lambda: grown)
    assert size(kit_for_model()) <= DIRECTORY_LIMIT
    for c in grown.categories:
        out = kit_for_model(category=c.id)
        assert size(out) <= KIT_LIMIT, c.id

        listed = out["categories"][0]["components"]
        assert len(listed) == len(c.components) or "more" in listed[-1]
    assert size(kit_for_model(category=",".join(c.id for c in grown.categories))) <= KIT_LIMIT


def test_custom_components_are_their_own_categories():
    kit = load_kit()
    base = next(c for c in kit.components if c.id == "kpi")
    mine = [dataclasses.replace(base, id=f"x-mine{n}") for n in range(80)]
    team = [dataclasses.replace(base, id="x-team", version=v) for v in (1, 2)]
    out = kit_for_model(mine=mine, team=team)
    assert size(out) <= DIRECTORY_LIMIT
    assert any(line.startswith("我的组件（mine，80 个）") for line in out["categories"])
    assert any(line.startswith("团队组件（team，1 个）") for line in out["categories"])
    listed = kit_for_model(category="团队组件", team=team)["categories"][0]["components"]
    assert [c["key"] for c in listed] == ["x-team@2"]
    many = kit_for_model(category="我的组件", mine=mine)
    assert size(many) <= KIT_LIMIT

    out = kit_for_model(category="x-team", team=team)
    assert out["categories"][0]["id"] == "team" and out["notes"]

    assert not any(
        line.startswith(("我的组件", "团队组件")) for line in kit_for_model()["categories"]
    )


@pytest.mark.parametrize(
    ("asked", "meant", "noted"),
    [
        ("趋势与对比", "trend", False),
        ("trend", "trend", False),
        ("Trend", "trend", True),
        ("趋势", "trend", True),
        ("trend与对比", "trend", True),
        ("趋势 comparison", "trend", True),
        ("构成和分布类", "composition", True),
        ("明细", "table", True),
        ("Filters", "filter", True),
        ("kpi", "metric", True),
        ("pie", "composition", True),
        ("funnel@1", "analysis", True),
    ],
)
def test_category_spellings_are_fixed_only_when_unambiguous(asked, meant, noted):
    out = kit_for_model(category=asked)
    assert [c["id"] for c in out["categories"]] == [meant]
    assert bool(out.get("notes")) is noted


@pytest.mark.parametrize("asked", ["地图", "对比分布", "nope"])
def test_unknown_or_ambiguous_category_lists_the_choices(asked):
    with pytest.raises(ValueError) as error:
        kit_for_model(category=asked)
    text = str(error.value)
    assert "趋势与对比（trend）" in text and "布局与说明（layout）" in text


def test_several_categories_at_once_and_component_still_wins():
    out = kit_for_model(category="指标、筛选")
    assert [c["id"] for c in out["categories"]] == ["metric", "filter"]

    both = kit_for_model(component="kpi", category="筛选")
    assert [c["key"] for c in both["components"]] == ["kpi@1"]
