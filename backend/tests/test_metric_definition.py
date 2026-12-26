from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from modules.governance import metric_definition as md

CASES = json.loads((Path(__file__).parent / "metric_definition.cases.json").read_text())
BASE = CASES["base"]


def _model(over: dict[str, Any] | None = None) -> md.Model:
    over = over or {}
    return md.analyze(
        over.get("native", BASE["native"]),
        over.get("lineage", {}),
        over.get("bindings", BASE["bindings"]),
    )


@pytest.mark.parametrize("case", CASES["kinds"], ids=lambda c: c["measure"])
def test_kind_parents_and_additivity(case: dict[str, Any]) -> None:
    model = _model()
    measure = model.measures[case["measure"]]
    assert measure.kind == case["kind"]
    assert measure.parents == case["parents"]
    assert measure.additivity == case["additivity"]
    if "formula" in case:
        assert md.formula(model, measure, {}) == case["formula"]


@pytest.mark.parametrize("case", CASES["fingerprints"], ids=lambda c: c["name"])
def test_fingerprint_only_counts_the_definition(case: dict[str, Any]) -> None:
    before = _model()
    after = _model(case["after"])
    old = before.measures[case["measure"]]
    new = after.by_lineage(old.lineage)
    assert new is not None
    same = md.fingerprint(before, old.path) == md.fingerprint(after, new.path)
    assert same is case["same"]


def test_children_and_lineage_lookup() -> None:
    model = _model()
    assert {m.path for m in model.children("leases.rent")} == {
        "leases.new_rent",
        "leases.rent_12m",
        "leases.rent_last_year",
    }
    assert model.exposed["leases.rent"] == [("leasing", "rent")]
    assert md.fingerprint(model, None) is None


def test_formula_uses_registered_metric_names() -> None:
    model = _model()
    text = md.formula(
        model, model.measures["leases.occupancy"], {"leases.leased_area": "已出租面积（标准）"}
    )
    assert text == "[已出租面积（标准）] / NULLIF([可出租面积], 0)"


STAR = {
    "cubes": [
        {
            "name": "dim_park",
            "title": "园区",
            "dimensions": [
                {"name": "park_code", "sql": "park_code", "type": "string", "primary_key": True}
            ],
        },
        {
            "name": "dim_building",
            "title": "楼栋",
            "joins": [{"name": "dim_park", "relationship": "many_to_one", "sql": "1=1"}],
            "dimensions": [
                {
                    "name": "building_code",
                    "sql": "building_code",
                    "type": "string",
                    "primary_key": True,
                }
            ],
        },
        {
            "name": "fct_noi",
            "joins": [{"name": "dim_park", "relationship": "many_to_one", "sql": "1=1"}],
            "measures": [{"name": "noi", "sql": "noi", "type": "sum"}],
        },
        {
            "name": "fct_building",
            "joins": [{"name": "dim_building", "relationship": "many_to_one", "sql": "1=1"}],
            "measures": [
                {"name": "leased", "sql": "leased", "type": "sum"},
                {"name": "rate", "sql": "{leased} / {fct_noi.noi}", "type": "number"},
            ],
        },
    ],
    "views": [
        {
            "name": "kpi",
            "cubes": [
                {"join_path": "fct_building", "includes": "*"},
                {
                    "join_path": "fct_building.dim_building",
                    "includes": [{"name": "building_code", "alias": "building"}],
                },
                {"join_path": "fct_building.dim_building.dim_park", "includes": ["park_code"]},
                {"join_path": "fct_noi", "includes": "*"},
            ],
        }
    ],
}


def test_dimensions_follow_to_one_joins_from_every_base_cube() -> None:
    model = md.analyze(STAR)
    dims = lambda path: {(d.field, d.group, d.available) for d in md.dimensions(model, path)}  # noqa: E731
    assert dims("fct_building.leased") == {("building", "楼栋", True), ("park_code", "园区", True)}
    assert dims("fct_noi.noi") == {("building", "楼栋", False), ("park_code", "园区", True)}

    assert dims("fct_building.rate") == {("building", "楼栋", False), ("park_code", "园区", True)}
    assert md.dimensions(model, "nope.x") == []
