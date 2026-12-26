from __future__ import annotations

import ast
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
ROOTS = ("apps", "modules", "core", "db", "ee")


ALLOWED: dict[str, str] = {}

_SESSIONS = {"session", "session_factory", "db"}
_OPENERS = {"session_scope", "session_factory", "side_transaction", "get_session", "get_db"}
_BLOCKING = {
    "time.sleep", "httpx.Client", "httpx.get", "httpx.post", "httpx.request", "httpx.stream",
    "subprocess.run", "subprocess.check_output", "subprocess.check_call", "subprocess.Popen",
    "requests.get", "requests.post", "urllib.request.urlopen", "socket.getaddrinfo",
}  # fmt: skip


def _own_nodes(func: ast.AsyncFunctionDef) -> list[ast.AST]:

    out: list[ast.AST] = []
    stack: list[ast.AST] = list(func.body)
    while stack:
        node = stack.pop()
        if isinstance(node, ast.FunctionDef | ast.AsyncFunctionDef | ast.Lambda):
            continue
        out.append(node)
        stack.extend(ast.iter_child_nodes(node))
    return out


def _async_generators(trees: list[ast.Module]) -> set[str]:

    return {
        f.name
        for tree in trees
        for f in ast.walk(tree)
        if isinstance(f, ast.AsyncFunctionDef)
        and any(isinstance(n, ast.Yield) for n in _own_nodes(f))
    }


def problems(tree: ast.Module, generators: set[str]) -> list[tuple[str, int, str]]:
    found = []
    for func in ast.walk(tree):
        if not isinstance(func, ast.AsyncFunctionDef):
            continue
        args = [*func.args.posonlyargs, *func.args.args, *func.args.kwonlyargs]
        sessions = _SESSIONS | {
            a.arg
            for a in args
            if a.annotation is not None and "Session" in ast.unparse(a.annotation)
        }
        nodes = _own_nodes(func)
        for node in nodes:
            if (
                isinstance(node, ast.withitem)
                and isinstance(node.optional_vars, ast.Name)
                and ast.unparse(node.context_expr).split("(")[0] in _OPENERS
            ):
                sessions.add(node.optional_vars.id)
        awaited = {id(n.value) for n in nodes if isinstance(n, ast.Await)}
        for node in nodes:
            if isinstance(node, ast.Call) and ast.unparse(node.func) == "asyncio.gather":
                awaited |= {id(arg) for arg in node.args}
        for node in nodes:
            if not isinstance(node, ast.Call) or id(node) in awaited:
                continue
            name = ast.unparse(node.func)
            if name.split(".")[-1] in generators:
                continue
            values = [*node.args, *(k.value for k in node.keywords)]
            uses = any(isinstance(v, ast.Name) and v.id in sessions for v in values)
            if uses or name.split(".")[0] in sessions | _OPENERS or name in _BLOCKING:
                found.append((func.name, node.lineno, name))
    return found


def test_async_functions_do_not_block_the_loop() -> None:
    files = [p for root in ROOTS for p in sorted((BACKEND / root).rglob("*.py"))]
    trees = {p: ast.parse(p.read_text(encoding="utf-8")) for p in files}
    generators = _async_generators(list(trees.values()))
    bad = []
    for path, tree in trees.items():
        where = path.relative_to(BACKEND).as_posix()
        for func, line, call in problems(tree, generators):
            if f"{where}::{func}" not in ALLOWED:
                bad.append(f"{where}:{line} {func} → {call}(…)")
    assert not bad, (
        "async 函数里直接做了同步的事，会卡住整个进程：改成普通 def，或 await run_in_threadpool。\n"
        + "\n".join(bad)
    )


def test_guard_catches_the_known_shapes() -> None:

    source = """
async def a(session: SessionDep): return service.load(session, 1)
async def b(own: TenantSessionDep): own.commit()
async def c():
    with session_scope() as s: s.get(X, 1)
async def d(): httpx.get("http://x")
async def ok(session: SessionDep):
    def run(): return service.load(session, 1)
    await run_in_threadpool(run)
    await run_in_threadpool(service.load, session, 1)
"""
    assert {f for f, _, _ in problems(ast.parse(source), set())} == {"a", "b", "c", "d"}
