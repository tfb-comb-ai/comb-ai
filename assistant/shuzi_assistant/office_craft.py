from __future__ import annotations

import asyncio
import base64
import json
import sys
from contextlib import AbstractAsyncContextManager
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from shuzi_assistant import craft_catalog
from shuzi_assistant.config import Settings
from shuzi_assistant.contracts import OFFICE_MAX_WARNINGS, OFFICE_WARNING_LEN
from shuzi_assistant.office_fidelity import FidelityReport

REPO = Path(__file__).resolve().parent.parent
RUNNER = REPO / "craft" / "craft_exec.py"
READBACK_LIMIT = 1500
MAX_OUTPUT = 200 * 1024 * 1024

CONVERT = {
    "csv": "xlsx",
    "tsv": "xlsx",
    "ods": "xlsx",
    "xls": "xlsx",
    "doc": "docx",
    "odt": "docx",
    "rtf": "docx",
}


class ExecUnavailableError(RuntimeError): ...


class ExecFailedError(RuntimeError): ...


@dataclass
class CraftRun:
    ok: bool
    output: list[str] = field(default_factory=list)
    file: bytes | None = None
    step: int | None = None
    error: str = ""
    unchanged: bool = False
    base: bytes | None = None

    warnings: list[str] = field(default_factory=list)

    report: FidelityReport | None = None

    formula_errors: list[str] = field(default_factory=list)

    def readback(self) -> str:

        text = "\n".join(self.output)
        return (
            text if len(text) <= READBACK_LIMIT else text[:READBACK_LIMIT] + "\n…（后面的省略了）"
        )

    def message(self, changes: list[dict[str, Any]]) -> str:
        if self.step is None or not 0 <= self.step < len(changes):
            return self.error
        change = changes[self.step]
        return f"第 {self.step + 1} 条（{change.get('command') or change.get('op')}）：{self.error}"


class CraftExecutor:
    def __init__(
        self, settings: Settings, gate: AbstractAsyncContextManager[Any] | None = None
    ) -> None:
        self.socket = settings.craft_exec_socket
        self.cli_dir = Path(settings.craft_exec_cli_dir or REPO / ".cache" / "craft")
        self.timeout = settings.craft_exec_timeout_seconds
        self.memory_mb = settings.craft_exec_memory_mb

        self._gate: AbstractAsyncContextManager[Any] = (
            gate if gate is not None else asyncio.Semaphore(max(1, settings.craft_exec_concurrency))
        )

    @property
    def mode(self) -> str | None:
        if self.socket:
            return "socket"
        if RUNNER.is_file() and self.cli_dir.is_dir():
            return "subprocess"
        return None

    async def _ask(self, job: dict[str, Any]) -> dict[str, Any]:
        mode = self.mode
        if mode is None:
            raise ExecUnavailableError("没有配置 Craft 执行器")
        payload = json.dumps(job, ensure_ascii=False).encode()
        async with self._gate:
            raw = await (self._socket(payload) if mode == "socket" else self._subprocess(payload))
        try:
            out = json.loads(raw)
        except ValueError:
            raise ExecFailedError("执行器的输出不对") from None
        if not isinstance(out, dict):
            raise ExecFailedError("执行器的输出不对")
        if "fatal" in out:
            raise ExecFailedError(f"执行器出错：{str(out['fatal'])[:300]}")
        return out

    async def convert(self, extension: str, data: bytes) -> tuple[bytes, list[str]]:

        fmt = CONVERT[extension]
        app = craft_catalog.app_of(fmt)
        out = await self._ask(
            {
                "mode": "convert",
                "app": app.name,
                "version": app.version,
                "from": extension,
                "file": base64.b64encode(data).decode(),
            }
        )
        if not out.get("ok"):
            raise ExecFailedError(f"转换失败：{str(out.get('error') or '')[:300]}")
        return base64.b64decode(str(out["file"])), [str(x) for x in out.get("output") or []][:20]

    async def run(self, fmt: str, data: bytes, changes: list[dict[str, Any]]) -> CraftRun:
        data64 = base64.b64encode(data).decode()
        out = await self._ask(
            {"app": "markdown", "file": data64, "changes": changes}
            if fmt == "md"
            else craft_catalog.job(fmt, data64, changes)
        )
        lines = [str(x) for x in out.get("output") or []][:60]
        if not out.get("ok"):
            step = out.get("step")
            return CraftRun(
                ok=False,
                output=lines,
                step=step if isinstance(step, int) else None,
                error=str(out.get("error") or "执行失败")[:500],
            )
        return CraftRun(
            ok=True,
            output=lines,
            file=base64.b64decode(str(out["file"])),
            unchanged=bool(out.get("unchanged")),
            warnings=[str(x)[:OFFICE_WARNING_LEN] for x in out.get("warnings") or []][
                :OFFICE_MAX_WARNINGS
            ],
        )

    def command(self) -> list[str]:
        return [
            sys.executable,
            "-I",
            str(RUNNER),
            "run",
            "--cli-dir",
            str(self.cli_dir),
            "--timeout",
            str(self.timeout),
            "--memory-mb",
            str(self.memory_mb),
        ]

    async def _subprocess(self, payload: bytes) -> bytes:
        try:
            proc = await asyncio.create_subprocess_exec(
                *self.command(),
                stdin=asyncio.subprocess.PIPE,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
                env={},
                cwd=str(self.cli_dir),
                limit=MAX_OUTPUT,
            )
        except OSError as error:
            raise ExecUnavailableError(f"起不来执行器：{error}") from error
        try:
            out, err = await asyncio.wait_for(proc.communicate(payload), self.timeout + 10)
        except asyncio.TimeoutError:
            proc.kill()
            await proc.wait()
            raise ExecFailedError(f"执行超过 {int(self.timeout)} 秒，已停止") from None
        except BaseException:
            proc.kill()
            raise
        if proc.returncode != 0:
            raise ExecFailedError(f"执行器异常退出：{err.decode(errors='replace')[-300:]}")
        return out

    async def _socket(self, payload: bytes) -> bytes:
        try:
            reader, writer = await asyncio.wait_for(
                asyncio.open_unix_connection(self.socket, limit=MAX_OUTPUT), 5
            )
        except (OSError, asyncio.TimeoutError) as error:
            raise ExecUnavailableError(f"连不上执行器：{error}") from error
        try:
            writer.write(payload)
            await writer.drain()
            writer.write_eof()
            return await asyncio.wait_for(reader.read(), self.timeout + 10)
        except asyncio.TimeoutError:
            raise ExecFailedError(f"执行超过 {int(self.timeout)} 秒，已停止") from None
        finally:
            writer.close()
