from __future__ import annotations

from types import SimpleNamespace
from typing import Any

import pytest

from contracts.row_policy import ALL_VALUES, choice_rules
from modules.cube_gateway import execution
from modules.governance import model_access, row_policy
from modules.governance.tokens import Principal

CHOICE = {
    "rules": [{"policy_id": "p1", "member": "c.region"}, {"policy_id": "p2", "member": "c.id"}]
}
ME = Principal(actor_type="user", actor_id="u1", role="viewer")


@pytest.fixture
def rows(monkeypatch: pytest.MonkeyPatch) -> SimpleNamespace:

    table = {"p1": frozenset({"A", "B"}), "p2": ALL_VALUES}
    monkeypatch.setattr(row_policy, "values_for", lambda _s, policy, **_k: table[policy])
    monkeypatch.setattr(row_policy, "_comparable", lambda _a, member, values: [])
    return SimpleNamespace(get=lambda _cls, policy_id: policy_id)


def test_行权限_my_access_和取数算出同一个结果(rows: Any) -> None:
    art = SimpleNamespace(model={}, definition={})
    got = model_access._rules(rows, ME, CHOICE, art)
    assert [(r.member, r.scope, r.values) for r in got] == [
        ("c.region", "none", 0),
        ("c.id", "all", 0),
    ]
    for (policy_id, member), rule in zip(choice_rules(CHOICE), got, strict=True):
        values = row_policy.rule_values(
            rows, art, policy_id, member, tenant="default", actor="u1", actor_type="user"
        )
        assert (values == ALL_VALUES) == (rule.scope == "all")
        assert (values == []) == (rule.scope == "none")


def test_列权限_完整权限优先于脱敏(monkeypatch: pytest.MonkeyPatch) -> None:
    policies = [
        {
            "group": "dag_m",
            "member_level": {"includes": "*", "excludes": ["k"]},
            "member_masking": {"includes": ["k"]},
        },
        {"group": "dag_full", "member_level": {"includes": "*"}},
        {"group": "dag_part", "member_level": {"includes": ["a"]}},
    ]
    art = SimpleNamespace(
        model={"views": [{"name": "v", "access_policy": policies}]}, definition={}, artifact_id="a"
    )
    monkeypatch.setattr(execution, "_resolve_publication", lambda *_a, **_k: (None, art))
    monkeypatch.setattr(execution.registry, "fetch", lambda *_a: art)
    monkeypatch.setattr(execution, "_identity", lambda _s: {"groups": ["user"]})

    def views(*groups: str) -> dict[str, Any]:
        monkeypatch.setattr(execution, "_access_groups", lambda *_a: list(groups))
        _, access, _ = execution.access_report(None, "m")  # type: ignore[arg-type]
        return access["views"][0]

    assert views("dag_m") == {"view": "v", "visible": True, "fields": "all", "masked": 1}

    assert views("dag_m", "dag_full")["masked"] == 0

    assert views("dag_part")["fields"] == "partial"
    assert views()["visible"] is False
