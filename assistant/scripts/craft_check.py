#!/usr/bin/env python
"""`make craft-check`：Craft 新版本改成 stable / 把 current 指过去之前要过的闸
（照 Cube 的“先 trial、验过再 stable”）。

    make craft-check                                   # 每个应用的 current
    make craft-check APP=gridcraft VERSION=0.20.0      # 清单里的一条 trial
    .venv/bin/python scripts/craft_check.py --target gridcraft@0.20.0 [--target …] [--no-browser]
    CRAFT_CHECK_ARCHES=x86_64 make craft-check …        # 只下载核对本机架构的命令行（别的架构记成提醒）

agent 库（平台主库里是 `assistant/`）自己就能跑 1–4 步；网页包 / 字体下载和第 5 步真浏览器要平台主库的前端
（`../frontend`），单独的 agent 库里这几项记成“提醒”，在平台主库里跑 `make craft-check` 才算过闸。

五步，全部跑完再出汇总表，有一项红就退出 1：
1. 清单：条目在、网页包 / 两个架构的命令行 / 字体都有 sha256、命令清单文件在；按清单下载并核对哈希
   （命令行 `scripts/sync_craft_cli.py`，网页包和字体 平台的 `frontend/scripts/sync-craft.mjs --only`）；命令清单 / 技能规整（craft_commands --check）。
2. 命令：用新版本的命令行现导出命令清单，和进 git 的那份比（不一致 = 清单是旧的）；再和当前 stable 版本比，
   我们依赖的命令（CraftEditor 里调用的、policy.yml 允许的、技能例子里写的）删了、改名了、参数键变了 = 红
   （参数键变了、人逐条看过的写进这一版条目的 `reviewed: {命令: 结论}`，降成提醒；删了 / 改名不能这样放过）；
   允许名单在新版本上还成立（点名的命令都在、通配至少对上一条）。新进来、被通配放行的命令列出来要人看，读文件 / 网址的直接红。
3. 命令行无界面：`gridcraft-cli check`（公式缓存值 + 往返）、`wordcraft-cli convert --strict`（画不出的字 = 红）、
   `deckcraft-cli render / convert`，产物留在 .cache/craft-check/ 自己看。
4. 执行器：`tests/test_office_craft.py` 整个文件按新版本跑（CRAFT_CHECK_TARGET），含技能例子经执行器往返。
5. 真浏览器：平台的 `frontend/scripts/craft-check-smoke.mjs`（本机静态服务 + 生成的 CSP；打开、中文、打字保存往返、无外部请求、无 CSP 违规）。
"""

from __future__ import annotations

import argparse
import fnmatch
import json
import os
import re
import subprocess
import sys
import tempfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import yaml

ROOT = Path(__file__).resolve().parents[1]
CRAFT = ROOT / "craft"
CLI_CACHE = ROOT / ".cache" / "craft"
OUT = ROOT / ".cache" / "craft-check"
FIXTURES = ROOT / "tests" / "fixtures" / "office"

FRONTEND = ROOT.parent / "frontend"
IN_PLATFORM = FRONTEND.is_dir()
EDITOR = FRONTEND / "components" / "office" / "craft-editor.tsx"
EXT = {"gridcraft": "xlsx", "wordcraft": "docx", "deckcraft": "pptx"}
STATUSES = ("stable", "trial", "unverified")
ARCHES = ("x86_64", "aarch64")
SHA = re.compile(r"[0-9a-f]{64}")

FILE_KEYS = ("path", "url", "dir", "template", "file")
_KEY = re.compile(r'(?:^|[{,|(])\s*"?([A-Za-z_]\w*)"?\??(?=\s*[:,}|)(])')


ONLY_ARCHES = (
    {a.strip() for a in os.environ["CRAFT_CHECK_ARCHES"].split(",") if a.strip()}
    if os.environ.get("CRAFT_CHECK_ARCHES")
    else None
)

sys.path.insert(0, str(ROOT / "scripts"))


