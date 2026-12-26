#!/usr/bin/env python3
"""列出两个 Cube 版本之间（不含起点、含终点）的官方更新内容，按“碰到我们哪一块”归类。

    python3 scripts/cube_release_notes.py 1.8.17 1.8.31            # 只列碰到我们的
    python3 scripts/cube_release_notes.py 1.8.17 1.8.31 --all      # 连同其余条目
    GH_TOKEN=… 同上                                                 # 未认证接口每小时 60 次

给 `.claude/skills/cube-upgrade-impact` 用：脚本只做筛选和归类，每一条影不影响、要不要改，
还得照技能里的检查清单逐条对代码判断。归类关键词改这里的 AREAS。
"""

from __future__ import annotations

import argparse
import json
import os
import re
import urllib.request

API = "https://api.github.com/repos/cube-js/cube/releases?per_page=100&page={}"

AREAS: list[tuple[str, str]] = [
    (
        "多阶段合并键 patchPostgresJoins",
        r"multi-stage|multi_stage|is_not_distinct|null-safe|leaf merge|union all",
    ),
    (
        "快照绑定 SECURITY_CONTEXT / FILTER_PARAMS",
        r"security_context|securitycontext|filter_params|requiredfilter",
    ),
    (
        "行权限 queryRewrite / 上下文钩子",
        r"queryrewrite|query rewrite|extendcontext|context function|contexttoappid"
        r"|accesspolicy|access polic",
    ),
    (
        "PG 端口 / SQL API",
        r"cubesql|sql api|pg wire|pg-srv|/v1/cubesql|pushdown|push down",
    ),
    (
        "JSON API /load /meta /sql",
        r"api-gateway|/v1/meta|/v1/load|responseformat|meta\(|request id",
    ),
    ("视图与时区", r"view|timezone|time zone|convert_?tz|at time zone"),
    (
        "叠加 / 对比（time_shift、rolling、rank）",
        r"time_shift|time shift|rolling|rank|calc-group|grain",
    ),
    ("预聚合与 Cube Store", r"pre-?agg|rollup|cubestore|cube store"),
    (
        "数仓直连（JDBC / Hive / ClickHouse / MySQL-Doris）",
        r"jdbc|hive|clickhouse|mysql|spark|impala|databricks",
    ),
    ("PostgreSQL 驱动 / 方言", r"postgres"),
    (
        "编译缓存 / 编排器 / 队列",
        r"compiler cache|compile state|orchestrator|queue|lru|cache",
    ),
    (
        "参数（环境变量）",
        r"cubejs_[a-z_]+|cubesql_[a-z_]+|cubestore_[a-z_]+|env var|default",
    ),
    ("不兼容变更", r"breaking"),
]
_ITEM = re.compile(r"^[*-] (.+)$")


def _key(version: str) -> tuple[int, ...]:
    return tuple(int(part) for part in version.split("."))


def fetch(start: str, end: str) -> list[tuple[str, str]]:
    headers = {
        "Accept": "application/vnd.github+json",
        "User-Agent": "cube-release-notes",
    }
    if os.environ.get("GH_TOKEN"):
        headers["Authorization"] = "Bearer " + os.environ["GH_TOKEN"]
    found: dict[str, str] = {}
    for page in range(1, 6):
        request = urllib.request.Request(API.format(page), headers=headers)
        with urllib.request.urlopen(request, timeout=30) as response:
            items = json.load(response)
        for item in items:
            match = re.fullmatch(r"v(\d+\.\d+\.\d+)", item.get("tag_name", ""))
            if match and not item.get("draft") and not item.get("prerelease"):
                found[match.group(1)] = item.get("body") or ""
        if not items or min(_key(v) for v in found) <= _key(start):
            break
    return sorted(
        ((v, body) for v, body in found.items() if _key(start) < _key(v) <= _key(end)),
        key=lambda pair: _key(pair[0]),
    )


def classify(text: str) -> list[str]:
    lowered = text.lower()
    return [area for area, pattern in AREAS if re.search(pattern, lowered)]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("start")
    parser.add_argument("end")
    parser.add_argument("--all", action="store_true", help="没归类的条目也列出")
    args = parser.parse_args()
    print("| 版本 | 归类 | 条目 |\n|---|---|---|")
    seen: set[str] = set()
    for version, body in fetch(args.start, args.end):
        breaking = False
        for line in body.splitlines():
            breaking = breaking or "BREAKING" in line
            match = _ITEM.match(line.strip())
            if not match:
                continue

            text = re.sub(
                r"\(\[[0-9a-f]{7,}\]\([^)]*\)\)|\[(#\d+)\]\([^)]*\)",
                r"\1",
                match.group(1),
            )
            text = re.sub(r"\s+", " ", text).strip()
            if text in seen or "cube-cli" in text or "**docs:**" in text:
                continue
            seen.add(text)
            areas = classify(text) + (["不兼容变更"] if breaking else [])
            if areas or args.all:
                print(f"| {version} | {'、'.join(dict.fromkeys(areas)) or '—'} | {text} |")


if __name__ == "__main__":
    main()
