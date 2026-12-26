"""把 backend/agent_skills/ 下的每个技能打成一个 zip（豆包工作等后台上传用，MCP 设计 §4.2 / §7.1）。

打包规则（frontmatter 核对、固定时间戳、排序）只有一份，
在 `backend/modules/governance/agent_skills.py`，这里只是命令行壳。
平台个人设置里「接入 AI 客户端」能直接下载按平台地址现打的接入包，这个脚本留给离线 / 运维用。

用法：python scripts/build_agent_skills.py [--out 目录]（默认 integrations/agent-skills/dist）
      python scripts/build_agent_skills.py --stamp   改了技能之后更新 versions.json 里的版本和日期
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO / "backend"))

from modules.governance import agent_skills  # noqa: E402

DIST = REPO / "integrations" / "agent-skills" / "dist"


def build(out: Path, root: Path | None = None) -> list[Path]:
    try:
        return agent_skills.build(out, root)
    except agent_skills.SkillError as exc:
        raise SystemExit(str(exc)) from exc


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=DIST)
    parser.add_argument("--stamp", action="store_true", help="更新 versions.json，不打包")
    args = parser.parse_args()
    if args.stamp:
        for name in agent_skills.stamp():
            print(f"{name}: 记成新版本")
        return
    for path in build(args.out):
        print(path)


if __name__ == "__main__":
    sys.exit(main())
