from __future__ import annotations

import argparse
import importlib.util
import os
import re
import sys
from pathlib import Path
from typing import Any

sys.path[:0] = [os.getcwd(), str(Path(__file__).resolve().parents[1])]

from sqlalchemy import text  # noqa: E402

from db.session import get_engine  # noqa: E402
from modules.data_platform import warehouse  # noqa: E402

ONLINE = """
    SELECT m.tenant_id || ' ' || m.id, a.model
    FROM semantic_model m
    JOIN semantic_model_release r ON r.id = m.published_release_id
    JOIN cube_model_artifact a ON a.id = r.artifact_id
    ORDER BY 1
"""
HISTORY = """
    SELECT DISTINCT ON (model_key)
        created_at || ' 产物 ' || id || ' 模型 ' || coalesce(definition->>'semantic_model', '?'),
        model
    FROM cube_model_artifact
    ORDER BY model_key, created_at
"""


ATTACK = re.compile(
    r"constructor|prototype|__proto__|\b(?:require|process|import|eval|Function|globalThis|global)\b"
    r"|\{\{|\{%|\{#|=>|\\[xu]|[  ]"
    r"|\{[^{}]*[(\[]"
    r"|;\s*(?:insert|update|delete|merge|drop|alter|create|truncate|grant|revoke|call|do|set|copy"
    r"|commit|rollback|begin|select|with|exec)\b",
    re.I,
)


def show(title: str, found: list[Any]) -> int:

    hits = [bool(ATTACK.search(item.text)) for item in found]
    level = 2 if any(hits) else int(bool(found))
    print(f"{('没问题', '会被拦：只是写法不合规', '会被拦：像是攻击')[level]} {title}", flush=True)
    for item, hit in zip(found, hits, strict=True):
        label = "像是攻击" if hit else "写法"
        print(f"    [{label}] {item.where}（{item.reason}）{item.text[:120]!r}")
    return level


def main() -> int:
    parser = argparse.ArgumentParser(description="只读扫描已上线的模型")
    parser.add_argument("--checker", default="modules/data_platform/member_sql.py")
    parser.add_argument("--history", action="store_true", help="另查存着的所有编译产物")
    args = parser.parse_args()
    spec = importlib.util.spec_from_file_location("member_sql", args.checker)
    assert spec and spec.loader
    checker = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(checker)

    levels: list[int] = []
    direct = stored = 0
    with get_engine().connect() as db:
        db.execute(text("SET TRANSACTION READ ONLY"))
        for title, model in db.execute(text(ONLINE)):
            sources = {str(cube.get("data_source") or "") for cube in model.get("cubes") or []}
            kinds = [
                found.group(1) for s in sources if (found := warehouse.DATASOURCE.fullmatch(s))
            ]
            direct += bool(kinds)
            kind = kinds[0] if kinds else None
            levels.append(show(f"{title}（{kind or '本地'}）", checker.findings(model, kind)))
        print(
            f"已上线 {len(levels)} 个（直连 {direct} 个）："
            f"写法不合规 {levels.count(1)} 个，像是攻击 {levels.count(2)} 个"
        )
        if args.history:
            before = len(levels)
            rows = db.execution_options(stream_results=True).execute(text(HISTORY))
            for title, model in rows:
                stored += 1
                found = checker.findings(model, None)
                if found:
                    levels.append(show(title, found))
            past = levels[before:]
            print(
                f"存着的编译产物 {stored} 个："
                f"写法不合规 {past.count(1)} 个，像是攻击 {past.count(2)} 个"
            )
    return max(levels, default=0)


if __name__ == "__main__":
    sys.exit(main())
