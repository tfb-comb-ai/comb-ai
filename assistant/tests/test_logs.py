from __future__ import annotations

import asyncio
import json
import logging
import subprocess
import sys
import threading
import time
from pathlib import Path

import pytest

from shuzi_assistant import error_log, logs


@pytest.fixture
def restore():
    yield
    logs.configure("INFO")


def test_标准输出和文件都是一行一条JSON_重复配置不重复写(tmp_path: Path, restore, capsys) -> None:
    path = tmp_path / "assistant" / "assistant.log"
    logs.configure("INFO", str(path))
    logs.configure("INFO", str(path))
    logging.getLogger("shuzi_assistant.test").info("session_started")
    logging.getLogger("httpx").info("HTTP Request: POST http://api:8000/api/v1/mcp")
    try:
        raise RuntimeError("boom")
    except RuntimeError:
        logging.getLogger("shuzi_assistant.test").exception("tool_failed")
    logs.flush_log_file()
    records = [json.loads(line) for line in path.read_text().splitlines()]
    assert [r["event"] for r in records] == ["session_started", "tool_failed"]
    assert records[1]["level"] == "error" and "RuntimeError: boom" in records[1]["exception"]
    out = [
        json.loads(line) for line in capsys.readouterr().out.splitlines() if line.startswith("{")
    ]
    assert [r["event"] for r in out] == ["session_started", "tool_failed"]


def test_三路日志都遮掉密钥_含异常链_限长留住最后的异常(tmp_path: Path, restore, capsys) -> None:

    path = tmp_path / "assistant.log"
    logs.configure("INFO", str(path))
    log = logging.getLogger("shuzi_assistant.test")
    try:
        try:
            raise ValueError("postgresql://u:fake-db-pw@h/db {'api_key': 'fake-key-1'}")
        except ValueError as inner:
            raise RuntimeError("Authorization: Bearer fake-bearer-2 " + "长" * 30_000) from inner
    except RuntimeError:
        log.exception("出错 request_id=rid-1 type=RuntimeError: password=fake-pw-3")
    logs.flush_log_file()
    row = error_log._queue.get_nowait()
    [filed] = [json.loads(line) for line in path.read_text().splitlines()]
    [printed] = [
        json.loads(line) for line in capsys.readouterr().out.splitlines() if line.startswith("{")
    ]
    for message, trace in (
        (row["message"], row["traceback"]),
        (filed["event"], filed["exception"]),
        (printed["event"], printed["exception"]),
    ):
        assert "fake-" not in message + trace and "***" in message and "***" in trace
        assert "request_id=rid-1" in message and "type=RuntimeError" in message
        assert "ValueError" in trace and len(trace) < 21_000


def test_超长的堆栈留头留尾() -> None:
    text = error_log._capped("开头" + "x" * 50_000 + "RuntimeError: 最后", 20_000)
    assert text.startswith("开头") and text.endswith("RuntimeError: 最后")
    assert len(text) < 20_100


def test_文件写不进去只报一次_标准输出照常(tmp_path: Path, restore, capsys) -> None:
    blocker = tmp_path / "file"
    blocker.write_text("")
    logs.configure("INFO", str(blocker / "assistant.log"))
    logging.getLogger("shuzi_assistant.test").warning("one")
    logging.getLogger("shuzi_assistant.test").warning("two")
    logs.flush_log_file()
    captured = capsys.readouterr()
    assert captured.err.count("log_file_unwritable") == 1
    assert '"two"' in captured.out


def test_写文件卡住时_事件循环里打日志不被拖住_满了丢掉并记数(
    tmp_path: Path, restore, monkeypatch
) -> None:
    path = tmp_path / "assistant.log"
    release = threading.Event()
    real_write = logs.LogFile.write

    def stuck(self, line: str) -> None:

        release.wait(5)
        release.set()
        real_write(self, line)

    monkeypatch.setattr(logs.LogFile, "write", stuck)
    monkeypatch.setattr(logs.FileQueue, "QUEUE_SIZE", 50)
    logs.configure("INFO", str(path))
    log = logging.getLogger("shuzi_assistant.test")

    async def burst() -> float:
        started = time.monotonic()
        for i in range(100):
            log.info("line %d", i)
            await asyncio.sleep(0)
        return time.monotonic() - started

    try:
        assert asyncio.run(burst()) < 0.5
    finally:
        release.set()
    logs.flush_log_file()
    records = [json.loads(line) for line in path.read_text().splitlines()]
    written = [int(r["event"].split()[1]) for r in records if r["event"].startswith("line ")]
    dropped = sum(r["count"] for r in records if r["event"] == "log_lines_dropped")
    assert dropped > 0 and len(written) + dropped == 100
    assert written == sorted(written)


def test_进程正常退出时队列里的日志写完(tmp_path: Path) -> None:
    path = tmp_path / "assistant.log"
    script = f"""
import logging, time
from shuzi_assistant import logs
real_write = logs.LogFile.write
def slow(self, line):
    time.sleep(0.002)
    real_write(self, line)
logs.LogFile.write = slow
logs.configure("INFO", {str(path)!r})
for i in range(500):
    logging.getLogger("shuzi_assistant.test").info("line %d", i)
"""
    subprocess.run(
        [sys.executable, "-c", script],
        cwd=Path(__file__).resolve().parents[1],
        check=True,
        capture_output=True,
        timeout=60,
    )
    events = [json.loads(line)["event"] for line in path.read_text().splitlines()]
    assert events == [f"line {i}" for i in range(500)]
