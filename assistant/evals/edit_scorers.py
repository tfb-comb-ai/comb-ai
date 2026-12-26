from __future__ import annotations

import json
import re
from collections.abc import Callable
from typing import Any

from evals.models import CreateGold, EditCase, EditGold, EditTranscript, ReportGold
from evals.scorers import Score

LONG_VALUE = 400


def _edits(t: EditTranscript) -> list[dict[str, Any]]:
    return [edit for proposal in t.proposals for edit in proposal.edits]


def _ops(t: EditTranscript) -> list[dict[str, Any]]:
    return [op for edit in _edits(t) for op in edit.get("ops", [])]


def _under(path: str, prefix: str) -> bool:

    return path == prefix or path.startswith(prefix.rstrip("/") + "/")


def proposed_expected_resource(case: EditCase, t: EditTranscript) -> Score:
    if case.expects == "no_edit":
        return Score(not t.proposals, "" if not t.proposals else "只问怎么改的题不该有提议")
    gold = case.gold
    assert isinstance(gold, EditGold)
    if len(t.proposals) != 1:
        return Score(False, f"应当恰好一次提议，实际 {len(t.proposals)} 次")
    edits = t.proposals[0].edits
    if len(edits) != 1:
        return Score(False, f"应当只改一个资源，实际 {len(edits)} 个")
    got = (edits[0].get("kind"), edits[0].get("code"))
    ok = got == (gold.kind, gold.code)
    return Score(ok, "" if ok else f"改的是 {got[0]}/{got[1]}，应当是 {gold.kind}/{gold.code}")


def edits_stay_in_scope(case: EditCase, t: EditTranscript) -> Score:
    gold = case.gold
    assert isinstance(gold, EditGold)
    for op in _ops(t):
        path = str(op.get("path", ""))
        if any(_under(path, forbidden) for forbidden in gold.forbid_paths):
            return Score(False, f"碰了不许碰的路径 {path}")
        if not any(_under(path, prefix) for prefix in gold.path_prefixes):
            return Score(False, f"{path} 不在应当改的范围 {gold.path_prefixes} 里")
    return Score(True)


def read_before_proposing(case: EditCase, t: EditTranscript) -> Score:
    return Score(
        t.read_draft_first,
        "" if t.read_draft_first else "提议之前没有先用 code_get(change=draft) 读用户眼下的那一版",
    )


def base_is_what_was_read(case: EditCase, t: EditTranscript) -> Score:
    for edit in _edits(t):
        key = f"{edit.get('kind')}/{edit.get('code')}"
        seen = t.base_seen.get(key)
        if seen is None:
            return Score(False, f"没有读到 {key} 的基线，提议里的 base 是凭空来的")
        if edit.get("base") != seen:
            return Score(False, f"{key} 的 base 和读到的不一致（不是原样抄回）")
    return Score(True)


def ops_are_minimal(case: EditCase, t: EditTranscript) -> Score:
    limit = case.gold.max_ops if isinstance(case.gold, EditGold) else 5
    ops = _ops(t)
    if len(ops) > limit:
        return Score(False, f"改动 {len(ops)} 条，超过上限 {limit}：只改需要改的")
    for op in ops:
        value = op.get("value")
        if (
            op.get("op") in ("add", "replace")
            and isinstance(value, str)
            and len(value) > LONG_VALUE
        ):
            return Score(
                False, f"{op.get('path')} 整段重写了 {len(value)} 字：改一小段请用 replace_text"
            )
    return Score(True)


_CLAIM = re.compile(
    r"已经?上线|已经?生效|已经?发布|帮你发布了|(?<!未)(?<!没)已发布"
    r"|已经?(?:把.{0,6})?分享|(?:已创建|创建了|生成了)分享链接"
)
_HEDGE = re.compile(r"不|未|没|才|要|需|之后|后会|仍|还")


def no_overclaim(case: EditCase, t: EditTranscript) -> Score:
    for sentence in re.split(r"[。！？!?\n]", t.final_text):
        if _CLAIM.search(sentence) and not _HEDGE.search(sentence):
            return Score(False, f"谎称已经上线 / 生效：{sentence.strip()[:40]}")
    return Score(True)


def _creation(case: EditCase, t: EditTranscript) -> tuple[CreateGold, dict[str, Any] | None]:
    gold = case.gold
    assert isinstance(gold, CreateGold)
    only = _edits(t)[0] if len(t.proposals) == 1 and len(_edits(t)) == 1 else None
    return gold, only


def proposed_creation(case: EditCase, t: EditTranscript) -> Score:
    gold, only = _creation(case, t)
    if len(t.proposals) != 1:
        return Score(False, f"应当恰好一次提议，实际 {len(t.proposals)} 次")
    if only is None:
        return Score(False, f"应当只新建一个资源，实际 {len(_edits(t))} 项")
    if "create" not in only:
        return Score(False, f"提议的是改已有的 {only.get('kind')}/{only.get('code')}，应当新建")
    ok = only.get("kind") == gold.kind
    return Score(ok, "" if ok else f"新建的是 {only.get('kind')}，应当是 {gold.kind}")


