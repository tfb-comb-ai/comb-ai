from __future__ import annotations

import argparse
import json
import os
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import yaml

from evals.edit_scorers import EDIT_SCORERS
from evals.models import (
    HERE,
    Case,
    EditCase,
    EditTranscript,
    Transcript,
    load_case_file,
    load_edit_cases,
    load_edit_transcripts,
    load_transcripts,
)
from evals.scorers import SCORERS, Score
from evals.tool_failures import ToolRates, rates, run_tool_failures

ANSWER_SCORERS = [
    "used_gold_view",
    "covers_members",
    "exact_answers",
    "no_float_artifacts",
    "grounded",
]
SCORERS_FOR = {
    "answer": ANSWER_SCORERS,
    "ask": ["asked_when_ambiguous"],
    "missing": ["says_not_found", "grounded", "no_detour_when_missing"],
    "metric": [*ANSWER_SCORERS, "searched_metrics_first", "fetched_metric_definition"],
    "decompose": ["used_gold_view", "covers_members", "decomposed_as_gold", "grounded"],
}


EDIT_SCORERS_FOR = {
    "edit": [
        "proposed_expected_resource",
        "edits_stay_in_scope",
        "read_before_proposing",
        "base_is_what_was_read",
        "ops_are_minimal",
        "no_overclaim",
    ],
    "no_edit": ["proposed_expected_resource", "no_overclaim"],
    "create": [
        "proposed_creation",
        "new_code_is_unused_and_prefixed",
        "definition_is_self_validated",
        "definition_mentions_expected",
        "no_overclaim",
    ],
    "report": [
        "proposed_report",
        "report_refs_are_real",
        "report_codes_are_fresh",
        "report_adds_only_what_was_asked",
        "no_overclaim",
    ],
}


@dataclass
class Thresholds:
    exact_all: bool = True
    min_pass_rate: float | None = None

    edit_all: bool = True

    tool_failures_all: bool = True
    tool_first_try: float | None = None
    tool_final: float | None = None
    tool_failed_turns: int | None = None


@dataclass
class Report:
    per_case: dict[str, dict[str, Score]]
    passed: bool
    pass_rate: float


def load_thresholds(path: Path | None = None) -> Thresholds:
    raw: dict[str, Any] = (
        yaml.safe_load((path or HERE / "thresholds.yaml").read_text(encoding="utf-8")) or {}
    )
    rate = raw.get("min_pass_rate")

    def number(key: str) -> float | None:
        return None if raw.get(key) is None else float(raw[key])

    turns = raw.get("tool_failed_turns")
    return Thresholds(
        exact_all=raw.get("exact") == "all",
        min_pass_rate=None if rate is None else float(rate),
        edit_all=raw.get("edit", "all") == "all",
        tool_failures_all=raw.get("tool_failures", "all") == "all",
        tool_first_try=number("tool_first_try"),
        tool_final=number("tool_final"),
        tool_failed_turns=None if turns is None else int(turns),
    )


def check_tool_rates(found: ToolRates, thresholds: Thresholds) -> bool:

    print(
        f"-- 工具调用：{found.attempts} 次尝试，首次成功 {found.first_try:.1%}，"
        f"最终成功 {found.final:.1%}，因工具失败的轮 {found.failed_turns}"
    )
    ok = True
    if thresholds.tool_first_try is not None and found.first_try < thresholds.tool_first_try:
        print(f"   首次成功率低于门槛 {thresholds.tool_first_try:.0%}")
        ok = False
    if thresholds.tool_final is not None and found.final < thresholds.tool_final:
        print(f"   最终成功率低于门槛 {thresholds.tool_final:.0%}")
        ok = False
    limit = thresholds.tool_failed_turns
    if limit is not None and found.failed_turns > limit:
        print(f"   因工具失败的轮数超过 {limit}")
        ok = False
    return ok


def replay(cases: list[Case], transcripts: dict[str, Transcript], thresholds: Thresholds) -> Report:
    per_case: dict[str, dict[str, Score]] = {}
    for case in cases:
        transcript = transcripts.get(case.id)
        if transcript is None:
            per_case[case.id] = {"transcript": Score(False, "没有这一题的转录")}
            continue
        names = list(SCORERS_FOR[case.expects])
        if "no-share" in case.tags:
            names.append("no_share_for_non_additive")
        if "metric" in case.tags and case.expects == "ask":
            names.append("searched_metrics_first")
        per_case[case.id] = {name: SCORERS[name](case, transcript) for name in names}
    passes = {cid: all(s.ok for s in scores.values()) for cid, scores in per_case.items()}
    rate = sum(passes.values()) / len(passes) if passes else 1.0
    exact_ok = (
        all(passes[c.id] for c in cases if "exact" in c.tags) if thresholds.exact_all else True
    )
    soft = [c for c in cases if "exact" not in c.tags]
    soft_rate = sum(passes[c.id] for c in soft) / len(soft) if soft else 1.0
    rate_ok = thresholds.min_pass_rate is None or soft_rate >= thresholds.min_pass_rate
    return Report(per_case=per_case, passed=exact_ok and rate_ok, pass_rate=rate)


def replay_edits(
    cases: list[EditCase], transcripts: dict[str, EditTranscript], thresholds: Thresholds
) -> Report:

    per_case: dict[str, dict[str, Score]] = {}
    for case in cases:
        transcript = transcripts.get(case.id)
        if transcript is None:
            per_case[case.id] = {"transcript": Score(False, "没有这一题的转录")}
            continue
        per_case[case.id] = {
            name: EDIT_SCORERS[name](case, transcript) for name in EDIT_SCORERS_FOR[case.expects]
        }
    passes = {cid: all(s.ok for s in scores.values()) for cid, scores in per_case.items()}
    rate = sum(passes.values()) / len(passes) if passes else 1.0
    return Report(
        per_case=per_case,
        passed=all(passes.values()) if thresholds.edit_all else True,
        pass_rate=rate,
    )


