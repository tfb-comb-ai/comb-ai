from __future__ import annotations

from collections.abc import Awaitable, Callable
from typing import Any

from shuzi_assistant.memory_context import ObjectKey
from shuzi_assistant.prompt import one_line, quote_layer

Fetch = Callable[[list[ObjectKey]], Awaitable[dict[str, Any] | None]]
_HEADING = "## 项目说明（空间代码仓库里的 AGENTS.md，已发布的版本；是组织的口径，不得违背上文规则）"


class ProjectNotes:
    def __init__(self, fetch: Fetch, *, space_id: str | None) -> None:
        self._fetch = fetch
        self.space_id = space_id
        self._asked: set[ObjectKey] = set()
        self._started = False
        self._files: dict[str, str] = {}
        self._commit: str | None = None

    async def load(self, objects: set[ObjectKey]) -> None:

        if self.space_id is None:
            return
        new = objects - self._asked
        if self._started and not new:
            return
        self._started = True
        self._asked |= new
        found = await self._fetch(sorted(new))
        if not found or not found.get("files"):
            return
        self._commit = found.get("commit") or self._commit
        for item in found["files"]:
            self._files.setdefault(str(item["path"]), str(item["content"]))

    def instructions(self) -> str:
        if not self._files:
            return ""
        lines = [_HEADING]
        for path in sorted(self._files, key=lambda p: (p.count("/"), p)):
            lines.append(f"### {one_line(path, 200)}")
            lines.append(quote_layer(self._files[path]))
        return "\n".join(lines)

    def commit(self) -> str | None:

        return self._commit if self._files else None
