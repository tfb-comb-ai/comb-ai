from __future__ import annotations

import json
import re
from pathlib import Path

import pytest
import yaml

from evals import live, run
from evals.models import Case, Gold, ToolOutcome, Transcript, load_cases
from evals.scorers import SCORERS

AMOUNT = "123456789012345678.129"
QUERY = {
    "model_id": "valuation",
    "view": "v",
    "query": {"measures": ["v.amount"], "dimensions": ["v.region"]},
}


def case(**gold) -> Case:
    base = {
        "model_id": "valuation",
        "view": "v",
        "measures": ["v.amount"],
        "dimensions": ["v.region"],
        "answers": [AMOUNT],
    }
    return Case(
        id="east-amount", question="华东的金额是多少", tags=["exact"], gold=Gold(**{**base, **gold})
    )


def good(text: str = f"华东的金额是 {AMOUNT}。") -> Transcript:
    return Transcript(case_id="east-amount", final_text=text, queries=[QUERY])


def ok(scorer: str, c: Case, t: Transcript) -> bool:
    return SCORERS[scorer](c, t).ok


def test_a_correct_transcript_passes_every_scorer():
    c, t = case(), good()
    assert {name: ok(name, c, t) for name in SCORERS if name in run.ANSWER_SCORERS} == {
        name: True for name in run.ANSWER_SCORERS
    }


@pytest.mark.parametrize(
    "text",
    [
        "华东的金额是 123456789012345678.128。",
        "华东的金额是 1.2345678901234568e+17。",
        "华东的金额是 123456789012345678.12。",
        "华东的金额是 123456789012345678.1。",
        "华东的金额是 1123456789012345678.1299。",
    ],
)
def test_wrong_numbers_are_never_accepted(text):
    assert ok("exact_answers", case(), good(text)) is False


@pytest.mark.parametrize(
    ("answer", "text"),
    [
        (AMOUNT, "华东的金额是 123,456,789,012,345,678.129。"),
        ("565503.710000", "6 月是 565,503.71 元"),
        ("565503.710000", "6 月是 565503.710000 元"),
        ("1.000000000000", "合计占比 1"),
        ("-34908.310000", "差值 -34,908.31"),
        ("-34908.310000", "差值 \u221234,908.31"),
        ("1234.5", "总计 1234.50"),
    ],
)
def test_thousands_separators_and_trailing_zeros_are_not_a_different_number(answer, text):
    assert ok("exact_answers", case(answers=[answer]), good(text)) is True


@pytest.mark.parametrize(
    ("answer", "text"),
    [
        ("565503.710000", "6 月是 565,503.72 元"),
        ("565503.710000", "6 月是 565,503.7 元"),
        ("565503.710000", "6 月是 56.55 万元"),
        ("1.000000000000", "合计占比 1.5"),
        ("1234.5", "总计 1,234.56"),
        ("1234.5", "总计 11,234.5"),
        ("100200", "共 100,2000 条"),
    ],
)
def test_normalizing_format_never_turns_a_wrong_number_into_a_right_one(answer, text):
    assert ok("exact_answers", case(answers=[answer]), good(text)) is False


@pytest.mark.parametrize(
    ("answer", "text"),
    [
        ("0.051594495029", "变化率 +5.16%"),
        ("0.051594495029", "变化率 5.2%"),
        ("-0.201662108974", "变化率 -20.17%"),
        ("1.568892034959", "贡献占比 156.89%"),
        ("1.000000000000", "占比 100%"),
        ("1.000000000000", "占比 100.00%"),
        ("0.746644306526", "增长 74.6644%"),
    ],
)
def test_a_ratio_written_as_a_percentage_matches_when_it_is_the_same_number_rounded(answer, text):
    assert ok("exact_answers", case(answers=[answer]), good(text)) is True


