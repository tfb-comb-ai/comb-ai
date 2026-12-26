from __future__ import annotations

import asyncio
import os
import sys
import threading
import time
import traceback

from core.logging import get_logger

logger = get_logger(__name__)

THRESHOLD_SECONDS = 1.0
INTERVAL_SECONDS = 0.25
STACK_FRAMES = 15


class LoopWatch:
    def __init__(self, threshold: float = THRESHOLD_SECONDS) -> None:
        self.threshold = threshold
        self._stop = threading.Event()
        self._handle: asyncio.TimerHandle | None = None

    def start(self) -> None:

        self._loop = asyncio.get_running_loop()
        self._thread_id = threading.get_ident()
        self._last = time.monotonic()
        self._beat()
        threading.Thread(target=self._watch, name="loop-watch", daemon=True).start()

    def stop(self) -> None:
        self._stop.set()
        if self._handle is not None:
            self._handle.cancel()

    def _beat(self) -> None:
        now = time.monotonic()
        late = now - self._last - INTERVAL_SECONDS
        self._last = now
        if late > self.threshold:
            logger.warning("event_loop_recovered", pid=os.getpid(), blocked_seconds=round(late, 1))
        self._handle = self._loop.call_later(INTERVAL_SECONDS, self._beat)

    def _watch(self) -> None:
        reported = 0.0
        while not self._stop.wait(INTERVAL_SECONDS):
            last = self._last
            late = time.monotonic() - last - INTERVAL_SECONDS
            if late <= self.threshold or last == reported:
                continue
            reported = last
            frame = sys._current_frames().get(self._thread_id)
            stack = traceback.format_stack(frame, limit=STACK_FRAMES) if frame else []
            logger.warning(
                "event_loop_blocked",
                pid=os.getpid(),
                blocked_seconds=round(late, 1),
                stack="".join(stack),
            )
