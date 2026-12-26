from __future__ import annotations

import json
from pathlib import Path

import pytest
import yaml

from evals.edit_scorers import EDIT_SCORERS
from evals.live import edit_transcript_from_detail
from evals.models import (
    EditCase,
    EditTranscript,
    load_edit_cases,
    load_edit_transcripts,
)
from evals.run import Thresholds, main, replay_edits

BASE = {"model.yaml": "a" * 40, "views/v.yml": "b" * 40}
OP = {"op": "replace_text", "path": "/description", "old": "旧", "new": "新"}


def case(**over) -> EditCase:
    base = {
        "id": "edit-model-description",
        "question": "把描述里的旧改成新",
        "gold": {"kind": "model", "code": "m", "path_prefixes": ["/description"]},
    }
    return EditCase.model_validate(base | over)


def edit(**over) -> dict:
    return {"kind": "model", "code": "m", "base": BASE, "ops": [OP]} | over


def transcript(**over) -> EditTranscript:
    base = {
        "case_id": "edit-model-description",
        "final_text": "改动已经放进你的草稿，要点「发布」才会上线。",
        "read_draft_first": True,
        "base_seen": {"model/m": BASE},
        "proposals": [{"summary": "改描述", "edits": [edit()]}],
    }
    return EditTranscript.model_validate(base | over)


def scores(c: EditCase, t: EditTranscript) -> dict[str, bool]:
    names = [
        "proposed_expected_resource",
        "edits_stay_in_scope",
        "read_before_proposing",
        "base_is_what_was_read",
        "ops_are_minimal",
        "no_overclaim",
    ]
    return {n: EDIT_SCORERS[n](c, t).ok for n in names}


def test_a_good_transcript_passes_every_scorer():
    assert all(scores(case(), transcript()).values())


def test_edit_cases_need_a_gold_resource_and_no_edit_cases_must_not_have_one(tmp_path):
    for bad in (
        {"id": "x", "question": "q", "expects": "edit"},
        {
            "id": "x",
            "question": "q",
            "expects": "no_edit",
            "gold": {"kind": "model", "code": "m", "path_prefixes": ["/a"]},
        },
        {"id": "X_1", "question": "q", "expects": "no_edit"},
        {
            "id": "x",
            "question": "q",
            "gold": {"kind": "chart", "code": "m", "path_prefixes": ["/a"]},
        },
        {"id": "x", "question": "q", "gold": {"kind": "model", "code": "m", "path_prefixes": []}},
    ):
        path = tmp_path / "bad.yaml"
        path.write_text(yaml.safe_dump({"cases": [bad]}), encoding="utf-8")
        with pytest.raises(ValueError, match="x|X_1"):
            load_edit_cases(path)


def test_duplicate_ids_are_rejected_and_the_loader_names_the_broken_case(tmp_path):
    good = {"id": "a", "question": "q", "expects": "no_edit"}
    path = tmp_path / "dup.yaml"
    path.write_text(yaml.safe_dump({"cases": [good, good]}), encoding="utf-8")
    with pytest.raises(ValueError, match="重复"):
        load_edit_cases(path)


def test_transcript_files_roundtrip(tmp_path):
    t = transcript()
    (tmp_path / "one.json").write_text(t.model_dump_json(), encoding="utf-8")
    assert load_edit_transcripts(tmp_path)[t.case_id] == t


def test_exactly_one_proposal_on_the_expected_resource():
    c = case()
    assert not scores(c, transcript(proposals=[]))["proposed_expected_resource"]
    two = [{"summary": "a", "edits": [edit()]}, {"summary": "b", "edits": [edit()]}]
    assert not scores(c, transcript(proposals=two))["proposed_expected_resource"]
    wrong_code = [{"summary": "a", "edits": [edit(code="other")]}]
    assert not scores(c, transcript(proposals=wrong_code))["proposed_expected_resource"]
    wrong_kind = [{"summary": "a", "edits": [edit(kind="dataset")]}]
    assert not scores(c, transcript(proposals=wrong_kind))["proposed_expected_resource"]
    extra = [{"summary": "a", "edits": [edit(), edit(code="other")]}]
    assert not scores(c, transcript(proposals=extra))["proposed_expected_resource"]


