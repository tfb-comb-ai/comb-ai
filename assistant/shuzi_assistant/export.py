from __future__ import annotations

from collections.abc import Sequence
from typing import Any

from shuzi_assistant.contracts import ATTACHMENT_PART


def _tool_line(part: dict[str, Any]) -> str:
    name = str(part.get("type", ""))[5:]
    output = part.get("output")
    if name in ("cube_query", "cube_compare") and isinstance(output, dict) and "rowCount" in output:
        return f"> 🔧 {name}（{output['rowCount']} 行）"
    if name == "make_chart":
        chart = (part.get("input") or {}).get("chart") or {}
        return f"> 📈 {chart.get('title') or 'chart'}"
    if name in ("write_artifact", "edit_artifact") and isinstance(output, dict):
        title = (part.get("input") or {}).get("title") or output.get("title", "")
        return f"> 📄 {title}（v{output.get('version')}）"
    return f"> 🔧 {name}"


def conversation_markdown(title: str, owner_id: str, messages: Sequence[Any]) -> str:
    blocks = [f"# {title or '（未命名）'}", f"> 用户：{owner_id}（管理员审阅导出）"]
    for message in messages:
        lines: list[str] = []
        for part in message.parts:
            kind = part.get("type", "")
            if kind == "text" and str(part.get("text", "")).strip():
                lines.append(str(part["text"]))
            elif kind.startswith("tool-"):
                lines.append(_tool_line(part))
            elif kind == ATTACHMENT_PART:
                lines.append(f"📎 {(part.get('data') or {}).get('name', '')}")
        if lines:
            heading = "👤 用户" if message.role == "user" else "🤖 助手"
            blocks.append(f"## {heading}\n\n" + "\n\n".join(lines))
    return "\n\n".join(blocks) + "\n"
