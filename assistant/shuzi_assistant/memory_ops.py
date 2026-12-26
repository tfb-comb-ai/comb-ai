from __future__ import annotations

import json
from typing import Annotated, Any, Literal

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, TypeAdapter

from shuzi_assistant import memory_store
from shuzi_assistant.contracts import MemoryBindingKind
from shuzi_assistant.fuzzy_text import find_unique, insertion_for
from shuzi_assistant.memory_store import Pair


class AppendOp(BaseModel):
    model_config = ConfigDict(extra="forbid", title="MemoryAppend")

    op: Literal["append"]
    text: str = Field(min_length=1, max_length=4000)


class ReplaceTextOp(BaseModel):
    model_config = ConfigDict(extra="forbid", title="MemoryReplaceText")

    op: Literal["replace_text"]
    old: str = Field(
        min_length=1,
        max_length=4000,
        description="Original text occurring exactly once in the body (with context)",
    )
    new: str = Field(max_length=4000)


MemoryOp = Annotated[AppendOp | ReplaceTextOp, Field(discriminator="op")]


def apply_ops(body: str, ops: list[dict[str, Any]]) -> str:

    for op in ops:
        if op["op"] == "append":
            body = (
                f"{body}\n{op['text']}" if body and not body.endswith("\n") else body + op["text"]
            )
            continue
        match = find_unique(body, op["old"])
        if match.kind == "none":
            raise ValueError(
                f"「{op['old'][:40]}」在正文里找不到：照现在的正文原文抄一段（带上下文）"
            )
        if match.kind == "many":
            raise ValueError(
                f"「{op['old'][:40]}」在正文里出现了 {match.count} 处，不唯一：请带上更多上下文"
            )
        text = insertion_for(body, match.start, match.end, op["new"])
        body = body[: match.start] + text + body[match.end :]
    return body


class BindTarget(BaseModel):
    model_config = ConfigDict(extra="forbid", title="MemoryBindTarget")

    kind: MemoryBindingKind
    code: str = Field(min_length=1, max_length=200)


class GeneralChange(BaseModel):
    """Edit the general notes (the ones sent with every message)."""

    model_config = ConfigDict(extra="forbid", title="MemoryGeneralChange")

    action: Literal["general"]
    ops: list[MemoryOp] = Field(min_length=1, max_length=10)


class CreateChange(BaseModel):
    """Create a work note; `bind` ties it to objects in the current space (it is brought in
    automatically when one of them comes up)."""

    model_config = ConfigDict(extra="forbid", title="MemoryCreateChange")

    action: Literal["create"]
    title: str = Field(min_length=1, max_length=memory_store.TITLE_LIMIT)
    description: str = Field(
        max_length=memory_store.DESCRIPTION_LIMIT,
        description="What it covers and when it applies (shown in the notes catalog)",
    )
    body: str = Field(min_length=1, max_length=memory_store.BODY_LIMIT)
    bind: list[BindTarget] = Field(default_factory=list, max_length=memory_store.BINDING_LIMIT)


class UpdateChange(BaseModel):
    model_config = ConfigDict(extra="forbid", title="MemoryUpdateChange")

    action: Literal["update"]
    title: str = Field(
        min_length=1, max_length=memory_store.TITLE_LIMIT, description="Title of an existing note"
    )
    ops: list[MemoryOp] = Field(min_length=1, max_length=10)


class DeleteChange(BaseModel):
    model_config = ConfigDict(extra="forbid", title="MemoryDeleteChange")

    action: Literal["delete"]
    title: str = Field(
        min_length=1, max_length=memory_store.TITLE_LIMIT, description="Title of an existing note"
    )


def _loose(value: Any) -> Any:

    if isinstance(value, str):
        try:
            return json.loads(value)
        except ValueError:
            return value
    return value


MemoryChange = Annotated[
    GeneralChange | CreateChange | UpdateChange | DeleteChange,
    Field(discriminator="action"),
    BeforeValidator(_loose),
]


CHANGE: TypeAdapter[GeneralChange | CreateChange | UpdateChange | DeleteChange] = TypeAdapter(
    MemoryChange
)


def validate_change(
    summary: str,
    change: GeneralChange | CreateChange | UpdateChange | DeleteChange,
    *,
    general: Pair | None,
    work: list[Pair],
    space_id: str | None,
) -> int:

    if not summary.strip() or len(summary) > 120:
        raise ValueError("summary 要是一句话（1–120 字）")
    titles = {pair[0].title: pair for pair in work}
    if isinstance(change, GeneralChange):
        body = apply_ops(general[1].body if general else "", [o.model_dump() for o in change.ops])
        _check("general", "", "", body, [])
        return general[0].current_version if general else 0
    if isinstance(change, CreateChange):
        if change.title.strip() in titles:
            raise ValueError(f"已经有一份叫「{change.title.strip()}」的工作说明：改它用 update")
        if len(work) >= memory_store.WORK_LIMIT:
            raise ValueError(
                f"工作说明已经有 {memory_store.WORK_LIMIT} 份（上限）：请用户先删掉不用的"
            )
        if change.bind and space_id is None:
            raise ValueError("这个对话没有绑定空间，不能绑定对象：bind 留空")
        _check("work", change.title, change.description, change.body, change.bind)
        return 0
    pair = titles.get(change.title)
    if pair is None:
        available = "、".join(titles) or "（还没有工作说明）"
        raise ValueError(f"没有叫「{change.title}」的工作说明。已有的：{available}")
    if isinstance(change, UpdateChange):
        body = apply_ops(pair[1].body, [o.model_dump() for o in change.ops])
        _check("work", pair[0].title, pair[0].description, body, pair[0].bindings)
    return pair[0].current_version


def _check(kind: str, title: str, description: str, body: str, bindings: list[Any]) -> None:
    try:
        memory_store.check_memory(kind, title, description, body, bindings)
    except memory_store.MemoryRejectedError as exc:
        raise ValueError(str(exc)) from exc
