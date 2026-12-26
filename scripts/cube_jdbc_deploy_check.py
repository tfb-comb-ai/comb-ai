






from __future__ import annotations

import argparse
import sys
from collections.abc import Iterable
from datetime import datetime, timedelta, timezone
from typing import Any

SERVICES = ("cube", "cube-refresh-worker")
OFFLINE_AFTER = timedelta(seconds=30)


def current_time() -> datetime:
    return datetime.now(timezone.utc)


def restart_services(
    node: Any | None,
    instances: Iterable[Any],
    *,
    expected: set[str],
    since: datetime,
    now: datetime,
) -> list[str]:
    def fresh(value: datetime | None) -> bool:
        return value is not None and since <= value <= now and now - value <= OFFLINE_AFTER

    if node is None or node.removed or node.role != "primary" or not fresh(node.last_seen_at):
        raise ValueError("local 配置代理尚未回报本轮新鲜心跳")
    if node.jars_error:
        if node.jars_error == "JDBC_SYNC_IN_PROGRESS":
            raise ValueError("local 配置代理正在提交 JDBC 加载清单")
        raise ValueError("local 配置代理报告驱动同步失败，请在驱动管理页检查")
    if node.jars is None:
        raise ValueError("local 配置代理尚未回报 JDBC 清单同步状态")
    if not expected.issubset(set(node.jars or [])):
        raise ValueError("local 配置代理尚未同步全部启用 JDBC JAR")
    by_service = {item.service: item for item in instances}
    needed: list[str] = []
    for service in SERVICES:
        instance = by_service.get(service)
        if instance is None or not fresh(instance.reported_at):
            raise ValueError(f"{service} 尚未回报本轮新鲜运行状态")
        if instance.jars is None or set(instance.jars) != expected:
            needed.append(service)
    return needed


def load_snapshot() -> tuple[Any | None, list[Any], set[str]]:
    from sqlalchemy import select, text
    from sqlalchemy.orm import Session

    from db.models import CubeInstance, CubeNode, JdbcDriver
    from db.session import get_engine
    from modules.data_platform.jdbc_drivers import jar_name

    with Session(get_engine()) as session:
        session.execute(text("SET TRANSACTION READ ONLY"))
        expected = {
            jar_name(row.driver, row.sha256)
            for row in session.scalars(
                select(JdbcDriver).where(JdbcDriver.active, JdbcDriver.status == "ready")
            )
            if row.sha256
        }
        node = session.get(CubeNode, "local")
        instances = list(
            session.scalars(select(CubeInstance).where(CubeInstance.node_id == "local"))
        )
        return node, instances, expected


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="验证本机 JDBC 同步及必要重启服务")
    parser.add_argument("--since", type=float, required=True)
    parser.add_argument("--require-loaded", action="store_true")
    args = parser.parse_args(argv)
    try:
        node, instances, expected = load_snapshot()
        services = restart_services(
            node,
            instances,
            expected=expected,
            since=datetime.fromtimestamp(args.since, timezone.utc),
            now=current_time(),
        )
    except ValueError as exc:
        print(f"Cube JDBC 部署验收暂未通过：{exc}", file=sys.stderr)
        return 1
    except Exception:
        print("Cube JDBC 部署验收暂未通过：无法读取控制库驱动状态", file=sys.stderr)
        return 1
    if args.require_loaded and services:
        print("Cube JDBC 尚未加载启用清单：" + "、".join(services), file=sys.stderr)
        return 1
    if not args.require_loaded:
        print(" ".join(services))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