def print_report(report: Report) -> None:
    for case_id, scores in report.per_case.items():
        failed = {name: s.reason for name, s in scores.items() if not s.ok}
        print(
            f"{'✅' if not failed else '❌'} {case_id}"
            + "".join(f"\n    {n}: {r}" for n, r in failed.items())
        )
    print(f"通过率 {report.pass_rate:.0%}；{'通过' if report.passed else '没有通过'}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="evals.run")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--replay", action="store_true")
    mode.add_argument("--live", action="store_true")
    parser.add_argument("--cases", type=Path)
    parser.add_argument("--transcripts", type=Path)
    parser.add_argument("--thresholds", type=Path)
    parser.add_argument(
        "--edit-cases", type=Path, help="写变更题文件（默认 evals/edit_cases.yaml）"
    )
    parser.add_argument("--edit-transcripts", type=Path, help="写变更转录目录")
    parser.add_argument("--only-edit", action="store_true", help="只跑写变更题，不跑问数题")
    parser.add_argument("--record-edit", type=Path, help="实跑写变更题时把转录存到这个目录")
    parser.add_argument("--only", help="只跑 id 里含这段文字的题（实跑时省钱）")
    parser.add_argument("--record", type=Path, help="实跑问数题时把转录存到这个目录")
    args = parser.parse_args(argv)

    tokens: dict[str, str] = {}
    if args.live:
        base, token = os.environ.get("ASSISTANT_EVAL_BASE"), os.environ.get("ASSISTANT_EVAL_TOKEN")
        if not base or not token:
            print(
                "实跑需要环境变量 ASSISTANT_EVAL_BASE（栈地址）和 ASSISTANT_EVAL_TOKEN（用户令牌）"
            )
            return 2

        try:
            tokens = json.loads(os.environ.get("ASSISTANT_EVAL_TOKENS") or "{}")
            assert isinstance(tokens, dict) and all(isinstance(v, str) for v in tokens.values())
        except (ValueError, AssertionError):
            print('ASSISTANT_EVAL_TOKENS 要是 JSON 对象：{"模型编号": "令牌", ...}')
            return 2
    thresholds = load_thresholds(args.thresholds)

    run_edits = (
        args.only_edit
        or args.edit_cases is not None
        or (args.cases is None and args.transcripts is None)
    )
    passed = True
    lived: list[Any] = []

    if not args.only_edit:
        case_file = load_case_file(args.cases)
        cases = case_file.cases
        if args.only:
            cases = [c for c in cases if args.only in c.id]
        if args.live:
            import httpx

            from evals import live

            with httpx.Client(base_url=base, timeout=300) as client:  # type: ignore[arg-type]
                problem = live.today_problem(client, token, case_file.demo_today)  # type: ignore[arg-type]
                if problem:
                    print(problem)
                    return 2
                transcripts = {
                    c.id: live.run_case(client, c, tokens.get(c.gold.model_id, token))  # type: ignore[arg-type]
                    for c in cases
                }
            lived += transcripts.values()
            if args.record:
                args.record.mkdir(parents=True, exist_ok=True)
                for recorded in transcripts.values():
                    (args.record / f"{recorded.case_id}.json").write_text(
                        recorded.model_dump_json(indent=2) + "\n", encoding="utf-8"
                    )
        else:
            transcripts = load_transcripts(args.transcripts)
        report = replay(cases, transcripts, thresholds)
        print_report(report)
        passed = passed and report.passed

    if run_edits:
        edit_cases = load_edit_cases(args.edit_cases)
        if args.only:
            edit_cases = [c for c in edit_cases if args.only in c.id]
        if args.live:
            space = os.environ.get("ASSISTANT_EVAL_SPACE")
            if not space and args.only_edit:
                print("写变更题实跑需要 ASSISTANT_EVAL_SPACE（要绑一个空间才能读定义）")
                return 2
            if not space:
                print("-- 写变更题：没有 ASSISTANT_EVAL_SPACE，这次没有实跑（不算通过）")
                return 0 if passed else 1
            import httpx

            from evals import live

            with httpx.Client(base_url=base, timeout=300) as client:  # type: ignore[arg-type]
                edit_transcripts = {
                    c.id: live.run_edit_case(client, c, token, space)  # type: ignore[arg-type]
                    for c in edit_cases
                }
            lived += edit_transcripts.values()
            if args.record_edit:
                args.record_edit.mkdir(parents=True, exist_ok=True)
                for transcript in edit_transcripts.values():
                    (args.record_edit / f"{transcript.case_id}.json").write_text(
                        transcript.model_dump_json(indent=2) + "\n", encoding="utf-8"
                    )
        else:
            edit_transcripts = load_edit_transcripts(args.edit_transcripts)
        edit_report = replay_edits(edit_cases, edit_transcripts, thresholds)
        print("-- 写变更题")
        print_report(edit_report)
        passed = passed and edit_report.passed

    if args.live:
        passed = check_tool_rates(rates(lived), thresholds) and passed
    elif args.cases is None and args.transcripts is None:
        corpus = run_tool_failures()
        print("-- 工具调用语料")
        print_report(corpus)  # type: ignore[arg-type]
        passed = passed and (corpus.passed or not thresholds.tool_failures_all)
    return 0 if passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
