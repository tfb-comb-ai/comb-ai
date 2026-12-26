from __future__ import annotations

import logging
import uuid
from collections.abc import Sequence
from typing import Any

from shuzi_assistant import store
from shuzi_assistant.compaction import (
    CompactionResult,
    Summarizer,
    compact,
    render_transcript,
)
from shuzi_assistant.db import Database

log = logging.getLogger(__name__)


def active_summary(
    summary: str | None, through: uuid.UUID | None, branch: Sequence[Any]
) -> tuple[str | None, int]:

    if summary and through is not None:
        for i, message in enumerate(branch):
            if message.id == through:
                return summary, i + 1
    return None, 0


def branch_tokens(branch: Sequence[Any]) -> int:

    for message in reversed(branch):
        usage = message.usage or {}
        tokens = usage.get("context_tokens", usage.get("input_tokens"))
        if isinstance(tokens, int):
            return tokens
    return 0


async def carry_summary(
    rows: Sequence[Any], existing_summary: str | None, summarizer: Summarizer, *, limit: int
) -> str:

    transcript = render_transcript(rows, existing_summary)
    return (await summarizer(transcript)).strip()[:limit]


async def compact_branch(
    db: Database,
    session_id: uuid.UUID,
    branch: Sequence[Any],
    *,
    summary: str | None,
    covered: int,
    summarizer: Summarizer,
    keep_recent: int,
    limit: int,
    keep: str | None = None,
) -> CompactionResult | None:

    try:
        result = await compact(
            list(branch[covered:]),
            existing_summary=summary,
            keep_recent=keep_recent,
            keep=keep,
            summarizer=summarizer,
            limit=limit,
        )
        if result is not None:
            async with db.session() as s:
                await store.set_summary(s, session_id, result.summary, result.through)
        return result
    except Exception:
        log.warning("压缩上下文失败，照常发送 session=%s", session_id, exc_info=True)
        return None
