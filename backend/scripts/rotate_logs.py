"""轮转并清理日志目录（docker-compose.prod.yml 的 log-rotate 服务，单实例常驻）。

    python scripts/rotate_logs.py --root /logs --keep-days 180 \\
        [--max-bytes 512m] [--interval 300] [--once]

`--root` 下每个服务一个子目录（api/、scheduler/、web/…），里面的 `*.log` 由各服务一直追加写。规则：

- **按天轮转**：本地日期（容器的 TZ）一换，就把还有内容的 `x.log` 转成 `x.log.<时间>.gz`；
  一天内超过 `--max-bytes` 也转。监控盯的始终是 `x.log` 这个固定文件名。
- **copytruncate**：先把内容压进新文件、再把原文件截断成 0，原文件还是那一个（inode 不变）。
  写日志的进程都是 O_APPEND（Python 的 LogFile、nginx、tee -a），截断后接着从头写，
  不用通知它们重开文件。
  复制到截断之间写进来的几行会丢——copytruncate 固有的代价，比让 api 的四个进程各自轮转互相踩安全。
- **只保留 `--keep-days` 天**：按修改时间删掉更早的 `*.log.*.gz`。至少 180 天
  （日志都要保存 6 个月以上），给小了按 180 算。
- 只处理普通文件，不跟随符号链接；转出来的文件属主、权限跟原文件一样（宿主机上的采集程序要读得到）。

哪天转过记在 `<root>/.rotate-state.json`；第一次见到的文件不立刻转，从记录那天起算。
出错只打印、下一轮再试，不能因为一个文件让整个轮转停掉（停掉了磁盘迟早写满）。
"""

from __future__ import annotations

import argparse
import contextlib
import gzip
import json
import os
import re
import sys
import time
from datetime import datetime
from pathlib import Path

STATE = ".rotate-state.json"
ROTATED = re.compile(r"\.log\.\d{8}-\d{6}(?:-\d+)?\.gz$")
CHUNK = 1 << 20


MIN_KEEP_DAYS = 180


def _size(text: str) -> int:
    match = re.fullmatch(r"([1-9][0-9]*)([kmg]?)", text.strip().lower())
    if not match:
        raise argparse.ArgumentTypeError("大小写成 512m、1g 这样")
    return int(match.group(1)) * {"": 1, "k": 1 << 10, "m": 1 << 20, "g": 1 << 30}[match.group(2)]


def _say(event: str, **fields: object) -> None:
    print(json.dumps({"event": event, **fields}, ensure_ascii=False), flush=True)


def _logs(root: Path) -> list[Path]:
    found = []
    for path in sorted([*root.glob("*.log"), *root.glob("*/*.log")]):
        if path.is_symlink() or path.parent.is_symlink() or not path.is_file():
            continue
        found.append(path)
    return found


def _load_state(root: Path) -> dict[str, str]:
    try:
        data = json.loads((root / STATE).read_text())
        return {str(k): str(v) for k, v in data.items()} if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def _save_state(root: Path, state: dict[str, str]) -> None:
    tmp = root / f"{STATE}.tmp"
    tmp.write_text(json.dumps(state, ensure_ascii=False, sort_keys=True))
    os.replace(tmp, root / STATE)


def _target(path: Path, now: datetime) -> Path:
    stamp = now.strftime("%Y%m%d-%H%M%S")
    target = path.with_name(f"{path.name}.{stamp}.gz")
    n = 1
    while target.exists():
        n += 1
        target = path.with_name(f"{path.name}.{stamp}-{n}.gz")
    return target


def rotate(path: Path, now: datetime) -> Path:

    target = _target(path, now)
    tmp = target.with_name(target.name + ".tmp")
    st = path.stat()
    with path.open("rb") as source, gzip.open(tmp, "wb") as sink:
        while chunk := source.read(CHUNK):
            sink.write(chunk)
        os.truncate(path, 0)
    with contextlib.suppress(PermissionError):
        os.chown(tmp, st.st_uid, st.st_gid)
    os.chmod(tmp, 0o644)
    os.replace(tmp, target)
    return target


def purge(root: Path, keep_days: int, now: float) -> list[Path]:
    removed = []
    for path in [*root.glob("*.gz"), *root.glob("*/*.gz"), *root.glob("*/*.gz.tmp")]:
        if path.is_symlink() or not path.is_file():
            continue
        name = path.name
        if not (ROTATED.search(name) or name.endswith(".gz.tmp")):
            continue

        limit = 86400 if name.endswith(".tmp") else keep_days * 86400
        if now - path.stat().st_mtime > limit:
            path.unlink()
            removed.append(path)
    return removed


def run_once(root: Path, keep_days: int, max_bytes: int, now: datetime | None = None) -> None:
    now = now or datetime.now()
    today = now.strftime("%Y-%m-%d")
    state = _load_state(root)
    seen: dict[str, str] = {}
    for path in _logs(root):
        key = str(path.relative_to(root))
        last = state.get(key, today)
        seen[key] = last
        try:
            size = path.stat().st_size
            if size == 0 or (last == today and size < max_bytes):
                continue
            target = rotate(path, now)
            seen[key] = today
            _say("log_rotated", file=key, to=target.name, bytes=size)
        except OSError as exc:
            _say("log_rotate_failed", file=key, error=str(exc))
    try:
        for path in purge(root, keep_days, now.timestamp()):
            _say("log_purged", file=str(path.relative_to(root)))
    except OSError as exc:
        _say("log_purge_failed", error=str(exc))
    try:
        _save_state(root, seen)
    except OSError as exc:
        _say("log_rotate_state_failed", error=str(exc))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--keep-days", type=int, default=MIN_KEEP_DAYS)
    parser.add_argument("--max-bytes", type=_size, default=_size("512m"))
    parser.add_argument("--interval", type=int, default=300)
    parser.add_argument("--once", action="store_true")
    args = parser.parse_args(argv)
    if args.keep_days < MIN_KEEP_DAYS:
        _say("log_rotate_keep_days_raised", asked=args.keep_days, keep_days=MIN_KEEP_DAYS)
        args.keep_days = MIN_KEEP_DAYS
    if not args.root.is_dir() or args.root.is_symlink():
        print(f"日志目录 {args.root} 不存在或是符号链接", file=sys.stderr)
        return 1
    _say(
        "log_rotate_started",
        root=str(args.root),
        keep_days=args.keep_days,
        max_bytes=args.max_bytes,
    )
    while True:
        run_once(args.root, args.keep_days, args.max_bytes)
        if args.once:
            return 0
        time.sleep(args.interval)


if __name__ == "__main__":
    sys.exit(main())
