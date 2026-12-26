from __future__ import annotations

import json
from dataclasses import dataclass
from typing import Any

from pydantic import TypeAdapter, ValidationError

from shuzi_assistant.chart import (
    ChartSpec,
    CustomChart,
    StandardChart,
    normalize_chart,
    validate_chart,
)

KINDS = ("report", "html", "svg", "mermaid")
MAX_CHARS = {"report": 200_000, "html": 100_000, "svg": 100_000, "mermaid": 100_000}
BLOCK_KINDS = ("chart", "table")
MAX_TABLE_LIMIT = 200

_CHART_SPEC = TypeAdapter(ChartSpec)


@dataclass(frozen=True)
class Block:
    index: int
    kind: str
    body: str

    start: int = 0
    end: int = 0


def _scan(content: str) -> tuple[list[Block], list[str]]:

    blocks: list[Block] = []
    unclosed: list[str] = []
    language: str | None = None
    body: list[str] = []
    pos = start = end = 0
    for raw in content.splitlines(keepends=True):
        line = (raw.splitlines() or [""])[0]
        stripped = line.strip()
        if language is None:
            if stripped.startswith("```"):
                language, body = stripped[3:].strip().lower(), []
                start = end = pos + len(raw)
        elif stripped == "```":
            if language in BLOCK_KINDS:
                blocks.append(Block(len(blocks) + 1, language, "\n".join(body), start, end))
            language = None
        else:
            body.append(line)
            end = pos + len(line)
        pos += len(raw)
    if language in BLOCK_KINDS:
        unclosed.append(language)
    return blocks, unclosed


def parse_report_blocks(content: str) -> list[Block]:
    return _scan(content)[0]


def unclosed_fences(content: str) -> list[str]:
    return _scan(content)[1]


def basic_problems(kind: str, content: str) -> list[str]:
    if kind not in KINDS:
        return [f"kind 只能是 {'、'.join(KINDS)}"]
    out: list[str] = []
    if not content.strip():
        out.append("内容是空的")
    if len(content) > MAX_CHARS[kind]:
        out.append(f"{kind} 内容太长（上限 {MAX_CHARS[kind]} 字符），请精简或拆开")
    if "\x00" in content:
        out.append("内容里有不可见的 NUL 字符")
    return out


def _loads(body: str) -> dict[str, Any] | str:
    try:
        value = json.loads(body)
    except ValueError:
        return "块的正文不是合法 JSON"
    return value if isinstance(value, dict) else "块的正文必须是 JSON 对象"


async def _block_problems(block: Block, lookup: Any) -> list[str]:
    parsed = _loads(block.body)
    if isinstance(parsed, str):
        return [parsed]
    query_id = parsed.get("query_id")
    if not isinstance(query_id, str) or not query_id:
        return ["缺少 query_id（用 cube_query 结果里的 query_id）"]
    info = await lookup(query_id)
    if info is None:
        return [f"找不到查询「{query_id}」：只能引用本会话里的查询"]
    if block.kind == "chart":
        try:
            spec = _CHART_SPEC.validate_python(parsed.get("chart"))
        except ValidationError as exc:
            first = exc.errors()[0]
            return [f"chart 不合格：{'.'.join(str(p) for p in first['loc'])} {first['msg']}"]
        return validate_chart(spec, info.request, info.row_count)
    out: list[str] = []
    columns = parsed.get("columns")
    if columns is not None:
        if not isinstance(columns, list) or not all(isinstance(c, str) for c in columns):
            out.append("columns 必须是字符串列表")
        else:
            unknown = [c for c in columns if c not in info.columns]
            if unknown:
                have = "、".join(info.columns)
                out.append(f"columns 里有查询没有的列：{'、'.join(unknown)}；可用：{have}")
    limit = parsed.get("limit")
    if limit is not None and not (isinstance(limit, int) and 1 <= limit <= MAX_TABLE_LIMIT):
        out.append(f"limit 须是 1–{MAX_TABLE_LIMIT} 的整数")
    return out


async def normalize_report(content: str, lookup: Any) -> tuple[str, list[str]]:

    notes: list[str] = []
    edits: list[tuple[Block, str]] = []
    for block in parse_report_blocks(content):
        parsed = _loads(block.body) if block.kind == "chart" else None
        if not isinstance(parsed, dict) or not isinstance(parsed.get("chart"), dict):
            continue
        info = await lookup(parsed.get("query_id")) if parsed.get("query_id") else None
        try:
            spec = _CHART_SPEC.validate_python(parsed["chart"])
        except ValidationError:
            continue
        if info is None or isinstance(spec, CustomChart):
            continue
        fixed, found = normalize_chart(spec, info.request)
        if not found or not isinstance(fixed, StandardChart):
            continue
        chart = parsed["chart"]
        if fixed.x != spec.x:
            chart["x"] = fixed.x
        for i, (was, now) in enumerate(zip(spec.y, fixed.y, strict=True)):
            if was.member != now.member:
                chart["y"][i]["member"] = now.member
        edits.append((block, json.dumps(parsed, ensure_ascii=False)))
        notes.extend(f"第 {block.index} 块：{note}" for note in found)
    for block, body in reversed(edits):
        content = content[: block.start] + body + content[block.end :]
    return content, notes


async def validate_report(content: str, lookup: Any) -> list[str]:

    out = [f"有未闭合的 ```{lang} 围栏" for lang in unclosed_fences(content)]
    for block in parse_report_blocks(content):
        out.extend(
            f"第 {block.index} 块（{block.kind}）：{p}"
            for p in await _block_problems(block, lookup)
        )
    return out
