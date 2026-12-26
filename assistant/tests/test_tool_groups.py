from __future__ import annotations

import pytest

from shuzi_assistant.tool_groups import normalize_groups


@pytest.mark.parametrize(
    ("given", "groups"),
    [
        ('["edit", "sql"]', ["edit", "sql"]),
        ('["edit"]', ["edit"]),
        ("page,edit", ["page", "edit"]),
        ("page", ["page"]),
        (["page"], ["page"]),
        ('"edit", "sql"', ["edit", "sql"]),
        ("[edit, sql]", ["edit", "sql"]),
        (['"edit"'], ["edit"]),
    ],
)
def test_normalize_groups_reads_the_common_mistakes(given, groups):
    assert normalize_groups(given) == groups
