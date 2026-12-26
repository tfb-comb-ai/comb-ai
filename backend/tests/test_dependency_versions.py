import re
from pathlib import Path

import tomllib


def test_duckdb_dependency_is_pinned_to_a_stable_release() -> None:
    project = tomllib.loads((Path(__file__).parents[1] / "pyproject.toml").read_text())
    requirements = [
        requirement
        for requirement in project["project"]["dependencies"]
        if requirement.startswith("duckdb==")
    ]
    assert len(requirements) == 1
    assert re.fullmatch(r"duckdb==[1-9][0-9]*\.[0-9]+\.[0-9]+", requirements[0])
