#!/usr/bin/env python


from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from shuzi_assistant.page_kit import FRONTEND_COPY, export  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true")
    check = parser.parse_args().check
    stale = export(check=check)
    if check and stale:
        print(f"❌ {FRONTEND_COPY} 与页面套件不一致：{'、'.join(stale)}")
        print("   修复：make sync-types")
        return 1
    print("✅ 页面套件与前端副本一致" if check else f"✅ 页面套件已导出到 {FRONTEND_COPY}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
