from __future__ import annotations

import copy
import importlib.util
import json
import sys
from pathlib import Path

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[1]
_spec = importlib.util.spec_from_file_location("craft_check", ROOT / "scripts" / "craft_check.py")
assert _spec and _spec.loader
check = importlib.util.module_from_spec(_spec)
sys.modules["craft_check"] = check
_spec.loader.exec_module(check)

MANIFEST = yaml.safe_load((ROOT / "craft" / "versions.yml").read_text())
POLICY = yaml.safe_load((ROOT / "craft" / "policy.yml").read_text())


def _commands(app: str, version: str | None = None) -> list[dict[str, str]]:
    version = version or MANIFEST["apps"][app]["current"]
    return json.loads((ROOT / "craft" / "commands" / f"{app}-{version}.json").read_text())


def test_the_committed_manifest_follows_the_rules():
    assert check.manifest_problems(MANIFEST) == []


@pytest.mark.parametrize(
    ("change", "said"),
    [
        (lambda v: v["web"].pop("sha256"), "网页包没有 sha256"),
        (lambda v: v["cli"]["aarch64"].update(sha256="abc"), "命令行 aarch64 没有 sha256"),
        (lambda v: v["cli"].pop("x86_64"), "命令行 x86_64 没有 sha256"),
        (lambda v: v.update(commands="commands/gridcraft-9.9.9.json"), "commands 要是"),
        (lambda v: v.update(status="beta"), "status 要是"),
    ],
)
def test_an_entry_without_hashes_or_commands_is_refused(change, said):
    doc = copy.deepcopy(MANIFEST)
    change(doc["apps"]["gridcraft"]["versions"][0])
    assert any(said in p for p in check.manifest_problems(doc)), check.manifest_problems(doc)


def test_current_must_be_listed_and_stable_or_trial():
    doc = copy.deepcopy(MANIFEST)
    doc["apps"]["wordcraft"]["current"] = "9.9.9"
    assert any("不在 versions 里" in p for p in check.manifest_problems(doc))
    doc = copy.deepcopy(MANIFEST)
    word = doc["apps"]["wordcraft"]
    next(v for v in word["versions"] if v["version"] == word["current"])["status"] = "unverified"
    assert any("只能是 stable / trial" in p for p in check.manifest_problems(doc))
    doc = copy.deepcopy(MANIFEST)
    doc["apps"]["deckcraft"]["versions"].append(doc["apps"]["deckcraft"]["versions"][0])
    assert any("版本有重复" in p for p in check.manifest_problems(doc))


def test_a_trial_entry_needs_its_own_commands_file(tmp_path):
    entry = copy.deepcopy(MANIFEST["apps"]["gridcraft"]["versions"][0])
    entry.update(version="0.20.0", status="trial", commands="commands/gridcraft-0.20.0.json")
    entry["web"]["file"] = "gridcraft-web-0.20.0.zip"
    for arch in ("x86_64", "aarch64"):
        entry["cli"][arch]["file"] = f"gridcraft-0.20.0-linux-{arch}.tar.gz"
    assert check.entry_problems("gridcraft", entry, tmp_path) == [
        "没有命令清单文件 craft/commands/gridcraft-0.20.0.json"
    ]
    (tmp_path / "commands").mkdir()
    (tmp_path / "commands" / "gridcraft-0.20.0.json").write_text("[]")
    assert check.entry_problems("gridcraft", entry, tmp_path) == []


def test_what_the_skills_use_exists_in_every_current_version():

    for app in check.EXT:
        ids = {c["id"] for c in _commands(app)}
        used = check.skill_commands(app)
        assert used <= ids, used - ids


def test_the_gate_goes_red_when_a_dependency_breaks():
    base = _commands("gridcraft")
    new = [c for c in base if c["id"] not in ("file.save", "range.move")]
    new = [{**c, "params": "{range?, enabled: bool}"} if c["id"] == "home.bold" else c for c in new]
    new.append({"id": "insert.fromWeb", "label": "From Web", "params": "{url, range?}"})
    new.append({"id": "insert.sticker", "label": "Sticker", "params": "{name}"})
    d = check.command_diff(base, new, POLICY["gridcraft"], {"CraftEditor": {"file.save"}})
    red = "\n".join(d.red)
    assert "file.save 没了（CraftEditor）" in red
    assert "range.move 没了（policy 允许）" in red
    assert "home.bold 参数键变了" in red
    assert "新命令 insert.fromWeb 被通配放行" not in red
    assert d.added == ["insert.fromWeb", "insert.sticker"]

    d = check.command_diff(
        _commands("wordcraft"),
        [*_commands("wordcraft"), {"id": "insert.fromWeb", "label": "x", "params": "{url}"}],
        POLICY["wordcraft"],
        {},
    )
    assert any("insert.fromWeb 被通配放行" in r for r in d.red)
    d = check.command_diff(
        _commands("wordcraft"),
        [*_commands("wordcraft"), {"id": "insert.sticker", "label": "x", "params": "{name}"}],
        POLICY["wordcraft"],
        {},
    )
    assert not d.red and any("insert.sticker" in w for w in d.warn)


def test_same_version_against_itself_is_clean_and_renames_are_hinted():
    base = _commands("deckcraft")
    assert not check.command_diff(base, base, POLICY["deckcraft"], {}).red
    renamed = [{**c, "id": "slide.goto"} if c["id"] == "slide.go" else c for c in base]
    d = check.command_diff(base, renamed, POLICY["deckcraft"], {})
    assert d.renamed == ["slide.go → slide.goto"]
    assert any("slide.go 没了" in r and "可能改名" in r for r in d.red)


def test_a_reviewed_key_change_is_a_warning_but_a_removed_command_stays_red():
    base = _commands("gridcraft")
    new = [c for c in base if c["id"] != "range.move"]
    new = [{**c, "params": "{range?, enabled: bool}"} if c["id"] == "home.bold" else c for c in new]
    reviewed = {"home.bold": "旧版本就要 enabled", "range.move": "想放过也放不过"}
    d = check.command_diff(base, new, POLICY["gridcraft"], {}, reviewed)
    assert not any("home.bold" in r for r in d.red)
    assert any(
        "home.bold 参数键变了" in w and "已人工确认：旧版本就要 enabled" in w for w in d.warn
    )
    assert any("range.move 没了" in r for r in d.red)
    entry = copy.deepcopy(MANIFEST["apps"]["gridcraft"]["versions"][0])
    entry["reviewed"] = {"home.bold": ""}
    assert any("reviewed" in p for p in check.entry_problems("gridcraft", entry))
