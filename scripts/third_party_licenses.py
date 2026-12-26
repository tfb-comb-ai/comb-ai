#!/usr/bin/env python3
"""生成社区版的依赖许可清单 `THIRD_PARTY_NOTICES_DEPENDENCIES.md`，并标出和 AGPL-3.0 不兼容或有风险的许可（开源里程碑 #249）。

    python3 scripts/third_party_licenses.py                    # 读前端 lock + 两个 .venv，重写清单
    python3 scripts/third_party_licenses.py --check            # 只核对：有新的风险许可就退出码 1，不写文件
    python3 scripts/third_party_licenses.py --pip-report backend.json --pip-report assistant.json

来源：
- 前端：`frontend/package-lock.json` 里不带 `dev: true` 的包（会打进前端产物或镜像的那些）。lock 里没写许可的，
  按 `NPM_KNOWN`（人工核对过上游仓库的 LICENSE）补。根目录和 `docs/mintlify` 的 lock 全是开发工具，不分发，不列。
- Python：backend、assistant 的运行时依赖（不含 `[dev]`）。默认读 `backend/.venv`、`assistant/.venv` 里装好的包；
  没有 .venv 时用 `pip install --dry-run --ignore-installed --report <文件> -r <依赖>` 出的报告（`--pip-report`）。
  backend 没有锁文件，版本是生成那天解析到的；assistant 按 `assistant/constraints.txt` 钉住。
- Docker 基础镜像、复制进仓库的代码和字体不在这里，见 `THIRD_PARTY_NOTICES.md`（那份要人写，这份是生成的）。

风险分级只是筛子，结论写在 `THIRD_PARTY_NOTICES.md` 的「许可审计」一节；`DECIDED` 里登记的是已经看过、知道怎么处理的。
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "THIRD_PARTY_NOTICES_DEPENDENCIES.md"


PERMISSIVE = {
    "MIT",
    "MIT-0",
    "ISC",
    "0BSD",
    "BSD-2-Clause",
    "BSD-3-Clause",
    "Apache-2.0",
    "Zlib",
    "Unlicense",
    "CC0-1.0",
    "BlueOak-1.0.0",
    "PSF-2.0",
    "Python-2.0",
    "CNRI-Python",
    "UPL-1.0",
    "X11",
    "WTFPL",
    "AFL-2.1",
    "SGI-B-2.0",
    "CC-BY-4.0",
}

WEAK_COPYLEFT = {"LGPL-2.1", "LGPL-2.1-only", "LGPL-2.1-or-later", "LGPL-3.0-only", "LGPL-3.0-or-later", "MPL-2.0"}
COPYLEFT_OK = {"GPL-2.0-or-later", "GPL-3.0-only", "GPL-3.0-or-later", "AGPL-3.0-only", "AGPL-3.0-or-later"}


NPM_KNOWN = {
    "buffers": "无许可证（上游仓库和 package.json 都没写）",
    "email-validator": "Unlicense",
    "exit": "MIT",
    "fast-shallow-equal": "Unlicense",
    "khroma": "MIT",
    "leaflet.heat": "BSD-2-Clause",
    "react-universal-interface": "Unlicense",
    "react-vega": "BSD-3-Clause",
    "union": "MIT",
    "rgbcolor": "MIT",
    "MIT/X11": "MIT",
}
PY_KNOWN = {
    "pymssql": "LGPL-2.1-or-later",
    "tiktoken": "MIT",
}

ALIASES = {
    "MIT License": "MIT",
    "MIT/X11": "MIT",
    "Apache License 2.0": "Apache-2.0",
    "Apache License, Version 2.0": "Apache-2.0",
    "Apache Software License": "Apache-2.0",
    "BSD License": "BSD-3-Clause",
    "LGPL-2.1": "LGPL-2.1-only",
    "zlib": "Zlib",
    "Mozilla Public License 2.0 (MPL 2.0)": "MPL-2.0",
    "The Unlicense (Unlicense)": "Unlicense",
}

DECIDED = {
    "@img/sharp-libvips-*": "LGPL-3.0，Next 图片优化的可选原生依赖；静态导出不用，产物和镜像里都不带",
    "@img/sharp-*": "同上",
    "jszip": "MIT 或 GPL-3.0 双许可，按 MIT 用",
}


def _norm(raw: str) -> str:
    raw = (raw or "").strip()
    return ALIASES.get(raw, raw)


def _parts(expr: str) -> list[list[str]]:

    expr = expr.replace("(", " ").replace(")", " ")
    return [[_norm(p) for p in re.split(r"\s+AND\s+", alt.strip())] for alt in re.split(r"\s+OR\s+", expr)]


def classify(expr: str) -> str:

    if not expr or expr.startswith("无许可证"):
        return "risk"
    best = "risk"
    for alt in _parts(expr):
        if all(p in PERMISSIVE or p in COPYLEFT_OK for p in alt):
            return "ok"
        if all(p in PERMISSIVE or p in COPYLEFT_OK or p in WEAK_COPYLEFT for p in alt):
            best = "weak"
    return best


def _decided(name: str) -> str | None:
    for pat, why in DECIDED.items():
        if pat == name or (pat.endswith("*") and name.startswith(pat[:-1])):
            return why
    return None


def npm_packages(lock: Path) -> list[dict]:
    data = json.loads(lock.read_text(encoding="utf-8"))
    rows: dict[tuple[str, str], dict] = {}
    for path, meta in data.get("packages", {}).items():
        if not path or meta.get("dev") or meta.get("link"):
            continue
        name = meta.get("name") or path.rsplit("node_modules/", 1)[-1]
        lic = meta.get("license")
        if isinstance(lic, dict):
            lic = lic.get("type")
        lic = NPM_KNOWN.get(name) or NPM_KNOWN.get(str(lic)) or _norm(str(lic or ""))
        rows.setdefault(
            (name, meta.get("version", "")),
            {
                "name": name,
                "version": meta.get("version", ""),
                "license": lic,
                "optional": bool(meta.get("optional")),
            },
        )
    return sorted(rows.values(), key=lambda r: (r["name"].lower(), r["version"]))


def _py_license(meta: dict) -> str:
    lic = meta.get("license_expression") or ""
    if not lic:
        text = (meta.get("license") or "").strip()
        if text and "\n" not in text and len(text) < 80:
            lic = text
    if not lic:
        cls = [c.rsplit(" :: ", 1)[-1] for c in meta.get("classifier", []) if c.startswith("License ::")]
        lic = " OR ".join(_norm(c) for c in cls)
    return PY_KNOWN.get(meta["name"].lower()) or _norm(lic)


_SNIPPET = """
import json, importlib.metadata as md
out = []
for d in md.distributions():
    m = d.metadata
    out.append({"name": m["Name"], "version": m["Version"], "license_expression": m.get("License-Expression"),
                "license": m.get("License"), "classifier": m.get_all("Classifier") or [],
                "requires_dist": m.get_all("Requires-Dist") or []})