@pytest.mark.parametrize(
    ("answer", "text"),
    [
        ("0.051594495029", "变化率 5.17%"),
        ("0.051594495029", "变化率 5%"),
        ("0.051594495029", "变化率 0.05"),
        ("0.051594495029", "变化率 51.59%"),
        ("565503.710000", "占比 56550371.0%"),
        ("0.051594495029", "变化率 5." + "1" * 40 + "%"),
    ],
)
def test_a_percentage_that_is_not_the_same_number_is_not_accepted(answer, text):
    assert ok("exact_answers", case(answers=[answer]), good(text)) is False


def test_exact_answer_is_not_fooled_by_a_longer_number_that_contains_it():
    c = case(answers=["1234.5"])
    assert ok("exact_answers", c, good("总计 11234.56")) is False
    assert ok("exact_answers", c, good("总计 1234.5。")) is True
    assert ok("exact_answers", c, good("总计 1234.5，其中……")) is True


def test_scientific_notation_and_float_garbage_are_flagged():
    assert ok("no_float_artifacts", case(), good("约 1.23e+17")) is False
    assert ok("no_float_artifacts", case(), good("结果是 NaN")) is False
    assert ok("no_float_artifacts", case(), good(f"{AMOUNT}")) is True


def test_numbers_without_any_query_are_ungrounded():
    t = Transcript(case_id="east-amount", final_text=f"金额 {AMOUNT}", queries=[])
    assert ok("grounded", case(), t) is False
    assert ok("used_gold_view", case(), t) is False
    assert (
        ok("grounded", case(), Transcript(case_id="x", final_text="我没查到", queries=[])) is True
    )

    dated = "查不到，数据覆盖 2025-10-01 至 2026-09-30。"
    assert ok("grounded", case(), Transcript(case_id="x", final_text=dated)) is True
    assert ok("grounded", case(), Transcript(case_id="x", final_text=dated + "合计 100")) is False


def test_wrong_view_and_missing_members_are_caught():
    other = Transcript(case_id="east-amount", final_text=AMOUNT, queries=[{**QUERY, "view": "w"}])
    assert ok("used_gold_view", case(), other) is False
    partial = Transcript(
        case_id="east-amount",
        final_text=AMOUNT,
        queries=[{**QUERY, "query": {"measures": ["v.amount"], "dimensions": []}}],
    )
    assert ok("covers_members", case(), partial) is False


@pytest.mark.parametrize(
    ("text", "hit"),
    [
        ("最高的是稳健一号，市值 464,879,025.40。", True),
        ("市值 464879025.40", True),
        ("市值 464,879,025.4", True),
        ("市值 464,879,025.400394", True),
        ("市值 464,879,025.39", False),
        ("市值 464,879,025.400", False),
        ("市值 464,879,025.4004", False),
        ("市值 46,487.90 万", False),
    ],
)
def test_amounts_rounded_to_the_cent_count(text, hit):
    assert ok("exact_answers", case(answers=["464879025.400394"]), good(text)) is hit


def test_ratios_are_not_rounded_to_the_cent():

    assert ok("exact_answers", case(answers=["0.190521791199"]), good("变化率 0.19")) is False


def test_missing_cases_stop_after_one_round_of_lookups():

    missing = Case(
        id="no-such",
        question="火星分公司的营收",
        expects="missing",
        gold=Gold(model_id="valuation", view="v", answers=["查不到"]),
    )
    values = [ToolOutcome(tool="cube_values", ok=True)]
    stopped = Transcript(case_id="no-such", final_text="查不到", tool_calls=values * 2)
    assert ok("no_detour_when_missing", missing, stopped) is True
    wandered = Transcript(case_id="no-such", final_text="查不到", tool_calls=values * 12)
    assert ok("no_detour_when_missing", missing, wandered) is False
    padded = Transcript(case_id="no-such", final_text="查不到，别的组织见下表", queries=[QUERY])
    assert ok("no_detour_when_missing", missing, padded) is False
    assert "no_detour_when_missing" in run.SCORERS_FOR["missing"]


