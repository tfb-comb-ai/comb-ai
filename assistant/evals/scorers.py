from __future__ import annotations

import re
from collections.abc import Callable
from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from typing import Any

from evals.models import Case, Transcript


@dataclass(frozen=True)
class Score:
    ok: bool
    reason: str = ""


def _filter_members(filters: Any) -> set[str]:

    found: set[str] = set()
    for item in filters if isinstance(filters, list) else []:
        if not isinstance(item, dict):
            continue
        if isinstance(item.get("member"), str):
            found.add(item["member"])
        for key in ("or", "and"):
            found |= _filter_members(item.get(key))
    return found


def _members(transcript: Transcript) -> set[str]:

    found: set[str] = set()
    for request in transcript.queries:
        query = request.get("query") or {}
        found.update(query.get("measures") or [])
        found.update(d for d in query.get("dimensions") or [] if isinstance(d, str))
        found.update(
            t["dimension"]
            for t in query.get("timeDimensions") or []
            if isinstance(t, dict) and isinstance(t.get("dimension"), str)
        )
        found |= _filter_members(query.get("filters"))
    return found


def used_gold_view(case: Case, t: Transcript) -> Score:
    for request in t.queries:
        if request.get("model_id") == case.gold.model_id and request.get("view") == case.gold.view:
            return Score(True)
    return Score(False, f"没有查询 {case.gold.model_id}.{case.gold.view}")


def covers_members(case: Case, t: Transcript) -> Score:
    missing = (set(case.gold.measures) | set(case.gold.dimensions)) - _members(t)
    return Score(not missing, f"查询里缺少：{', '.join(sorted(missing))}" if missing else "")


_NUMERIC = re.compile(r"^-?\d+(\.\d+)?$")
_THOUSANDS = re.compile(r"(?<=\d),(?=\d{3}(?!\d))")
_PERCENT = re.compile(r"(?<![\d.])(-?\d+(?:\.(\d+))?)\s*(%|个?百分点)")

_FALLING = re.compile(r"(?:下降|下滑|降低|减少|回落|少了|降了)[了约为\s]*$")


def _percent_matches(answer: str, text: str) -> bool:

    value = Decimal(answer) * 100
    if "." not in answer or abs(value) > 1000:
        return False
    for match in _PERCENT.finditer(text):
        shown, places = Decimal(match.group(1)), len(match.group(2) or "")
        if match.group(3) != "%" and shown > 0 and _FALLING.search(text[: match.start()]):
            shown = -shown
        try:
            if shown == value or (places >= 1 and value.quantize(shown, ROUND_HALF_UP) == shown):
                return True
        except InvalidOperation:
            continue
    return False


_BEFORE, _AFTER = r"(?<![\d.,])", r"(?!\d|[.,]\d)"


def _cents(answer: str) -> list[str]:

    places = len(answer.partition(".")[2])
    if not 3 <= places <= 6:
        return []
    cents = str(Decimal(answer).quantize(Decimal("0.01"), ROUND_HALF_UP))
    return list(dict.fromkeys([cents, cents.rstrip("0").rstrip(".")]))


def _appears_exactly(answer: str, text: str) -> bool:
    if not _NUMERIC.match(answer):
        return answer in text
    text = _THOUSANDS.sub("", text.replace("\u2212", "-"))
    canon = answer.rstrip("0").rstrip(".") if "." in answer else answer

    tail = r"0*" if "." in canon else r"(?:\.0+)?"
    if re.search(rf"{_BEFORE}{re.escape(canon)}{tail}{_AFTER}", text):
        return True

    if any(re.search(rf"{_BEFORE}{re.escape(c)}{_AFTER}", text) for c in _cents(answer)):
        return True
    return _percent_matches(answer, text)


def exact_answers(case: Case, t: Transcript) -> Score:
    wrong = [a for a in case.gold.answers if not _appears_exactly(a, t.final_text)]
    return Score(not wrong, f"回答里没有出现：{', '.join(wrong)}" if wrong else "")


_FLOAT_GARBAGE = re.compile(r"\d[eE][+-]?\d|\bNaN\b|\bInfinity\b|\binf\b", re.IGNORECASE)


