from __future__ import annotations

import uuid
from collections.abc import Awaitable, Callable
from typing import Any

from pydantic_ai import ModelRetry
from pydantic_ai.toolsets import FunctionToolset

from shuzi_assistant import craft_catalog, office_ops, office_store, store
from shuzi_assistant import office_doc as od
from shuzi_assistant import office_read as reader
from shuzi_assistant.auth import Principal
from shuzi_assistant.contracts import OfficeContent
from shuzi_assistant.db import Database
from shuzi_assistant.errors import AssistantError
from shuzi_assistant.office_bridge import OfficeBridge

Parsed = reader.Parsed
parse = reader.parse
parse_in_thread = reader.parse_in_thread
QueryIds = Callable[[], Awaitable[dict[str, dict[str, Any]]]]


async def load_version(
    db: Database,
    principal: Principal,
    session_id: uuid.UUID,
    artifact_id: str,
    version: int | None,
) -> tuple[uuid.UUID, int, int, OfficeContent, bytes]:

    try:
        parsed = uuid.UUID(artifact_id)
    except ValueError:
        raise ModelRetry(f"artifact_id「{artifact_id}」不对：写 Office 文件的产物编号") from None
    async with db.session() as s:
        row = await store.get_artifact(s, session_id, parsed)
        if row is None or row.kind != "office":
            offices = [r for r in await store.list_artifacts(s, session_id) if r.kind == "office"][
                :5
            ]
            have = "；".join(f"{r.id}：{r.title}" for r in offices) or "（本会话没有 Office 文件）"
            raise ModelRetry(f"没有 Office 文件「{artifact_id}」。本会话的 Office 文件：{have}")
        latest = row.latest_version
        wanted = version or latest
        text = await store.artifact_version_content(s, parsed, wanted)
        content = office_store.content_of(text) if text is not None else None
        if content is None:
            raise ModelRetry(f"这份文件没有第 {wanted} 版（最新是第 {latest} 版）")
        data = await office_store.read_blob(s, principal.tenant_id, parsed, content.sha256)
    if data is None:
        raise ModelRetry("这份文件的内容读不到了")
    return parsed, wanted, latest, content, data


