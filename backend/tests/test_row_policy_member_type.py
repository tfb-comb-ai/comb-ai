from __future__ import annotations

from types import SimpleNamespace

import pytest

from contracts.errors import InvalidQueryError
from modules.semantic_models import service


@pytest.mark.parametrize(
    ("kind", "allowed"),
    [("string", True), ("number", True), ("time", False), ("boolean", False), (None, False)],
)
def test_行权限维度只能是文本或数字(monkeypatch, kind: str | None, allowed: bool) -> None:
    monkeypatch.setattr(service, "resolve_version", lambda *_a, **_k: None)
    session = SimpleNamespace(get=lambda *_a: SimpleNamespace(space_id="s1", dataset_id="d1"))
    dimension = {"name": "k", "sql": "{CUBE}.k"} | ({"type": kind} if kind else {})
    draft = SimpleNamespace(
        space_id="s1", native={"cubes": [{"name": "c", "dimensions": [dimension]}]}
    )
    if allowed:
        service._check_rule(session, draft, "rp1", "c.k")
    else:
        with pytest.raises(InvalidQueryError, match="必须是文本或数字"):
            service._check_rule(session, draft, "rp1", "c.k")
