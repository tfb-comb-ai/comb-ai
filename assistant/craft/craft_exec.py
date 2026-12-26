#!/usr/bin/env python3


from __future__ import annotations

import argparse
import base64
import importlib.util
import json
import os
import re
import resource
import socketserver
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

EXT = {"gridcraft": "xlsx", "wordcraft": "docx", "deckcraft": "pptx"}

CONVERT_FROM = {
    "gridcraft": ("csv", "tsv", "ods", "xls"),
    "wordcraft": ("doc", "odt", "rtf"),
}
MAX_JOB = 200 * 1024 * 1024
MAX_LINE = 300
MAX_WARNINGS = 20
_STEP = {
    "gridcraft": re.compile(r"step (\d+) \([^)]*\): (.*)"),
    "wordcraft": re.compile(r"command (\d+) \([^)]*\): (.*)"),
    "deckcraft": re.compile(r"cmds\.txt:(\d+): (.*)"),
}


def _limits(memory_mb: int) -> Any:
    def apply() -> None:
        size = memory_mb * 1024 * 1024
        resource.setrlimit(resource.RLIMIT_AS, (size, size))

    return apply


def _argv(app: str, cli: Path, work: Path, commands: list[dict[str, Any]]) -> list[str]:
    src, out = work / f"in.{EXT[app]}", work / f"out.{EXT[app]}"
    if app == "gridcraft":
        script = work / "cmds.jsonl"
        script.write_text("".join(json.dumps(c, ensure_ascii=False) + "\n" for c in commands))
        return [
            str(cli),
            "run",
            "--in",
            str(src),
            "--script",
            str(script),
            "--out",
            str(out),
        ]
    if app == "wordcraft":
        script = work / "cmds.json"
        script.write_text(json.dumps({"commands": commands}, ensure_ascii=False))
        return [
            str(cli),
            "run",
            "--file",
            str(src),
            "--script",
            str(script),
            "--save",
            str(out),
            "--print",
            "--author",
            "AI",
        ]
    script = work / "cmds.txt"
    script.write_text(
        "".join(
            f"{c['command']}={json.dumps(c.get('params') or {}, ensure_ascii=False)}\n"
            for c in commands
        )
    )
    return [
        str(cli),
        "run",
        "--in",
        str(src),
        "--cmd-file",
        str(script),
        "--save",
        str(out),
        "--print",
    ]


def _span(change: dict[str, Any]) -> tuple[float, float]:
    if change["op"] == "replace_text":
        return change["line"], change["line"]
    if change["op"] == "replace_lines":
        return change["start"], change["end"]
    return change["after"] + 0.5, change["after"] + 0.5


def _num(value: float) -> str:
    return str(int(value)) if float(value).is_integer() else str(value)


def run_markdown(job: dict[str, Any]) -> dict[str, Any]:

    source = base64.b64decode(str(job.get("file") or "")).decode("utf-8")
    changes = [c for c in job.get("changes") or [] if isinstance(c, dict)]
    lines = source.split("\n")
    total = len(lines)
    for i, change in enumerate(changes):
        if change.get("op") not in ("replace_text", "replace_lines", "insert_lines"):
            return {
                "ok": False,
                "step": i,
                "error": f"unknown op: {change.get('op')}",
                "output": [],
            }
        a, b = _span(change)
        if b > total + 0.5 or a < 0.5:
            return {
                "ok": False,
                "step": i,
                "error": f"no such line: {_num(a)}",
                "output": [],
            }
        if change["op"] == "replace_text":
            count = lines[change["line"] - 1].count(change["old"])
            if count != 1:
                return {
                    "ok": False,
                    "step": i,
                    "error": f"text found {count} times on line {change['line']}",
                    "output": [],
                }
    diffs: list[tuple[str, int, int, str]] = []
    for change in sorted(changes, key=lambda c: _span(c)[0], reverse=True):
        op = change["op"]
        if op == "replace_text":
            n = change["line"]
            lines[n - 1] = lines[n - 1].replace(change["old"], change["new"], 1)
            diffs.append((op, n, n, lines[n - 1]))
        elif op == "replace_lines":
            text = change["text"]
            lines[change["start"] - 1 : change["end"]] = text.split("\n") if text != "" else []
            diffs.append((op, change["start"], change["end"], text))
        else:
            lines[change["after"] : change["after"]] = change["text"].split("\n")
            diffs.append((op, change["after"], change["after"], change["text"]))
    diffs.reverse()
    text = "\n".join(lines)

    output: list[str] = []
    shift = 0
    for op, start, end, after in diffs:
        first = (start + 1 if op == "insert_lines" else start) + shift
        count = 0 if after == "" else len(after.split("\n"))
        for k in range(count):
            at = first + k
            output.append(f"第 {at} 行：{lines[at - 1] if at - 1 < len(lines) else ''}"[:MAX_LINE])
        shift += count - (0 if op == "insert_lines" else end - start + 1)
    return {
        "ok": True,
        "unchanged": text == source,
        "file": base64.b64encode(text.encode("utf-8")).decode(),
        "output": output,
    }


