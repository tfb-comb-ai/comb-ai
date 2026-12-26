from __future__ import annotations

import asyncio
import gzip
import importlib.util
import json
import logging
import os
import subprocess
import sys
import threading
import time
from datetime import datetime
from pathlib import Path

import pytest
import yaml

from core import logging as core_logging

ROOT = Path(__file__).resolve().parents[2]
ROTATE = ROOT / "backend/scripts/rotate_logs.py"


def _rotate_module():
    spec = importlib.util.spec_from_file_location("rotate_logs_under_test", ROTATE)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _lines(path: Path) -> list[dict]:
    return [json.loads(line) for line in path.read_text().splitlines()]


@pytest.fixture
def restore_logging():
    yield
    core_logging.configure_logging("INFO")


def test_日志文件里有_structlog_事件也有标准库记录和异常(tmp_path: Path, restore_logging) -> None:
    path = tmp_path / "api" / "api.log"
    core_logging.configure_logging("INFO", log_file=str(path))
    core_logging.configure_logging("INFO", log_file=str(path))
    core_logging.get_logger("test.file").info("flow_run_crashed", run="r1")
    try:
        raise ZeroDivisionError("boom")
    except ZeroDivisionError:
        logging.getLogger("test.stdlib").exception("unhandled")
    logging.getLogger("test.stdlib").debug("hidden")
    core_logging.flush_log_file()
    records = _lines(path)
    assert [r["event"] for r in records] == ["flow_run_crashed", "unhandled"]
    assert records[0]["run"] == "r1" and records[0]["level"] == "info"
    assert records[1]["level"] == "error" and records[1]["logger"] == "test.stdlib"
    assert "ZeroDivisionError: boom" in records[1]["exception"]
    assert all(r["timestamp"].endswith("Z") for r in records)
    assert oct(path.stat().st_mode & 0o777) == "0o644"


def test_截断后从头接着写_文件被删换掉后重新打开(
    tmp_path: Path, restore_logging, monkeypatch
) -> None:
    path = tmp_path / "scheduler.log"
    monkeypatch.setattr(core_logging.LogFile, "REOPEN_CHECK_SECONDS", 0.0)
    core_logging.configure_logging("INFO", log_file=str(path))
    log = core_logging.get_logger("test.rotate")
    log.info("before")
    core_logging.flush_log_file()
    os.truncate(path, 0)
    log.info("after_truncate")
    core_logging.flush_log_file()
    assert path.read_bytes().startswith(b"{")
    path.unlink()
    log.info("after_unlink")
    core_logging.flush_log_file()
    assert [r["event"] for r in _lines(path)] == ["after_unlink"]


def test_日志文件写不进去不影响服务(tmp_path: Path, restore_logging, capsys) -> None:
    blocker = tmp_path / "not-a-dir"
    blocker.write_text("")
    core_logging.configure_logging("INFO", log_file=str(blocker / "api.log"))
    core_logging.get_logger("test.broken").info("still_on_stdout")
    core_logging.get_logger("test.broken").info("again")
    core_logging.flush_log_file()
    captured = capsys.readouterr()
    assert captured.out.count("still_on_stdout") == 1
    assert captured.err.count("log_file_unwritable") == 1


def test_写文件卡住时_事件循环里打日志不被拖住_满了丢掉并记数(
    tmp_path: Path, restore_logging, monkeypatch
) -> None:
    path = tmp_path / "api.log"
    release = threading.Event()
    real_write = core_logging.LogFile.write

    def stuck(self, line: str) -> None:

        release.wait(10)
        release.set()
        real_write(self, line)

    monkeypatch.setattr(core_logging.LogFile, "write", stuck)
    monkeypatch.setattr(core_logging._FileQueue, "QUEUE_SIZE", 50)
    core_logging.configure_logging("INFO", log_file=str(path))
    log = core_logging.get_logger("test.stuck")

    async def burst() -> float:
        started = time.monotonic()
        for i in range(100):
            log.info("line", i=i)
            await asyncio.sleep(0)
        return time.monotonic() - started

    try:
        assert asyncio.run(burst()) < 0.5
    finally:
        release.set()
    core_logging.flush_log_file()
    records = _lines(path)
    written = [r["i"] for r in records if r["event"] == "line"]
    dropped = sum(r["count"] for r in records if r["event"] == "log_lines_dropped")
    assert dropped > 0 and len(written) + dropped == 100
    assert written == sorted(written)


def test_进程正常退出时队列里的日志写完(tmp_path: Path) -> None:
    path = tmp_path / "api.log"
    script = f"""
import time
from core import logging as core_logging
real_write = core_logging.LogFile.write
def slow(self, line):
    time.sleep(0.002)
    real_write(self, line)
core_logging.LogFile.write = slow
core_logging.configure_logging("INFO", log_file={str(path)!r})
log = core_logging.get_logger("test.exit")
for i in range(500):
    log.info("line", i=i)
"""
    subprocess.run(
        [sys.executable, "-c", script],
        cwd=ROOT / "backend",
        check=True,
        capture_output=True,
        timeout=60,
    )
    assert [r["i"] for r in _lines(path)] == list(range(500))


