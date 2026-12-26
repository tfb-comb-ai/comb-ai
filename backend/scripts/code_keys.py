"""代码对象主密钥轮换（代码管理阶段 5a）。

    cd backend && .venv/bin/python scripts/code_keys.py rewrap

先把新主密钥放到 `CODE_ENCRYPTION_KEYS` 第一位（旧的留在后面），跑这个脚本把所有租户的数据密钥
改用新主密钥包裹，之后才能把旧主密钥从清单里拿掉。租户数据密钥的轮换在
`POST /api/v1/admin/code-key/rotate`（租户管理员）。
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import db.models  # noqa: E402, F401
from modules.codebase import keys  # noqa: E402


def main(argv: list[str]) -> int:
    if argv != ["rewrap"]:
        print(__doc__)
        return 2
    print(f"重新包裹了 {keys.rewrap()} 把数据密钥")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
