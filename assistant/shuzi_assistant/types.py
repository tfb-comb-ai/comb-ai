from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from typing import Any


@dataclass(frozen=True)
class CapturedQuery:
    query_id: str
    request: dict[str, Any]
    columns: list[str]
    row_count: int
    truncated: bool
    llm_text: str

    repaired: bool = False


@dataclass(frozen=True)
class NewMessage:
    id: uuid.UUID
    role: str
    parts: list[dict[str, Any]]
    status: str = "complete"
    llm_model: str | None = None
    llm_model_id: str | None = None
    usage: dict[str, Any] | None = None
    prompt_version: str | None = None
    mode: str | None = None

    memories: list[dict[str, Any]] | None = None
    thinking: str | None = None
    extra: dict[str, Any] = field(default_factory=dict)
