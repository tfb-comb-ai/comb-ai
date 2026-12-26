#!/usr/bin/env python


from __future__ import annotations

import argparse
import fnmatch
import json
import re
import subprocess
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[1]
CRAFT = ROOT / "craft"
CLI_CACHE = ROOT / ".cache" / "craft"
BEGIN, END = "<!-- craft:commands -->", "<!-- /craft:commands -->"
_DECK_LINE = re.compile(r"^(\S+) — (.*?)(?:: (.*))?$")


def _from_cli(app: str, version: str) -> list[dict[str, str]]:
    cli = CLI_CACHE / f"{app}-{version}" / "bin" / f"{app}-cli"
    if app == "deckcraft":
        out = subprocess.run([cli, "commands"], capture_output=True, text=True, check=True).stdout
        items = []
        for line in out.splitlines():
            m = _DECK_LINE.match(line.strip())
            if m:
                label, params = m.group(2), m.group(3) or ""
                if "→" in label and not params:
                    label, _, ret = label.partition(" → ")
                    params = f"→ {ret}"
                items.append({"id": m.group(1), "label": label, "params": params})
        return items
    out = subprocess.run([cli, "commands", "--json"], capture_output=True, text=True, check=True)
    return json.loads(out.stdout)


def normalize(raw: list[dict[str, object]]) -> list[dict[str, str]]:
    return [
        {
            "id": str(c["id"]),
            "label": str(c.get("label") or ""),
            "params": str(c.get("params") or ""),
        }
        for c in raw
    ]


def allowed(policy: dict[str, list[str]], command: str) -> bool:

    hit = lambda pats: any(fnmatch.fnmatchcase(command, p) for p in pats)  # noqa: E731
    return hit(policy.get("allow") or []) and not hit(policy.get("deny") or [])


def groups_md(commands: list[dict[str, str]], policy: dict[str, list[str]]) -> str:
    by: dict[str, list[str]] = {}
    for c in commands:
        if allowed(policy, c["id"]):
            by.setdefault(c["id"].split(".")[0], []).append(c["id"])
    lines = [
        BEGIN,
        "",
        "能用的命令（按前缀分组；参数用 `office_commands(format, search)` 查）：",
        "",
    ]
    for prefix, ids in sorted(by.items()):
        shown = "、".join(f"`{i}`" for i in ids[:12])
        more = f" 等 {len(ids)} 条" if len(ids) > 12 else ""
        lines.append(f"- `{prefix}.*`：{shown}{more}")
    return "\n".join([*lines, "", END])


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--from-cli", action="store_true")
    parser.add_argument(
        "--only",
        help="和 --from-cli 一起：只重导这几条（gridcraft@0.20.0,…），可以不是 current",
    )
    args = parser.parse_args()
    only = dict(x.strip().split("@") for x in args.only.split(",")) if args.only else None
    versions = yaml.safe_load((CRAFT / "versions.yml").read_text())
    policy = yaml.safe_load((CRAFT / "policy.yml").read_text())
    wanted: dict[Path, str] = {}
    for app, spec in versions["apps"].items():
        for v in spec["versions"]:
            path = CRAFT / v["commands"]
            pick = only.get(app) if only is not None else spec["current"]
            if args.from_cli and v["version"] == pick:
                raw = _from_cli(app, v["version"])
            else:
                raw = json.loads(path.read_text())
            commands = normalize(raw)
            wanted[path] = json.dumps(commands, ensure_ascii=False, indent=1) + "\n"
            if v["version"] != spec["current"]:
                continue
            skill = CRAFT / "skills" / app / "SKILL.md"
            text = skill.read_text()
            head, _, rest = text.partition(BEGIN)
            _, _, tail = rest.partition(END)
            wanted[skill] = head + groups_md(commands, policy[app]) + tail
    stale = [p for p, text in wanted.items() if not p.is_file() or p.read_text() != text]
    if args.check:
        if stale:
            names = [str(p.relative_to(ROOT)) for p in stale]
            print(f"❌ Craft 数据没有同步：{'、'.join(names)}\n   修复：make craft-sync")
            return 1
        print("✅ Craft 命令清单、技能一致")
        return 0
    for p in stale:
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(wanted[p])
    print(f"✅ 写了 {len(stale)} 个文件")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
