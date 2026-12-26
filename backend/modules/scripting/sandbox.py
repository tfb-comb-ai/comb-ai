from __future__ import annotations

import json
import shutil
import subprocess
import tempfile
import time
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import IO, Any

from contracts.errors import ErrorCode, InvalidRequestError

_BOOTSTRAP = r"""
import json, sys

payload = json.loads(sys.stdin.read())
scope = {"__name__": "__script__"}
try:
    exec(compile(payload["code"], "<脚本>", "exec"), scope)
except Exception as exc:
    print(json.dumps({"ok": False, "error": f"脚本本身有语法或导入错误：{exc}"}))
    sys.exit(0)

handle = scope.get("handle")
if not callable(handle):
    print(json.dumps({"ok": False, "error": "脚本里必须有一个 handle(rows) 函数"}))
    sys.exit(0)

try:
    result = handle(payload["rows"])
except Exception as exc:
    print(json.dumps({"ok": False, "error": f"{type(exc).__name__}: {exc}"}))
    sys.exit(0)

# 金额全程字符串：default=str 保证 Decimal 不会经过 float。
# 经一次 float 精度就回不来了，而且没有任何症状
print(json.dumps({"ok": True, "result": result}, default=str, ensure_ascii=False))
"""


@dataclass
class SandboxResult:
    ok: bool
    rows: list[dict[str, Any]] = field(default_factory=list)
    value: Any = None
    error: str = ""

    is_rows: bool = False


_CLEAN_ENV = [
    "--clearenv",
    "--setenv",
    "PATH",
    "/usr/bin:/bin",
    "--setenv",
    "LANG",
    "C.UTF-8",
    "--setenv",
    "HOME",
    "/tmp",
]


def preflight() -> str:

    if not shutil.which("bwrap"):
        return "机器上没有 bubblewrap（bwrap），脚本执行的文件与网络隔离靠它。装上再跑。"
    if not shutil.which("systemd-run"):
        return "机器上没有 systemd-run，内存和超时限制靠它。装上再跑。"

    probe = subprocess.run(  # noqa: S603
        ["bwrap", "--unshare-all", *base_binds(), "--", "python3", "-I", "-S", "-c", ""],
        capture_output=True,
        timeout=10,
    )
    if probe.returncode != 0:
        return (
            "这台机器不允许非特权 user namespace，bubblewrap 起不来"
            f"（{probe.stderr.decode(errors='replace').strip()[:120]}）。"
            "Ubuntu 24.04+ 的 AppArmor 会限制它，也可能是 sysctl 关掉了。"
        )
    return ""


def base_binds() -> list[str]:

    out: list[str] = []
    for path in ("/usr", "/bin", "/sbin", "/lib", "/lib32", "/lib64", "/etc/alternatives"):
        target = Path(path)
        if target.is_symlink():
            out += ["--symlink", str(target.readlink()), path]
        elif target.exists():
            out += ["--ro-bind", path, path]
    return out


def resource_scope(*, timeout_s: float, memory_mb: int, max_tasks: int) -> list[str]:

    return [
        "systemd-run",
        "--user",
        "--scope",
        "--quiet",
        "--collect",
        "-p",
        f"MemoryMax={memory_mb}M",
        "-p",
        "MemorySwapMax=0",
        "-p",
        f"TasksMax={max_tasks}",
        "-p",
        f"RuntimeMaxSec={int(timeout_s)}",
        "--",
    ]


def _command(*, timeout_s: float, memory_mb: int, max_tasks: int) -> list[str]:
    return [
        *resource_scope(timeout_s=timeout_s, memory_mb=memory_mb, max_tasks=max_tasks),
        "bwrap",
        "--unshare-all",
        *base_binds(),
        *_CLEAN_ENV,
        "--proc",
        "/proc",
        "--dev",
        "/dev",
        "--tmpfs",
        "/tmp",
        "--die-with-parent",
        "--new-session",
        "--",
        "python3",
        "-I",
        "-S",
        "-c",
        _BOOTSTRAP,
    ]