def manifest_problems(doc: dict[str, Any], craft_dir: Path = CRAFT) -> list[str]:

    out: list[str] = []
    apps = doc.get("apps") or {}
    if set(apps) != set(EXT):
        out.append(f"apps 要正好是 {sorted(EXT)}，现在是 {sorted(apps)}")
    for app, spec in apps.items():
        versions = spec.get("versions") or []
        seen = [str(v.get("version")) for v in versions]
        if len(seen) != len(set(seen)):
            out.append(f"{app}：版本有重复")
        current = next(
            (v for v in versions if str(v.get("version")) == str(spec.get("current"))),
            None,
        )
        if current is None:
            out.append(f"{app}：current {spec.get('current')} 不在 versions 里")
        elif current.get("status") not in ("stable", "trial"):
            out.append(
                f"{app}：current {current['version']} 是 {current.get('status')}，只能是 stable / trial"
            )
        for v in versions:
            out += [f"{app} {v.get('version')}：{p}" for p in entry_problems(app, v, craft_dir)]
    fonts = doc.get("fonts") or {}
    if not fonts:
        out.append("fonts 里要有一份中文字体")
    for name, font in fonts.items():
        if not SHA.fullmatch(str(font.get("sha256", ""))):
            out.append(f"字体 {name}：没有 sha256")
        if not re.fullmatch(r"[0-9a-f]{40}", str(font.get("commit", ""))):
            out.append(f"字体 {name}：commit 要是完整的提交号")
        if not font.get("repo") or not font.get("path"):
            out.append(f"字体 {name}：缺 repo / path")
        if not set(font.get("for") or []) <= set(EXT):
            out.append(f"字体 {name}：for 里有不认识的应用")
    return out


def entry_problems(app: str, v: dict[str, Any], craft_dir: Path = CRAFT) -> list[str]:
    out = []
    version = str(v.get("version"))
    if v.get("status") not in STATUSES:
        out.append(f"status 要是 {'/'.join(STATUSES)}")
    web = v.get("web") or {}
    if not SHA.fullmatch(str(web.get("sha256", ""))):
        out.append("网页包没有 sha256")
    if web.get("file") != f"{app}-web-{version}.zip":
        out.append(f"网页包文件名要是 {app}-web-{version}.zip")
    for arch in ARCHES:
        cli = (v.get("cli") or {}).get(arch) or {}
        if not SHA.fullmatch(str(cli.get("sha256", ""))):
            out.append(f"命令行 {arch} 没有 sha256")
        if cli.get("file") != f"{app}-{version}-linux-{arch}.tar.gz":
            out.append(f"命令行 {arch} 文件名要是 {app}-{version}-linux-{arch}.tar.gz")
    commands = v.get("commands")
    reviewed = v.get("reviewed")
    if reviewed is not None and not (
        isinstance(reviewed, dict)
        and all(
            isinstance(k, str) and isinstance(x, str) and x.strip() for k, x in reviewed.items()
        )
    ):
        out.append("reviewed 要是 {命令: 看过的结论}，结论不能空")
    if commands != f"commands/{app}-{version}.json":
        out.append(f"commands 要是 commands/{app}-{version}.json")
    elif not (craft_dir / commands).is_file():
        out.append(f"没有命令清单文件 craft/{commands}")
    return out


def keys(params: str) -> set[str]:
    return set(_KEY.findall(params)) if "{" in params else set()


def allowed(policy: dict[str, list[str]], command: str) -> bool:
    hit = lambda pats: any(fnmatch.fnmatchcase(command, p) for p in pats)  # noqa: E731
    return hit(policy.get("allow") or []) and not hit(policy.get("deny") or [])


def editor_commands() -> set[str]:

    if not EDITOR.is_file():
        return set()
    return set(re.findall(r'"([a-z][A-Za-z]*\.[A-Za-z][\w.]*)"', EDITOR.read_text()))


def skill_commands(app: str, craft_dir: Path = CRAFT) -> set[str]:

    body = (craft_dir / "skills" / app / "SKILL.md").read_text()
    body = body.split("<!-- craft:commands -->")[0]
    out = set()
    for block in re.findall(r"```json\n(.*?)```", body, re.S):
        out |= {c["command"] for c in json.loads(block)}
    named = re.findall(r"`([a-z][A-Za-z]+\.[a-zA-Z.]+)`", body)
    return out | {n for n in named if not n.endswith(".*")}