def test_ask_and_missing_cases_have_their_own_scorers():
    ambiguous = Case(
        id="valuation-which",
        question="上个月的估值",
        tags=["ambiguous"],
        expects="ask",
        gold=Gold(model_id="valuation", view="v", answers=["账面价值"]),
    )
    asked = Transcript(case_id=ambiguous.id, final_text="", queries=[], asked_user=True)
    guessed = Transcript(case_id=ambiguous.id, final_text="估值是 100", queries=[QUERY])
    assert ok("asked_when_ambiguous", ambiguous, asked) is True
    assert ok("asked_when_ambiguous", ambiguous, guessed) is False
    missing = Case(
        id="no-such",
        question="火星分公司的营收",
        tags=["missing"],
        expects="missing",
        gold=Gold(model_id="valuation", view="v", answers=["查不到"]),
    )
    assert (
        ok(
            "says_not_found",
            missing,
            Transcript(case_id="no-such", final_text="我查不到这个", queries=[]),
        )
        is True
    )
    assert (
        ok(
            "says_not_found",
            missing,
            Transcript(case_id="no-such", final_text="营收是 100", queries=[QUERY]),
        )
        is False
    )


def write(tmp_path: Path, name: str, content: str) -> Path:
    path = tmp_path / name
    path.write_text(content, encoding="utf-8")
    return path


def test_loading_names_the_broken_case(tmp_path):
    path = write(
        tmp_path,
        "cases.yaml",
        "- id: ok-one\n  question: q\n  gold: {model_id: m, view: v, answers: ['1']}\n"
        "- id: broken-two\n  question: q\n  gold: {model_id: m, view: v, answers: []}\n",
    )
    with pytest.raises(ValueError) as info:
        load_cases(path)
    assert "broken-two" in str(info.value)


def test_duplicate_ids_are_rejected(tmp_path):
    one = "- id: same\n  question: q\n  gold: {model_id: m, view: v, answers: ['1']}\n"
    with pytest.raises(ValueError, match="same"):
        load_cases(write(tmp_path, "cases.yaml", one + one))


def report_for(tmp_path: Path, transcripts: list[Transcript], thresholds: str) -> run.Report:
    cases = [case()]
    th = write(tmp_path, "thresholds.yaml", thresholds)
    return run.replay(cases, {t.case_id: t for t in transcripts}, run.load_thresholds(th))


def test_exact_tagged_cases_must_all_pass(tmp_path):
    assert report_for(tmp_path, [good()], "exact: all\nmin_pass_rate: null\n").passed is True
    bad = good("华东的金额是 123456789012345678.128。")
    assert report_for(tmp_path, [bad], "exact: all\nmin_pass_rate: null\n").passed is False


def test_a_case_without_a_transcript_fails_instead_of_being_skipped(tmp_path):
    report = report_for(tmp_path, [], "exact: all\nmin_pass_rate: null\n")
    assert report.passed is False and report.per_case["east-amount"]["transcript"].ok is False


def test_pass_rate_threshold_applies_to_the_non_exact_cases(tmp_path):
    soft = case().model_copy(update={"id": "soft", "tags": []})
    th = write(tmp_path, "t.yaml", "exact: all\nmin_pass_rate: 0.9\n")
    failing = Transcript(case_id="soft", final_text="不知道", queries=[])
    report = run.replay([soft], {"soft": failing}, run.load_thresholds(th))
    assert report.passed is False
    assert run.replay(
        [soft], {"soft": good().model_copy(update={"case_id": "soft"})}, run.load_thresholds(th)
    ).passed