Rows = Iterable[dict[str, Any]]


def _write_list(handle: IO[bytes], items: Rows) -> None:
    handle.write(b"[")
    for index, row in enumerate(items):
        if index:
            handle.write(b", ")

        handle.write(json.dumps(row, default=str, ensure_ascii=False).encode())
    handle.write(b"]")


def _write_payload(handle: IO[bytes], code: str, rows: Rows | Mapping[str, Rows]) -> None:

    handle.write(b'{"code": ' + json.dumps(code, ensure_ascii=False).encode() + b', "rows": ')
    if isinstance(rows, Mapping):
        handle.write(b"{")
        for index, (alias, items) in enumerate(rows.items()):
            if index:
                handle.write(b", ")
            handle.write(json.dumps(str(alias), ensure_ascii=False).encode() + b": ")
            _write_list(handle, items)
        handle.write(b"}")
    else:
        _write_list(handle, rows)
    handle.write(b"}")


def run(
    code: str,
    rows: Rows | Mapping[str, Rows],
    *,
    timeout_s: float = 30,
    memory_mb: int = 256,
    max_tasks: int = 32,
) -> SandboxResult:

    blocked = preflight()
    if blocked:
        raise InvalidRequestError(blocked, code=ErrorCode.INVALID_CONFIG)

    with tempfile.TemporaryFile() as payload:
        _write_payload(payload, code, rows)
        payload.seek(0)
        started = time.monotonic()
        try:
            done = subprocess.run(  # noqa: S603
                _command(timeout_s=timeout_s, memory_mb=memory_mb, max_tasks=max_tasks),
                stdin=payload,
                capture_output=True,
                timeout=timeout_s + 5,
            )
        except subprocess.TimeoutExpired:
            return SandboxResult(ok=False, error=f"超过 {timeout_s:g} 秒还没跑完，已经停掉了。")

    out = done.stdout.decode(errors="replace").strip()
    if not out:
        timed_out = time.monotonic() - started >= int(timeout_s)
        error = _why_empty(done.returncode, done.stderr, timed_out=timed_out)
        return SandboxResult(ok=False, error=error)

    try:
        parsed = json.loads(out.splitlines()[-1])
    except json.JSONDecodeError:
        return SandboxResult(ok=False, error=f"脚本没有返回结果。它打印了：{out[:400]}")

    if not parsed.get("ok"):
        return SandboxResult(ok=False, error=str(parsed.get("error", "脚本执行失败")))

    result = parsed.get("result")
    if isinstance(result, list):
        rows_out = [r for r in result if isinstance(r, dict)]
        if len(rows_out) != len(result):
            return SandboxResult(
                ok=False,
                error=f"返回的列表里有 {len(result) - len(rows_out)} 项不是字典。"
                "数据行必须是 {列名: 值} 的字典。",
            )
        return SandboxResult(ok=True, rows=rows_out, value=rows_out, is_rows=True)
    return SandboxResult(ok=True, value=result)


_KILLED: dict[int, str] = {
    9: "内存超了上限，已经被停掉。挑更少的列，或者分批处理。",
    15: "跑得太久，已经被停掉。检查有没有死循环。",
    24: "CPU 时间超了上限，已经被停掉。",
}


def _why_empty(returncode: int, stderr: bytes, *, timed_out: bool) -> str:

    text = stderr.decode(errors="replace").strip()
    signal = -returncode if returncode < 0 else (returncode - 128 if returncode > 128 else 0)
    if signal == 15 and not timed_out:
        signal = 9
    if signal in _KILLED:
        return _KILLED[signal]
    return f"脚本没有产出任何结果（退出码 {returncode}）。{text[:300]}"


__all__ = ["SandboxResult", "base_binds", "preflight", "resource_scope", "run"]
