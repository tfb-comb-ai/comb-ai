from __future__ import annotations

import contextlib
import json
import shutil
import subprocess
import threading
import time
import uuid
from pathlib import Path
from typing import Any

from contracts.capability import ToolResult, ToolSpec
from contracts.errors import ErrorCode, InvalidRequestError
from contracts.outbound_policy import OutboundPolicyRules
from modules.capability import package, proxy
from modules.capability.normalize import shape_of
from modules.scripting.sandbox import base_binds, preflight, resource_scope

_PROXY_PORT = 18080


_MAX_TASKS = 64

_SOCK_MOUNT = "/run/cap"


def _plugin_binds(root: Path, sock_dir: Path) -> list[str]:

    out = base_binds()
    for path in ("/etc/ssl", "/etc/ca-certificates", "/etc/pki"):
        if Path(path).exists():
            out += ["--ro-bind", path, path]
    interpreter = root / ".venv" / "bin" / "python"
    if interpreter.is_symlink():
        real = interpreter.resolve()
        anchor = real
        for parent in real.parents:
            if parent.name == "python" or parent.name.startswith("cpython-"):
                anchor = parent
        out += ["--ro-bind", str(anchor), str(anchor)]
    out += ["--ro-bind", str(root), str(root)]
    out += ["--bind", str(sock_dir), _SOCK_MOUNT]
    return out


def _inner_script(root: Path) -> str:

    sock = f"{_SOCK_MOUNT}/{proxy.SOCKET_NAME}"
    return (
        f"socat TCP-LISTEN:{_PROXY_PORT},fork,reuseaddr,bind=127.0.0.1 "
        f"UNIX-CONNECT:{sock} 2>/dev/null & "
        f"{root}/.venv/bin/python -u main.py"
    )


def _sandbox_env() -> list[str]:

    endpoint = f"http://127.0.0.1:{_PROXY_PORT}"
    pairs = {
        "PATH": "/usr/bin:/bin",
        "HOME": "/tmp",
        "LANG": "C.UTF-8",
        "PYTHONUNBUFFERED": "1",
        "INSTALL_METHOD": "local",
        "HTTP_PROXY": endpoint,
        "HTTPS_PROXY": endpoint,
        "http_proxy": endpoint,
        "https_proxy": endpoint,
        "NO_PROXY": "127.0.0.1,localhost",
        "no_proxy": "127.0.0.1,localhost",
    }
    out = ["--clearenv"]
    for key, value in pairs.items():
        out += ["--setenv", key, value]
    return out


def health(python: str = "") -> tuple[bool, str]:

    blocked = preflight()
    if blocked:
        return False, blocked
    if not shutil.which("socat"):
        return False, "机器上没有 socat，插件的出站白名单靠它转发。装上再跑。"
    if not shutil.which("uv"):
        return False, "机器上没有 uv，建不了插件的运行环境。见 https://docs.astral.sh/uv/"
    try:
        package.find_python(python)
    except InvalidRequestError as exc:
        return False, str(exc)
    return True, ""


def discover(installed: package.Installed) -> list[ToolSpec]:

    out: list[ToolSpec] = []
    for provider in package.tool_providers(installed):
        raw_identity = provider.get("identity")
        identity: dict[str, Any] = raw_identity if isinstance(raw_identity, dict) else {}
        provider_name = str(identity.get("name") or "")
        for tool in provider.get("__tools__") or []:
            out.append(_tool_spec(tool, provider_name))
    return out


def _localized(value: Any, fallback: str = "") -> str:
    if isinstance(value, dict):
        return str(value.get("zh_Hans") or value.get("en_US") or fallback)
    return str(value or fallback)


