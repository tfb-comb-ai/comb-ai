from __future__ import annotations

import json
import os
import shutil
import signal
import subprocess
import time
from pathlib import Path

import pytest

START = Path(__file__).resolve().parents[2] / "cube" / "runtime" / "start.sh"
pytestmark = pytest.mark.skipif(shutil.which("sh") is None, reason="需要 sh")

HASH = "0123456789abcdef"


def run(runtime: Path, *command: str, cwd: Path | None = None, **extra: str) -> subprocess.Popen:
    env = {
        "PATH": os.environ.get("PATH", ""),
        "SHUZI_RUNTIME_DIR": str(runtime),
        "SHUZI_RUNTIME_POLL": "0.2",
        "SHUZI_RUNTIME_TERM_WAIT": "2",
        "OUT": str(runtime / "out"),
        "CUBEJS_CONCURRENCY": "8",
        **extra,
    }
    return subprocess.Popen(["sh", str(START), "cube", "--", *command], env=env, cwd=cwd or runtime)


def write_env(runtime: Path, *lines: str) -> None:
    (runtime / "cube.env").write_text("\n".join([f"# shuzi-env {HASH}", *lines]) + "\n")


def wait_for(path: Path, timeout: float = 5) -> str:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if path.exists() and path.read_text().strip():
            return path.read_text().strip()
        time.sleep(0.05)
    raise AssertionError(f"{path.name} 没出现")


SERVE = ("sh", "-c", 'printf "%s" "$CUBEJS_CONCURRENCY" > "$OUT"; sleep 30')


def test_读_env_启动_重启号变了就以0退出(tmp_path: Path) -> None:
    write_env(tmp_path, "export CUBEJS_CONCURRENCY='6'")
    (tmp_path / "cube.generation").write_text("4\n")
    proc = run(tmp_path, *SERVE)
    try:
        assert wait_for(tmp_path / "out") == "6"
        running = json.loads(wait_for(tmp_path / "cube.running"))
        assert running["generation"] == 4
        assert running["env_hash"] == HASH
        assert running["fallback"] is False
        (tmp_path / "cube.generation").write_text("5\n")
        assert proc.wait(timeout=5) == 0
    finally:
        proc.kill()


def test_值只作为字面量进环境(tmp_path: Path) -> None:
    write_env(tmp_path, "export CUBEJS_CONCURRENCY='a'\\''b$(id)`id`'")
    proc = run(tmp_path, *SERVE)
    try:
        assert wait_for(tmp_path / "out") == "a'b$(id)`id`"
    finally:
        proc.kill()


def test_快速退出原样带出退出码并计数_连续三次后回退默认值(tmp_path: Path) -> None:
    write_env(tmp_path, "export CUBEJS_CONCURRENCY='6'")
    proc = run(tmp_path, "sh", "-c", "exit 3")
    assert proc.wait(timeout=5) == 3
    assert (tmp_path / "cube.crashes").read_text().strip() == "1"

    (tmp_path / "cube.crashes").write_text("3\n")
    (tmp_path / "out").unlink(missing_ok=True)
    proc = run(tmp_path, *SERVE)
    try:
        assert wait_for(tmp_path / "out") == "8"
        running = json.loads(wait_for(tmp_path / "cube.running"))
        assert running["fallback"] is True
        assert running["env_hash"] == ""
    finally:
        proc.kill()


def test_稳定运行后清零计数(tmp_path: Path) -> None:
    (tmp_path / "cube.crashes").write_text("2\n")
    proc = run(tmp_path, *SERVE, SHUZI_RUNTIME_STABLE="1")
    try:
        wait_for(tmp_path / "out")
        deadline = time.monotonic() + 5
        while (tmp_path / "cube.crashes").read_text().strip() != "0":
            assert time.monotonic() < deadline, "计数没清零"
            time.sleep(0.1)
    finally:
        proc.kill()


def test_收到停止信号转发给服务_不算崩溃(tmp_path: Path) -> None:
    proc = run(tmp_path, *SERVE)
    wait_for(tmp_path / "out")
    proc.send_signal(signal.SIGTERM)
    proc.wait(timeout=5)
    assert not (tmp_path / "cube.crashes").exists() or (
        (tmp_path / "cube.crashes").read_text().strip() == "0"
    )


def test_相对路径命令在原工作目录启动(tmp_path: Path) -> None:
    work = tmp_path / "work"
    work.mkdir()
    fake = work / "fake"
    fake.write_text('#!/bin/sh\nprintf ok > "$OUT"\nsleep 30\n')
    fake.chmod(0o755)
    proc = run(tmp_path, "./fake", cwd=work)
    try:
        assert wait_for(tmp_path / "out") == "ok"
    finally:
        proc.kill()


def test_计数文件内容异常按零处理(tmp_path: Path) -> None:
    write_env(tmp_path, "export CUBEJS_CONCURRENCY='6'")
    (tmp_path / "cube.crashes").write_text("garbage\n")
    proc = run(tmp_path, *SERVE)
    try:
        assert wait_for(tmp_path / "out") == "6"
    finally:
        proc.kill()


def test_运行期间持续刷新_running_的时间作为心跳(tmp_path: Path) -> None:

    proc = run(tmp_path, *SERVE)
    try:
        wait_for(tmp_path / "cube.running")
        first = (tmp_path / "cube.running").stat().st_mtime
        deadline = time.monotonic() + 5
        while (tmp_path / "cube.running").stat().st_mtime <= first:
            assert time.monotonic() < deadline, "running 没有被刷新"
            time.sleep(0.2)
    finally:
        proc.kill()