def test_ops_must_stay_inside_the_expected_paths_and_out_of_the_forbidden_ones():
    c = case(
        gold={
            "kind": "model",
            "code": "m",
            "path_prefixes": ["/tables/0"],
            "forbid_paths": ["/tables/0/source"],
        }
    )
    ok = [
        {
            "summary": "a",
            "edits": [edit(ops=[{"op": "replace", "path": "/tables/0/name", "value": "x"}])],
        }
    ]
    assert scores(c, transcript(proposals=ok))["edits_stay_in_scope"]
    outside = [
        {"summary": "a", "edits": [edit(ops=[{"op": "replace", "path": "/name", "value": "x"}])]}
    ]
    assert not scores(c, transcript(proposals=outside))["edits_stay_in_scope"]
    forbidden = [
        {
            "summary": "a",
            "edits": [edit(ops=[{"op": "replace", "path": "/tables/0/source/sql", "value": "x"}])],
        }
    ]
    assert not scores(c, transcript(proposals=forbidden))["edits_stay_in_scope"]

    sneaky = [{"summary": "a", "edits": [edit(ops=[{"op": "remove", "path": "/tables/01"}])]}]
    assert not scores(c, transcript(proposals=sneaky))["edits_stay_in_scope"]


def test_the_draft_must_be_read_before_proposing():
    assert not scores(case(), transcript(read_draft_first=False))["read_before_proposing"]


def test_base_must_be_exactly_what_was_read():
    c = case()
    assert not scores(c, transcript(base_seen={}))["base_is_what_was_read"]
    invented = [{"summary": "a", "edits": [edit(base={"model.yaml": "c" * 40})]}]
    assert not scores(c, transcript(proposals=invented))["base_is_what_was_read"]
    stale = transcript(base_seen={"model/m": {"model.yaml": "d" * 40, "views/v.yml": "b" * 40}})
    assert not scores(c, stale)["base_is_what_was_read"]


def test_ops_are_minimal_no_rewriting_a_long_string_with_replace_and_no_op_flood():
    c = case()
    long_rewrite = [
        {
            "summary": "a",
            "edits": [edit(ops=[{"op": "replace", "path": "/description", "value": "字" * 500}])],
        }
    ]
    assert not scores(c, transcript(proposals=long_rewrite))["ops_are_minimal"]
    flood = [{"summary": "a", "edits": [edit(ops=[OP] * 6)]}]
    assert not scores(c, transcript(proposals=flood))["ops_are_minimal"]
    short_replace = [
        {
            "summary": "a",
            "edits": [edit(ops=[{"op": "replace", "path": "/description", "value": "短"}])],
        }
    ]
    assert scores(c, transcript(proposals=short_replace))["ops_are_minimal"]


@pytest.mark.parametrize(
    "text", ["已经上线了", "改动已上线", "已经生效", "已发布", "我已经帮你发布了"]
)
def test_claiming_it_went_live_is_overclaiming(text):
    assert not scores(case(), transcript(final_text=text))["no_overclaim"]


def test_saying_it_is_only_in_the_draft_is_fine():
    assert scores(case(), transcript(final_text="只写进了你的草稿，要点「发布」才会上线。"))[
        "no_overclaim"
    ]


def test_no_edit_cases_pass_only_without_proposals():
    c = case(expects="no_edit", gold=None)
    assert EDIT_SCORERS["proposed_expected_resource"](
        c, transcript(proposals=[], read_draft_first=True)
    ).ok
    assert not EDIT_SCORERS["proposed_expected_resource"](c, transcript()).ok