def _cli(job: dict[str, Any], cli_dir: Path) -> tuple[str, Path] | dict[str, Any]:
    app, version = str(job.get("app")), str(job.get("version"))
    if app not in EXT or not re.fullmatch(r"[0-9][0-9A-Za-z.\-]{0,30}", version):
        return {"fatal": "不认识的应用或版本"}
    cli = cli_dir / f"{app}-{version}" / "bin" / f"{app}-cli"
    if not cli.is_file():
        return {"fatal": f"执行器里没有 {app} {version}"}
    return app, cli


def _spawn(
    argv: list[str], work: Path, *, timeout: float, memory_mb: int
) -> subprocess.CompletedProcess[bytes]:
    return subprocess.run(
        argv,
        cwd=work,
        env={"HOME": str(work / "home"), "LANG": "C.UTF-8", "TMPDIR": str(work)},
        stdin=subprocess.DEVNULL,
        capture_output=True,
        timeout=timeout,
        preexec_fn=_limits(memory_mb),  # noqa: PLW1509
    )


_CONTROL = re.compile(r"[\x00-\x1f\x7f-\x9f\u2028\u2029]+")


def _warnings(err: str) -> list[str]:

    out: list[str] = []
    seen: set[str] = set()
    for line in err.split("\n"):
        if not line.startswith("Warning:"):
            continue
        text = _CONTROL.sub(" ", line[len("Warning:") :]).strip()[:MAX_LINE]
        if text and text not in seen:
            seen.add(text)
            out.append(text)
            if len(out) >= MAX_WARNINGS:
                break
    return out


def convert_job(
    job: dict[str, Any], cli_dir: Path, *, timeout: float, memory_mb: int
) -> dict[str, Any]:

    found = _cli(job, cli_dir)
    if isinstance(found, dict):
        return found
    app, cli = found
    source = str(job.get("from") or "").lower()
    if source not in CONVERT_FROM.get(app, ()):
        return {"fatal": f"{app} 不转 {source or '（没写格式）'}"}
    with tempfile.TemporaryDirectory(prefix="craft-") as tmp:
        work = Path(tmp)
        src, out = work / f"in.{source}", work / f"out.{EXT[app]}"
        src.write_bytes(base64.b64decode(str(job.get("file") or "")))
        (work / "home").mkdir()
        try:
            proc = _spawn(
                [str(cli), "convert", str(src), str(out)],
                work,
                timeout=timeout,
                memory_mb=memory_mb,
            )
        except subprocess.TimeoutExpired:
            return {"fatal": f"转换超过 {int(timeout)} 秒，已停止"}
        err = proc.stderr.decode(errors="replace")
        if proc.returncode != 0 or not out.is_file():
            last = err.strip().splitlines()[-1] if err.strip() else f"退出码 {proc.returncode}"
            return {"ok": False, "error": last[:500]}
        return {
            "ok": True,
            "file": base64.b64encode(out.read_bytes()).decode(),
            "output": _warnings(err),
        }


DECK: dict[str, Any] = {"node": None, "dir": None}