def test_按天轮转_压缩_截断原文件_保留天数之外的删掉(tmp_path: Path) -> None:
    rotate = _rotate_module()
    api = tmp_path / "api"
    api.mkdir()
    log = api / "api.log"
    log.write_text('{"event": "a"}\n')
    day1 = datetime(2026, 11, 3, 10, 0, 0)
    rotate.run_once(tmp_path, 30, 1 << 30, now=day1)
    assert log.read_text() == '{"event": "a"}\n'
    rotate.run_once(tmp_path, 30, 1 << 30, now=day1.replace(hour=23))
    assert log.read_text() == '{"event": "a"}\n'
    day2 = datetime(2026, 11, 4, 0, 5, 0)
    rotate.run_once(tmp_path, 30, 1 << 30, now=day2)
    rotated = api / "api.log.20261104-000500.gz"
    assert log.read_bytes() == b""
    assert gzip.decompress(rotated.read_bytes()) == b'{"event": "a"}\n'
    assert oct(rotated.stat().st_mode & 0o777) == "0o644"

    rotate.run_once(tmp_path, 30, 1 << 30, now=day2.replace(hour=1))
    assert sorted(p.name for p in api.iterdir()) == ["api.log", rotated.name]

    old = api / "api.log.20260901-000000.gz"
    old.write_bytes(gzip.compress(b"old"))
    other = api / "unrelated.gz"
    other.write_bytes(b"")
    past = time.time() - 31 * 86400
    os.utime(old, (past, past))
    os.utime(other, (past, past))
    rotate.run_once(tmp_path, 30, 1 << 30, now=datetime.now())
    assert not old.exists() and other.exists() and rotated.exists()


def test_一天内超过大小也转_同一秒不覆盖(tmp_path: Path) -> None:
    rotate = _rotate_module()
    (tmp_path / "web").mkdir()
    log = tmp_path / "web" / "access.log"
    now = datetime(2026, 11, 3, 10, 0, 0)
    rotate.run_once(tmp_path, 30, 10, now=now)
    log.write_text("x" * 20)
    rotate.run_once(tmp_path, 30, 10, now=now)
    log.write_text("y" * 20)
    rotate.run_once(tmp_path, 30, 10, now=now)
    names = sorted(p.name for p in (tmp_path / "web").glob("*.gz"))
    assert names == ["access.log.20261103-100000-2.gz", "access.log.20261103-100000.gz"]


def test_不跟随符号链接(tmp_path: Path) -> None:
    rotate = _rotate_module()
    outside = tmp_path / "outside.log"
    outside.write_text("secret\n")
    root = tmp_path / "logs"
    (root / "api").mkdir(parents=True)
    (root / "api" / "api.log").symlink_to(outside)
    rotate.run_once(root, 30, 1, now=datetime(2026, 11, 3))
    rotate.run_once(root, 30, 1, now=datetime(2026, 11, 4))
    assert outside.read_text() == "secret\n"
    assert not list(root.rglob("*.gz"))


def test_生产编排_设了日志文件的服务都把宿主机目录挂到那里() -> None:
    compose = yaml.safe_load((ROOT / "docker-compose.prod.yml").read_text())
    services = compose["services"]
    expected = {
        "api": "LOG_FILE",
        "scheduler": "LOG_FILE",
        "assistant": "ASSISTANT_LOG_FILE",
        "cube": "SHUZI_LOG_FILE",
        "cube-refresh-worker": "SHUZI_LOG_FILE",
        "cubestore": "SHUZI_LOG_FILE",
    }
    root = "${SHUZI_LOG_DIR:-/data/logs/shuzi}"
    for name, variable in expected.items():
        log_file = services[name]["environment"][variable]
        assert log_file == f"/var/log/shuzi/{name}.log", name
        assert f"{root}/{name}:/var/log/shuzi" in services[name]["volumes"], name
    assert f"{root}/web:/var/log/shuzi" in services["web"]["volumes"]
    assert f"{root}:/shuzi-logs" in services["cube-runtime-init"]["volumes"]
    rotate = services["log-rotate"]
    assert rotate["image"] == services["api"]["image"]
    assert f"{root}:/logs" in rotate["volumes"]
    assert rotate["network_mode"] == "none"
    assert "${LOG_RETENTION_DAYS:-180}" in rotate["command"]

    nginx = (ROOT / "frontend/nginx.conf").read_text()
    assert "access_log /var/log/shuzi/access.log" in nginx
    assert "error_log /var/log/shuzi/error.log" in nginx
