from __future__ import annotations

import asyncio
import json
import uuid
from collections.abc import Iterable
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal, cast

import yaml
from pydantic import BaseModel, ConfigDict, TypeAdapter, ValidationError
from pydantic_ai import ModelRetry
from pydantic_core import from_json

from evals.models import HERE, EditTranscript, Transcript
from evals.scorers import Score
from shuzi_assistant import craft_catalog, mcp_edits
from shuzi_assistant.artifacts import normalize_report, validate_report
from shuzi_assistant.chart import ChartSpec, normalize_chart, validate_chart
from shuzi_assistant.deck_layout import blocking, layout
from shuzi_assistant.deck_spec import DeckSpec, check_sources
from shuzi_assistant.local_tools import QueryInfo, build_local_toolset
from shuzi_assistant.memory_context import MemoryContext
from shuzi_assistant.memory_ops import MemoryChange, validate_change
from shuzi_assistant.models import MemoryRow, MemoryVersionRow
from shuzi_assistant.office_doc import OfficeReadError
from shuzi_assistant.office_ops import OfficeProposalError, check_view
from shuzi_assistant.office_ops import check as check_office
from shuzi_assistant.office_read import read_part
from shuzi_assistant.office_tools import parse
from shuzi_assistant.page_kit import DEFAULT_SOURCES, external_problems, kit_for_model
from shuzi_assistant.page_kit.checks import component_problems, normalize_components
from shuzi_assistant.page_kit.custom import LooseDraft, validate_draft
from shuzi_assistant.page_status import StatusBoard
from shuzi_assistant.proposals import Edits, check_proposal, json_problem, repair_edit_args
from shuzi_assistant.todo import TodoItem, apply_todos
from shuzi_assistant.tool_groups import GROUPS, check_groups, normalize_groups
from shuzi_assistant.toolsets import repair_query_args

CORPUS = HERE / "tool_failures.yaml"

OFFICE_FIXTURES = HERE.parent / "tests" / "fixtures" / "office"
_CHART = TypeAdapter(ChartSpec)
_CHANGE: TypeAdapter[Any] = TypeAdapter(MemoryChange)
_EDITS: TypeAdapter[Any] = TypeAdapter(Edits)
_DRAFT: TypeAdapter[Any] = TypeAdapter(LooseDraft)
_TODOS: TypeAdapter[list[TodoItem]] = TypeAdapter(list[TodoItem])


def _local_tool(name: str) -> Any:

    toolset = build_local_toolset(
        lookup=_no_query,
        chart_versions={},
        db=cast(Any, None),
        session_id=uuid.uuid4(),
        page_board=StatusBoard(),
    )
    return toolset.tools[name]


async def _no_query(_query_id: str | None) -> QueryInfo | None:
    return None


class Hint(BaseModel):
    model_config = ConfigDict(extra="forbid")

    hint: str


class NoSource(BaseModel):
    """能过，而且结果里的 `no_source` 提醒正好是这几块区域（空 = 不该提醒）：查到的数写进表格却没带
    source，批准后不能「刷新」。"""

    model_config = ConfigDict(extra="forbid")

    no_source: list[str]