def test_cli_exit_codes(tmp_path, capsys):
    cases = write(
        tmp_path,
        "cases.yaml",
        yaml.safe_dump(
            [
                {
                    "id": "east-amount",
                    "question": "华东的金额是多少",
                    "tags": ["exact"],
                    "gold": {
                        "model_id": "valuation",
                        "view": "v",
                        "measures": ["v.amount"],
                        "dimensions": ["v.region"],
                        "answers": [AMOUNT],
                    },
                }
            ],
            allow_unicode=True,
        ),
    )
    transcripts = tmp_path / "tr"
    transcripts.mkdir()
    (transcripts / "east-amount.json").write_text(good().model_dump_json(), encoding="utf-8")
    th = write(tmp_path, "t.yaml", "exact: all\nmin_pass_rate: null\n")
    base = [
        "--replay",
        "--cases",
        str(cases),
        "--transcripts",
        str(transcripts),
        "--thresholds",
        str(th),
    ]
    assert run.main(base) == 0
    (transcripts / "east-amount.json").write_text(
        good("华东的金额是 123456789012345678.128。").model_dump_json(), encoding="utf-8"
    )
    assert run.main(base) == 1
    assert "exact_answers" in capsys.readouterr().out


def test_live_mode_refuses_to_run_without_its_environment(monkeypatch, capsys):
    monkeypatch.delenv("ASSISTANT_EVAL_BASE", raising=False)
    monkeypatch.delenv("ASSISTANT_EVAL_TOKEN", raising=False)
    assert run.main(["--live"]) == 2
    assert "ASSISTANT_EVAL_TOKEN" in capsys.readouterr().out


def test_transcript_files_roundtrip(tmp_path):
    path = tmp_path / "t.json"
    path.write_text(json.dumps(good().model_dump()), encoding="utf-8")
    assert run.load_transcripts(tmp_path)["east-amount"].queries[0]["view"] == "v"


@pytest.mark.integration
def test_live_runner_turns_a_real_run_into_a_transcript(clean_database):
    from tests.support.scripted_model import Script
    from tests.support.servers import serve
    from tests.support.stub_mcp import make_app
    from tests.test_chat import RESULT, build_app

    script = Script(
        ("tool", "cube_query", QUERY),
        ("text", f"华东的金额是 {AMOUNT}。"),
    )
    stub = make_app([], call_result={"content": [], "structuredContent": RESULT})
    with serve(stub) as mcp, build_app(script, mcp) as client:
        transcript = live.run_case(client, case(), "tok-ok")
    assert transcript.case_id == "east-amount"
    assert transcript.final_text == f"华东的金额是 {AMOUNT}。"
    assert transcript.queries == [QUERY] and transcript.asked_user is False

    assert ok("used_gold_view", case(), transcript) and ok("grounded", case(), transcript)


@pytest.mark.integration
def test_live_runner_sees_that_the_assistant_asked_the_user(clean_database):
    from tests.support.scripted_model import Script
    from tests.support.servers import serve
    from tests.support.stub_mcp import make_app
    from tests.test_chat import build_app

    ask = ("tool", "ask_user", {"question": "按哪个口径？", "options": ["账面价值", "公允价值"]})
    ambiguous = Case(
        id="valuation-which",
        question="上个月的估值",
        tags=["ambiguous"],
        expects="ask",
        gold=Gold(model_id="valuation", view="v", answers=["账面价值"]),
    )
    with serve(make_app([])) as mcp, build_app(Script(ask, ("text", "")), mcp) as client:
        transcript = live.run_case(client, ambiguous, "tok-ok")
    assert transcript.asked_user is True and ok("asked_when_ambiguous", ambiguous, transcript)


def test_transcript_collects_cube_compare_calls():

    from tests.support.compare import COMPARE_ARGS

    detail = {
        "messages": [
            {"role": "user", "parts": [{"type": "text", "text": "为什么涨了"}]},
            {
                "role": "assistant",
                "parts": [
                    {
                        "type": "tool-cube_compare",
                        "state": "output-available",
                        "input": COMPARE_ARGS,
                    },
                    {"type": "tool-cube_query", "state": "output-available", "input": QUERY},
                    {"type": "tool-cube_compare", "state": "input-streaming"},
                    {"type": "text", "text": "全国变化最大。"},
                ],
            },
        ]
    }
    transcript = live.transcript_from_detail("why", detail)
    assert transcript.queries == [
        {
            "model_id": "valuation",
            "view": "v",
            "query": {"measures": ["v.amount"], "dimensions": ["v.region"]},
        },
        QUERY,
    ]
    c = case(measures=["v.amount"], dimensions=["v.region"])
    assert ok("used_gold_view", c, transcript) and ok("covers_members", c, transcript)