def _tool_spec(tool: dict[str, Any], provider_name: str) -> ToolSpec:
    from contracts.capability import ToolOption, ToolParam

    raw_identity = tool.get("identity")
    identity: dict[str, Any] = raw_identity if isinstance(raw_identity, dict) else {}
    name = str(identity.get("name") or "")
    raw_desc = tool.get("description")
    description: dict[str, Any] = raw_desc if isinstance(raw_desc, dict) else {}
    human = description.get("human")

    params: list[ToolParam] = []
    for raw in tool.get("parameters") or []:
        if not isinstance(raw, dict) or not raw.get("name"):
            continue

        options = [
            ToolOption(
                value=str(item.get("value") or ""),
                label=_localized(item.get("label"), str(item.get("value") or "")),
            )
            for item in (raw.get("options") or [])
            if isinstance(item, dict) and item.get("value") is not None
        ]
        params.append(
            ToolParam(
                name=str(raw["name"]),
                label=_localized(raw.get("label"), str(raw["name"])),
                description=_localized(raw.get("human_description"))
                or str(raw.get("llm_description") or ""),
                type=_param_type(str(raw.get("type") or "string"), options),
                required=bool(raw.get("required")),
                default=raw.get("default"),
                options=options,
                raw={"form": str(raw.get("form") or "llm")},
            )
        )
    raw_output = tool.get("output_schema")
    output: dict[str, Any] = raw_output if isinstance(raw_output, dict) else {}
    return ToolSpec(
        name=name,
        label=_localized(identity.get("label"), name),
        description=_localized(human) or "",
        params=params,
        output_shape=shape_of(output or {}),
        safe_to_repeat=False,
        raw={"provider": provider_name},
    )


_DIFY_TYPES = {
    "string": "string",
    "number": "number",
    "boolean": "boolean",
    "select": "select",
    "secret-input": "secret",
    "array": "json",
    "object": "json",
}


def _param_type(raw: str, options: list[Any]) -> Any:
    if options:
        return "select"
    return _DIFY_TYPES.get(raw, "string")


def invoke(
    installed: package.Installed,
    tool: ToolSpec,
    parameters: dict[str, Any],
    *,
    credentials: dict[str, str],
    outbound_policy: OutboundPolicyRules,
    timeout_s: float = 60,
    memory_mb: int = 512,
) -> ToolResult:

    blocked = preflight()
    if blocked:
        raise InvalidRequestError(blocked, code=ErrorCode.INVALID_CONFIG)
    if not installed.ready:
        raise InvalidRequestError(
            "这个插件的运行环境还没建好，在能力页面上点一次「重新安装」",
            code=ErrorCode.INVALID_CONFIG,
        )

    session_id = str(uuid.uuid4())
    request: dict[str, Any] = {
        "session_id": session_id,
        "event": "request",
        "data": {
            "type": "tool",
            "action": "invoke_tool",
            "user_id": "shuzi",
            "provider": str(tool.raw.get("provider") or ""),
            "tool": tool.name,
            "credentials": dict(credentials),
            "tool_parameters": parameters,
        },
    }

    started = time.monotonic()
    with proxy.AllowlistProxy(outbound_policy=outbound_policy) as gateway:
        command = [
            *resource_scope(timeout_s=timeout_s, memory_mb=memory_mb, max_tasks=_MAX_TASKS),
            "bwrap",
            "--unshare-all",
            *_plugin_binds(installed.root, gateway.socket_path.parent),
            *_sandbox_env(),
            "--proc",
            "/proc",
            "--dev",
            "/dev",
            "--tmpfs",
            "/tmp",
            "--chdir",
            str(installed.root),
            "--die-with-parent",
            "--new-session",
            "--",
            "sh",
            "-c",
            _inner_script(installed.root),
        ]
        line = json.dumps(request, ensure_ascii=False, default=str) + "\n"
        result, raw_code = _converse(command, line, session_id, timeout_s)
        net_log = gateway.ledger.lines()

    result.logs = [*net_log, *result.logs]
    elapsed = time.monotonic() - started
    result.duration_ms = int(elapsed * 1000)
    if not result.ok and not result.error:
        result.error = _why_empty(raw_code, timed_out=elapsed >= int(timeout_s))
    return result


