#!/usr/bin/env python3
"""前端 import 图检查：删掉某些文件后谁会断，以及哪些文件已经没有任何页面用到。

tsc 只能发现"引用了不存在的文件"，发现不了"文件还在、但已经没人用"。清理代码
时两件事都要确认，所以从 app/ 下的页面、scripts/ 和构建配置出发，沿 import
（静态 import、动态 import()、副作用 import "./x"）走一遍。

用法（仓库根目录）：
  python3 scripts/frontend_import_graph.py [--remove GLOB ...] [--allow GLOB ...]

  --remove  预演删除：当这些文件已经不在了来算。
  --allow   允许不可达：组件库、刻意保留给后续使用的工具。

有断裂引用、不可达文件、或测试 import 了死代码时，退出码为 1。
"""

from __future__ import annotations

import argparse
import fnmatch
import posixpath
import re
import subprocess
from pathlib import Path

FRONTEND = Path(__file__).resolve().parent.parent / "frontend"
EXTS = (".ts", ".tsx", ".mts", ".mjs", ".css")
SPEC = re.compile(r"""(?:from\s+|import\s*\(\s*|import\s+|require\s*\(\s*)['"]([^'"]+)['"]""")
ENTRY_PREFIXES = ("app/", "scripts/")
ENTRY_FILES = {"next.config.ts", "vitest.config.mts", "postcss.config.mjs"}


def tracked() -> list[str]:
    out = subprocess.run(
        ["git", "ls-files"], cwd=FRONTEND, capture_output=True, text=True, check=True
    ).stdout
    return [f for f in out.split() if f.endswith(EXTS)]


def resolve(src: str, spec: str, files: set[str]) -> str | None:
    if spec.startswith("@/"):
        base = spec[2:]
    elif spec.startswith("."):
        base = posixpath.normpath(posixpath.join(posixpath.dirname(src), spec))
    else:
        return None
    for cand in (base, *(base + e for e in EXTS), base + "/index.ts", base + "/index.tsx"):
        if cand in files:
            return cand
    return None


def is_test(path: str) -> bool:
    return ".test." in path


def matches(path: str, globs: list[str]) -> bool:
    return any(fnmatch.fnmatch(path, g) for g in globs)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--remove", nargs="*", default=[])
    parser.add_argument("--allow", nargs="*", default=[])
    args = parser.parse_args(argv)

    files = tracked()
    fileset = set(files)
    edges = {
        f: {
            t
            for s in SPEC.findall((FRONTEND / f).read_text(errors="ignore"))
            if (t := resolve(f, s, fileset))
        }
        for f in files
    }
    removed = {f for f in files if matches(f, args.remove)}
    entries = [
        f
        for f in files
        if not is_test(f)
        and f not in removed
        and (f.startswith(ENTRY_PREFIXES) or f in ENTRY_FILES)
    ]

    seen: set[str] = set()
    stack = list(entries)
    while stack:
        f = stack.pop()
        if f in seen:
            continue
        seen.add(f)
        stack.extend(t for t in edges[f] if t not in removed)

    broken = sorted((f, t) for f in seen for t in edges[f] if t in removed)
    unreachable = sorted(
        f
        for f in files
        if f not in seen and f not in removed and not is_test(f) and not matches(f, args.allow)
    )

    gone = removed | set(unreachable)
    dead_tests = sorted(f for f in files if is_test(f) and f not in removed and edges[f] & gone)

    for title, rows in (
        ("BROKEN（保留文件 → 被删文件）", [f"{f} -> {t}" for f, t in broken]),
        ("UNREACHABLE（没有任何页面用到）", unreachable),
        ("DEAD TESTS（只测死代码）", dead_tests),
    ):
        print(f"== {title}: {len(rows)}")
        for row in rows:
            print("  " + row)
    return 1 if broken or unreachable or dead_tests else 0


if __name__ == "__main__":
    raise SystemExit(main())
