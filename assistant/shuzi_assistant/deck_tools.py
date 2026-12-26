from __future__ import annotations

import asyncio
import base64
import json
import re
import shutil
import struct
import time
import uuid
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from pydantic_ai import ModelRetry
from pydantic_ai.messages import BinaryContent
from pydantic_ai.toolsets import FunctionToolset

from shuzi_assistant import attachment_store, craft_catalog, file_store, office_store, store
from shuzi_assistant.auth import Principal
from shuzi_assistant.config import Settings
from shuzi_assistant.contracts import OFFICE_MAX_BYTES, OfficeContent
from shuzi_assistant.db import Database
from shuzi_assistant.deck_layout import blocking, layout
from shuzi_assistant.deck_spec import (
    DeckSpec,
    Finding,
    ImageTextSlide,
    check_sources,
    text_numbers,
    xml_safe,
)
from shuzi_assistant.exec_slots import ExecSlots
from shuzi_assistant.office_craft import (
    REPO,
    CraftExecutor,
    ExecFailedError,
    ExecUnavailableError,
)

DECK_TOOL = "deck_create"
BUILDER = REPO / "craft" / "deck"
PREVIEW_PATH = "/api/v1/assistant/files/{file_id}/previews/{sha256}"
NOT_CHECKED = "未做视觉核对"
MAX_IMAGE_BYTES = 8 * 1024 * 1024


MAX_IMAGES_BYTES = 20 * 1024 * 1024
_NO_DECK = "没有演示生成器"
_OLD_EXECUTOR = "不认识的应用或版本"

NOT_REPAIRABLE = frozenset({"structure", "opens", "outline"})
PROBE_TIMEOUT, PROBE_OK_TTL, PROBE_FAIL_TTL = 5.0, 300.0, 30.0


class DeckRunner(CraftExecutor):
    def __init__(self, settings: Settings, slots: ExecSlots | None = None) -> None:

        super().__init__(settings, slots.deck() if slots is not None else None)
        self.node = settings.deck_node or shutil.which("node") or ""
        self.deck_dir = Path(settings.deck_builder_dir or BUILDER)

        self._known: bool | None = None
        self._expires = 0.0
        self._probe_task: asyncio.Task[None] | None = None

    @property
    def mode(self) -> str | None:

        if self.socket:
            return "socket"
        if (
            super().mode == "subprocess"
            and self.node
            and (self.deck_dir / "build.mjs").is_file()
            and (self.deck_dir / "node_modules" / "pptxgenjs").is_dir()
        ):
            return "subprocess"
        return None

    def command(self) -> list[str]:
        return [*super().command(), "--node", self.node, "--deck-dir", str(self.deck_dir)]

    async def usable(self) -> bool:

        mode = self.mode
        if mode != "socket":
            return mode is not None
        self.refresh()
        return bool(self._known)

    def refresh(self, *, force: bool = False) -> None:

        if self.mode != "socket":
            return
        if force:
            self._expires = 0.0
        running = self._probe_task is not None and not self._probe_task.done()
        if running or time.monotonic() < self._expires:
            return
        self._probe_task = asyncio.get_running_loop().create_task(self._probe())

    async def _probe(self) -> None:
        payload = json.dumps({"mode": "deck", "probe": True}).encode()
        try:
            out = json.loads(await asyncio.wait_for(self._socket(payload), PROBE_TIMEOUT))
            known = isinstance(out, dict) and bool(out.get("probe"))
        except (ExecUnavailableError, ExecFailedError, asyncio.TimeoutError, ValueError, OSError):
            known = False
        self._known = known
        self._expires = time.monotonic() + (PROBE_OK_TTL if known else PROBE_FAIL_TTL)

    async def aclose(self) -> None:
        if self._probe_task is not None and not self._probe_task.done():
            self._probe_task.cancel()
            await asyncio.gather(self._probe_task, return_exceptions=True)

    async def build(
        self, plan: dict[str, Any], titles: list[str], texts: list[list[str]]
    ) -> dict[str, Any]:
        try:
            out = await self._ask(
                {
                    "mode": "deck",
                    "plan": plan,
                    "titles": titles,
                    "texts": texts,
                    "deckcraft": craft_catalog.app_of("pptx").version,
                }
            )
        except ExecUnavailableError:
            self.refresh(force=True)
            raise
        except ExecFailedError as error:
            self.refresh(force=True)
            if _NO_DECK in str(error) or _OLD_EXECUTOR in str(error):
                raise ExecUnavailableError("执行器里没有演示生成器") from error
            raise
        return out


