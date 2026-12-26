from __future__ import annotations

from evals.edit_scorers import EDIT_SCORERS
from evals.scorers import SCORERS
from evals.tool_failures import load_corpus
from shuzi_assistant.capabilities import TOOL_NAMES

COVERED_BY_EVALS = {
    "cube_query": "used_gold_view",
    "cube_compare": "no_share_for_non_additive",
    "ask_user": "asked_when_ambiguous",
    "propose_edit": "proposed_expected_resource",
    "code_get": "read_before_proposing",
    "code_list": "new_code_is_unused_and_prefixed",
    "code_validate": "definition_is_self_validated",
    "write_artifact": "report_refs_are_real",
}

COVERED_ON_PLATFORM = {
    "data_profile": (
        "tests/test_data_profile.py::test_only_people_with_dataset_preview_permission_can_profile"
    ),
    "data_key_check": "tests/test_data_profile.py::test_key_check_counts_and_lists_duplicate_keys",
    "source_query": "tests/test_mcp_source.py::test_rows_values_and_result_size_are_capped",
    "cube_values": "tests/test_cube_mcp.py::test_cube_values_refuses_unknown_dimensions_with_candidates",
    "cube_profile": "tests/test_cube_mcp.py::test_cube_profile_gives_time_coverage_and_total",
    "report_search": (
        "tests/test_assistant_report_brief.py::test_the_assistant_finds_existing_reports_with_their_query"
    ),
    "cube_sql_query": (
        "tests/test_cube_mcp.py::test_cube_sql_query_refusal_is_a_tool_error_and_stays_in_space"
    ),
    "cube_pre_aggregations": (
        "tests/test_cube_preaggs.py::test_tool_authorizes_like_metadata_and_reveals_by_code_access"
    ),
    "metric_search": "tests/test_metric_center.py::test_metric_search_only_sees_usable_models",
    "cube_my_access": (
        "tests/test_data_access_reasons.py::test_自查摘要_不受行权限限制只管行_视图权限另说"
    ),
    "table_describe": (
        "tests/test_table_join_access.py::"
        "test_table_describe_lists_columns_examples_and_key_candidates"
    ),
}
GRANDFATHERED = frozenset(
    {
        "cube_list_models",
        "cube_get_metadata",
        "report_get",
        "change_get",
        "factory_status",
        "code_example",
        "edit_artifact",
        "load_skill",
    }
)


def _covered() -> set[str]:
    return (
        {entry.tool for entry in load_corpus()} | set(COVERED_BY_EVALS) | set(COVERED_ON_PLATFORM)
    )


def test_every_builtin_tool_has_a_reliability_case():
    missing = TOOL_NAMES - _covered() - GRANDFATHERED
    assert missing == set(), (
        f"这些工具没有可靠性用例：{sorted(missing)}——在 evals/tool_failures.yaml 里加它的常见写错，"
        "或者给它写评测打分器并登记进 COVERED_BY_EVALS"
    )


def test_the_eval_scorers_named_here_exist():
    known = set(SCORERS) | set(EDIT_SCORERS)
    assert set(COVERED_BY_EVALS.values()) <= known


def test_grandfathered_tools_only_shrink():
    assert GRANDFATHERED <= TOOL_NAMES, "已经不存在的工具从这里删掉"
    assert not GRANDFATHERED & _covered(), "有了用例的工具从 GRANDFATHERED 里删掉"


def test_platform_cases_named_here_exist():

    from pathlib import Path

    backend = Path(__file__).resolve().parents[2] / "backend"
    if not backend.is_dir():
        return
    for ref in COVERED_ON_PLATFORM.values():
        path, name = ref.split("::")
        assert f"def {name}(" in (backend / path).read_text(encoding="utf-8"), ref
