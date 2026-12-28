#!/usr/bin/env python3












from __future__ import annotations

import argparse
import json
import sys
import time
import urllib.error
import urllib.request
from typing import Any

parser = argparse.ArgumentParser()
parser.add_argument("--base", default="http://127.0.0.1:8080")

parser.add_argument("--dashboards", type=int, default=21)
parser.add_argument("--list", help="把看板清单（编号<TAB>空间<TAB>名字）写到这个文件")
ARGS = parser.parse_args()
BASE = ARGS.base.rstrip("/")
API = f"{BASE}/api/v1"


def call(path: str, body: Any = None, timeout: float = 120) -> Any:
    data = None if body is None else json.dumps(body).encode()
    request = urllib.request.Request(
        API + path, data=data, headers={"Content-Type": "application/json"}
    )
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return json.load(response)


def wait(what: str, seconds: int, check: Any) -> None:
    deadline = time.monotonic() + seconds
    while True:
        try:
            if check():
                print(f"ok: {what}", flush=True)
                return
        except (OSError, ValueError):
            pass
        if time.monotonic() > deadline:
            sys.exit(f"失败：{seconds} 秒内没等到{what}")
        time.sleep(5)


def page_up() -> bool:
    with urllib.request.urlopen(BASE + "/", timeout=10) as response:
        return response.status == 200 and b"<html" in response.read(4096).lower()


def member(view: str, field: str) -> str:

    return f"{view}.{field[len(view) + 1 :]}" if field.startswith(f"{view}_") else field


def charts(space_id: str, dashboard: dict[str, Any]) -> list[tuple[str, dict, dict]]:

    config = (dashboard.get("document") or {}).get("config") or {}
    out = []
    for tile in config.get("tiles") or []:
        props = tile.get("properties") or {}
        if tile.get("type") != "saved_chart":
            continue
        ref = str(props.get("savedChartUuid") or "")
        doc: dict[str, Any] = {}
        if ref.startswith("~"):
            doc = (config.get("charts") or {}).get(ref[1:]) or {}
        elif ref:
            try:
                doc = call(f"/spaces/{space_id}/files/{ref}").get("document") or {}
            except urllib.error.HTTPError:
                pass
        out.append((str(props.get("title") or ref), doc))
    return out


def numbers(doc: dict[str, Any]) -> list[Any] | str:




    binding = doc.get("binding") or {}
    if not binding.get("kind"):
        raise RuntimeError("图表缺绑定")
    if binding["kind"] != "cube":
        return f"绑{binding['kind']}"
    view = binding.get("view_name")
    model = (binding.get("model") or {}).get("id")
    if not view or not model:
        raise RuntimeError(f"绑定缺模型或视图：{binding}")
    metrics = [
        member(view, f)
        for f in ((doc.get("config") or {}).get("metricQuery") or {}).get("metrics")
        or []
        if isinstance(f, str) and f.startswith(f"{view}_")
    ]

    metrics = [m for m in metrics if not m.split(".", 1)[1].startswith("x_")]
    if not metrics:
        return "只有临时度量或没有度量"
    request = {
        "model_id": model,
        "view": view,
        "query": {"measures": metrics, "limit": 1},
    }
    try:
        result = call("/query", request)
    except urllib.error.HTTPError as exc:
        raise RuntimeError(
            f"{exc.code} {exc.read()[:300].decode(errors='replace')}"
        ) from None
    return [
        v
        for row in result.get("data") or []
        for v in row.values()
        if v not in (None, "")
    ]


def nonzero(value: Any) -> bool:
    try:
        return float(value) != 0
    except (TypeError, ValueError):
        return False


def main() -> None:
    wait("页面（/）", 600, page_up)
    me = call("/auth/me")
    print(
        f"ok: 登录身份 {me.get('display_name') or me.get('actor_id')}（{me.get('role')}）",
        flush=True,
    )
    wait("演示空间建好", 1500, lambda: call("/demo/status").get("ready"))

    boards = []
    failed = []
    for space in call("/spaces"):
        sid = space["id"]
        page = call(f"/spaces/{sid}/files?kind=dashboard&recursive=true&limit=200")
        for item in page.get("items") or []:
            if item.get("kind") != "dashboard":
                continue
            boards.append({**item, "space_id": sid})
            problems = []
            checked = 0
            skipped: dict[str, int] = {}
            values: list[Any] = []
            for title, doc in charts(sid, call(f"/spaces/{sid}/files/{item['id']}")):
                try:
                    found = numbers(doc)
                except RuntimeError as exc:
                    problems.append(f"{title}：{exc}")
                    continue
                if isinstance(found, str):
                    skipped[found] = skipped.get(found, 0) + 1
                    continue
                checked += 1
                if not found:
                    problems.append(f"{title}：没有数")
                values += found
            if values and not any(nonzero(v) for v in values):
                problems.append("查到的数全是 0")
            if not checked:
                problems.append("一个能查的图块都没有")
            skip = "".join(f"，跳过 {n} 个（{why}）" for why, n in skipped.items())
            print(
                f"{'FAIL' if problems else 'ok'}: {item['name']}：查了 {checked} 个图块{skip}",
                flush=True,
            )
            for problem in problems:
                print(f"    {problem}", flush=True)
            if problems:
                failed.append(item["name"])
    if ARGS.list:
        with open(ARGS.list, "w") as out:
            out.writelines(f"{b['id']}\t{b['space_id']}\t{b['name']}\n" for b in boards)
    if len(boards) != ARGS.dashboards:
        sys.exit(f"失败：看板有 {len(boards)} 个，演示内容里是 {ARGS.dashboards} 个")
    if failed:
        sys.exit(f"失败：{len(failed)}/{len(boards)} 个看板有问题：{'、'.join(failed)}")
    print(f"全部通过：{len(boards)} 个看板都有数")


if __name__ == "__main__":
    main()