@dataclass
class Diff:
    added: list[str] = field(default_factory=list)
    removed: list[str] = field(default_factory=list)
    renamed: list[str] = field(default_factory=list)
    changed: list[str] = field(default_factory=list)
    reworded: list[str] = field(default_factory=list)
    red: list[str] = field(default_factory=list)
    warn: list[str] = field(default_factory=list)


def command_diff(
    base: list[dict[str, str]],
    new: list[dict[str, str]],
    policy: dict[str, list[str]],
    depended: dict[str, set[str]],
    reviewed: dict[str, str] | None = None,
) -> Diff:

    reviewed = reviewed or {}
    old = {c["id"]: c for c in base}
    now = {c["id"]: c for c in new}
    d = Diff()
    d.added = sorted(set(now) - set(old))
    d.removed = sorted(set(old) - set(now))
    by_label = {}
    for cid in d.added:
        by_label.setdefault(now[cid]["label"], []).append(cid)
    for cid in d.removed:
        hits = by_label.get(old[cid]["label"]) or []
        if len(hits) == 1:
            d.renamed.append(f"{cid} → {hits[0]}")
    for cid in sorted(set(old) & set(now)):
        if old[cid]["params"] != now[cid]["params"]:
            if keys(old[cid]["params"]) != keys(now[cid]["params"]):
                d.changed.append(cid)
            else:
                d.reworded.append(cid)

    need: dict[str, list[str]] = {}
    for source, names in depended.items():
        for n in names & set(old):
            need.setdefault(n, []).append(source)
    for cid in old:
        if allowed(policy, cid):
            need.setdefault(cid, []).append("policy 允许")
    for cid, sources in sorted(need.items()):
        why = "、".join(sorted(set(sources)))
        if cid in d.removed:
            hint = next((r for r in d.renamed if r.startswith(f"{cid} → ")), None)
            d.red.append(f"{cid} 没了（{why}）" + (f"，可能改名：{hint}" if hint else ""))
        elif cid in d.changed:
            change = f"{sorted(keys(old[cid]['params']))} → {sorted(keys(now[cid]['params']))}"
            if cid in reviewed:
                d.warn.append(f"{cid} 参数键变了（{why}），已人工确认：{reviewed[cid]}")
            else:
                d.red.append(f"{cid} 参数键变了（{why}）：{change}")
        elif cid in d.reworded:
            d.warn.append(
                f"{cid} 参数说明变了、键没变（{why}），看一眼：{now[cid]['params'][:160]}"
            )

    for pattern in [*(policy.get("allow") or []), *(policy.get("deny") or [])]:
        if "*" in pattern:
            if not any(fnmatch.fnmatchcase(c, pattern) for c in now):
                d.red.append(f"policy 的 {pattern} 在新版本里一条命令都对不上")
        elif pattern not in now:
            d.red.append(f"policy 点名的 {pattern} 在新版本里没有")
    for cid in d.added:
        if allowed(policy, cid):
            if keys(now[cid]["params"]) & set(FILE_KEYS):
                d.red.append(
                    f"新命令 {cid} 被通配放行，参数里有读文件 / 网址的键：{now[cid]['params'][:160]}"
                )
            else:
                d.warn.append(f"新命令 {cid} 被通配放行给 AI（确认没问题，或加进 deny）")
    return d


@dataclass
class Result:
    step: str
    target: str
    ok: bool | None
    detail: str


RESULTS: list[Result] = []
BASES: dict[str, str] = {}


def record(step: str, target: str, ok: bool | None, detail: str) -> None:
    RESULTS.append(Result(step, target, ok, detail))
    mark = {True: "✅", False: "❌", None: "⚠️ "}[ok]
    print(f"{mark} [{step}] {target}：{detail}", flush=True)


def run(cmd: list[str], **kw: Any) -> subprocess.CompletedProcess[str]:
    return subprocess.run([str(c) for c in cmd], capture_output=True, text=True, **kw)


def tail(p: subprocess.CompletedProcess[str], n: int = 600) -> str:
    return (p.stdout + p.stderr).strip()[-n:]