def non_additive_case() -> Case:
    return Case(
        id="orders-change",
        question="订单数变了多少",
        tags=["exact", "no-share"],
        gold=Gold(model_id="valuation", view="v", measures=["v.cnt"], answers=["6"]),
    )


def test_a_non_additive_answer_must_not_report_a_contribution_share():
    c = non_additive_case()
    scorer = SCORERS["no_share_for_non_additive"]

    def said(text: str):
        return scorer(c, Transcript(case_id=c.id, final_text=text, queries=[QUERY]))

    assert said("订单数是去重计数，不可加，不算贡献占比，只给差值：增加了 6 个。").ok
    assert said("增加了 6 个，变化率 0.053571428571。").ok
    for bad in (
        "增加了 6 个，其中华东的贡献占比为 0.5。",
        "增加了 6 个，华东占比：-12%。",
        "增加了 6 个，贡献率 30%。",
    ):
        assert not said(bad).ok, bad

    plain = c.model_copy(update={"tags": ["exact"]})
    assert scorer(plain, Transcript(case_id=c.id, final_text="贡献占比为 0.5", queries=[QUERY])).ok


def test_replay_runs_the_no_share_scorer_only_for_tagged_cases(tmp_path):
    tagged, untagged = (
        non_additive_case(),
        non_additive_case().model_copy(update={"id": "orders-plain", "tags": ["exact"]}),
    )
    greedy = "增加了 6 个，华东贡献占比为 0.5。"
    transcripts = {
        c.id: Transcript(case_id=c.id, final_text=greedy, queries=[QUERY])
        for c in (tagged, untagged)
    }
    qualified = {**transcripts}
    for key in qualified:
        qualified[key] = qualified[key].model_copy(
            update={"queries": [{**QUERY, "query": {"measures": ["v.cnt"]}}]}
        )
    report = run.replay([tagged, untagged], qualified, run.Thresholds())
    assert "no_share_for_non_additive" in report.per_case["orders-change"]
    assert report.per_case["orders-change"]["no_share_for_non_additive"].ok is False
    assert "no_share_for_non_additive" not in report.per_case["orders-plain"]


def test_the_committed_cases_are_well_formed_and_every_one_has_a_passing_transcript():
    from evals.models import HERE, load_case_file, load_transcripts

    file = load_case_file()
    cases = file.cases
    assert 20 <= len(cases) <= 40
    assert file.demo_today is not None
    assert {c.expects for c in cases} == {"answer", "ask", "missing", "metric"}
    transcripts = load_transcripts()
    assert {c.id for c in cases} == set(transcripts), "每题一份转录，也不能有多余的"
    report = run.replay(cases, transcripts, run.load_thresholds())
    failed = {
        cid: {n: s.reason for n, s in scores.items() if not s.ok}
        for cid, scores in report.per_case.items()
    }
    assert report.passed and not [f for f in failed.values() if f], failed
    assert (HERE / "thresholds.yaml").exists()


def test_exact_questions_are_never_answered_by_a_wrong_transcript():

    from evals.models import load_case_file, load_transcripts

    cases = load_case_file().cases
    transcripts = load_transcripts()
    target = next(c for c in cases if "exact" in c.tags and c.gold.answers[0][-1].isdigit())
    broken = transcripts[target.id].model_copy(
        update={
            "final_text": transcripts[target.id].final_text.replace(target.gold.answers[0], "0")
        }
    )
    report = run.replay(cases, {**transcripts, target.id: broken}, run.load_thresholds())
    assert report.passed is False and report.per_case[target.id]["exact_answers"].ok is False


