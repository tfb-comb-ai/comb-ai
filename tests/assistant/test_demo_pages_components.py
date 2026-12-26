





from __future__ import annotations

import re
from pathlib import Path

import pytest

from shuzi_assistant.page_kit.checks import component_problems, normalize_components

PAGES = Path(__file__).resolve().parents[2] / "backend/modules/demo/pages"
SAMPLE = {"最新月": "2026-10", "最新季": "2026Q3", "最新年": "2026"}
_TOKEN = re.compile(r"\{\{(最新月|最新季|最新年)(?:-\d+)?\}\}")


def _sample(html: str) -> str:
    return _TOKEN.sub(lambda found: SAMPLE[found[1]], html)


COMPONENT_PAGES = sorted(
    path for path in PAGES.glob("*/*.html") if "data-sz=" in path.read_text(encoding="utf-8")
)


def test_there_are_component_pages_to_check():
    assert COMPONENT_PAGES, f"{PAGES} 下没有用组件写的页面：路径变了，下面的检查会整片空跑"


def test_sample_substitution_covers_every_token_the_backend_knows():
    html = "{{最新月-11}}~{{最新月}}|{{最新季-7}}|{{最新年}}-01"
    assert _sample(html) == "2026-10~2026-10|2026Q3|2026-01"


@pytest.mark.parametrize("path", COMPONENT_PAGES, ids=lambda p: f"{p.parent.name}/{p.stem}")
def test_demo_pages_pass_the_component_checks(path: Path):
    html = _sample(path.read_text(encoding="utf-8"))
    assert "{{" not in html, "有认不出的占位"
    assert normalize_components(html) == (html, []), "页面里有要修正的写法（漏版本号等）"
    assert component_problems(html) == []