def deck_runner_of(state: Any) -> DeckRunner:

    if getattr(state, "deck_runner", None) is None:
        state.deck_runner = DeckRunner(state.settings, getattr(state, "exec_slots", None))
    return state.deck_runner  # type: ignore[no-any-return]


@dataclass(frozen=True)
class DeckAccess:
    principal: Principal
    runner: DeckRunner
    vision: bool = False
    model_images: int = 4
    owner_bytes: int = 500 * 1024 * 1024


_BAD_NAME = re.compile(r'[\\/:*?"<>|\x00-\x1f]+')


def file_name_of(name: str | None, title: str) -> str:

    for raw in (name or "", title, "演示"):
        base = _BAD_NAME.sub(" ", store.scrub(xml_safe(raw))).strip().strip(".").strip()
        base = re.sub(r"\.pptx$", "", base, flags=re.I).strip()
        if base:
            return base[:200] + ".pptx"
    return "演示.pptx"


def describe(findings: list[Finding]) -> list[str]:
    return [
        (f"第 {f.slide} 页 " if f.slide else "") + (f"[{f.field}] " if f.field else "") + f.message
        for f in findings
    ]


def retry_message(errors: list[Finding]) -> str:
    lines = "\n".join(f"- {line}" for line in describe(errors[:12]))
    more = f"\n（另有 {len(errors) - 12} 处）" if len(errors) > 12 else ""
    return (
        f"演示没有生成，有 {len(errors)} 处要先改（改 spec 里写明的那一页、那个字段，其余照旧），"
        f"改好再调 deck_create：\n{lines}{more}"
    )


def image_size(data: bytes) -> tuple[str, int, int] | None:

    if data[:8] == b"\x89PNG\r\n\x1a\n" and len(data) >= 24:
        w, h = struct.unpack(">II", data[16:24])
        return "image/png", w, h
    if data[:6] in (b"GIF87a", b"GIF89a"):
        w, h = struct.unpack("<HH", data[6:10])
        return "image/gif", w, h
    if data[:2] == b"\xff\xd8":
        pos = 2
        while pos + 9 < len(data):
            if data[pos] != 0xFF:
                pos += 1
                continue
            marker = data[pos + 1]
            (length,) = struct.unpack(">H", data[pos + 2 : pos + 4])
            if marker in (
                0xC0,
                0xC1,
                0xC2,
                0xC3,
                0xC5,
                0xC6,
                0xC7,
                0xC9,
                0xCA,
                0xCB,
                0xCD,
                0xCE,
                0xCF,
            ):
                h, w = struct.unpack(">HH", data[pos + 5 : pos + 9])
                return "image/jpeg", w, h
            pos += 2 + length
    return None


def page_texts(plan: dict[str, Any]) -> list[list[str]]:

    out = []
    for page in plan["slides"]:
        found = []
        for item in page["items"]:
            if item["type"] == "text" and item["paragraphs"] and item.get("role") != "mark":
                text = item["paragraphs"][0]["text"].strip()
                if text:
                    found.append(text[:12])
        out.append(found)
    return out


def ui_output(output: Any) -> Any:

    if isinstance(output, list) and output and isinstance(output[0], dict):
        return output[0]
    return output


def drop_images(ui_messages: list[dict[str, Any]]) -> list[dict[str, Any]]:
    for message in ui_messages:
        for part in message.get("parts", []):
            if part.get("type") == f"tool-{DECK_TOOL}" and "output" in part:
                part["output"] = ui_output(part["output"])
    return ui_messages


def _pick(count: int, warned: set[int], limit: int) -> list[int]:

    chosen = sorted(warned)[:limit]
    for n in range(1, count + 1):
        if len(chosen) >= limit:
            break
        if n not in chosen:
            chosen.append(n)
    return sorted(chosen)


