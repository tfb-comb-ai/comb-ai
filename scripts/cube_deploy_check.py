








from __future__ import annotations

import argparse
import json
import re
import sys
import urllib.request
from collections.abc import Iterable
from datetime import datetime, timedelta, timezone
from typing import Any

SERVICES = ("cube", "cube-refresh-worker", "cubestore")
OFFLINE_AFTER = timedelta(seconds=30)
VERSION = re.compile(r"^\d+\.\d+\.\d+$")


def problems(
    node: Any | None,
    instances: Iterable[Any],
    *,
    version: str,
    since: datetime,
    now: datetime,
) -> list[str]:




    issues: list[str] = []

    def fresh(value: datetime | None) -> bool:
        return value is not None and since <= value <= now and now - value <= OFFLINE_AFTER

    if node is None:
        return ["local 节点尚未注册"]
    if node.removed or node.role != "primary":
        issues.append("local 节点已移除或不是主节点")
    if not fresh(node.last_seen_at):
        issues.append("local 代理未回报本轮新鲜心跳")
    by_service = {item.service: item for item in instances}
    for service in SERVICES:
        item = by_service.get(service)
        if item is None:
            issues.append(f"{service} 未注册")
            continue
        if not fresh(item.reported_at):
            issues.append(f"{service} 未回报本轮新鲜运行状态")
        if item.version != version:
            issues.append(f"{service} 运行版本与本轮部署不一致")
        if item.running_generation is None or item.running_generation != item.generation:
            issues.append(f"{service} 尚未应用期望重启号")
        if item.fallback or item.error:

            issues.append(f"{service} 回退或代理报告错误")
        if service == "cube" and not item.ready:
            issues.append("cube 代理就绪探测未通过")
    return issues


def load_snapshot() -> tuple[Any | None, list[Any]]:

    from sqlalchemy import select, text
    from sqlalchemy.orm import Session

    from db.models import CubeInstance, CubeNode
    from db.session import get_engine

    with Session(get_engine()) as session:
        session.execute(text("SET TRANSACTION READ ONLY"))
        node = session.get(CubeNode, "local")
        instances = list(
            session.scalars(select(CubeInstance).where(CubeInstance.node_id == "local"))
        )
        return node, instances


def compose_version(config: dict[str, Any]) -> str:
    selected = {
        config["services"][service]["environment"]["SHUZI_CUBE_VERSION"] for service in SERVICES
    }
    if len(selected) != 1:
        raise ValueError("服务版本不一致")
    version = selected.pop()
    if not isinstance(version, str) or not VERSION.fullmatch(version):
        raise ValueError("版本格式无效")
    return version


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="验证本机 Cube 部署版本与实际代理心跳")
    parser.add_argument("--compose-version", action="store_true")
    parser.add_argument("--version")
    parser.add_argument("--since", type=float)
    args = parser.parse_args(argv)
    if args.compose_version:
        try:
            print(compose_version(json.load(sys.stdin)))
        except (ValueError, KeyError, TypeError):
            print("Cube compose 渲染版本缺失或不一致", file=sys.stderr)
            return 1
        return 0
    if not args.version or not VERSION.fullmatch(args.version) or args.since is None:
        parser.error("需要合法的 --version 和部署启动时间 --since")
    try:
        since = datetime.fromtimestamp(args.since, timezone.utc)
        node, instances = load_snapshot()
        issues = problems(
            node, instances, version=args.version, since=since, now=datetime.now(timezone.utc)
        )
        if not issues:
            with urllib.request.urlopen("http://cube:4000/readyz", timeout=3) as response:
                if response.status != 200:
                    issues.append("cube readyz 未通过")
    except Exception:

        print("Cube 部署验收暂未通过：无法读取运行心跳或 readyz", file=sys.stderr)
        return 1
    if issues:
        print("Cube 部署验收暂未通过：" + "；".join(issues), file=sys.stderr)
        return 1
    print(f"Cube 本机三个服务 {args.version} 心跳、重启号与 readyz 验收通过")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
