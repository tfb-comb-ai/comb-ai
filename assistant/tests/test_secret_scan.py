from __future__ import annotations

import json
from pathlib import Path

import pytest

from shuzi_assistant import secret_scan
from shuzi_assistant.skills import scan_secrets

ROOT = Path(__file__).resolve().parents[1]
CASES = json.loads((Path(__file__).parent / "secret_scan.cases.json").read_text(encoding="utf-8"))


def _text(value: str | list[str]) -> str:
    return value if isinstance(value, str) else "".join(value)


def kinds(text: str) -> set[str]:
    return {hit.kind for hit in secret_scan.scan(text)}


@pytest.mark.parametrize("case", CASES["hit"], ids=lambda c: c["kind"])
def test_应命中(case: dict) -> None:
    text = _text(case["text"])
    assert case["kind"] in kinds(text), text


@pytest.mark.parametrize("text", CASES["clean"])
def test_不应命中(text: str) -> None:
    assert kinds(text) == set(), text


def test_每个种类都有正例和中文名() -> None:
    assert set(secret_scan.NAMES) == set(secret_scan.KINDS)
    assert {c["kind"] for c in CASES["hit"]} == set(secret_scan.KINDS)


def test_报错只有行号和类别不回显密钥() -> None:
    secret = "".join(CASES["hit"][18]["text"])
    page = f"<html>\n<body>\n<script>{secret}</script>\n</body></html>"
    message = secret_scan.page_problem(secret_scan.scan(page))
    assert "第 3 行（平台访问令牌）" in message and "shuzi.query" in message
    assert "pat_Q2w3" not in message
    assert scan_secrets(page) == ["平台访问令牌"]


def test_新引入的按指纹认_挪了行不算新的() -> None:
    old = "password: hunter2xyz123"
    base = f"<p>a</p>\n{old}\n"
    moved = f"<h1>标题</h1>\n<p>a</p>\n<p>b</p>\n{old}\n"
    assert secret_scan.new_hits(moved, base) == []
    added = moved + "api_key: 'k3y-0123456789'\n"
    assert [h.kind for h in secret_scan.new_hits(added, base)] == ["assigned_secret"]

    swapped = base.replace("hunter2xyz123", "hunter3xyz123")
    assert len(secret_scan.new_hits(swapped, base)) == 1
    assert len(secret_scan.new_hits(base, None)) == 1


def _repo_texts() -> list[tuple[str, str]]:
    out: list[tuple[str, str]] = []
    for folder in ("shuzi_assistant/page_kit", "tests/fixtures", "craft/skills", "docs"):
        base = ROOT / folder
        for path in sorted(base.rglob("*")):
            if path.is_file() and path.suffix in {".md", ".yaml", ".yml", ".json", ".html", ".js"}:
                out.append((str(path.relative_to(ROOT)), path.read_text(encoding="utf-8")))
    return out


def test_现有内容不误报() -> None:
    texts = _repo_texts()
    assert len(texts) > 50
    hits = [(name, h.line, h.kind) for name, text in texts for h in secret_scan.scan(text)]
    assert hits == []