def step_manifest(doc: dict[str, Any], targets: dict[str, dict[str, Any]]) -> None:
    problems = manifest_problems(doc)
    record("清单", "versions.yml", not problems, "；".join(problems) or "规矩都满足")
    sync = run([sys.executable, ROOT / "scripts" / "craft_commands.py", "--check"])
    record("清单", "命令清单与技能", sync.returncode == 0, tail(sync, 300))
    import sync_craft_cli as cli

    for app, v in targets.items():
        tag = f"{app}@{v['version']}"
        arches = [a for a in v["cli"] if ONLY_ARCHES is None or a in ONLY_ARCHES or a == cli.ARCH]
        try:
            cli.fetch(app, v, cli.ARCH, CLI_CACHE)
            for arch in arches:
                cli.download(app, v, arch, CLI_CACHE)
            record("下载", f"{tag} 命令行", True, f"{'、'.join(arches)} 的 sha256 对得上")
        except (SystemExit, Exception) as error:  # noqa: BLE001
            record("下载", f"{tag} 命令行", False, str(error)[:300])
        if skipped := [a for a in v["cli"] if a not in arches]:
            record(
                "下载",
                f"{tag} 命令行",
                None,
                f"{'、'.join(skipped)} 没下载核对（CRAFT_CHECK_ARCHES），哈希只是抄的官方 SHA256SUMS.txt",
            )
    if not IN_PLATFORM:
        record(
            "下载",
            "网页包 + 字体",
            None,
            "不在平台主库里：网页包和字体在平台主库里 make craft-check 时下载核对",
        )
        return
    only = ",".join(f"{a}@{v['version']}" for a, v in targets.items())
    web = run(
        [
            "node",
            "scripts/sync-craft.mjs",
            "--only",
            only,
            "--csp-out",
            OUT / "csp.conf",
        ],
        cwd=FRONTEND,
    )
    record("下载", "网页包 + 字体", web.returncode == 0, tail(web, 400))


def step_commands(doc: dict[str, Any], targets: dict[str, dict[str, Any]]) -> None:
    import craft_commands

    policy_doc = yaml.safe_load((CRAFT / "policy.yml").read_text())
    editor = editor_commands()
    for app, v in targets.items():
        tag = f"{app}@{v['version']}"
        committed = json.loads((CRAFT / v["commands"]).read_text())
        try:
            fresh = craft_commands.normalize(craft_commands._from_cli(app, str(v["version"])))
        except Exception as error:  # noqa: BLE001
            record("命令", f"{tag} 导出", False, f"命令行导不出命令清单：{error}")
            continue
        if fresh != craft_commands.normalize(committed):
            ids = {c["id"] for c in fresh} ^ {c["id"] for c in committed}
            record(
                "命令",
                f"{tag} 导出",
                False,
                f"进 git 的 craft/{v['commands']} 和命令行导出的不一致（{len(ids)} 条命令名不同）："
                f"跑 craft_commands.py --from-cli（current 指过去后）或重导",
            )
        else:
            record("命令", f"{tag} 导出", True, f"和命令行导出的一致（{len(fresh)} 条）")
        spec = doc["apps"][app]
        base_entry = next(
            (
                x
                for x in spec["versions"]
                if x["version"] == spec["current"] and x["version"] != v["version"]
            ),
            None,
        ) or next(
            (
                x
                for x in reversed(spec["versions"])
                if x["status"] == "stable" and x["version"] != v["version"]
            ),
            None,
        )
        base_entry = base_entry or v
        BASES[app] = str(base_entry["version"])
        base = craft_commands.normalize(json.loads((CRAFT / base_entry["commands"]).read_text()))
        d = command_diff(
            base,
            craft_commands.normalize(committed),
            policy_doc[app],
            {
                "CraftEditor": editor,
                "技能": skill_commands(app),
                "policy 点名": {p for p in policy_doc[app].get("allow") or [] if "*" not in p},
            },
            v.get("reviewed") or {},
        )
        against = f"对比 {base_entry['version']}" + (
            "（没有更早的 stable，只核对自己）" if base_entry is v else ""
        )
        print(
            f"   {tag} {against}：新增 {len(d.added)}、删除 {len(d.removed)}、可能改名 {len(d.renamed)}、"
            f"参数键变了 {len(d.changed)}、只改了说明 {len(d.reworded)}"
        )
        for label, items in (
            ("新增", d.added),
            ("删除", d.removed),
            ("改名", d.renamed),
            ("参数键变了", d.changed),
        ):
            if items:
                print(f"     {label}：{'、'.join(items[:40])}{' …' if len(items) > 40 else ''}")
        for w in d.warn:
            record("命令", tag, None, w)
        record(
            "命令",
            f"{tag} 依赖",
            not d.red,
            "；".join(d.red) or f"{against}：依赖的命令都在、参数键没变、名单成立",
        )