class Entry(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    tool: Literal[
        "make_chart",
        "write_artifact",
        "cube_query",
        "load_memory",
        "propose_memory",
        "propose_edit",
        "propose_report_edit",
        "propose_model_edit",
        "page_kit",
        "propose_component",
        "office_read",
        "office_propose",
        "office_view",
        "office_commands",
        "cube_validate_query",
        "cube_sql",
        "load_tools",
        "todo_write",
        "page_status",
        "deck_create",
    ]
    request: dict[str, Any] = {}

    memories: list[str] = []

    office: str | None = None
    query_ids: list[str] = []

    query_cells: list[str] = []

    query_text: str | None = None

    todos: list[dict[str, Any]] = []

    passthrough: bool = False
    args: dict[str, Any] = {}

    raw_args: str | None = None
    expect: Literal["ok"] | Hint | NoSource


@dataclass
class CorpusReport:
    per_case: dict[str, dict[str, Score]]
    passed: bool
    pass_rate: float


def load_corpus(path: Path | None = None) -> list[Entry]:
    raw = yaml.safe_load((path or CORPUS).read_text(encoding="utf-8")) or {}
    return [Entry.model_validate(item) for item in raw.get("entries", [])]


def _memory(titles: list[str]) -> MemoryContext:
    notes = []
    for title in titles:
        row = MemoryRow(id=uuid.uuid4(), title=title, description="", enabled=True, bindings=[])
        notes.append(
            (
                row,
                MemoryVersionRow(memory_id=row.id, version=1, body=f"{title}的正文，{title}的说明"),
            )
        )
    return MemoryContext(None, notes, space_id=None, budget=6400, seen=set())


def _problems(entry: Entry) -> list[str]:

    if entry.tool == "make_chart":
        spec, _ = normalize_chart(_CHART.validate_python(entry.args["chart"]), entry.request)
        return validate_chart(spec, entry.request, 3)
    if entry.tool == "page_kit":
        try:
            kit_for_model(**entry.args)
        except ValueError as exc:
            return [str(exc)]
        return []
    if entry.tool == "write_artifact" and entry.args.get("kind") == "html":
        content, _ = normalize_components(entry.args["content"])
        return external_problems(content, DEFAULT_SOURCES) or component_problems(content)
    if entry.tool == "write_artifact":

        async def lookup(query_id: str | None) -> QueryInfo | None:
            return QueryInfo("q1", entry.request, [], 3) if query_id == "q1" else None

        async def check() -> list[str]:
            content, _ = await normalize_report(entry.args["content"], lookup)
            return await validate_report(content, lookup)

        return asyncio.run(check())
    if entry.tool == "propose_edit":
        args, _ = repair_edit_args(entry.args if entry.raw_args is None else entry.raw_args)
        if isinstance(args, str):
            try:
                args = from_json(args)
            except ValueError:
                return [json_problem(args)]
        try:
            edits = _EDITS.validate_python(args["edits"])
            check_proposal(args["summary"], edits)
        except (ValueError, ValidationError, ModelRetry) as exc:
            return [str(exc)]
        return []
    if entry.tool in ("propose_report_edit", "propose_model_edit"):
        group = cast(mcp_edits.Group, "report" if entry.tool == "propose_report_edit" else "model")
        try:
            mcp_edits.validate(group, entry.args["summary"], entry.args["edits"])
        except mcp_edits.ProposalError as exc:
            return [str(exc)]
        return []
    if entry.tool == "propose_memory":
        memory = _memory(entry.memories)
        try:
            change = _CHANGE.validate_python(entry.args["change"])
            validate_change(
                entry.args["summary"], change, general=None, work=memory.work, space_id="s1"
            )
        except (ValueError, ValidationError) as exc:
            return [str(exc)]
        return []
    if entry.tool == "propose_component":
        try:
            draft = _DRAFT.validate_python(entry.args["component"])
            validate_draft(draft, mine={}, team=set(), sources=DEFAULT_SOURCES)
        except (ValueError, ValidationError) as exc:
            return [str(exc)]
        return []
    if entry.tool == "office_commands":
        try:
            listing = craft_catalog.commands(entry.args.get("format", ""), entry.args.get("search"))
        except craft_catalog.CraftProposalError as exc:
            return [str(exc)]
        return [str(listing["note"])] if "note" in listing and not listing.get("groups") else []
    fmt_of = (entry.office or "").rsplit(".", 1)[-1]
    if entry.tool == "office_propose" and fmt_of in craft_catalog.APPS:
        runs = {q: entry.request for q in entry.query_ids}
        try:
            proposal = craft_catalog.check_proposal(
                fmt_of,
                entry.args["changes"],
                runs,
                set(entry.query_cells) or None,
                {q: entry.query_text for q in entry.query_ids} if entry.query_text else None,
            )
        except craft_catalog.CraftProposalError as exc:
            return [str(exc)]
        if isinstance(entry.expect, NoSource):
            got = (proposal.get("no_source") or {}).get("ranges", [])
            if got != entry.expect.no_source:
                return [f"no_source 提醒的是 {got}，应当是 {entry.expect.no_source}"]
        return []
    if entry.tool in ("office_read", "office_propose", "office_view"):
        assert entry.office, "Office 类用例要写 office（示例文件名）"
        data = (OFFICE_FIXTURES / entry.office).read_bytes()
        fmt = entry.office.rsplit(".", 1)[-1]
        doc = parse(fmt, data)
        try:
            if entry.tool == "office_read":
                read_part(doc, entry.args.get("range"), entry.args.get("slide"), 0)
            elif entry.tool == "office_view":
                assert not isinstance(doc, str), "Markdown 没有 office_view"
                check_view(
                    fmt,
                    doc,
                    entry.args.get("action", ""),
                    range_=entry.args.get("range"),
                    paragraph=entry.args.get("paragraph"),
                    slide=entry.args.get("slide"),
                    element=entry.args.get("element"),
                )
            else:
                assert isinstance(doc, str), "office_propose 的 Office 用例只有 Markdown 走这里"
                check_office(fmt, entry.args["changes"], doc)
        except (OfficeReadError, OfficeProposalError) as exc:
            return [str(exc)]
        return []
    if entry.tool == "load_tools":
        try:
            check_groups(normalize_groups(entry.args["groups"]), GROUPS)
        except ValueError as exc:
            return [str(exc)]
        return []
    if entry.tool == "todo_write":
        try:
            items = _TODOS.validate_python(entry.args["items"])
            apply_todos(items, bool(entry.args.get("merge", False)), entry.todos)
        except (ValueError, ValidationError) as exc:
            return [str(exc)]
        return []
    if entry.tool == "page_status":
        try:
            _local_tool("page_status").function_schema.validator.validate_python(entry.args)
        except ValidationError as exc:
            return [str(exc)]
        return []
    if entry.tool == "deck_create":
        try:
            deck = DeckSpec.model_validate(entry.args["spec"])
        except ValidationError as exc:
            return [str(exc)]
        runs = {q: entry.request for q in entry.query_ids}
        texts = {q: entry.query_text for q in entry.query_ids} if entry.query_text else None
        cells = set(entry.query_cells) or None
        found = check_sources(deck, runs, texts, cells) + layout(deck).findings
        return [f.message for f in blocking(found)]
    if entry.tool == "load_memory":
        try:
            _memory(entry.memories).load(entry.args["title"])
        except ModelRetry as retry:
            return [str(retry)]
        return []
    fixed, notes = repair_query_args(entry.tool, entry.args)
    if entry.passthrough and (fixed != entry.args or notes):
        return [f"平台照收的写法被助手改了：{'；'.join(notes) or fixed}"]
    query = fixed.get("query") or {}

    out = [f"query 里还有 {key}" for key in ("overlay", "post") if key in query]
    if not all(isinstance(d, str) for d in query.get("dimensions") or []):
        out.append("dimensions 里还有不是成员名的项")
    if "$param" in json.dumps(query):
        out.append("校验的查询里还有 $param")
    return out


def run_tool_failures(corpus: list[Entry] | None = None) -> CorpusReport:
    per_case: dict[str, dict[str, Score]] = {}
    for entry in corpus if corpus is not None else load_corpus():
        problems = _problems(entry)
        if entry.expect == "ok" or isinstance(entry.expect, NoSource):
            score = Score(not problems, "；".join(problems))
        else:
            said = "；".join(problems)
            score = Score(entry.expect.hint in said, f"报错里没有「{entry.expect.hint}」：{said}")
        per_case[entry.id] = {"replay": score}
    passes = [all(s.ok for s in scores.values()) for scores in per_case.values()]
    rate = sum(passes) / len(passes) if passes else 1.0
    return CorpusReport(per_case=per_case, passed=all(passes), pass_rate=rate)


@dataclass(frozen=True)
class ToolRates:
    attempts: int
    first_try: float
    final: float
    failed_turns: int


def rates(transcripts: Iterable[Transcript | EditTranscript]) -> ToolRates:
    attempts = first_ok = final_ok = failed_turns = 0
    for transcript in transcripts:
        failed_turns += transcript.turn_failed
        previous = None
        last_ok = True
        for call in transcript.tool_calls:
            retry = previous is not None and previous.tool == call.tool and not previous.ok
            if retry:
                final_ok += call.ok - last_ok
            else:
                attempts += 1
                first_ok += call.ok
                final_ok += call.ok
            last_ok = call.ok
            previous = call
    if not attempts:
        return ToolRates(0, 1.0, 1.0, failed_turns)
    return ToolRates(attempts, first_ok / attempts, final_ok / attempts, failed_turns)