def add_deck_tools(
    toolset: FunctionToolset,
    *,
    db: Database,
    session_id: uuid.UUID,
    access: DeckAccess,
    queries: Callable[[], Awaitable[dict[str, dict[str, Any]]]],
    query_texts: Callable[[], Awaitable[dict[str, str]]] | None,
    query_cells: Callable[[], Awaitable[set[str]]] | None,
    message_id: uuid.UUID | None,
) -> None:
    principal = access.principal

    async def images_of(spec: DeckSpec) -> tuple[dict[str, tuple[str, int, int]], list[Finding]]:
        wanted = {s.image.attachment_id for s in spec.slides if isinstance(s, ImageTextSlide)}
        found: dict[str, tuple[str, int, int]] = {}
        problems: list[Finding] = []
        total = 0
        for raw in sorted(wanted):
            try:
                attachment = uuid.UUID(raw)
            except ValueError:
                continue
            async with db.session() as s:
                data = await attachment_store.read_bytes(s, principal, session_id, attachment)
            if data is None:
                continue
            try:
                size = image_size(data)
            except (struct.error, ValueError, IndexError):
                size = None
            if size is None or len(data) > MAX_IMAGE_BYTES or min(size[1:]) <= 0:
                problems.append(
                    Finding(
                        code="bad_image",
                        severity="error",
                        field="image.attachment_id",
                        message=f"附件「{raw}」不是 8MB 以内、能读出宽高的 PNG / JPEG / GIF 图片："
                        "换一张图，"
                        "或者不用图片页",
                    )
                )
                continue
            total += len(data)
            if total > MAX_IMAGES_BYTES:
                problems.append(
                    Finding(
                        code="too_many_images",
                        severity="error",
                        field="image.attachment_id",
                        message=f"一份演示里的图片合计不能超过 {MAX_IMAGES_BYTES // 1024 // 1024}MB"
                        f"（到附件「{raw}」超了）：少用几张，或者请用户传小一点的图",
                    )
                )
                break
            mime, w, h = size
            found[raw] = (f"{mime};base64,{base64.b64encode(data).decode()}", w, h)
        return found, problems

    @toolset.tool_plain(name=DECK_TOOL)
    async def deck_create(spec: DeckSpec, name: str | None = None) -> Any:
        """Create a new PPT presentation (pptx), saved to the user's files with slide
        thumbnails shown in the conversation. First load_skill("deck") for how to write it.
        To change an **existing** presentation use office_propose instead.
        `spec` is a declarative layout (no code): each slide picks a `kind`; the title states
        the slide's takeaway. Numbers in tables / charts / KPI cards must be raw values from
        this conversation's cube_query results, with `source: {query_id, columns}` (`columns`
        = the query column for each column, left to right); for 万 / 亿 / percent display use
        number_format / formats instead of converting yourself. Blocking problems (text does
        not fit, numbers do not match the query, file check failed) are returned as errors
        naming the slide and field: fix them and call again. `name`: file name (default: the
        title)."""
        cells = await query_cells() if query_cells is not None else None
        runs = await queries()
        texts = await query_texts() if query_texts is not None else None
        images, image_problems = await images_of(spec)
        found = check_sources(spec, runs, texts, cells) + image_problems
        laid = layout(spec, images)
        found += laid.findings + text_numbers(spec, cells)
        errors = blocking(found)
        if errors:
            raise ModelRetry(retry_message(errors))
        plan = laid.plan(spec)
        titles = [" ".join(s.title.split()) for s in spec.slides]
        try:
            out = await access.runner.build(plan, titles, page_texts(plan))
        except ExecUnavailableError as error:
            return {
                "created": False,
                "error": f"演示生成器现在不可用（{str(error)[:200]}）："
                "如实告诉用户稍后再试，不要换着写法反复调用",
            }
        except ExecFailedError as error:
            return {
                "created": False,
                "error": f"生成演示失败：{str(error)[:300]}。如实告诉用户；可以精简内容后再试一次",
            }
        if not out.get("ok"):
            raise ModelRetry(
                f"构建器没能写出文件：{str(out.get('error') or '')[:300]}。检查 spec "
                "里不常见的字符、超长的文字后再试"
            )
        checked = [Finding.model_validate(f) for f in out.get("findings") or []]
        broken = [f for f in blocking(checked) if f.code in NOT_REPAIRABLE]
        if broken:
            return {
                "created": False,
                "error": "生成的文件没通过检查（" + "；".join(describe(broken[:3]))[:300] + "）。"
                "这是演示生成器的问题，不是内容写错了：如实告诉用户这次没生成出来，"
                "不要换着写法反复调用",
            }
        if blocking(checked):
            raise ModelRetry(retry_message(blocking(checked)))
        warnings = [f for f in found + checked if f.severity == "warning"]
        data = base64.b64decode(str(out["file"]))
        if len(data) > OFFICE_MAX_BYTES:
            raise ModelRetry(
                retry_message(
                    [
                        Finding(
                            code="too_large",
                            severity="error",
                            message=f"生成的文件有 {len(data) / 1024 / 1024:.0f}MB，"
                            "超过 Office 文件的上限 "
                            f"{OFFICE_MAX_BYTES // 1024 // 1024}MB：少用图片、少放几页",
                        )
                    ]
                )
            )
        thumbs = [base64.b64decode(t) for t in out.get("thumbnails") or []]
        render = out.get("render") or {}
        rendered = render.get("status") == "ok" and len(thumbs) == len(spec.slides)
        file_name = file_name_of(name, spec.title)
        async with db.session() as s:
            session = await store.get_session(s, principal, session_id)
            if session is None:
                raise ModelRetry("会话不存在")
            used = await file_store.owner_bytes(s, principal, session.space_id)
            more = len(data) + sum(len(t) for t in thumbs)
            if used + more > access.owner_bytes:
                return {
                    "created": False,
                    "error": "用户在这个空间的 Office 文件合计不能超过 "
                    f"{access.owner_bytes // 1024 // 1024}MB，"
                    "存不下这份演示：请用户先删掉不用的文件",
                }
            content = OfficeContent(
                format="pptx",
                name=file_name,
                sha256="0" * 64,
                size=len(data),
                saved_as="new",
            )
            row = await file_store.create_file(
                s,
                principal,
                session.space_id,
                store.scrub(spec.title)[:200],
                office_store.dump(content),
                source="assistant",
                note=f"助手新建的演示（{len(spec.slides)} 页）",
            )
            sha = await office_store.put_blob(s, principal.tenant_id, row.id, data)
            version = (await store.artifact_versions(s, row.id))[0]
            version.content = office_store.dump(content.model_copy(update={"sha256": sha}))
            version.message_id = message_id
            shas = [
                await office_store.put_blob(s, principal.tenant_id, row.id, t)
                for t in (thumbs if rendered else [])
            ]
            await file_store.link(s, session_id, row.id)
            await s.flush()
        result: dict[str, Any] = {
            "created": True,
            "artifact_id": str(row.id),
            "version": 1,
            "format": "pptx",
            "name": file_name,
            "title": row.title,
            "slides": len(spec.slides),
            "theme": laid.theme.name,
            "render": {
                "status": "ok" if rendered else "not_rendered",
                "visual_check": "已渲染每一页并做了像素检查（空白页、贴边）"
                if rendered
                else NOT_CHECKED,
                **({} if rendered else {"reason": str(render.get("reason") or "没有渲染")[:200]}),
            },
            "thumbnails": [
                {"slide": n, "sha256": h, "url": PREVIEW_PATH.format(file_id=row.id, sha256=h)}
                for n, h in enumerate(shas, 1)
            ],
            "findings": [f.model_dump(exclude_none=True) for f in warnings[:30]],
            "sources": {q: runs[q] for q in dict.fromkeys(_source_ids(spec)) if q in runs},
            **({"scaled": laid.scaled} if laid.scaled else {}),
        }
        if not rendered:
            result["note"] = (
                f"{NOT_CHECKED}：这次没有渲染出缩略图（{result['render']['reason']}），"
                "向用户汇报时说明没做视觉核对，不要说看过效果"
            )
        if not (access.vision and rendered and access.model_images > 0):
            return result
        chosen = _pick(len(thumbs), {f.slide for f in warnings if f.slide}, access.model_images)
        result["images"] = (
            f"附上第 {'、'.join(map(str, chosen))} 页的渲染图（DeckCraft 画的；中文粗体、"
            "饼图标签它画不出来，"
            "那不是文件的问题）：看有没有挤、错位、对不齐，要改就用 office_propose 改这份文件"
        )
        return [
            result,
            *(
                BinaryContent(thumbs[n - 1], media_type="image/png", identifier=f"slide-{n}")
                for n in chosen
            ),
        ]


def _source_ids(spec: DeckSpec) -> list[str]:
    out: list[str] = []
    for slide in spec.slides:
        source = getattr(slide, "source", None)
        if source is not None:
            out.append(source.query_id)
        for item in getattr(slide, "items", None) or []:
            out.append(item.source.query_id)
    return out
