#!/usr/bin/env python3
"""BI as code 命令行（子项目 3）：空间里的图表 / 看板 ⇄ YAML 文件。

    shuzi_bi.py download --url <API，含 /api/v1> --token $TOKEN --space <空间ID> --dir ./bi
    shuzi_bi.py upload   --url ... --token ... --space ... --dir ./bi [--dry-run]

只用 httpx 与 PyYAML（后端已有）。upload 只认 .chart.yml / .dashboard.yml；有任何一个文件出错
整批都不生效、退出码 1，并逐文件打印结果。令牌也可放环境变量 SHUZI_TOKEN。
"""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

import httpx


def _client(args: argparse.Namespace) -> httpx.Client:
    token = args.token or os.environ.get("SHUZI_TOKEN", "")
    if not token:
        sys.exit("缺少令牌：--token 或环境变量 SHUZI_TOKEN")
    return httpx.Client(
        base_url=args.url.rstrip("/"),
        headers={"Authorization": f"Bearer {token}"},
        timeout=60,
        transport=getattr(args, "transport", None),
    )


def download(args: argparse.Namespace) -> int:
    with _client(args) as client:
        response = client.get(
            f"/spaces/{args.space}/as-code/export",
            params={"folder": args.folder} if args.folder else None,
        )
        response.raise_for_status()
    root = Path(args.dir)
    for file in response.json()["files"]:
        target = root / file["path"]
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(file["content"], encoding="utf-8")
    print(f"已写出 {len(response.json()['files'])} 个文件到 {root}")
    return 0


def upload(args: argparse.Namespace) -> int:
    root = Path(args.dir)
    files = [
        {"path": p.relative_to(root).as_posix(), "content": p.read_text(encoding="utf-8")}
        for p in sorted(root.rglob("*.yml"))
        if p.name.endswith((".chart.yml", ".dashboard.yml"))
    ]
    with _client(args) as client:
        response = client.post(
            f"/spaces/{args.space}/as-code/import", json={"files": files, "dry_run": args.dry_run}
        )
        response.raise_for_status()
    result = response.json()
    for item in result["results"]:
        print(
            f"{item['status']:10} {item['path']}" + (f"  {item['error']}" if item["error"] else "")
        )
    if any(r["status"] == "error" for r in result["results"]):
        print("有文件出错：整批都没有生效", file=sys.stderr)
        return 1
    print("（dry-run，未落库）" if args.dry_run else "已导入")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawTextHelpFormatter
    )
    parser.add_argument("command", choices=["download", "upload"])
    parser.add_argument("--url", required=True, help="API 地址，含 /api/v1")
    parser.add_argument("--token", default="")
    parser.add_argument("--space", required=True)
    parser.add_argument("--dir", default="./bi")
    parser.add_argument("--folder", default="", help="只导出这个文件夹（ID）")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args(argv)
    return download(args) if args.command == "download" else upload(args)


if __name__ == "__main__":
    sys.exit(main())