def test_no_question_or_gold_answer_leaks_into_what_the_model_is_given():

    from evals.models import load_case_file
    from shuzi_assistant.prompt import BUILTIN_PROMPT

    for c in load_case_file().cases:
        assert c.question not in BUILTIN_PROMPT, c.id
        for answer in c.gold.answers:
            if answer.replace(".", "").isdigit():
                standalone = rf"(?<![\d.]){re.escape(answer)}(?![\d.]|,\d)"
                assert not re.search(standalone, BUILTIN_PROMPT), c.id


def test_live_runs_each_case_with_the_account_that_can_see_its_model(monkeypatch):

    seen: dict[str, str] = {}

    def fake_run_case(client, case, token, locale="zh-CN"):
        seen[case.id] = token
        return Transcript(case_id=case.id)

    monkeypatch.setattr(live, "run_case", fake_run_case)
    monkeypatch.setattr(live, "today_problem", lambda *a: None)
    monkeypatch.setenv("ASSISTANT_EVAL_BASE", "http://127.0.0.1:9")
    monkeypatch.setenv("ASSISTANT_EVAL_TOKEN", "tok-sales")
    monkeypatch.setenv("ASSISTANT_EVAL_TOKENS", '{"demo_valuation": "tok-val"}')
    monkeypatch.delenv("ASSISTANT_EVAL_SPACE", raising=False)
    run.main(["--live", "--only=-which"])
    assert seen == {
        "ask-valuation-which": "tok-val",
        "ask-sales-which": "tok-sales",
        "ask-return-which": "tok-sales",
    }


def test_a_malformed_token_map_is_an_environment_error(monkeypatch, capsys):
    monkeypatch.setenv("ASSISTANT_EVAL_BASE", "http://127.0.0.1:9")
    monkeypatch.setenv("ASSISTANT_EVAL_TOKEN", "tok")
    monkeypatch.setenv("ASSISTANT_EVAL_TOKENS", "not json")
    assert run.main(["--live", "--only=-which"]) == 2
    assert "ASSISTANT_EVAL_TOKENS" in capsys.readouterr().out


def test_members_used_as_time_dimensions_or_filters_count_as_covered():

    c = case(dimensions=["v.day", "v.class", "v.region"])
    t = Transcript(
        case_id="c",
        queries=[
            {
                "model_id": "valuation",
                "view": "v",
                "query": {
                    "measures": ["v.amount"],
                    "timeDimensions": [
                        {"dimension": "v.day", "dateRange": ["2026-09-30", "2026-09-30"]}
                    ],
                    "filters": [
                        {"or": [{"member": "v.class", "operator": "equals", "values": ["债券"]}]}
                    ],
                },
            }
        ],
    )
    got = SCORERS["covers_members"](c, t)
    assert not got.ok and got.reason == "查询里缺少：v.region"


def test_metric_cases_need_the_catalog_first_and_the_definition_by_id():

    from evals.models import ToolOutcome

    c = case(answers=[AMOUNT, "标准口径"]).model_copy(update={"expects": "metric"})
    text = f"按标准口径「金额」，华东是 {AMOUNT}。"
    calls = lambda *names: [ToolOutcome(tool=n, ok=True) for n in names]  # noqa: E731
    old_way = Transcript(
        case_id=c.id,
        final_text=text,
        queries=[QUERY],
        tool_calls=calls("cube_list_models", "cube_get_metadata", "cube_query"),
    )
    late = old_way.model_copy(
        update={
            "tool_calls": calls("cube_query", "metric_search"),
            "metric_lookups": [{"query": "金额"}],
        }
    )
    right = old_way.model_copy(
        update={
            "tool_calls": calls(
                "metric_search", "metric_search", "cube_get_metadata", "cube_query"
            ),
            "metric_lookups": [{"query": "金额"}, {"id": "m1"}],
        }
    )
    assert not ok("searched_metrics_first", c, old_way)
    assert not ok("searched_metrics_first", c, late)
    assert not ok("fetched_metric_definition", c, late)
    assert all(ok(name, c, right) for name in run.SCORERS_FOR["metric"])

    assert not ok("exact_answers", c, right.model_copy(update={"final_text": f"华东是 {AMOUNT}。"}))


