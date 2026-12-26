from __future__ import annotations

import argparse
import statistics
from datetime import datetime, timedelta, timezone

from sqlalchemy import text

import db.models  # noqa: F401
from db.session import get_session_factory

MARKS = (
    ("compile_build", "构建完成"),
    ("replicas_models", "模型编译通过"),
    ("switch", "已上线提交"),
)


def _at(value: str) -> datetime:
    return datetime.fromisoformat(value)


def _quantiles(values: list[float]) -> str:
    if not values:
        return "—"
    ordered = sorted(values)
    p90 = ordered[min(len(ordered) - 1, int(round(0.9 * (len(ordered) - 1))))]
    return f"中位 {statistics.median(ordered):6.1f}s  P90 {p90:6.1f}s  (n={len(ordered)})"


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--days", type=int, default=30)
    args = parser.parse_args()
    since = datetime.now(timezone.utc) - timedelta(days=args.days)
    factory = get_session_factory()
    with factory() as session:
        rows = session.execute(
            text(
                "SELECT kind, status, created_at, started_at, finished_at, log, state "
                "FROM code_deployment WHERE created_at >= :since AND status = 'succeeded'"
            ),
            {"since": since},
        ).all()
    groups: dict[str, dict[str, list[float]]] = {}
    for kind, _status, created, started, finished, log, state in rows:
        datasets = (state or {}).get("datasets", {})
        built = any(item.get("job") for item in datasets.values())
        group = f"{kind} · {'有数据集构建' if built else '无构建（模型 / 报表）'}"
        spans = groups.setdefault(group, {})
        if started:
            spans.setdefault("queue", []).append((started - created).total_seconds())
        last = started
        for name, marker in MARKS:
            hit = next((e for e in log or [] if marker in e.get("message", "")), None)
            if hit and last:
                at = _at(hit["at"])
                spans.setdefault(name, []).append((at - last).total_seconds())
                last = at
        if finished:
            spans.setdefault("total", []).append((finished - created).total_seconds())
    print(f"最近 {args.days} 天成功的部署：{len(rows)} 单")
    for group, spans in sorted(groups.items()):
        print(f"\n## {group}")
        for name in ("queue", *[m[0] for m in MARKS], "total"):
            print(f"  {name:16s} {_quantiles(spans.get(name, []))}")


if __name__ == "__main__":
    main()