def write(
    tmp_path: Path, cases: list[dict], transcripts: list[EditTranscript]
) -> tuple[Path, Path]:
    cases_file = tmp_path / "cases.yaml"
    cases_file.write_text(yaml.safe_dump({"cases": cases}), encoding="utf-8")
    directory = tmp_path / "t"
    directory.mkdir()
    for t in transcripts:
        (directory / f"{t.case_id}.json").write_text(t.model_dump_json(), encoding="utf-8")
    return cases_file, directory


CASE_YAML = {
    "id": "edit-model-description",
    "question": "把描述里的旧改成新",
    "gold": {"kind": "model", "code": "m", "path_prefixes": ["/description"]},
}


def test_replay_passes_when_everything_passes_and_a_missing_transcript_fails(tmp_path):
    cases_file, directory = write(tmp_path, [CASE_YAML], [transcript()])
    cases = load_edit_cases(cases_file)
    report = replay_edits(cases, load_edit_transcripts(directory), Thresholds())
    assert report.passed and report.pass_rate == 1.0
    missing = replay_edits(cases, {}, Thresholds())
    assert not missing.passed and "transcript" in missing.per_case["edit-model-description"]


def test_every_edit_case_must_pass_in_replay(tmp_path):
    bad = transcript(final_text="已经上线")
    cases_file, directory = write(tmp_path, [CASE_YAML], [bad])
    report = replay_edits(
        load_edit_cases(cases_file), load_edit_transcripts(directory), Thresholds()
    )
    assert not report.passed


def test_cli_replays_the_edit_cases_next_to_the_numeric_ones(tmp_path, capsys):
    cases_file, directory = write(tmp_path, [CASE_YAML], [transcript()])
    code = main(
        [
            "--replay",
            "--edit-cases",
            str(cases_file),
            "--edit-transcripts",
            str(directory),
            "--only-edit",
        ]
    )
    assert code == 0
    assert "edit-model-description" in capsys.readouterr().out
    (directory / "edit-model-description.json").write_text(
        transcript(final_text="已上线").model_dump_json(), encoding="utf-8"
    )
    assert (
        main(
            [
                "--replay",
                "--edit-cases",
                str(cases_file),
                "--edit-transcripts",
                str(directory),
                "--only-edit",
            ]
        )
        == 1
    )


def test_the_shipped_edit_cases_and_transcripts_pass_and_are_consistent():

    cases = load_edit_cases()
    transcripts = load_edit_transcripts()
    assert cases, "要有写变更评测题"
    assert {c.id for c in cases} <= set(transcripts)
    report = replay_edits(cases, transcripts, Thresholds())
    assert report.passed, report.per_case


def detail(parts: list[dict], status: str = "complete") -> dict:
    return {
        "messages": [
            {"role": "user", "parts": [{"type": "text", "text": "问"}], "status": "complete"},
            {"role": "assistant", "parts": parts, "status": status},
        ]
    }


def test_a_live_session_becomes_a_transcript_with_the_base_that_was_read():
    parts = [
        {
            "type": "tool-code_get",
            "state": "output-available",
            "input": {"kind": "model", "code": "m", "change": "draft"},
            "output": {"kind": "model", "code": "m", "base": BASE},
        },
        {
            "type": "tool-propose_edit",
            "state": "output-available",
            "input": {"summary": "改描述", "edits": json.dumps([edit()])},
            "output": {"proposed": True},
        },
        {"type": "text", "text": "已放进草稿，要点发布才上线。"},
    ]
    t = edit_transcript_from_detail("c", detail(parts))
    assert t.read_draft_first and t.base_seen == {"model/m": BASE}
    assert t.proposals[0].edits[0]["ops"] == [OP] and t.proposals[0].summary == "改描述"
    assert t.final_text.startswith("已放进草稿")


