from __future__ import annotations

import ast
import asyncio
import threading
from pathlib import Path

from shuzi_assistant import office_read

PACKAGE = Path(office_read.__file__).parent


BLOCKING = {
    "parse", "reader.parse", "office_read.parse", "od.read_xlsx", "od.read_docx", "od.read_pptx",
    "office_sources.from_changes", "office_sources.write", "office_fidelity.check",
    "office_errors.new_formula_errors", "time.sleep", "httpx.Client", "httpx.get", "httpx.post",
    "subprocess.run", "subprocess.Popen", "requests.get", "create_engine",
}  # fmt: skip


def test_parsing_lets_other_work_run(monkeypatch):

    entered, release = threading.Event(), threading.Event()

    def slow(fmt: str, data: bytes) -> bool:
        entered.set()
        return release.wait(4)

    monkeypatch.setattr(office_read, "parse", slow)

    async def run() -> object:
        task = asyncio.create_task(office_read.parse_in_thread("xlsx", b""))
        while not entered.is_set():
            await asyncio.sleep(0.01)
        release.set()
        return await task

    assert asyncio.run(run()) is True


def _direct_calls(tree: ast.Module) -> list[tuple[str, int, str]]:
    found = []
    for func in ast.walk(tree):
        if not isinstance(func, ast.AsyncFunctionDef):
            continue
        stack: list[ast.AST] = list(func.body)
        while stack:
            node = stack.pop()
            if isinstance(node, ast.FunctionDef | ast.AsyncFunctionDef | ast.Lambda):
                continue
            if isinstance(node, ast.Call) and ast.unparse(node.func) in BLOCKING:
                found.append((func.name, node.lineno, ast.unparse(node.func)))
            stack.extend(ast.iter_child_nodes(node))
    return found


def test_async_functions_hand_heavy_work_to_a_thread():
    bad = [
        f"{path.relative_to(PACKAGE)}:{line} {func} → {call}(…)"
        for path in sorted(PACKAGE.rglob("*.py"))
        for func, line, call in _direct_calls(ast.parse(path.read_text(encoding="utf-8")))
    ]
    assert not bad, "async 函数里直接干重活，会卡住整个助手：交给线程去做。\n" + "\n".join(bad)


def test_guard_catches_a_direct_call():
    source = "async def f(d):\n    return reader.parse('xlsx', d)\n"
    assert _direct_calls(ast.parse(source)) == [("f", 2, "reader.parse")]
