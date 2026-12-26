from __future__ import annotations

import json
import re
from pathlib import Path

import pytest

from scripts.export_schema import EXPORTED, OUTPUT, build_schema

BACKEND_ROOT = Path(__file__).resolve().parent.parent
REPO_ROOT = BACKEND_ROOT.parent


def test_exported_schema_is_up_to_date() -> None:
    path = BACKEND_ROOT / OUTPUT
    if not path.exists():
        pytest.skip("尚未导出契约 schema，跑 make sync-types")

    expected = json.dumps(build_schema(), indent=2, ensure_ascii=False, sort_keys=True) + "\n"
    assert path.read_text() == expected, (
        "后端契约与前端 schema 不一致——改了 contracts/ 但没同步前端类型。修复：make sync-types"
    )


def test_generated_typescript_covers_all_contracts() -> None:

    ts_path = REPO_ROOT / "frontend/lib/contracts.gen.ts"
    if not ts_path.exists():
        pytest.skip("尚未生成前端类型，跑 make sync-types")

    content = ts_path.read_text()

    root = re.search(r"export interface ShuziContracts \{(.*?)\n\}", content, re.DOTALL)
    assert root is not None, "生成的 TypeScript 缺少总契约 ShuziContracts"
    properties = dict(re.findall(r"^\s+(\w+)\??: (\w+);$", root.group(1), re.MULTILINE))
    interfaces = set(re.findall(r"^export interface (\w+)\b", content, re.MULTILINE))
    missing = [name for name in EXPORTED if properties.get(name) not in interfaces]
    assert not missing, f"生成的 TypeScript 缺少契约: {missing}"


def test_contract_models_complete_at_import() -> None:

    import subprocess
    import sys

    probe = """
import importlib, pkgutil, contracts
from pydantic import BaseModel
bad = []
for info in pkgutil.iter_modules(contracts.__path__):
    mod = importlib.import_module(f"contracts.{info.name}")
    for obj in vars(mod).values():
        if (isinstance(obj, type) and issubclass(obj, BaseModel)
                and obj.__module__ == mod.__name__ and not obj.__pydantic_complete__):
            bad.append(f"{mod.__name__}.{obj.__qualname__}")
print("\\n".join(bad))
"""
    out = subprocess.run(
        [sys.executable, "-c", probe], cwd=BACKEND_ROOT, capture_output=True, text=True, check=True
    )
    assert out.stdout.strip() == "", (
        f"导入后仍未构建完的契约模型（注解引用了后面才定义的类型）：\n{out.stdout}"
    )
