from __future__ import annotations

import json
import uuid
from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass, replace
from typing import Any

from shuzi_assistant.contracts import ATTACHMENT_PART
from shuzi_assistant.history import ATTACHMENT_MARK, is_refusal

Summarizer = Callable[[str], Awaitable[str]]

SUMMARY_PROMPT = (
    "你是对话摘要助手。把下面这段数据分析对话压缩成结构化摘要，供另一个助手接着做。按这几节写，没有的写“无”：\n"
    "## 目标：用户要做成什么\n"
    "## 约束与偏好：口径、筛选、格式、用户说过的“以后都……”\n"
    "## 进展：已完成 / 进行中 / 卡住（卡在哪、报错原文）\n"
    "## 关键决定：选了哪个口径、哪个模型，为什么\n"
    "## 下一步：接下来要做的事\n"
    "## 关键上下文：用过的语义模型、视图、度量与维度；查询编号（原样照抄）；"
    "做过的图和产物（名称）；"
    "改动提议和它们的回执状态（写进了草稿 / 冲突 / 被拒绝）\n"
    "已经确定的数字原样照抄，不要四舍五入或换算；不要编造，不要复述寒暄；“[压缩时务必保留]”里的内容一定要保留。"
    "控制在 1200 字内。"
)


@dataclass(frozen=True)
class CompactionResult:
    summary: str
    through: uuid.UUID


def should_compact(used: int, window: int | None, threshold: float) -> bool:
    return bool(window) and used >= window * threshold  # type: ignore[operator]


def _tool_line(part: dict[str, Any]) -> str:
    name = str(part["type"]).removeprefix("tool-")
    request: dict[str, Any] = part["input"] if isinstance(part.get("input"), dict) else {}
    output: dict[str, Any] = part["output"] if isinstance(part.get("output"), dict) else {}
    if name == "cube_query":
        query = request.get("query") or {}
        fields = "、".join(
            map(str, [*(query.get("dimensions") or []), *(query.get("measures") or [])])
        )
        target = f"{request.get('model_id', '')}.{request.get('view', '')}"
        return f"（查询 {part.get('toolCallId', '')} {target}：{fields}）"
    if name == "cube_compare":
        split = "、".join(map(str, request.get("dimensions") or [])) or "总量"
        target = f"{request.get('model_id', '')}.{request.get('view', '')}"
        return f"（对比 {target}：{request.get('measure', '')}，按{split}）"
    if name == "make_chart":
        return f"（画图：{(request.get('chart') or {}).get('title') or '图表'}）"
    if name in ("write_artifact", "edit_artifact"):
        return f"（产物：{output.get('title') or request.get('title') or ''}）"
    if name == "propose_edit":
        raw = request.get("edits")
        edits: list[Any] = raw if isinstance(raw, list) else []
        what = "、".join(
            f"{e.get('kind', '')} {e.get('code', '')}" for e in edits if isinstance(e, dict)
        )
        return f"（提议修改 {what}：{request.get('summary', '')}）"
    if name == "propose_memory":
        return f"（提议记下：{request.get('summary', '')}）"
    if name == "propose_component":
        return f"（提议组件：{request.get('summary', '')}）"
    return f"（调用 {name}）"


RECEIPT_MARK = "[[edit-receipt]]"

CARRIED_MARK = "[[carried-summary]]"


def carried_text(meta: dict[str, Any], summary: str) -> str:
    return f"{CARRIED_MARK}{json.dumps(meta, ensure_ascii=False)}\n{summary}"


def _carried_line(text: str) -> str | None:

    if not text.startswith(CARRIED_MARK):
        return None
    return f"（此前带来的摘要）{text.split(chr(10), 1)[1] if chr(10) in text else ''}"


def _receipt_line(text: str) -> str | None:

    if not text.startswith(RECEIPT_MARK):
        return None
    try:
        body = json.loads(text.split("\n", 1)[0][len(RECEIPT_MARK) :])
        items = "；".join(
            f"{i.get('kind', '')} {i.get('code', '')}：{i.get('status', '')}"
            for i in body.get("items", [])
            if isinstance(i, dict)
        )
    except (ValueError, AttributeError):
        return "（回执）"
    return f"（回执：{items}）"


def render_transcript(
    rows: Sequence[Any], existing_summary: str | None, keep: str | None = None
) -> str:
    lines: list[str] = []
    if keep and keep.strip():
        lines += ["[压缩时务必保留]", keep.strip(), ""]
    if existing_summary:
        lines += ["[此前已有的摘要]", existing_summary, ""]
    lines.append("[需要压缩的对话]")
    for row in rows:
        pieces = []
        for part in row.parts:
            if is_refusal(part):
                continue
            if part.get("type") == "text" and str(part.get("text", "")).strip():
                text = str(part["text"]).strip()
                pieces.append(_receipt_line(text) or _carried_line(text) or text)
            elif str(part.get("type", "")).startswith("tool-"):
                pieces.append(_tool_line(part))
            elif part.get("type") == "data-steer":
                pieces.append(f"（用户插话：{(part.get('data') or {}).get('text', '')}）")
            elif part.get("type") == ATTACHMENT_PART:
                pieces.append(f"（附件 {(part.get('data') or {}).get('name', '')}）")
        if pieces:
            lines.append(f"{'用户' if row.role == 'user' else '助手'}：{' '.join(pieces)}")
    return "\n".join(lines)


