from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def run(*args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "scripts/export_schema.py", *args],
        cwd=ROOT,
        capture_output=True,
        text=True,
    )


def exported(tmp_path: Path) -> Path:
    out = tmp_path / "assistant.schema.json"
    done = run("--output", str(out))
    assert done.returncode == 0, done.stdout + done.stderr
    assert (tmp_path / "assistant" / "tool-kinds.json").is_file()
    return out


def test_check_passes_right_after_export(tmp_path):
    out = exported(tmp_path)
    result = run("--check", "--output", str(out))
    assert result.returncode == 0, result.stdout + result.stderr


def test_check_fails_when_the_schema_has_drifted(tmp_path):
    out = exported(tmp_path)
    drifted = json.loads(out.read_text(encoding="utf-8"))
    drifted["$defs"]["SessionOut"]["properties"]["ghost"] = {"type": "string"}
    out.write_text(json.dumps(drifted, indent=2, ensure_ascii=False, sort_keys=True) + "\n")
    assert run("--check", "--output", str(out)).returncode != 0


def test_every_public_contract_is_exported_with_its_title(tmp_path):
    schema = json.loads(exported(tmp_path).read_text(encoding="utf-8"))
    assert {
        "ChatContextItem",
        "ChatRequest",
        "SessionCreate",
        "SessionOut",
        "SessionPatch",
        "MessageOut",
        "SessionDetail",
    } <= set(schema["$defs"])
