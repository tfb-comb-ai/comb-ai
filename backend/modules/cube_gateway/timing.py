from __future__ import annotations

import time
from collections.abc import Iterator
from contextlib import AbstractContextManager, contextmanager, nullcontext
from contextvars import ContextVar
from typing import Literal, get_args

StageName = Literal["resolve", "authorize", "cube_meta", "cube_load", "postprocess"]

STAGES: tuple[StageName, ...] = get_args(StageName)


class StageTimer:
    def __init__(self) -> None:
        self._seconds: dict[StageName, float] = dict.fromkeys(STAGES, 0.0)

    @contextmanager
    def stage(self, name: StageName) -> Iterator[None]:

        started = time.perf_counter()
        try:
            yield
        finally:
            self._seconds[name] += time.perf_counter() - started

    def items(self) -> list[tuple[StageName, int]]:

        return [(name, int(self._seconds[name] * 1000)) for name in STAGES]

    def header(self) -> str:
        items = self.items()
        parts = [f"{name};dur={ms}" for name, ms in items]
        parts.append(f"total;dur={sum(ms for _, ms in items)}")
        return ", ".join(parts)


current_timer: ContextVar[StageTimer | None] = ContextVar("query_stage_timer", default=None)


def stage(name: StageName) -> AbstractContextManager[None]:
    timer = current_timer.get()
    return timer.stage(name) if timer is not None else nullcontext()