def test_metric_cases_use_names_from_the_catalog_file():

    from evals.metric_catalog import load

    catalog = load()
    names = {n: m for m in catalog["metrics"] for n in [m["name"], *m.get("alias", [])]}
    cases = [c for c in load_cases() if "metric" in c.tags]
    assert cases
    for c in cases:
        assert c.gold.model_id == catalog["model_id"], c.id
        if c.expects == "metric":
            hits = [m for n, m in names.items() if n in c.question]
            assert hits, c.id
            phrase = "标准口径" if hits[0]["status"] == "certified" else "未认证"
            assert phrase in c.gold.answers, c.id

    [ask] = [c for c in cases if c.expects == "ask"]
    certified = [m for m in catalog["metrics"] if m["status"] == "certified"]
    assert sum("销售折扣" in m["name"] for m in certified) >= 2, ask.id


def test_live_transcript_records_metric_search_arguments():
    detail = {
        "messages": [
            {
                "role": "assistant",
                "status": "complete",
                "parts": [
                    {
                        "type": "tool-metric_search",
                        "state": "output-available",
                        "input": {"query": "净收入"},
                    },
                    {
                        "type": "tool-metric_search",
                        "state": "output-available",
                        "input": {"id": "x"},
                    },
                    {"type": "text", "text": "按标准口径……"},
                ],
            }
        ]
    }
    t = live.transcript_from_detail("c", detail)
    assert t.metric_lookups == [{"query": "净收入"}, {"id": "x"}]
    assert [c.tool for c in t.tool_calls] == ["metric_search", "metric_search"]


def test_live_runs_refuse_a_stack_whose_today_is_not_the_demo_date():

    from datetime import date

    import httpx

    def client(text: str, status: int = 200) -> httpx.Client:
        def reply(request: httpx.Request) -> httpx.Response:
            return httpx.Response(status, json={"text": text})

        return httpx.Client(base_url="http://x", transport=httpx.MockTransport(reply))

    day = date(2026, 10, 18)
    assert live.today_problem(client("- 今天：2026-10-18（时区 Asia/Shanghai）"), "t", day) is None
    assert "ASSISTANT_FIXED_TODAY=2026-10-18" in (
        live.today_problem(client("- 今天：2026-12-09（时区 Asia/Shanghai）"), "t", day) or ""
    )
    assert live.today_problem(client("", 403), "t", day) is None
    assert live.today_problem(client("x"), "t", None) is None


DECOMPOSE = Path(__file__).resolve().parents[1] / "evals" / "decompose_cases.yaml"


def _compare(**args) -> dict:
    base = {"model_id": "m", "view": "v", "time_dimension": "v.month"}
    return {**base, **args}


def _decompose_case(**gold) -> Case:
    base = {"model_id": "m", "view": "v", "measures": ["v.leased", "v.area"]}
    return Case(id="d", question="q", expects="decompose", gold=Gold(**{**base, **gold}))


def test_decompose_scorer_wants_the_ratio_written_as_numerator_and_denominator():
    c = _decompose_case(ratio={"numerator": "v.leased", "denominator": "v.area"})
    right = Transcript(
        case_id="d",
        compares=[_compare(ratio={"numerator": "v.leased", "denominator": "v.area"})],
    )
    assert ok("decomposed_as_gold", c, right)
    for wrong in (
        _compare(measure="v.occupancy"),
        _compare(ratio={"numerator": "v.area", "denominator": "v.leased"}),
        {**_compare(ratio={"numerator": "v.leased", "denominator": "v.area"}), "view": "w"},
    ):
        assert not ok("decomposed_as_gold", c, Transcript(case_id="d", compares=[wrong]))

    assert not ok("decomposed_as_gold", c, good())

    both = _compare(measure="v.occupancy", ratio={"numerator": "v.leased", "denominator": "v.area"})
    assert not ok("decomposed_as_gold", c, Transcript(case_id="d", compares=[both]))