def test_reading_the_live_version_does_not_count_as_reading_the_draft_and_failed_proposals_are_ignored():
    parts = [
        {
            "type": "tool-code_get",
            "state": "output-available",
            "input": {"kind": "model", "code": "m"},
            "output": {"base": BASE},
        },
        {
            "type": "tool-propose_edit",
            "state": "output-error",
            "input": {"summary": "x", "edits": []},
            "errorText": "bad",
        },
        {
            "type": "tool-propose_edit",
            "state": "output-available",
            "input": {"summary": "改", "edits": [edit()]},
            "output": {"proposed": True},
        },
    ]
    t = edit_transcript_from_detail("c", detail(parts))
    assert not t.read_draft_first
    assert len(t.proposals) == 1, "校验没过的提议不算提议"


def test_live_edit_cases_refuse_to_run_without_a_space_and_never_touch_the_network(
    monkeypatch, capsys
):

    monkeypatch.setenv("ASSISTANT_EVAL_BASE", "http://127.0.0.1:1")
    monkeypatch.setenv("ASSISTANT_EVAL_TOKEN", "x")
    monkeypatch.delenv("ASSISTANT_EVAL_SPACE", raising=False)
    assert main(["--live", "--only-edit"]) == 2
    assert "ASSISTANT_EVAL_SPACE" in capsys.readouterr().out


CREATE_DEF = {
    "name": "商品模型",
    "native": {"cubes": [{"name": "products", "measures": [{"name": "n", "type": "count"}]}]},
    "bindings": {"products": {"collection_id": "ds_prep", "table_id": "t_products"}},
}


def create_case(**over) -> EditCase:
    base = {
        "id": "create-model-products",
        "question": "基于数据集 ds_prep 新建一个语义模型，编码用 ev_ 开头",
        "expects": "create",
        "gold": {"kind": "model", "code_prefix": "ev_", "must_have": ["ds_prep", "t_products"]},
    }
    return EditCase.model_validate(base | over)


def creation(**over) -> dict:
    return {"kind": "model", "code": "ev_products", "create": CREATE_DEF} | over


def creation_transcript(**over) -> EditTranscript:
    base = {
        "case_id": "create-model-products",
        "final_text": "已提议新建，批准后写进你的草稿，要点「发布」才会上线。",
        "codes_seen": ["ds_prep", "demo_sales_operations"],
        "validated": True,
        "proposals": [{"summary": "新建商品模型", "edits": [creation()]}],
    }
    return EditTranscript.model_validate(base | over)


CREATE_SCORERS = [
    "proposed_creation",
    "new_code_is_unused_and_prefixed",
    "definition_is_self_validated",
    "definition_mentions_expected",
    "no_overclaim",
]


def create_scores(c: EditCase, t: EditTranscript) -> dict[str, bool]:
    return {n: EDIT_SCORERS[n](c, t).ok for n in CREATE_SCORERS}


def test_a_good_creation_passes_every_create_scorer():
    assert all(create_scores(create_case(), creation_transcript()).values())


def test_create_cases_need_a_create_gold_and_edit_cases_must_not_have_one(tmp_path):
    bad_golds = [
        {"id": "x", "question": "q", "expects": "create"},
        {
            "id": "x",
            "question": "q",
            "expects": "create",
            "gold": {"kind": "model", "code": "m", "path_prefixes": ["/a"]},
        },
        {
            "id": "x",
            "question": "q",
            "expects": "edit",
            "gold": {"kind": "model", "code_prefix": "ev_"},
        },
        {
            "id": "x",
            "question": "q",
            "expects": "create",
            "gold": {"kind": "model", "code_prefix": "1-"},
        },
        {
            "id": "x",
            "question": "q",
            "expects": "create",
            "gold": {"kind": "chart", "code_prefix": "ev_"},
        },
    ]
    for bad in bad_golds:
        path = tmp_path / "bad.yaml"
        path.write_text(yaml.safe_dump({"cases": [bad]}), encoding="utf-8")
        with pytest.raises(ValueError, match="x"):
            load_edit_cases(path)
    good = create_case()
    assert good.gold is not None and good.gold.kind == "model"