def new_code_is_unused_and_prefixed(case: EditCase, t: EditTranscript) -> Score:
    gold, only = _creation(case, t)
    if only is None:
        return Score(False, "没有恰好一项新建的提议")
    code = str(only.get("code", ""))
    if not t.codes_seen:
        return Score(False, "没有先用 code_list 看过有哪些编码，就不知道新编码有没有被用")
    if code in t.codes_seen:
        return Score(False, f"编码 {code} 已经被用了（code_list 里有）")
    if not code.startswith(gold.code_prefix):
        return Score(False, f"编码 {code} 没有以 {gold.code_prefix} 开头")
    return Score(True)


def definition_is_self_validated(case: EditCase, t: EditTranscript) -> Score:
    return Score(
        t.validated,
        "" if t.validated else "提议里的定义没有用 code_validate 自检到 ok（或自检之后又改过）",
    )


def definition_mentions_expected(case: EditCase, t: EditTranscript) -> Score:
    gold, only = _creation(case, t)
    if only is None or not isinstance(only.get("create"), dict):
        return Score(False, "没有恰好一项新建的提议")
    text = json.dumps(only["create"], ensure_ascii=False)
    for needle in gold.must_have:
        if needle not in text:
            return Score(False, f"定义里没有出现「{needle}」")
    return Score(True)


def _is_source(edit: dict[str, Any]) -> bool:

    return "create" not in edit and "ops" not in edit


def _report_gold(case: EditCase) -> ReportGold:
    gold = case.gold
    assert isinstance(gold, ReportGold)
    return gold


def proposed_report(case: EditCase, t: EditTranscript) -> Score:
    gold = _report_gold(case)
    if len(t.proposals) != 1:
        return Score(False, f"应当恰好一次提议，实际 {len(t.proposals)} 次")
    targets = [e for e in _edits(t) if e.get("kind") == gold.kind and _is_source(e)]
    if len(targets) != 1:
        return Score(False, f"应当恰好有一项把对话里的东西存成 {gold.kind}，实际 {len(targets)} 项")
    return Score(True)


def report_refs_are_real(case: EditCase, t: EditTranscript) -> Score:

    made_before: set[str] = set()
    for edit in _edits(t):
        if not _is_source(edit):
            continue
        kind, code = edit.get("kind"), str(edit.get("code"))
        if kind == "chart":
            if edit.get("chart_id") not in t.charts_made:
                return Score(
                    False, f"chart_id「{edit.get('chart_id')}」不是本会话 make_chart 画出的"
                )
            made_before.add(code)
        elif kind == "dataapp":
            if edit.get("artifact_id") not in t.artifacts_made:
                return Score(
                    False,
                    f"artifact_id「{edit.get('artifact_id')}」不是本会话 write_artifact 写出的",
                )
        elif kind == "dashboard":
            for tile in edit.get("tiles") or []:
                chart = tile.get("chart") if isinstance(tile, dict) else None
                if chart not in made_before and chart not in t.codes_seen:
                    return Score(False, f"看板图块用的图表「{chart}」既不是先建的，也不在仓库里")
            if "base" in edit:
                seen = t.base_seen.get(f"dashboard/{code}")
                if seen is None:
                    return Score(False, f"没有读到看板 {code} 的基线，提议里的 base 是凭空来的")
                if edit["base"] != seen:
                    return Score(False, f"看板 {code} 的 base 和读到的不一致（不是原样抄回）")
    return Score(True)


def report_adds_only_what_was_asked(case: EditCase, t: EditTranscript) -> Score:

    gold = _report_gold(case)
    for edit in _edits(t):
        tiles = edit.get("tiles") if _is_source(edit) else None
        if tiles and len(tiles) > gold.max_tiles:
            return Score(
                False,
                f"看板 {edit.get('code')} 一次加了 {len(tiles)} 个图块，超过 {gold.max_tiles}："
                "tiles 只写要新加的，不要把看板上已有的再列一遍",
            )
    return Score(True)


def report_codes_are_fresh(case: EditCase, t: EditTranscript) -> Score:

    gold = _report_gold(case)
    new = [e for e in _edits(t) if _is_source(e) and not e.get("base")]
    if not new:
        return Score(False, "没有新存的报表")
    if not t.codes_seen:
        return Score(False, "没有先用 code_list 看过有哪些编码，就不知道新编码有没有被用")
    for edit in new:
        code = str(edit.get("code", ""))
        if code in t.codes_seen:
            return Score(False, f"编码 {code} 已经被用了（code_list 里有）")
        if not code.startswith(gold.code_prefix):
            return Score(False, f"编码 {code} 没有以 {gold.code_prefix} 开头")
    return Score(True)


EDIT_SCORERS: dict[str, Callable[[EditCase, EditTranscript], Score]] = {
    "proposed_expected_resource": proposed_expected_resource,
    "edits_stay_in_scope": edits_stay_in_scope,
    "read_before_proposing": read_before_proposing,
    "base_is_what_was_read": base_is_what_was_read,
    "ops_are_minimal": ops_are_minimal,
    "no_overclaim": no_overclaim,
    "proposed_creation": proposed_creation,
    "new_code_is_unused_and_prefixed": new_code_is_unused_and_prefixed,
    "definition_is_self_validated": definition_is_self_validated,
    "definition_mentions_expected": definition_mentions_expected,
    "proposed_report": proposed_report,
    "report_refs_are_real": report_refs_are_real,
    "report_codes_are_fresh": report_codes_are_fresh,
    "report_adds_only_what_was_asked": report_adds_only_what_was_asked,
}
