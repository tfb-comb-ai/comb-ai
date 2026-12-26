from __future__ import annotations

from collections.abc import Iterable
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

MAX_ITEMS = 20
TOOL = "todo_write"


class TodoItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1, max_length=40)
    text: str | None = Field(default=None, max_length=200)
    status: Literal["pending", "in_progress", "done"] | None = None


def apply_todos(
    items: list[TodoItem], merge: bool, current: list[dict[str, Any]]
) -> list[dict[str, Any]]:

    if not items:
        raise ValueError("items 至少要一项")
    ids = [item.id.strip() for item in items]
    if any(not i for i in ids):
        raise ValueError("id 不能是空的")
    if len(set(ids)) != len(ids):
        raise ValueError("items 里有重复的 id")
    out = [dict(entry) for entry in current] if merge else []
    index = {entry["id"]: entry for entry in out}
    for item, item_id in zip(items, ids, strict=True):
        text = (item.text or "").strip()
        if item_id in index:
            if text:
                index[item_id]["text"] = text
            if item.status:
                index[item_id]["status"] = item.status
            continue
        if not text:
            hint = f"（merge 时已有的 id：{'、'.join(index)}）" if merge and index else ""
            raise ValueError(f"新的一项「{item_id}」要写 text{hint}")
        entry = {"id": item_id, "text": text, "status": item.status or "pending"}
        out.append(entry)
        index[item_id] = entry
    if len(out) > MAX_ITEMS:
        raise ValueError(f"清单最多 {MAX_ITEMS} 项：合并相近的步骤")
    return out


def latest_todos(parts_of_branch: Iterable[list[dict[str, Any]]]) -> list[dict[str, Any]]:

    found: list[dict[str, Any]] = []
    for parts in parts_of_branch:
        for part in parts or []:
            if part.get("type") != f"tool-{TOOL}" or part.get("state") != "output-available":
                continue
            output = part.get("output")
            items = output.get("items") if isinstance(output, dict) else None
            if isinstance(items, list):
                found = [i for i in items if isinstance(i, dict) and "id" in i]
    return found