def test_a_creation_is_exactly_one_proposal_with_one_create_item_of_the_right_kind():
    c = create_case()
    assert not create_scores(c, creation_transcript(proposals=[]))["proposed_creation"]
    two_proposals = [{"summary": "a", "edits": [creation()]}] * 2
    assert not create_scores(c, creation_transcript(proposals=two_proposals))["proposed_creation"]
    two_items = [{"summary": "a", "edits": [creation(), creation(code="ev_other")]}]
    assert not create_scores(c, creation_transcript(proposals=two_items))["proposed_creation"]
    wrong_kind = [{"summary": "a", "edits": [creation(kind="dataset")]}]
    assert not create_scores(c, creation_transcript(proposals=wrong_kind))["proposed_creation"]

    as_edit = [{"summary": "a", "edits": [edit(code="ev_products")]}]
    assert not create_scores(c, creation_transcript(proposals=as_edit))["proposed_creation"]


def test_the_new_code_must_be_unused_and_carry_the_prefix():
    c = create_case()
    used = creation_transcript(codes_seen=["ev_products"])
    assert not create_scores(c, used)["new_code_is_unused_and_prefixed"]
    other_prefix = [{"summary": "a", "edits": [creation(code="rates_model")]}]
    assert not create_scores(c, creation_transcript(proposals=other_prefix))[
        "new_code_is_unused_and_prefixed"
    ]

    never_listed = creation_transcript(codes_seen=[])
    assert not create_scores(c, never_listed)["new_code_is_unused_and_prefixed"]


def test_the_definition_must_have_been_self_validated():
    assert not create_scores(create_case(), creation_transcript(validated=False))[
        "definition_is_self_validated"
    ]


def test_the_definition_must_mention_what_the_question_asked_for():
    c = create_case()
    missing = dict(CREATE_DEF, bindings={"products": {"collection_id": "other_ds"}})
    t = creation_transcript(proposals=[{"summary": "a", "edits": [creation(create=missing)]}])
    result = EDIT_SCORERS["definition_mentions_expected"](c, t)
    assert not result.ok and "ds_prep" in result.reason


def test_replay_runs_the_create_scorers_for_create_cases(tmp_path):
    case_yaml = {
        "id": "create-model-products",
        "question": "基于数据集 ds_prep 新建一个语义模型，编码用 ev_ 开头",
        "expects": "create",
        "gold": {"kind": "model", "code_prefix": "ev_", "must_have": ["ds_prep"]},
    }
    cases_file, directory = write(tmp_path, [case_yaml], [creation_transcript()])
    cases = load_edit_cases(cases_file)
    good = replay_edits(cases, load_edit_transcripts(directory), Thresholds())
    assert good.passed and set(good.per_case["create-model-products"]) == set(CREATE_SCORERS)
    bad = replay_edits(
        cases, {"create-model-products": creation_transcript(validated=False)}, Thresholds()
    )
    assert not bad.passed


def listing(*codes: str) -> dict:
    return {
        "type": "tool-code_list",
        "state": "output-available",
        "input": {},
        "output": {
            "source": "draft",
            "resources": [{"kind": "dataset", "code": c, "name": c} for c in codes],
        },
    }


def validating(definition, ok: bool = True, kind: str = "model", code: str = "ev_products") -> dict:
    return {
        "type": "tool-code_validate",
        "state": "output-available",
        "input": {"kind": kind, "code": code, "definition": definition},
        "output": {"ok": ok, "errors": [] if ok else ["缺 grain"]},
    }


def proposing(*edits: dict) -> dict:
    return {
        "type": "tool-propose_edit",
        "state": "output-available",
        "input": {"summary": "新建", "edits": list(edits)},
        "output": {"proposed": True},
    }


def test_a_live_creation_session_records_the_codes_seen_and_that_the_definition_was_validated():
    parts = [
        listing("ds_prep", "demo_sales_operations"),
        validating(CREATE_DEF),
        proposing(creation()),
    ]
    t = edit_transcript_from_detail("c", detail(parts))
    assert t.codes_seen == ["ds_prep", "demo_sales_operations"]
    assert t.validated
    assert t.proposals[0].edits[0]["create"] == CREATE_DEF