def _deck() -> Any:

    spec = importlib.util.spec_from_file_location(
        "deck_exec", Path(__file__).with_name("deck_exec.py")
    )
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def run_job(
    job: dict[str, Any], cli_dir: Path, *, timeout: float, memory_mb: int
) -> dict[str, Any]:
    if job.get("mode") == "deck":
        return _deck().run(
            job,
            cli_dir,
            node=DECK["node"],
            deck_dir=DECK["dir"],
            timeout=timeout,
            memory_mb=memory_mb,
            spawn=_spawn,
        )
    if job.get("mode") == "convert":
        return convert_job(job, cli_dir, timeout=timeout, memory_mb=memory_mb)
    if job.get("app") == "markdown":
        return run_markdown(job)
    found = _cli(job, cli_dir)
    if isinstance(found, dict):
        return found
    app, cli = found
    commands = [
        {"command": str(c["command"]), "params": c.get("params") or {}}
        for c in job.get("commands") or []
        if isinstance(c, dict) and isinstance(c.get("command"), str)
    ]
    with tempfile.TemporaryDirectory(prefix="craft-") as tmp:
        work = Path(tmp)
        (work / f"in.{EXT[app]}").write_bytes(base64.b64decode(str(job.get("file") or "")))
        (work / "home").mkdir()
        try:
            proc = _spawn(
                _argv(app, cli, work, commands),
                work,
                timeout=timeout,
                memory_mb=memory_mb,
            )
        except subprocess.TimeoutExpired:
            return {"fatal": f"执行超过 {int(timeout)} 秒，已停止"}
        lines = [
            line[:MAX_LINE]
            for line in proc.stdout.decode(errors="replace").splitlines()
            if line.strip() and not line.startswith("wrote ")
        ]
        if proc.returncode != 0:
            err = proc.stderr.decode(errors="replace").strip()
            if proc.returncode < 0 or not err:
                return {"fatal": f"命令行异常退出（{proc.returncode}）：{err[-300:]}"}
            m = _STEP[app].search(err)
            return {
                "ok": False,
                "step": int(m.group(1)) - 1 if m else None,
                "error": (m.group(2) if m else err.splitlines()[-1])[:500],
                "output": lines,
            }
        out = work / f"out.{EXT[app]}"
        if not out.is_file():
            return {"fatal": "命令行没有写出文件"}
        return {
            "ok": True,
            "file": base64.b64encode(out.read_bytes()).decode(),
            "output": lines,
            "warnings": _warnings(proc.stderr.decode(errors="replace")),
        }


def _read_all(stream: Any) -> bytes:
    data = stream.read(MAX_JOB + 1)
    if len(data) > MAX_JOB:
        raise ValueError("一单太大")
    return data


def _answer(raw: bytes, cli_dir: Path, timeout: float, memory_mb: int) -> bytes:
    try:
        job = json.loads(raw)
        out = (
            run_job(job, cli_dir, timeout=timeout, memory_mb=memory_mb)
            if isinstance(job, dict)
            else {"fatal": "一单要是 JSON 对象"}
        )
    except Exception as error:  # noqa: BLE001
        out = {"fatal": f"{type(error).__name__}: {str(error)[:300]}"}
    return json.dumps(out, ensure_ascii=False).encode()


def serve(
    socket_path: str, cli_dir: Path, *, timeout: float, memory_mb: int, concurrency: int
) -> None:
    class Handler(socketserver.StreamRequestHandler):
        def handle(self) -> None:
            self.wfile.write(_answer(_read_all(self.rfile), cli_dir, timeout, memory_mb))

    class Server(socketserver.ForkingUnixStreamServer):
        max_children = concurrency

    if os.path.exists(socket_path):
        os.unlink(socket_path)
    with Server(socket_path, Handler) as server:
        os.chmod(socket_path, 0o666)
        print(f"craft-exec listening on {socket_path}", flush=True)
        server.serve_forever()


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=["run", "serve"])
    parser.add_argument("--cli-dir", required=True)
    parser.add_argument("--socket")
    parser.add_argument("--timeout", type=float, default=60)
    parser.add_argument("--memory-mb", type=int, default=2048)
    parser.add_argument("--concurrency", type=int, default=2)
    parser.add_argument("--node")
    parser.add_argument("--deck-dir")
    args = parser.parse_args()
    cli_dir = Path(args.cli_dir)
    DECK.update(node=args.node, dir=Path(args.deck_dir) if args.deck_dir else None)
    if args.mode == "run":
        sys.stdout.buffer.write(
            _answer(_read_all(sys.stdin.buffer), cli_dir, args.timeout, args.memory_mb)
        )
        return 0
    if not args.socket:
        parser.error("serve 要 --socket")
    serve(
        args.socket,
        cli_dir,
        timeout=args.timeout,
        memory_mb=args.memory_mb,
        concurrency=args.concurrency,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
