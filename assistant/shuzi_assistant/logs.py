from __future__ import annotations

import atexit
import contextlib
import json
import logging
import logging.handlers
import os
import queue
import sys
import threading
import time
from datetime import datetime, timezone
from typing import Any

from shuzi_assistant.error_log import Capture, message_of, redact, traceback_of

_NON_PROPAGATING = ("uvicorn",)

_NOISY = ("httpx", "httpx2", "httpcore")


class LogFile:
    REOPEN_CHECK_SECONDS = 1.0

    def __init__(self, path: str) -> None:
        self.path = path
        self._lock = threading.Lock()
        self._fd: int | None = None
        self._ident: tuple[int, int] | None = None
        self._checked = 0.0
        self._broken = False

    def _reopen_if_moved(self) -> None:
        try:
            st = os.stat(self.path)
            current: tuple[int, int] | None = (st.st_dev, st.st_ino)
        except FileNotFoundError:
            current = None
        if self._fd is not None and current == self._ident:
            return
        if self._fd is not None:
            os.close(self._fd)
            self._fd = None
        directory = os.path.dirname(self.path)
        if directory:
            os.makedirs(directory, exist_ok=True)
        fd = os.open(self.path, os.O_WRONLY | os.O_APPEND | os.O_CREAT | os.O_CLOEXEC, 0o644)
        st = os.fstat(fd)
        self._fd, self._ident = fd, (st.st_dev, st.st_ino)

    def write(self, line: str) -> None:
        data = memoryview((line.rstrip("\n") + "\n").encode("utf-8", "replace"))
        with self._lock:
            try:
                now = time.monotonic()
                if self._fd is None or now - self._checked >= self.REOPEN_CHECK_SECONDS:
                    self._checked = now
                    self._reopen_if_moved()
                assert self._fd is not None
                while data:
                    data = data[os.write(self._fd, data) :]
                if self._broken:
                    self._broken = False
                    print(f"log_file_recovered path={self.path}", file=sys.stderr, flush=True)
            except OSError as exc:
                if self._fd is not None:
                    with contextlib.suppress(OSError):
                        os.close(self._fd)
                self._fd = None
                if not self._broken:
                    self._broken = True
                    message = f"log_file_unwritable path={self.path} error={exc}"
                    print(message, file=sys.stderr, flush=True)


def _entry(record: logging.LogRecord) -> str:
    entry: dict[str, Any] = {
        "event": message_of(record),
        "level": record.levelname.lower(),
        "logger": record.name,
        "timestamp": datetime.fromtimestamp(record.created, tz=timezone.utc)
        .isoformat()
        .replace("+00:00", "Z"),
    }
    if record.exc_info:
        entry["exception"] = traceback_of(record)
    elif record.stack_info:
        entry["stack"] = redact(record.stack_info)
    return json.dumps(entry, ensure_ascii=False, default=str)


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        return _entry(record)


class _Writer(logging.Handler):
    def __init__(self, source: FileQueue) -> None:
        super().__init__()
        self.source = source
        self.reported = 0

    def report_drops(self) -> None:
        dropped = self.source.dropped - self.reported
        if dropped <= 0:
            return
        self.reported += dropped
        path = self.source.file.path
        print(f"log_lines_dropped count={dropped} path={path}", file=sys.stderr, flush=True)
        entry = {
            "event": "log_lines_dropped",
            "count": dropped,
            "level": "warning",
            "logger": __name__,
            "timestamp": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        }
        self.source.file.write(json.dumps(entry))

    def emit(self, record: logging.LogRecord) -> None:
        try:
            self.report_drops()
            self.source.file.write(record.msg)
        except Exception:  # noqa: BLE001
            self.handleError(record)


class FileQueue(logging.handlers.QueueHandler):
    QUEUE_SIZE = 10_000
    STOP_SECONDS = 5.0

    def __init__(self, file: LogFile) -> None:
        self.lines: queue.Queue[Any] = queue.Queue(self.QUEUE_SIZE)
        super().__init__(self.lines)
        self.file = file

        self.dropped = 0

        self.setFormatter(JsonFormatter())
        self._start()

    def _start(self) -> None:
        self.writer = _Writer(self)
        self.lines_listener = logging.handlers.QueueListener(self.lines, self.writer)
        self.lines_listener.start()

    def enqueue(self, record: logging.LogRecord) -> None:
        try:
            self.lines.put_nowait(record)
        except queue.Full:
            self.dropped += 1

    def drain(self) -> None:

        self.lines.join()

    def stop(self) -> None:

        thread = getattr(self.lines_listener, "_thread", None)
        if thread is None or not thread.is_alive():
            return
        try:
            self.lines.put(None, timeout=self.STOP_SECONDS)
        except queue.Full:
            return
        thread.join(self.STOP_SECONDS)
        if not thread.is_alive():
            self.writer.report_drops()

    def reset_after_fork(self) -> None:

        self.file._lock = threading.Lock()
        self.lines = queue.Queue(self.QUEUE_SIZE)
        self.queue = self.lines
        self.dropped = 0
        self._start()


_file_queue: FileQueue | None = None


def _reset_after_fork() -> None:
    if _file_queue is not None:
        _file_queue.reset_after_fork()


if hasattr(os, "register_at_fork"):
    os.register_at_fork(after_in_child=_reset_after_fork)


def _stop_file() -> None:
    if _file_queue is not None:
        _file_queue.stop()


atexit.register(_stop_file)


def flush_log_file() -> None:

    if _file_queue is not None:
        _file_queue.drain()


_installed: list[tuple[logging.Logger, logging.Handler]] = []


def configure(level: str = "INFO", log_file: str = "") -> None:

    global _file_queue
    for logger, handler in _installed:
        logger.removeHandler(handler)
    _installed.clear()
    _stop_file()
    _file_queue = None

    root = logging.getLogger()
    root.setLevel(level.upper())
    stdout = logging.StreamHandler(sys.stdout)
    stdout.setFormatter(JsonFormatter())
    root.addHandler(stdout)
    _installed.append((root, stdout))
    for name in _NOISY:
        logging.getLogger(name).setLevel(logging.WARNING)

    capture = Capture()
    root.addHandler(capture)
    _installed.append((root, capture))
    for name in _NON_PROPAGATING:
        logger = logging.getLogger(name)
        if not logger.propagate:
            logger.addHandler(capture)
            _installed.append((logger, capture))

    if log_file:
        handler = _file_queue = FileQueue(LogFile(log_file))
        handler.setLevel(level.upper())
        root.addHandler(handler)
        _installed.append((root, handler))
        for name in _NON_PROPAGATING:
            logger = logging.getLogger(name)
            if not logger.propagate:
                logger.addHandler(handler)
                _installed.append((logger, handler))