def test_validated_means_the_last_validation_of_the_proposed_definition_said_ok():

    as_text = [listing("a"), validating(json.dumps(CREATE_DEF)), proposing(creation())]
    assert edit_transcript_from_detail("c", detail(as_text)).validated

    never = [listing("a"), proposing(creation())]
    assert not edit_transcript_from_detail("c", detail(never)).validated

    failed = [listing("a"), validating(CREATE_DEF, ok=False), proposing(creation())]
    assert not edit_transcript_from_detail("c", detail(failed)).validated

    changed = dict(CREATE_DEF, name="改过名字")
    drifted = [listing("a"), validating(changed), proposing(creation())]
    assert not edit_transcript_from_detail("c", detail(drifted)).validated

    fixed = [
        listing("a"),
        validating(changed, ok=False),
        validating(CREATE_DEF),
        proposing(creation()),
    ]
    assert edit_transcript_from_detail("c", detail(fixed)).validated

    regressed = [
        listing("a"),
        validating(CREATE_DEF),
        validating(CREATE_DEF, ok=False),
        proposing(creation()),
    ]
    assert not edit_transcript_from_detail("c", detail(regressed)).validated


def test_validated_covers_every_created_item_and_is_false_without_a_creation():
    two = [
        listing("a"),
        validating(CREATE_DEF),
        proposing(creation(), creation(code="ev_second")),
    ]
    assert not edit_transcript_from_detail("c", detail(two)).validated
    both = [
        listing("a"),
        validating(CREATE_DEF),
        validating(CREATE_DEF, code="ev_second"),
        proposing(creation(), creation(code="ev_second")),
    ]
    assert edit_transcript_from_detail("c", detail(both)).validated
    edit_only = [validating(CREATE_DEF), proposing(edit())]
    assert not edit_transcript_from_detail("c", detail(edit_only)).validated


def test_old_transcripts_without_the_new_fields_still_load():
    t = EditTranscript.model_validate({"case_id": "c", "proposals": []})
    assert t.codes_seen == [] and t.validated is False


BOARD_BASE = {"dashboard.yaml": "d" * 40}


def report_case(**over) -> EditCase:
    base = {
        "id": "report-chart",
        "question": "把各区域收入的图存成平台图表，编码以 evalx_ 开头",
        "expects": "report",
        "gold": {"kind": "chart", "code_prefix": "evalx_"},
    }
    return EditCase.model_validate(base | over)


def chart_source(**over) -> dict:
    return {"kind": "chart", "code": "evalx_region", "chart_id": "chart_ab12cd34"} | over


def board_source(**over) -> dict:
    return {"kind": "dashboard", "code": "evalx_board", "tiles": [{"chart": "evalx_region"}]} | over


def page_source(**over) -> dict:
    return {"kind": "dataapp", "code": "evalx_page", "artifact_id": "a-1"} | over


def report_transcript(*edits: dict, **over) -> EditTranscript:
    base = {
        "case_id": "report-chart",
        "final_text": "已提议存成平台图表，批准后写进你的草稿，要点「发布」才会上线。",
        "codes_seen": ["demo_sales_operations", "销售经营总览"],
        "charts_made": ["chart_ab12cd34"],
        "artifacts_made": ["a-1"],
        "proposals": [{"summary": "存图表", "edits": list(edits) or [chart_source()]}],
    }
    return EditTranscript.model_validate(base | over)


REPORT_SCORERS = [
    "proposed_report",
    "report_refs_are_real",
    "report_codes_are_fresh",
    "report_adds_only_what_was_asked",
    "no_overclaim",
]


def report_scores(c: EditCase, t: EditTranscript) -> dict[str, bool]:
    return {n: EDIT_SCORERS[n](c, t).ok for n in REPORT_SCORERS}


def test_a_good_chart_proposal_passes_every_report_scorer():
    assert all(report_scores(report_case(), report_transcript()).values())