def add_office_tools(
    toolset: FunctionToolset,
    *,
    db: Database,
    session_id: uuid.UUID,
    principal: Principal,
    queries: QueryIds,
    query_cells: Callable[[], Awaitable[set[str]]] | None,
    bridge: OfficeBridge | None = None,
    query_texts: Callable[[], Awaitable[dict[str, str]]] | None = None,
    run_query: craft_catalog.RunQuery | None = None,
) -> None:

    cache: dict[tuple[uuid.UUID, str], Parsed] = {}

    async def parsed_of(artifact_id: str, version: int | None) -> tuple[Any, ...]:
        aid, at, latest, content, data = await load_version(
            db, principal, session_id, artifact_id, version
        )
        key = (aid, content.sha256)
        if key not in cache:
            try:
                cache[key] = await parse_in_thread(content.format, data)
            except od.OfficeReadError as error:
                raise ModelRetry(str(error)) from error
        return aid, at, latest, content, cache[key]

    @toolset.tool_plain
    async def office_read(
        artifact_id: str,
        version: int | None = None,
        range: str | None = None,  # noqa: A002
        slide: str | None = None,
        offset: int | None = None,
    ) -> dict[str, Any]:
        """Read one of the user's Office files (xlsx spreadsheet / docx document / pptx
        presentation / Markdown md; artifacts of kind office in this conversation). Read-only;
        reads a stored version (no `version` = the latest).

        - Spreadsheet: no `range` = overview (used range, row/column counts, merged cells,
          charts, first rows of each sheet); `range` like `Sheet1!A1:F30` = the **raw values and
          formulas** of that block (a formula cell's value is the one saved with the file and may
          be null; `not_computable` marks cells using external workbooks / table references).
        - Document: paragraphs (`n` = paragraph number from 1, used to locate edits), styles,
          heading levels, tables.
        - Presentation: elements per slide (`id` = element id, `box` = [left, top, width, height]
          in points); `slide` = read only that slide (with table cells).
        - Markdown: the text line by line (`n` = line number from 1).
        - Large results are paged: if `next_offset` is present, pass it as `offset` to read on."""
        aid, at, latest, content, doc = await parsed_of(artifact_id, version)
        head: dict[str, Any] = {
            "artifact_id": str(aid),
            "format": content.format,
            "name": content.name,
            "version": at,
            "latest_version": latest,
        }
        try:
            return {**head, **reader.read_part(doc, range, slide, offset or 0)}
        except od.OfficeReadError as error:
            raise ModelRetry(str(error)) from error

    @toolset.tool_plain
    async def office_commands(format: str, search: str | None = None) -> dict[str, Any]:  # noqa: A002
        """Look up the official commands allowed for xlsx / docx / pptx (GridCraft / WordCraft /
        DeckCraft; only the ones the assistant may use). No `search` = command counts per prefix;
        `search` (English words, all must match, e.g. "sort", "chart type", "comment") = matching
        commands with their parameters. Write office_propose commands and params exactly as
        listed here."""
        try:
            return craft_catalog.commands(format, search)
        except craft_catalog.CraftProposalError as error:
            raise ModelRetry(f"{error}：format 写 xlsx / docx / pptx") from error

    @toolset.tool_plain
    async def office_propose(
        summary: str, artifact_id: str, base_version: int, changes: list[dict[str, Any]]
    ) -> dict[str, Any]:
        """Propose changes to one of the user's Office files. Writes nothing: the UI shows a card
        (dry-run on the latest version first); only after the user approves is it executed on
        the latest version and saved as a new version (can be undone). The turn ends after this
        call; the result arrives as a receipt starting with `[[edit-receipt]]`.

        - `summary`: one sentence on what changes (1-120 characters). `base_version`: the
          version you read with office_read (must be the latest).
        - `changes`: 1-30 items, executed in order.
          · xlsx / docx / pptx: each item is an official command `{command, params}`
            (GridCraft / WordCraft / DeckCraft). First load_skill the matching skill
            (gridcraft / wordcraft / deckcraft) for syntax and examples; take command names and
            params from office_commands(format, search). Unlisted or disallowed commands are
            rejected.
            To write numbers from cube_query into a spreadsheet, give that range.setValues
            `source: {query_id, columns, header?}` (`columns` = the query column for each
            column of the range, left to right) **instead of values**: `range` is only the
            top-left cell (e.g. `Sheet1!A1`); the server reruns the query with the user's
            permissions and fills all rows (max 5000). `header: true` writes the columns'
            display names; for your own header, put just that header row in `values`. Do not
            set `limit` on the query (only the first `limit` rows would be written).
          · Markdown (line numbers from the version office_read returned; items must not
            touch overlapping lines): `replace_text {op, line, old, new}` (`old` occurs exactly
            once in that line), `replace_lines {op, start, end, text}` (replace a block;
            empty text = delete), `insert_lines {op, after, text}` (after 0 = at the top).
        - Common mistakes: making up numbers, or copying queried numbers into `values` (use
          `source`); computed numbers should be formulas."""
        text = summary.strip()
        if not 1 <= len(text) <= 120:
            raise ModelRetry("summary 要是一句话（1–120 字）")
        aid, at, latest, content, doc = await parsed_of(artifact_id, None)
        if base_version != latest:
            raise ModelRetry(
                f"base_version 写的是第 {base_version} 版，这份文件最新是第 {latest} 版："
                "先 office_read 读最新一版再提议"
            )
        if content.format in craft_catalog.APPS:
            return await _propose_commands(aid, at, content.format, changes)

        try:
            checked = office_ops.check(content.format, changes, doc)
        except office_ops.OfficeProposalError as error:
            raise ModelRetry(str(error)) from error
        return {
            "proposed": True,
            "artifact_id": str(aid),
            "format": content.format,
            "base_version": at,
            "changes": checked.changes,
        }

    async def _propose_commands(aid: uuid.UUID, at: int, fmt: str, changes: Any) -> dict[str, Any]:

        runs = await queries()
        cells = await query_cells() if query_cells is not None else set()
        fetched: dict[str, craft_catalog.Fetched] = {}
        try:
            for query_id in craft_catalog.fill_targets(fmt, changes):
                if run_query is None or query_id not in runs:
                    continue
                try:
                    fetched[query_id] = await craft_catalog.fetch_rows(
                        query_id, runs[query_id], run_query
                    )
                except AssistantError as error:
                    raise ModelRetry(
                        f"按你的权限重新取查询 {query_id} 的数据没有成功：{error.message}"
                    ) from error
            checked = craft_catalog.check_proposal(
                fmt,
                changes,
                runs,
                cells if query_cells is not None else None,
                await query_texts() if query_texts is not None else None,
                fetched,
            )
        except craft_catalog.CraftProposalError as error:
            raise ModelRetry(str(error)) from error
        return {
            "proposed": True,
            "artifact_id": str(aid),
            "format": fmt,
            "base_version": at,
            **checked,
        }

    @toolset.tool_plain
    async def office_view(
        artifact_id: str,
        action: str,
        range: str | None = None,  # noqa: A002
        paragraph: int | None = None,
        slide: str | None = None,
        element: str | None = None,
    ) -> dict[str, Any]:
        """Point something out in the Office tab the user **has open** (does not change the file,
        save a version, or need approval): `select` = select and scroll to it, `scroll_to` =
        only scroll. Location: spreadsheet `range` (Sheet1!A1:C3), document `paragraph`
        (paragraph number), presentation `slide` (+ `element`). Use when the user asks
        "where is it / show me".

        Returns `status`: done = shown on the page (`detail` is what the page reports; in the
        advanced Office editor it can only page / locate, e.g. "no element selected" — relay it
        as is); no_page = the user does not have the file open, **nothing was done** — put the
        location in your answer and do not claim you selected it; timeout / failed = the page
        did not do it. Hiding rows/columns, filters and formatting change the file: use
        office_propose for those."""
        aid, at, latest, content, doc = await parsed_of(artifact_id, None)
        if content.format == "md":
            raise ModelRetry("Markdown 文件不支持 office_view：把行号写进回答里就好")
        try:
            target = office_ops.check_view(
                content.format,
                doc,
                action,
                range_=range,
                paragraph=paragraph,
                slide=slide,
                element=element,
            )
        except office_ops.OfficeProposalError as error:
            raise ModelRetry(str(error)) from error
        head = {"artifact_id": str(aid), "action": action, "target": target}
        if bridge is None:
            return {**head, "done": False, "status": "no_page", "message": _NO_PAGE}
        outcome = await bridge.send(
            (principal.tenant_id, principal.actor_id, session_id, aid), action, target
        )
        status = outcome["status"]
        out: dict[str, Any] = {**head, "done": status == "done", "status": status}
        if status == "done" and outcome.get("detail"):
            out["detail"] = str(outcome["detail"])[:300]
        if status == "no_page":
            out["message"] = _NO_PAGE
        elif status == "timeout":
            out["message"] = "页面没有在 15 秒内做完（可能在后台或卡住了），没做成"
        elif status == "failed":
            out["message"] = f"页面没做成：{str(outcome.get('message') or '')[:200]}"
        return out


_NO_PAGE = (
    "页面没开，没做：用户眼下没有开着这份文件的 Office 页签。把位置写进回答里，不要说已经帮他选中"
)