def _converse(
    command: list[str], line: str, session_id: str, timeout_s: float
) -> tuple[ToolResult, int]:

    proc = subprocess.Popen(  # noqa: S603
        command,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        env=None,
    )
    collected: list[str] = []

    errors: list[str] = []
    done = threading.Event()

    def pump() -> None:

        assert proc.stdout is not None
        while True:
            raw = proc.stdout.readline()
            if not raw:
                break
            text = raw.decode(errors="replace")
            collected.append(text)

            if '"type": "end"' in text or '"type":"end"' in text:
                break
        done.set()

    def drain_errors() -> None:
        assert proc.stderr is not None
        for raw in iter(proc.stderr.readline, b""):
            errors.append(raw.decode(errors="replace"))

    reader = threading.Thread(target=pump, daemon=True)
    reader.start()
    stderr_reader = threading.Thread(target=drain_errors, daemon=True)
    stderr_reader.start()
    try:
        assert proc.stdin is not None
        proc.stdin.write(line.encode())
        proc.stdin.flush()
        done.wait(timeout=timeout_s)
    finally:
        with contextlib.suppress(OSError):
            assert proc.stdin is not None
            proc.stdin.close()
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait(timeout=5)
        reader.join(timeout=2)
        stderr_reader.join(timeout=2)

    complaint = "".join(errors).strip()
    if not done.is_set():
        return (
            ToolResult(ok=False, error=f"插件超过 {timeout_s:g} 秒没有返回，已经停掉了。"),
            proc.returncode or 0,
        )
    result = _read_stream("".join(collected), session_id)
    if not result.ok and not result.error and complaint:
        result.error = f"插件挂了：{complaint[-600:]}"
    return result, proc.returncode or 0


def _read_stream(text: str, session_id: str) -> ToolResult:

    logs: list[str] = []
    chunks: list[Any] = []
    failure = ""
    ended = False

    for line in text.splitlines():
        line = line.strip()
        if not line or not line.startswith("{"):
            continue
        try:
            message = json.loads(line)
        except json.JSONDecodeError:
            continue
        if not isinstance(message, dict):
            continue
        event = message.get("event")
        if event == "log":
            payload = message.get("data") or {}
            note = payload.get("message") if isinstance(payload, dict) else None
            if note:
                logs.append(str(note))
            continue
        if event == "error":
            payload = message.get("data") or {}
            failure = str(payload.get("error") or payload) if payload else "插件报错"
            continue
        if event != "session" or message.get("session_id") != session_id:
            continue
        body = message.get("data")
        if not isinstance(body, dict):
            continue
        kind = body.get("type")
        if kind == "end":
            ended = True
            break
        if kind == "error":
            inner = body.get("data") or {}
            failure = str(inner.get("error") or inner) if inner else "插件报错"
            continue
        if kind == "stream":
            chunks.append(body.get("data"))

    if failure:
        return ToolResult(ok=False, error=failure, logs=logs)
    if not chunks:
        if ended:
            return ToolResult(ok=False, error="插件跑完了但什么都没返回", logs=logs)
        return ToolResult(ok=False, error="", logs=logs)
    return ToolResult(ok=True, data=_collapse(chunks), logs=logs)


def _collapse(chunks: list[Any]) -> Any:

    texts: list[str] = []
    objects: list[Any] = []
    for chunk in chunks:
        if not isinstance(chunk, dict):
            continue
        kind = chunk.get("type")
        raw_message = chunk.get("message")
        message: dict[str, Any] = raw_message if isinstance(raw_message, dict) else {}
        if kind == "json":
            objects.append(message.get("json_object"))
        elif kind in ("text", "link"):
            texts.append(str(message.get("text") or ""))
    if objects:
        return objects[0] if len(objects) == 1 else objects
    return "\n".join(texts) if texts else None


_KILLED: dict[int, str] = {
    9: "插件内存超了上限，已经被停掉。",
    15: "插件跑得太久，已经被停掉。",
}


def _why_empty(returncode: int, *, timed_out: bool) -> str:

    signal = -returncode if returncode < 0 else (returncode - 128 if returncode > 128 else 0)

    if signal == 15 and not timed_out:
        signal = 9
    if signal in _KILLED:
        return _KILLED[signal]
    return "插件没有返回结果。看它的日志——多半是 provider 或 tool 的 yaml 有问题。"


__all__ = ["discover", "health", "invoke"]
