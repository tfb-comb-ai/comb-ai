from __future__ import annotations

import json
from pathlib import Path

import pytest

from contracts.semantic_model import PublishedSemanticModel
from modules.codebase.report_fields import explore_fields

CASES = json.loads(
    (
        Path(__file__).resolve().parents[2]
        / "frontend/lightdash/adapter/cube/explore-fields.cases.json"
    ).read_text("utf-8")
)["cases"]


@pytest.mark.parametrize("case", CASES, ids=lambda c: c["name"])
def test_explore_fields_match_the_frontend(case):
    found = explore_fields(PublishedSemanticModel.model_validate(case["model"]))
    assert {
        name: {"dimensions": sorted(f.dimensions), "metrics": sorted(f.metrics)}
        for name, f in found.items()
    } == case["expected"]
