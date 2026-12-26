from __future__ import annotations

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / "shuzi_assistant"
IMPORTS_EE = re.compile(r"^\s*(from\s+shuzi_assistant\.ee\b|import\s+shuzi_assistant\.ee\b)", re.M)


def test_community_code_never_imports_ee():
    offenders = [
        str(path.relative_to(ROOT))
        for path in ROOT.rglob("*.py")
        if "ee" not in path.relative_to(ROOT).parts[:1] and IMPORTS_EE.search(path.read_text())
    ]
    assert offenders == []


def test_app_starts_without_ee(monkeypatch):

    import importlib

    from fastapi import FastAPI

    from shuzi_assistant import app as app_module

    real = importlib.import_module

    def fake(name, *args, **kwargs):
        if name == "shuzi_assistant.ee":
            raise ModuleNotFoundError("No module named 'shuzi_assistant.ee'", name=name)
        return real(name, *args, **kwargs)

    monkeypatch.setattr(app_module.importlib, "import_module", fake)
    app = FastAPI()
    app_module._register_ee(app)  # noqa: SLF001
    assert not any("/office-pro" in getattr(r, "path", "") for r in app.routes)
