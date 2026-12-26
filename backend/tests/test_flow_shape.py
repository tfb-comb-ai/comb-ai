from __future__ import annotations

from modules.flow import shape as shape_mod
from modules.flow.shape import describe


def paths(payload: object) -> list[str]:
    return [e.path for e in describe(payload)]


def at(payload: object, path: str):
    return next(e for e in describe(payload) if e.path == path)


APM = {
    "code": 0,
    "msg": "ok",
    "data": {"rows": [{"entity": "SHUZI-001", "amount": "1234.56"}] * 1200, "total": 1200},
}


def test_列出的路径能直接填进去():

    from modules.flow.nodes import _at

    for entry in describe(APM):
        assert _at(APM, entry.path) is not None or entry.kind == "null", entry.path


def test_数组只记条数不记内容():

    rows = at(APM, "$.data.rows")
    assert rows.kind == "array" and rows.count == 1200
    assert rows.sample == "1200 条"

    assert paths(APM).count("$.data.rows[0]") == 1
    assert "$.data.rows[1]" not in paths(APM)


def test_被路径裁掉的那些位置也在():

    assert {"$.code", "$.msg", "$.data.total"} <= set(paths(APM))


def test_一万行和一行占的地方一样大():
    small = {"data": {"rows": [{"a": 1}]}}
    big = {"data": {"rows": [{"a": 1}] * 10000}}
    assert paths(small) == paths(big)


def test_键名带点或空格时加引号():

    from modules.flow.nodes import _at

    payload = {"a.b": 1, "有 空格": 2, "kebab-ok": 3, "中文": 4}
    got = {e.name: e.path for e in describe(payload) if e.depth == 1}
    assert got["a.b"] == "$['a.b']"
    assert got["有 空格"] == "$['有 空格']"
    for path in got.values():
        assert _at(payload, path) is not None, path


def test_布尔不算数字():

    got = {e.name: e.kind for e in describe({"flag": True, "n": 1, "s": "x", "nil": None})}
    assert got == {"$": "object", "flag": "boolean", "n": "number", "s": "string", "nil": "null"}


def test_太深就停下并说出来():
    deep: dict = {"l1": {"l2": {"l3": {"l4": {"l5": {"l6": "底"}}}}}}
    entries = describe(deep)
    assert max(e.depth for e in entries) == shape_mod.MAX_DEPTH

    assert entries[-1].truncated


def test_键太多时截断并说出来():
    wide = {f"k{i}": i for i in range(shape_mod.MAX_KEYS + 10)}
    entries = describe(wide)
    assert entries[0].truncated
    assert len([e for e in entries if e.depth == 1]) == shape_mod.MAX_KEYS


def test_长字符串截短():
    long = "x" * 500
    assert len(at({"s": long}, "$.s").sample) <= shape_mod.MAX_SAMPLE + 1


def test_顶层是数组也认得():
    from modules.flow.nodes import _at

    payload = [{"a": 1}, {"a": 2}]
    assert at(payload, "$").count == 2
    assert _at(payload, "$[0].a") == 1
    assert "$[0].a" in paths(payload)


def test_总条数封顶():

    monster = {
        f"k{i}": {f"m{j}": {f"n{k}": 1 for k in range(9)} for j in range(9)} for i in range(9)
    }
    assert len(describe(monster)) <= shape_mod.MAX_ENTRIES