def step_headless(targets: dict[str, dict[str, Any]]) -> None:
    for app, v in targets.items():
        tag = f"{app}@{v['version']}"
        cli = CLI_CACHE / f"{app}-{v['version']}" / "bin" / f"{app}-cli"
        out = OUT / tag
        out.mkdir(parents=True, exist_ok=True)
        files = sorted(
            p
            for p in FIXTURES.iterdir()
            if p.suffix.lstrip(".") in ({EXT[app], "xlsm"} if app == "gridcraft" else {EXT[app]})
        )
        if not cli.is_file() or not files:
            record("命令行", tag, False, "没有命令行或没有测试文件")
            continue
        env = {"HOME": tempfile.mkdtemp(prefix="craft-home-"), "LANG": "C.UTF-8"}
        if app == "gridcraft":
            p = run([cli, "check", *files], env=env, timeout=300)
            summary = [
                line
                for line in p.stdout.splitlines()
                if line.startswith(("formula cells", "round trip"))
            ]
            record(
                "命令行",
                f"{tag} check",
                p.returncode == 0,
                "；".join(summary) or tail(p),
            )
        elif app == "wordcraft":
            for f in files:
                p = run(
                    [cli, "convert", f, out / f"{f.stem}.pdf", "--strict"],
                    env=env,
                    timeout=300,
                )
                record(
                    "命令行",
                    f"{tag} convert --strict {f.name}",
                    p.returncode == 0,
                    tail(p, 300),
                )
        else:
            for f in files:
                p = run([cli, "render", f, "--all", out / f.stem], env=env, timeout=300)
                q = run([cli, "convert", f, out / f"{f.stem}.pdf"], env=env, timeout=300)
                pngs = list((out / f.stem).glob("*.png"))
                ok = p.returncode == 0 and q.returncode == 0 and bool(pngs)
                record(
                    "命令行",
                    f"{tag} render/convert {f.name}",
                    ok,
                    f"{len(pngs)} 页 PNG + PDF 在 {out}" if ok else tail(p) + tail(q),
                )


def step_executor(targets: dict[str, dict[str, Any]]) -> None:
    env = {
        **os.environ,
        "CRAFT_CHECK_TARGET": ",".join(f"{a}@{v['version']}" for a, v in targets.items()),
    }
    p = run(
        [
            ROOT / ".venv" / "bin" / "python",
            "-m",
            "pytest",
            "tests/test_office_craft.py",
            "-q",
            "-rs",
            "-p",
            "no:cacheprovider",
        ],
        cwd=ROOT,
        env=env,
        timeout=900,
    )
    last = (p.stdout.strip().splitlines() or [""])[-1]
    no_cli = "没有 Craft 命令行" in p.stdout
    record(
        "执行器",
        ",".join(targets),
        p.returncode == 0 and not no_cli,
        last if p.returncode == 0 else tail(p, 1500),
    )
    if "skipped" in last:
        record(
            "执行器",
            ",".join(targets),
            None,
            "有跳过的用例（集成用例要测试库）：" + last,
        )


def step_browser(targets: dict[str, dict[str, Any]]) -> None:
    if not IN_PLATFORM:
        record(
            "浏览器",
            ",".join(targets),
            None,
            "不在平台主库里：真浏览器这一步在平台主库里跑 make craft-check",
        )
        return
    p = run(
        [
            "npm",
            "run",
            "--silent",
            "craft-check:smoke",
            "--",
            "--targets",
            ",".join(f"{a}@{v['version']}" for a, v in targets.items()),
            "--csp",
            OUT / "csp.conf",
        ],
        cwd=FRONTEND,
        env={**os.environ, "SHOT_DIR": str(OUT / "shots")},
        timeout=900,
    )
    lines = [
        x for x in (p.stdout + p.stderr).splitlines() if x.strip() and not x.startswith("capped.sh")
    ]
    record("浏览器", ",".join(targets), p.returncode == 0, "\n".join(lines[-8:]))
    editor_vs_web(targets)