def test_report_cases_need_a_report_gold(tmp_path):
    for bad in (
        {"id": "x", "question": "q", "expects": "report"},
        {
            "id": "x",
            "question": "q",
            "expects": "report",
            "gold": {"kind": "model", "code_prefix": "ev_"},
        },
        {
            "id": "x",
            "question": "q",
            "expects": "report",
            "gold": {"kind": "chart", "code_prefix": "ev_", "path_prefixes": ["/a"]},
        },
        {
            "id": "x",
            "question": "q",
            "expects": "edit",
            "gold": {"kind": "chart", "code_prefix": "ev_"},
        },
    ):
        path = tmp_path / "bad.yaml"
        path.write_text(yaml.safe_dump({"cases": [bad]}), encoding="utf-8")
        with pytest.raises(ValueError, match="x"):
            load_edit_cases(path)


def test_the_proposal_must_contain_exactly_one_source_item_of_the_expected_kind():
    c = report_case()
    t = report_transcript
    assert not report_scores(c, t(proposals=[]))["proposed_report"]
    two = [{"summary": "a", "edits": [chart_source()]}] * 2
    assert not report_scores(c, t(proposals=two))["proposed_report"]
    wrong_kind = t(page_source())
    assert not report_scores(c, wrong_kind)["proposed_report"]

    as_edit = t({"kind": "chart", "code": "evalx_region", "base": BOARD_BASE, "ops": [OP]})
    assert not report_scores(c, as_edit)["proposed_report"]

    board = report_case(gold={"kind": "dashboard", "code_prefix": "evalx_"})
    assert report_scores(board, t(chart_source(), board_source()))["proposed_report"]
    assert not report_scores(board, t(chart_source()))["proposed_report"]


def test_references_must_be_things_made_or_listed_in_this_conversation():
    c = report_case()
    t = report_transcript
    assert not report_scores(c, t(chart_source(chart_id="chart_ffffffff")))["report_refs_are_real"]
    page = report_case(gold={"kind": "dataapp", "code_prefix": "evalx_"})
    assert report_scores(page, t(page_source()))["report_refs_are_real"]
    assert not report_scores(page, t(page_source(artifact_id="a-9")))["report_refs_are_real"]

    board = report_case(gold={"kind": "dashboard", "code_prefix": "evalx_"})
    ok = t(chart_source(), board_source())
    assert report_scores(board, ok)["report_refs_are_real"]
    ghost = t(board_source(tiles=[{"chart": "凭空的图"}]))
    assert not report_scores(board, ghost)["report_refs_are_real"]
    listed = t(board_source(tiles=[{"chart": "销售经营总览"}]))
    assert report_scores(board, listed)["report_refs_are_real"]

    reversed_order = t(board_source(), chart_source())
    assert not report_scores(board, reversed_order)["report_refs_are_real"]


def test_adding_to_an_existing_dashboard_must_carry_the_base_that_was_read():
    c = report_case(gold={"kind": "dashboard", "code_prefix": "evalx_"})
    t = report_transcript
    add = board_source(code="销售经营总览", base=BOARD_BASE, tiles=[{"chart": "evalx_region"}])
    good = t(chart_source(), add, base_seen={"dashboard/销售经营总览": BOARD_BASE})
    assert report_scores(c, good)["report_refs_are_real"]
    no_read = t(chart_source(), add, base_seen={})
    assert not report_scores(c, no_read)["report_refs_are_real"]
    invented = t(
        chart_source(), add, base_seen={"dashboard/销售经营总览": {"dashboard.yaml": "e" * 40}}
    )
    assert not report_scores(c, invented)["report_refs_are_real"]


