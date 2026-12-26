from __future__ import annotations

from evals import run
from evals.models import ToolOutcome, Transcript
from evals.tool_failures import load_corpus, rates, run_tool_failures


def test_every_recorded_tool_failure_now_succeeds_or_says_how_to_fix():
    corpus = load_corpus()
    assert {entry.tool for entry in corpus} >= {"make_chart", "write_artifact", "cube_query"}
    report = run_tool_failures(corpus)
    failed = {
        cid: s for cid, scores in report.per_case.items() for s in scores.values() if not s.ok
    }
    assert failed == {} and report.passed


def _turn(*calls: tuple[str, bool], failed: bool = False) -> Transcript:
    return Transcript(
        case_id="t",
        tool_calls=[ToolOutcome(tool=t, ok=ok) for t, ok in calls],
        turn_failed=failed,
    )


def test_rates_count_a_failed_call_and_its_retries_as_one_attempt():
    got = rates(
        [
            _turn(("make_chart", False), ("make_chart", True), ("cube_query", True)),
            _turn(("code_get", False), failed=True),
        ]
    )

    assert (got.attempts, got.first_try, got.final, got.failed_turns) == (3, 1 / 3, 2 / 3, 1)


def test_no_calls_means_nothing_to_hold_against_the_thresholds():
    got = rates([_turn()])
    assert (got.attempts, got.first_try, got.final) == (0, 1.0, 1.0)


def test_replay_includes_the_tool_failure_corpus(capsys):
    assert run.main(["--replay"]) == 0
    assert "-- 工具调用语料" in capsys.readouterr().out
