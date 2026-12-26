from __future__ import annotations

import threading
import time
from collections.abc import Callable, Iterator, Sequence
from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory

import duckdb

from core.logging import get_logger

logger = get_logger(__name__)


def _harden_statements(data_root: Path, allowed_paths: Sequence[Path]) -> list[str]:
    root = Path(data_root).resolve()
    paths = []
    for item in allowed_paths:
        path = Path(item).resolve()
        if not path.is_relative_to(root) or path.is_dir() or any(c in str(path) for c in "*?[]"):
            raise ValueError("文件白名单必须是数据根目录内的精确文件")
        paths.append("'" + str(path).replace("'", "''") + "'")

    return [
        "SET allowed_directories=[]",
        f"SET allowed_paths=[{','.join(paths)}]",
        "SET enable_external_access=false",
        "SET allow_unsigned_extensions=false",
        "SET allow_community_extensions=false",
        "SET autoinstall_known_extensions=false",
        "SET autoload_known_extensions=false",
        "SET lock_configuration=true",
    ]


@contextmanager
def sandboxed(
    data_root: Path,
    *,
    allowed_paths: Sequence[Path] = (),
    memory_limit: str = "2GB",
    threads: int | None = None,
    timezone: str | None = None,
) -> Iterator[duckdb.DuckDBPyConnection]:

    with TemporaryDirectory(prefix="shuzi-sql-") as temporary, duckdb.connect() as connection:
        connection.execute("SET temp_directory = ?", [temporary])
        connection.execute(f"SET memory_limit='{memory_limit}'")

        connection.execute("SET enable_progress_bar = false")
        if threads is not None:
            connection.execute(f"SET threads={int(threads)}")
        if timezone is not None:
            connection.execute(f"SET TimeZone='{timezone}'")
        for statement in _harden_statements(data_root, allowed_paths):
            connection.execute(statement)
        yield connection


class QueryTimeoutError(Exception): ...


class QueryCancelledError(Exception): ...


@contextmanager
def interrupt_after(
    connection: duckdb.DuckDBPyConnection,
    seconds: float,
    should_stop: Callable[[], bool] | None = None,
) -> Iterator[None]:

    fired = threading.Event()
    cancelled = threading.Event()
    stopped = threading.Event()

    def _hammer() -> None:

        while not stopped.is_set():
            connection.interrupt()
            stopped.wait(0.01)

    def _watch() -> None:
        deadline = time.monotonic() + seconds
        while not stopped.is_set():
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                fired.set()
                break
            if should_stop is not None and should_stop():
                cancelled.set()
                break

            stopped.wait(min(0.5, remaining))
        if fired.is_set() or cancelled.is_set():
            _hammer()

    watcher = threading.Thread(target=_watch, daemon=True)
    watcher.start()
    try:
        yield
        if cancelled.is_set():
            raise QueryCancelledError("已取消")
        if fired.is_set():
            raise QueryTimeoutError(f"查询超过 {seconds:.0f} 秒被中断")
    except duckdb.InterruptException as exc:
        if cancelled.is_set():
            raise QueryCancelledError("已取消") from exc
        if fired.is_set():
            raise QueryTimeoutError(f"查询超过 {seconds:.0f} 秒被中断") from exc
        raise
    finally:
        stopped.set()
        watcher.join()


__all__ = ["QueryCancelledError", "QueryTimeoutError", "interrupt_after", "sandboxed"]
