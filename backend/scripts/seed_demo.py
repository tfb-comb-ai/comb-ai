#!/usr/bin/env python3
"""只读等待 scheduler 将三个演示空间准备就绪，不在 CLI 写入数据。

    cd backend && .venv/bin/python scripts/seed_demo.py [--timeout 300]

需要 DEMO_MODE=true，数据库已迁移，scheduler 与查询引擎运行且查询副本库已配置。
"""

from __future__ import annotations

import argparse
import sys
import time

import db.models  # noqa: F401
from core.settings import get_settings
from db.session import get_session_factory
from modules.demo import seeder


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--timeout", type=int, default=300)
    args = parser.parse_args()
    settings = get_settings()
    if not settings.demo_mode:
        print("演示模式未启用；请启用 DEMO_MODE 并启动 scheduler。")
        return 2
    factory = get_session_factory()
    deadline = time.monotonic() + args.timeout
    while True:
        if seeder.is_done(factory):
            print("演示数据就绪")
            return 0
        if time.monotonic() > deadline:
            print("超时：演示数据尚未就绪，请查看 scheduler 日志。", file=sys.stderr)
            return 1
        print("正在等待 scheduler 准备演示空间、查询副本、模型和报表。")
        time.sleep(5)


if __name__ == "__main__":
    sys.exit(main())