def _ids(app: str, version: str) -> tuple[set[str], set[str] | None]:

    cli = {c["id"] for c in json.loads((CRAFT / "commands" / f"{app}-{version}.json").read_text())}
    web = OUT / "web-commands" / f"{app}@{version}.json"
    return cli, (set(json.loads(web.read_text())) if web.is_file() else None)


def editor_vs_web(targets: dict[str, dict[str, Any]]) -> None:

    editor = editor_commands()
    anywhere: set[str] = set()
    for app, v in targets.items():
        tag = f"{app}@{v['version']}"
        cli, web = _ids(app, str(v["version"]))
        if web is None:
            record("浏览器", f"{tag} 网页命令", False, "冒烟没有存下网页版的命令名")
            continue
        now = cli | web
        anywhere |= now
        base_cli, base_web = _ids(app, BASES.get(app, str(v["version"])))
        if base_web is None:
            record(
                "浏览器",
                f"{tag} 网页命令",
                None,
                f"没有 {app}@{BASES.get(app)} 的网页命令名（先对 current 跑一次 make craft-check），只核对了命令行清单",
            )
        gone = sorted(editor & (base_cli | (base_web or set())) - now)
        record(
            "浏览器",
            f"{tag} 网页命令",
            not gone,
            f"CraftEditor 用到的这些命令新版本里没了：{gone}"
            if gone
            else f"CraftEditor 用到的命令都在（网页版 {len(web)} 条）",
        )
    if set(targets) == set(EXT):
        lost = sorted(editor - anywhere)
        record(
            "浏览器",
            "CraftEditor",
            not lost,
            f"哪个应用里都没有：{lost}" if lost else "用到的命令名都对得上",
        )


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument(
        "--target",
        action="append",
        default=[],
        help="应用@版本，可多个；默认每个应用的 current",
    )
    parser.add_argument(
        "--no-browser",
        action="store_true",
        help="跳过真浏览器那一步（没有 Chrome 的机器）",
    )
    args = parser.parse_args()
    doc = yaml.safe_load((CRAFT / "versions.yml").read_text())
    want = dict(t.split("@", 1) for t in args.target) or {
        a: s["current"] for a, s in doc["apps"].items()
    }
    targets: dict[str, dict[str, Any]] = {}
    for app, version in want.items():
        entry = next(
            (
                v
                for v in (doc["apps"].get(app) or {}).get("versions", [])
                if str(v["version"]) == version
            ),
            None,
        )
        if entry is None:
            record(
                "清单",
                f"{app}@{version}",
                False,
                "清单里没有这一条（先在 craft/versions.yml 加 status: trial）",
            )
            continue
        problems = entry_problems(app, entry)
        record(
            "清单",
            f"{app}@{version}",
            not problems,
            "；".join(problems) or f"status {entry['status']}，哈希齐全",
        )
        if not problems:
            targets[app] = entry
    OUT.mkdir(parents=True, exist_ok=True)
    if targets:
        step_manifest(doc, targets)
        step_commands(doc, targets)
        step_headless(targets)
        step_executor(targets)
        if not args.no_browser:
            step_browser(targets)
    print("\n== Craft 升级验证汇总")
    width = max(len(r.target) for r in RESULTS)
    for r in RESULTS:
        mark = {True: "通过", False: "失败", None: "提醒"}[r.ok]
        lines = r.detail.splitlines() or [""]
        print(
            f"  {mark}  {r.step:<4} {r.target:<{width}}  {(lines[0] if r.ok else lines[-1])[:140]}"
        )
    failed = [r for r in RESULTS if r.ok is False]
    print(
        f"\n{'❌' if failed else '✅'} {len(failed)} 项失败、{sum(r.ok is None for r in RESULTS)} 项提醒；产物在 {OUT}"
    )
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