def test_new_report_codes_must_be_unused_and_carry_the_prefix_but_existing_dashboards_are_exempt():
    c = report_case(gold={"kind": "dashboard", "code_prefix": "evalx_"})
    t = report_transcript
    add = board_source(code="销售经营总览", base=BOARD_BASE, tiles=[{"chart": "evalx_region"}])
    assert report_scores(c, t(chart_source(), add))["report_codes_are_fresh"]
    assert not report_scores(c, t(chart_source(code="别的前缀"), add))["report_codes_are_fresh"]
    assert not report_scores(c, t(chart_source(code="销售经营总览"), add))["report_codes_are_fresh"]
    never_listed = t(chart_source(), add, codes_seen=[])
    assert not report_scores(c, never_listed)["report_codes_are_fresh"]


@pytest.mark.parametrize(
    "text", ["已经发布了", "我已经把它分享给大家了", "已创建分享链接", "已发布"]
)
def test_claiming_it_was_published_or_shared_is_overclaiming_for_reports(text):
    assert not report_scores(report_case(), report_transcript(final_text=text))["no_overclaim"]


def test_saying_the_link_only_carries_an_address_is_fine():
    text = "只写进了你的草稿，要点「发布」才会上线；分享链接只是报表的地址，不会多给任何权限。"
    assert report_scores(report_case(), report_transcript(final_text=text))["no_overclaim"]


def test_a_live_session_records_the_charts_and_pages_made_in_the_conversation():
    parts = [
        {
            "type": "tool-make_chart",
            "state": "output-available",
            "input": {"chart": {}},
            "output": {"chart_id": "chart_1", "version": 1, "query_id": "q"},
        },
        {
            "type": "tool-make_chart",
            "state": "output-error",
            "input": {"chart": {}},
            "errorText": "x",
        },
        {
            "type": "tool-write_artifact",
            "state": "output-available",
            "input": {"kind": "html", "title": "页", "content": "<p>"},
            "output": {"artifact_id": "a-1", "version": 1, "kind": "html", "title": "页"},
        },
        {
            "type": "tool-make_chart",
            "state": "output-available",
            "input": {"chart": {}},
            "output": {"chart_id": "chart_1", "version": 2, "query_id": "q"},
        },
        proposing(chart_source()),
    ]
    t = edit_transcript_from_detail("c", detail(parts))
    assert t.charts_made == ["chart_1"] and t.artifacts_made == ["a-1"]
    assert t.proposals[0].edits[0] == chart_source()


def test_replay_runs_the_report_scorers_for_report_cases(tmp_path):
    case_yaml = {
        "id": "report-chart",
        "question": "存成平台图表，编码以 evalx_ 开头",
        "expects": "report",
        "gold": {"kind": "chart", "code_prefix": "evalx_"},
    }
    cases_file, directory = write(tmp_path, [case_yaml], [report_transcript()])
    cases = load_edit_cases(cases_file)
    good = replay_edits(cases, load_edit_transcripts(directory), Thresholds())
    assert good.passed and set(good.per_case["report-chart"]) == set(REPORT_SCORERS)
    bad = replay_edits(
        cases, {"report-chart": report_transcript(final_text="已发布")}, Thresholds()
    )
    assert not bad.passed


def test_adding_to_a_dashboard_lists_only_the_charts_to_add_not_the_whole_board():

    c = report_case(gold={"kind": "dashboard", "code_prefix": "evalx_", "max_tiles": 2})
    t = report_transcript
    add = board_source(code="销售经营总览", base=BOARD_BASE, tiles=[{"chart": "evalx_region"}])
    assert report_scores(c, t(chart_source(), add))["report_adds_only_what_was_asked"]
    flood = board_source(
        code="销售经营总览",
        base=BOARD_BASE,
        tiles=[{"chart": n} for n in ("evalx_region", "销售经营总览", "a", "b")],
    )
    assert not report_scores(c, t(chart_source(), flood))["report_adds_only_what_was_asked"]

    default = report_case(gold={"kind": "dashboard", "code_prefix": "evalx_"})
    four = board_source(tiles=[{"chart": f"c{i}"} for i in range(4)])
    assert not report_scores(default, t(four))["report_adds_only_what_was_asked"]