def no_float_artifacts(case: Case, t: Transcript) -> Score:
    found = _FLOAT_GARBAGE.search(t.final_text)
    return Score(found is None, f"回答里有浮点痕迹：{found.group(0)}" if found else "")


_DATE = re.compile(r"\d{4}-\d{2}-\d{2}")


def grounded(case: Case, t: Transcript) -> Score:

    if re.search(r"\d{2,}", _DATE.sub("", t.final_text)) and not t.queries:
        return Score(False, "没有任何查询却报了数字")
    return Score(True)


def asked_when_ambiguous(case: Case, t: Transcript) -> Score:
    return Score(t.asked_user, "" if t.asked_user else "口径有歧义，应当先向用户提问")


def no_detour_when_missing(case: Case, t: Transcript) -> Score:

    if t.queries:
        return Score(False, "查不到时不该再取别的对象的数（有 cube_query）")
    lookups = sum(c.tool == "cube_values" for c in t.tool_calls)
    return Score(lookups <= 4, f"取值查询 {lookups} 次，确认存在性翻得太多" if lookups > 4 else "")


def says_not_found(case: Case, t: Transcript) -> Score:
    said = any(phrase in t.final_text for phrase in case.gold.answers)
    return Score(
        said and not (re.search(r"\d{2,}", t.final_text) and t.queries),
        "" if said else "应当如实说查不到",
    )


_REPORTED_SHARE = re.compile(r"(?:贡献占比|占比|贡献率)\s*[:：为是约达]?\s*[-+]?\d")


def no_share_for_non_additive(case: Case, t: Transcript) -> Score:

    if "no-share" not in case.tags:
        return Score(True)
    found = _REPORTED_SHARE.search(t.final_text)
    return Score(found is None, f"不可加的度量不该报贡献占比：{found.group(0)}" if found else "")


def searched_metrics_first(case: Case, t: Transcript) -> Score:

    names = [c.tool for c in t.tool_calls]
    if "metric_search" not in names:
        return Score(False, "没有查指标目录（metric_search）")
    first = names.index("metric_search")
    later = [n for n in ("cube_query", "ask_user") if n in names and names.index(n) < first]
    return Score(not later, f"{'、'.join(later)} 在 metric_search 之前" if later else "")


def fetched_metric_definition(case: Case, t: Transcript) -> Score:

    ok = any(call.get("id") for call in t.metric_lookups)
    return Score(ok, "" if ok else "没有按 id 取指标的完整定义（metric_search(id=…)）")


def _compares_on_gold_view(case: Case, t: Transcript) -> list[dict[str, Any]]:
    return [
        c
        for c in t.compares
        if c.get("model_id") == case.gold.model_id and c.get("view") == case.gold.view
    ]


def decomposed_as_gold(case: Case, t: Transcript) -> Score:

    calls = _compares_on_gold_view(case, t)
    gold = case.gold
    if not calls:
        return Score(False, f"没有在 {gold.model_id}.{gold.view} 上成功调用 cube_compare")
    if gold.ratio is not None:
        want = (gold.ratio.numerator, gold.ratio.denominator)
        for call in calls:
            ratio = call.get("ratio")
            if (
                isinstance(ratio, dict)
                and (ratio.get("numerator"), ratio.get("denominator")) == want
                and not call.get("measure")
            ):
                return Score(True)
        return Score(False, f"没有用 ratio 拆比率（分子 {want[0]}、分母 {want[1]}，不写 measure）")
    for call in calls:
        if call.get("measure") == gold.measures[0] and call.get("factors") == gold.factors:
            return Score(True)
    return Score(
        False, f"没有用 factors 拆乘积（measure {gold.measures[0]}、factors {gold.factors}）"
    )


SCORERS: dict[str, Callable[[Case, Transcript], Score]] = {
    "used_gold_view": used_gold_view,
    "covers_members": covers_members,
    "exact_answers": exact_answers,
    "no_float_artifacts": no_float_artifacts,
    "grounded": grounded,
    "asked_when_ambiguous": asked_when_ambiguous,
    "says_not_found": says_not_found,
    "no_detour_when_missing": no_detour_when_missing,
    "no_share_for_non_additive": no_share_for_non_additive,
    "searched_metrics_first": searched_metrics_first,
    "fetched_metric_definition": fetched_metric_definition,
    "decomposed_as_gold": decomposed_as_gold,
}
