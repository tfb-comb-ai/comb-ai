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
from collections.abc import Callable
from contextvars import ContextVar
from datetime import datetime, timezone
from typing import Any

import structlog
from structlog.typing import EventDict, WrappedLogger

request_id_var: ContextVar[str | None] = ContextVar("request_id", default=None)

channel_var: ContextVar[str | None] = ContextVar("channel", default=None)


_NON_PROPAGATING = ("uvicorn",)


ERROR_SINKS: list[Callable[[dict[str, Any]], None]] = []


def _capture_errors(_logger: WrappedLogger, _method: str, event_dict: EventDict) -> EventDict:
    if ERROR_SINKS and event_dict.get("level") in ("error", "critical"):
        for sink in ERROR_SINKS:
            with contextlib.suppress(Exception):
                sink(dict(event_dict))
    return event_dict


def _inject_request_id(_logger: WrappedLogger, _method: str, event_dict: EventDict) -> EventDict:
    rid = request_id_var.get()
    if rid is not None:
        event_dict["request_id"] = rid
    return event_dict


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

    def reset_after_fork(self) -> None:

        self._lock = threading.Lock()
        self._fd, self._ident, self._checked = None, None, 0.0


class _TeeLogger:
    def __init__(self, stdout: structlog.PrintLogger, file: _FileQueue | None) -> None:
        self._stdout = stdout
        self._file = file

    def msg(self, message: str) -> None:
        self._stdout.msg(message)
        if self._file is not None:
            self._file.enqueue(logging.makeLogRecord({"msg": message}))

    log = debug = info = warn = warning = error = critical = exception = fatal = failure = err = msg


class _JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        entry: dict[str, Any] = {
            "event": record.getMessage(),
            "level": record.levelname.lower(),
            "logger": record.name,
            "timestamp": _utc(record.created),
        }
        if record.exc_info:
            entry["exception"] = self.formatException(record.exc_info)
        elif record.stack_info:
            entry["stack"] = record.stack_info
        return json.dumps(entry, ensure_ascii=False, default=str)


def _utc(created: float) -> str:
    return datetime.fromtimestamp(created, tz=timezone.utc).isoformat().replace("+00:00", "Z")


class _Writer(logging.Handler):
    def __init__(self, source: _FileQueue) -> None:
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
            "timestamp": _utc(time.time()),
        }
        self.source.file.write(json.dumps(entry))

    def emit(self, record: logging.LogRecord) -> None:
        try:
            self.report_drops()
            self.source.file.write(record.msg)
        except Exception:  # noqa: BLE001
            self.handleError(record)


class _FileQueue(logging.handlers.QueueHandler):
    QUEUE_SIZE = 10_000
    STOP_SECONDS = 5.0

    def __init__(self, file: LogFile) -> None:
        self.lines: queue.Queue[Any] = queue.Queue(self.QUEUE_SIZE)
        super().__init__(self.lines)
        self.file = file

        self.dropped = 0
        self.setFormatter(_JsonFormatter())
        self._start()

    def _start(self) -> None:
        self.writer = _Writer(self)
        self.listener = logging.handlers.QueueListener(self.lines, self.writer)
        self.listener.start()

    def enqueue(self, record: logging.LogRecord) -> None:
        try:
            self.lines.put_nowait(record)
        except queue.Full:
            self.dropped += 1

    def drain(self) -> None:

        self.lines.join()

    def stop(self) -> None:

        thread = getattr(self.listener, "_thread", None)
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

        self.lines = queue.Queue(self.QUEUE_SIZE)
        self.queue = self.lines
        self.dropped = 0
        self._start()


_file: LogFile | None = None
_handler: _FileQueue | None = None


def _reset_after_fork() -> None:
    if _file is not None:
        _file.reset_after_fork()
    if _handler is not None:
        _handler.reset_after_fork()


if hasattr(os, "register_at_fork"):
    os.register_at_fork(after_in_child=_reset_after_fork)


def _stop_file() -> None:
    if _handler is not None:
        _handler.stop()


atexit.register(_stop_file)


def flush_log_file() -> None:

    if _handler is not None:
        _handler.drain()


def _install_file(log_file: str, level: str) -> _FileQueue | None:

    global _file, _handler
    if _handler is not None:
        logging.getLogger().removeHandler(_handler)
        for name in _NON_PROPAGATING:
            logging.getLogger(name).removeHandler(_handler)
        _handler.stop()
        _handler = None
    if not log_file:
        _file = None
        return None
    if _file is None or _file.path != log_file:
        _file = LogFile(log_file)
    _handler = _FileQueue(_file)
    _handler.setLevel(level.upper())
    logging.getLogger().addHandler(_handler)
    for name in _NON_PROPAGATING:
        if not logging.getLogger(name).propagate:
            logging.getLogger(name).addHandler(_handler)
    return _handler


def configure_logging(level: str = "INFO", *, json_output: bool = True, log_file: str = "") -> None:
    logging.basicConfig(format="%(message)s", stream=sys.stdout, level=level.upper())
    file = _install_file(log_file, level)

    renderer: Any = (
        structlog.processors.JSONRenderer(ensure_ascii=False)
        if json_output
        else structlog.dev.ConsoleRenderer()
    )

    def logger_factory(*_args: Any) -> _TeeLogger:
        return _TeeLogger(structlog.PrintLogger(sys.stdout), file)

    structlog.configure(
        processors=[
            structlog.contextvars.merge_contextvars,
            _inject_request_id,
            structlog.processors.add_log_level,
            structlog.processors.TimeStamper(fmt="iso", utc=True),
            structlog.processors.StackInfoRenderer(),
            structlog.processors.format_exc_info,
            _capture_errors,
            renderer,
        ],
        logger_factory=logger_factory,
        wrapper_class=structlog.make_filtering_bound_logger(logging.getLevelName(level.upper())),
        cache_logger_on_first_use=True,
    )


def get_logger(name: str | None = None) -> Any:
    return structlog.get_logger(name)
