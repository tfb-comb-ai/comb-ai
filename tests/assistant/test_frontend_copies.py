





from __future__ import annotations

import importlib.util
import json
import re
import sys
from pathlib import Path

import yaml

from shuzi_assistant.page_kit import FONTS, export, load_kit

ROOT = Path(__file__).resolve().parents[2]
FRONTEND = ROOT / "frontend"
AGENT = ROOT / "assistant"


def test_exported_page_kit_copy_is_in_sync():
    assert export(check=True) == []


def test_libs_match_the_frontend_dependencies():

    wanted = json.loads((FRONTEND / "package.json").read_text())["dependencies"]
    packages = {
        "echarts": "echarts",
        "tailwind": "@tailwindcss/browser",
        "countup": "countup.js",
        "tabulator": "tabulator-tables",
        "penpal": "penpal",
        "html-to-image": "html-to-image",
    }
    for lib in load_kit().libs:
        assert wanted[packages[lib.name]].lstrip("^~") == lib.version, lib.name
        assert lib.file == f"/page-libs/{lib.name}@{lib.version}/{lib.file.rsplit('/', 1)[1]}"


def test_hosted_fonts_are_present_in_the_frontend():

    fonts = FRONTEND / "public" / "page-kit" / "fonts"
    for font in FONTS.values():
        for file in font["files"].values():
            assert (fonts / file).is_file(), file


def _craft_check():
    spec = importlib.util.spec_from_file_location(
        "craft_check", AGENT / "scripts" / "craft_check.py"
    )
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    sys.modules["craft_check"] = module
    spec.loader.exec_module(module)
    return module




WEB_ONLY = {"app.language.set", "view.reading", "ui.key", "ui.click"}


def test_craft_editor_commands_exist_in_every_current_version():

    check = _craft_check()
    manifest = yaml.safe_load((AGENT / "craft" / "versions.yml").read_text())
    everywhere = {
        c["id"]
        for app, spec in manifest["apps"].items()
        for c in json.loads(
            (AGENT / "craft" / "commands" / f"{app}-{spec['current']}.json").read_text()
        )
    }
    editor = check.editor_commands()
    assert {"file.save", "font.add", "slide.inspect", "select.text"} <= editor
    assert editor - WEB_ONLY <= everywhere, editor - WEB_ONLY - everywhere

    base = json.loads(
        (AGENT / "craft" / "commands" / f"gridcraft-{manifest['apps']['gridcraft']['current']}.json")
        .read_text()
    )
    new = [c for c in base if c["id"] != "file.save"]
    policy = yaml.safe_load((AGENT / "craft" / "policy.yml").read_text())["gridcraft"]
    red = check.command_diff(base, new, policy, {"CraftEditor": editor}).red
    assert any(re.match(r"file\.save 没了（.*CraftEditor", r) for r in red), red
