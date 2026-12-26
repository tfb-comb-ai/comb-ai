from __future__ import annotations

from types import SimpleNamespace

from contracts.code import CodeProblem
from contracts.semantic_model import (
    PublishedSemanticMember,
    PublishedSemanticModel,
    PublishedSemanticView,
)
from modules.codebase.resources import _with_suggestions
from tests.test_code_renames import native

DRAFT = {"native": native(measure="sales"), "lineage": {"orders.sales": "orders.amount"}}
PUBLISHED = PublishedSemanticModel(
    id="finance",
    name="财务",
    semantic_revision="r",
    views=["revenue"],
    release_id="rel",
    artifact_id="art",
    members=[
        PublishedSemanticView(
            name="revenue",
            measures=[PublishedSemanticMember(name="sales", label="销售金额", type="number")],
            dimensions=[],
        )
    ],
)


class Session:
    def get(self, _model, ident: str):  # type: ignore[no-untyped-def]
        return SimpleNamespace(draft=DRAFT) if ident == "finance" else None


def problem(**over) -> CodeProblem:  # type: ignore[no-untyped-def]
    values = {
        "kind": "chart",
        "code": "alpha",
        "name": "甲",
        "error_type": "metric",
        "location": "指标",
        "field": "revenue_amount",
        "message": "指标「revenue_amount」在模型里找不到",
        "explore": "finance__revenue",
    } | over
    return CodeProblem(**values)


def run(*problems: CodeProblem) -> list[CodeProblem]:
    from modules.codebase import instances

    original = instances.resolve
    instances.resolve = lambda _s, _k, _t, _e, _sp, code: code  # type: ignore[assignment]
    try:
        return _with_suggestions(
            Session(),  # type: ignore[arg-type]
            "default",
            "s1",
            list(problems),
            lambda _c: PUBLISHED,
        )
    finally:
        instances.resolve = original  # type: ignore[assignment]


def test_a_renamed_field_gets_the_new_id_and_its_label() -> None:
    [found] = run(problem())
    assert (found.suggestion, found.suggestion_label) == ("revenue_sales", "销售金额")


def test_no_suggestion_when_it_cannot_be_told() -> None:
    gone = problem(field="revenue_nothing")
    model_missing = problem(error_type="model", field=None, explore=None)
    other_model = problem(explore="other__revenue")
    for found in run(gone, model_missing, other_model):
        assert found.suggestion is None and found.suggestion_label == ""