print(json.dumps(out))
"""


def py_from_report(path: Path) -> list[dict]:
    return [it["metadata"] for it in json.loads(path.read_text(encoding="utf-8"))["install"]]


def py_from_venv(python: Path) -> list[dict]:

    import tomllib

    dists = json.loads(subprocess.check_output([str(python), "-I", "-c", _SNIPPET], text=True))
    by = {re.sub(r"[-_.]+", "-", d["name"]).lower(): d for d in dists}
    project = tomllib.loads((python.parent.parent.parent / "pyproject.toml").read_text(encoding="utf-8"))
    todo = [(r, None) for r in project["project"]["dependencies"]]
    seen: set[str] = set()
    while todo:
        req, extras_of_parent = todo.pop()
        m = re.match(r"\s*([A-Za-z0-9_.-]+)(\[[^\]]*\])?", req)
        marker = req.split(";", 1)[1] if ";" in req else ""
        if "extra ==" in marker:
            want = re.findall(r"extra\s*==\s*['\"]([^'\"]+)", marker)
            if not extras_of_parent or not set(want) & extras_of_parent:
                continue
        key = re.sub(r"[-_.]+", "-", m.group(1)).lower()
        extras = {x.strip() for x in (m.group(2) or "[]")[1:-1].split(",") if x.strip()}
        tag = key + ":" + ",".join(sorted(extras))
        if tag in seen or key not in by:
            continue
        seen.add(tag)
        todo += [(r, extras) for r in by[key]["requires_dist"]]
    keep = {t.split(":", 1)[0] for t in seen}
    return [d for k, d in by.items() if k in keep]


def python_packages(sources: list[tuple[str, list[dict]]]) -> list[dict]:
    rows: dict[tuple[str, str], dict] = {}
    for who, metas in sources:
        for meta in metas:
            key = (meta["name"].lower(), meta["version"])
            row = rows.setdefault(
                key, {"name": meta["name"], "version": meta["version"], "license": _py_license(meta), "used_by": set()}
            )
            row["used_by"].add(who)
    return sorted(rows.values(), key=lambda r: (r["name"].lower(), r["version"]))


def flagged(rows: list[dict], eco: str) -> list[dict]:
    out = []
    for r in rows:
        level = classify(r["license"])
        if level == "ok":
            continue
        out.append({**r, "eco": eco, "level": level, "decided": _decided(r["name"])})
    return out


def render(npm: list[dict], py: list[dict], flags: list[dict]) -> str:
    lines = [
        "# 依赖许可清单（生成物）",
        "",
        "由 `scripts/third_party_licenses.py` 生成，**不要手改**；依赖变了重跑脚本。",
        "复制进仓库的第三方代码、字体、图标和 Docker 基础镜像不在这里，见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)，",
        "那里也有下面这些风险项的结论和处理办法。各包的版权声明和许可原文在各自的发行包里（`node_modules/<包>/LICENSE*`、",
        "Python 包的 `*.dist-info/licenses/`），随依赖安装、随镜像分发。",
        "",
        f"- 前端运行时依赖（`frontend/package-lock.json` 里不是开发依赖的）：{len(npm)} 个",
        f"- Python 运行时依赖（backend + assistant，不含开发工具）：{len(py)} 个",
        "",
        "## 需要注意的许可",
        "",
        "`risk` = 和 AGPL-3.0 不兼容、没有许可证或看不懂，公开前要处理；`weak` = 弱 copyleft，可以用，但要守它的条件。",
        "",
        "| 生态 | 包 | 版本 | 许可证 | 级别 | 已有结论 |",
        "| --- | --- | --- | --- | --- | --- |",
    ]
    for f in sorted(flags, key=lambda f: (f["level"] != "risk", f["eco"], f["name"].lower())):
        lines.append(
            f"| {f['eco']} | {f['name']} | {f['version']} | {f['license'] or '（未写）'} | {f['level']} | "
            f"{f['decided'] or ''} |"
        )
    lines += ["", "## 前端（npm）", "", "| 包 | 版本 | 许可证 |", "| --- | --- | --- |"]
    lines += [
        f"| {r['name']}{'（可选）' if r['optional'] else ''} | {r['version']} | {r['license'] or '（未写）'} |"
        for r in npm
    ]
    lines += [
        "",
        "## Python",
        "",
        "`backend` 没有锁文件，表中版本为清单生成当天解析到的版本，"
        "用户实际安装时解析到的版本可能不同（`assistant` 按 `assistant/constraints.txt` 固定版本）。",
        "",
        "| 包 | 版本 | 许可证 | 用在 |",
        "| --- | --- | --- | --- |",
    ]
    lines += [
        f"| {r['name']} | {r['version']} | {r['license'] or '（未写）'} | {'、'.join(sorted(r['used_by']))} |"
        for r in py
    ]
    return "\n".join(lines) + "\n"


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--check", action="store_true", help="只核对，有没登记结论的 risk 就退出码 1")
    ap.add_argument(
        "--pip-report",
        action="append",
        default=[],
        type=Path,
        help="pip --report 的输出；文件名以 backend / assistant 开头决定“用在”哪边",
    )
    args = ap.parse_args()

    npm = npm_packages(ROOT / "frontend/package-lock.json")
    sources: list[tuple[str, list[dict]]] = []
    if args.pip_report:
        for rep in args.pip_report:
            sources.append((rep.name.split(".")[0].split("-")[0], py_from_report(rep)))
    else:
        for part in ("backend", "assistant"):
            py_exe = ROOT / part / ".venv/bin/python"
            if not py_exe.exists():
                sys.exit(f"没有 {py_exe}：先建好 .venv，或用 --pip-report 传 pip 的解析报告")
            sources.append((part, py_from_venv(py_exe)))
    py = python_packages(sources)
    flags = flagged(npm, "npm") + flagged(py, "Python")

    undecided = [f for f in flags if f["level"] == "risk" and not f["decided"]]
    for f in undecided:
        print(f"风险：{f['eco']} {f['name']} {f['version']}（{f['license'] or '未写'}）", file=sys.stderr)
    if args.check:
        return 1 if undecided else 0
    OUT.write_text(render(npm, py, flags), encoding="utf-8")
    print(f"写好 {OUT.relative_to(ROOT)}：npm {len(npm)} 个，Python {len(py)} 个，要注意的 {len(flags)} 个")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