SHOW_SECRET = (
    "sh",
    "-c",
    'printf "%s|%s" "$CUBEJS_API_SECRET" "$CUBEJS_CONCURRENCY" > "$OUT"; sleep 30',
)


def test_要求密钥时没有就等_出现后读入再启动(tmp_path: Path) -> None:

    write_env(tmp_path, "export CUBEJS_CONCURRENCY='6'")
    proc = run(tmp_path, *SHOW_SECRET, SHUZI_REQUIRE_SECRETS="1")
    try:
        time.sleep(1)
        assert not (tmp_path / "out").exists() and proc.poll() is None
        (tmp_path / "secrets.env").write_text("export CUBEJS_API_SECRET='s'\\''x'\n")
        assert wait_for(tmp_path / "out") == "s'x|6"
    finally:
        proc.kill()


def test_有旧密钥文件照常启动_回报镜像版本(tmp_path: Path) -> None:
    (tmp_path / "secrets.env").write_text("export CUBEJS_API_SECRET='old'\n")
    proc = run(tmp_path, *SHOW_SECRET, SHUZI_REQUIRE_SECRETS="1", SHUZI_CUBE_VERSION="1.7.8")
    try:
        assert wait_for(tmp_path / "out") == "old|8"
        assert json.loads(wait_for(tmp_path / "cube.running"))["version"] == "1.7.8"
    finally:
        proc.kill()


def test_记下启动时读到的_cube_js_摘要(tmp_path: Path) -> None:
    import hashlib

    conf = tmp_path / "cube.js"
    conf.write_text("module.exports = {};\n")
    proc = run(tmp_path, *SERVE, SHUZI_CUBE_JS=str(conf))
    try:
        running = json.loads(wait_for(tmp_path / "cube.running"))
        assert running["cube_js"] == hashlib.sha256(conf.read_bytes()).hexdigest()
    finally:
        proc.kill()


def test_记下启动时加载的驱动文件(tmp_path: Path) -> None:

    jars = tmp_path / "jars"
    jars.mkdir()
    hive = "hive-jdbc__" + "a" * 64 + ".jar"
    impala = "impala-jdbc__" + "b" * 64 + ".jar"
    for name in (impala, hive, f"{hive}.tmp", "a.jar"):
        (jars / name).write_text("")
    proc = run(tmp_path, *SERVE)
    try:
        running = json.loads(wait_for(tmp_path / "cube.running"))
        assert running["jars"] == f"{hive},{impala}"
    finally:
        proc.kill()


def test_没有驱动目录时记成空(tmp_path: Path) -> None:
    proc = run(tmp_path, *SERVE)
    try:
        assert json.loads(wait_for(tmp_path / "cube.running"))["jars"] == ""
    finally:
        proc.kill()


def test_只加载代理清单里的驱动_忽略旧的驱动目录变量(tmp_path: Path) -> None:

    jars = tmp_path / "jars"
    jars.mkdir()
    old = "hive-jdbc__" + "a" * 64 + ".jar"
    new = "hive-jdbc__" + "b" * 64 + ".jar"
    missing = "impala-jdbc__" + "c" * 64 + ".jar"
    for name in (old, new):
        (jars / name).write_text("")
    (jars / "jars.list").write_text(f"{new}\n{missing}\n")
    legacy = tmp_path / "legacy"
    legacy.mkdir()
    (legacy / ("hive-jdbc__" + "f" * 64 + ".jar")).write_text("")
    proc = run(tmp_path, *SERVE, SHUZI_JDBC_JAR_DIR=str(legacy))
    try:
        assert json.loads(wait_for(tmp_path / "cube.running"))["jars"] == new
    finally:
        proc.kill()


def test_配了日志文件_输出同时进标准输出和文件_重启号照旧生效(tmp_path: Path) -> None:
    log = tmp_path / "logs" / "cube" / "cube.log"
    proc = subprocess.Popen(
        [
            "sh",
            str(START),
            "cube",
            "--",
            "sh",
            "-c",
            'echo out-line; echo err-line >&2; trap "echo stopped; exit 0" TERM; '
            "while :; do sleep 0.1; done",
        ],
        env={
            "PATH": os.environ.get("PATH", ""),
            "SHUZI_RUNTIME_DIR": str(tmp_path),
            "SHUZI_RUNTIME_POLL": "0.2",
            "SHUZI_RUNTIME_TERM_WAIT": "2",
            "SHUZI_LOG_FILE": str(log),
            "TMPDIR": str(tmp_path),
        },
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    try:
        wait_for(log)
        (tmp_path / "cube.generation").write_text("1\n")
        stdout, stderr = proc.communicate(timeout=10)
        assert proc.returncode == 0
    finally:
        proc.kill()
    content = log.read_text()
    for line in ("out-line", "err-line", "重启号 0 → 1", "stopped"):
        assert line in content and line in stdout, line
    assert oct(log.stat().st_mode & 0o777) == "0o644"
    assert not list(tmp_path.glob("shuzi-cube-log.*"))


def test_日志文件不可写时只写标准输出_服务照常启动(tmp_path: Path) -> None:
    blocker = tmp_path / "blocker"
    blocker.write_text("")
    proc = subprocess.run(
        ["sh", str(START), "cube", "--", "sh", "-c", "echo served"],
        env={
            "PATH": os.environ.get("PATH", ""),
            "SHUZI_RUNTIME_DIR": str(tmp_path),
            "SHUZI_LOG_FILE": str(blocker / "cube.log"),
        },
        capture_output=True,
        text=True,
        timeout=10,
    )
    assert proc.returncode == 0
    assert "served" in proc.stdout
    assert "只写标准输出" in proc.stderr
