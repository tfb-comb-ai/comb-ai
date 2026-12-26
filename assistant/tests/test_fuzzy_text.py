from __future__ import annotations

import json
from pathlib import Path

import pytest

from shuzi_assistant.fuzzy_text import find_unique, insertion_for

CASES = Path(__file__).resolve().parent / "fuzzy-text.cases.json"


@pytest.mark.parametrize("case", json.loads(CASES.read_text()), ids=lambda c: c["name"])
def test_python_matches_the_shared_cases(case):
    got = find_unique(case["haystack"], case["needle"])
    assert {key: getattr(got, key) for key in case["expect"]} == case["expect"]


def test_insertion_keeps_the_original_line_endings():
    assert insertion_for("a\r\nb", 0, 4, "1\n2") == "1\r\n2"
    assert insertion_for("a\nb", 0, 3, "1\n2") == "1\n2"