def boundary_index(rows: Sequence[Any], keep_recent: int) -> int | None:

    for i in range(len(rows) - keep_recent - 1, -1, -1):
        if rows[i + 1].role == "user":
            return i
    for i in range(len(rows) - 2, -1, -1):
        if rows[i + 1].role == "user":
            return i
    if rows and rows[-1].role == "assistant":
        return len(rows) - 1
    return None


async def compact(
    rows: Sequence[Any],
    *,
    existing_summary: str | None,
    keep_recent: int,
    summarizer: Summarizer,
    limit: int,
    keep: str | None = None,
) -> CompactionResult | None:

    boundary = boundary_index(rows, keep_recent)
    if boundary is None:
        return None
    transcript = render_transcript(rows[: boundary + 1], existing_summary, keep)
    summary = (await summarizer(transcript)).strip()[:limit]
    return CompactionResult(summary=summary, through=rows[boundary].id)


_QUERY_TOOLS = frozenset({"cube_query", "cube_compare"})


def _prompt_text(content: Any) -> str:

    if isinstance(content, str):
        return content.strip()
    pieces: list[str] = []
    for item in content:
        if not isinstance(item, str):
            continue
        first = item.split("\n", 1)[0]
        if first.startswith(ATTACHMENT_MARK) and first.endswith("]"):
            pieces.append(f"（附件 {first[len(ATTACHMENT_MARK) : -1]}）")
        elif item.strip():
            pieces.append(item.strip())
    return " ".join(pieces)


def render_messages(messages: Sequence[Any], existing_summary: str | None) -> str:

    from pydantic_ai.messages import (
        ModelRequest,
        ModelResponse,
        TextPart,
        ToolCallPart,
        ToolReturnPart,
        UserPromptPart,
    )

    lines: list[str] = []
    if existing_summary:
        lines += ["[此前已有的摘要]", existing_summary, ""]
    lines.append("[需要压缩的对话]")
    names: dict[str, str] = {}
    for message in messages:
        if isinstance(message, ModelRequest):
            for part in message.parts:
                if isinstance(part, UserPromptPart):
                    lines.append(f"用户：{_prompt_text(part.content)}")
                elif isinstance(part, ToolReturnPart):
                    name = names.get(part.tool_call_id, part.tool_name)
                    if name in _QUERY_TOOLS:
                        lines.append(f"（{part.tool_call_id} 的查询结果：已省略数据行）")
                    else:
                        text = " ".join(str(part.content).split())[:300]
                        lines.append(f"（{name} 的结果：{text}）")
        elif isinstance(message, ModelResponse):
            for piece in message.parts:
                if isinstance(piece, TextPart) and piece.content.strip():
                    lines.append(f"助手：{piece.content.strip()}")
                elif isinstance(piece, ToolCallPart):
                    names[piece.tool_call_id] = piece.tool_name
                    args = " ".join(str(piece.args).split())[:200]
                    lines.append(f"（调用 {piece.tool_name} {piece.tool_call_id}：{args}）")
    return "\n".join(lines)


_BINARY_BYTES = 4500


def _size(value: Any) -> int:
    if isinstance(value, str):
        return len(value.encode())
    if isinstance(value, list | tuple):
        return sum(_size(item) for item in value)
    if value is None or isinstance(value, dict | int | float | bool):
        return len(json.dumps(value, ensure_ascii=False, default=str).encode())
    return _BINARY_BYTES


def estimate_tokens(messages: Sequence[Any], *extra: Any) -> int:

    total = _size(list(extra))
    for message in messages:
        for part in message.parts:
            total += _size(getattr(part, "args", None) or getattr(part, "content", None)) + 12
    return total // 3


def estimated_use(messages: int, fixed: int, window: int | None) -> int:

    return messages + fixed if window and messages * 10 >= window else 0


TRIM_HEAD = 1500
TRIM_NOTE = (
    "\n…（这条较早的工具结果已缩短：只留了开头 {head} 个字符，原长 {size}。"
    "需要完整内容就再调用一次这个工具重新读取）"
)


def trim_tool_results(messages: Sequence[Any], keep: int) -> list[Any]:

    from pydantic_ai.messages import ModelRequest, ToolReturnPart

    out = list(messages)
    seen = 0
    for i in range(len(out) - 1, -1, -1):
        if not isinstance(out[i], ModelRequest):
            continue
        parts = list(out[i].parts)
        for j in range(len(parts) - 1, -1, -1):
            part = parts[j]
            if not isinstance(part, ToolReturnPart):
                continue
            seen += 1

            text = part.model_response_str(wrap_if_error=False)
            if seen > keep and len(text) > TRIM_HEAD + len(TRIM_NOTE) + 40:
                note = TRIM_NOTE.format(head=TRIM_HEAD, size=len(text))
                parts[j] = replace(part, content=text[:TRIM_HEAD] + note)
        if any(a is not b for a, b in zip(parts, out[i].parts, strict=True)):
            out[i] = replace(out[i], parts=parts)
    return out