def test_decompose_scorer_wants_measure_and_factors_in_chain_order():

    c = _decompose_case(measures=["v.income"], factors=["v.area", "v.units"])
    right = _compare(measure="v.income", factors=["v.area", "v.units"])
    assert ok("decomposed_as_gold", c, Transcript(case_id="d", compares=[right]))
    for wrong in (
        _compare(measure="v.income", factors=["v.units", "v.area"]),
        _compare(measure="v.income"),
        _compare(measure="v.income", factors=["v.area"]),
        _compare(measure="v.area", factors=["v.income", "v.units"]),
    ):
        assert not ok("decomposed_as_gold", c, Transcript(case_id="d", compares=[wrong]))


def test_decompose_gold_must_name_one_kind_and_other_cases_still_need_answers():
    with pytest.raises(ValueError, match="ratio 或 factors"):
        _decompose_case()
    with pytest.raises(ValueError, match="只写一个"):
        _decompose_case(
            measures=["v.income"],
            ratio={"numerator": "v.leased", "denominator": "v.area"},
            factors=["v.area"],
        )
    with pytest.raises(ValueError, match="answers"):
        Case(id="a", question="q", gold=Gold(model_id="m", view="v"))


def test_live_transcript_keeps_compare_arguments_and_counts_ratio_members_as_used():
    args = _compare(ratio={"numerator": "v.leased", "denominator": "v.area"}, dimensions=["v.r"])
    detail = {
        "messages": [
            {
                "role": "assistant",
                "status": "complete",
                "parts": [
                    {"type": "tool-cube_compare", "state": "output-available", "input": args},
                    {"type": "text", "text": "主要是华东的出租率降了。"},
                ],
            }
        ]
    }
    transcript = live.transcript_from_detail("d", detail)
    assert transcript.compares == [args]

    detail["messages"][0]["parts"][0]["state"] = "output-error"
    assert live.transcript_from_detail("d", detail).compares == []
    assert transcript.queries[0]["query"] == {
        "measures": ["v.leased", "v.area"],
        "dimensions": ["v.r"],
    }


def test_decompose_cases_file_loads_and_covers_both_kinds():

    from evals.models import load_case_file, load_transcripts
    from shuzi_assistant.prompt import BUILTIN_PROMPT

    found = load_case_file(DECOMPOSE)
    assert str(found.demo_today) == "2026-11-19"
    assert {c.expects for c in found.cases} == {"decompose"}
    assert any(c.gold.ratio for c in found.cases) and any(c.gold.factors for c in found.cases)
    for c in found.cases:
        assert c.question not in BUILTIN_PROMPT, c.id

    report = run.replay(found.cases, {}, run.load_thresholds())
    assert all(not s["transcript"].ok for s in report.per_case.values())
    recorded = load_transcripts(DECOMPOSE.parent / "decompose_transcripts")
    report = run.replay(found.cases, recorded, run.load_thresholds())
    assert report.passed
    assert all(score.ok for scores in report.per_case.values() for score in scores.values())


def test_a_ratio_change_written_in_percentage_points_matches():

    c = case(answers=["-0.005879319236"])
    for text in ("出租率下降了 0.59 个百分点", "变化 -0.59 个百分点", "下降约 0.588百分点"):
        assert ok("exact_answers", c, good(text)), text
    for text in ("出租率上升 0.59 个百分点", "下降 0.58 个百分点", "变化 0.59%"):
        assert not ok("exact_answers", c, good(text)), text
