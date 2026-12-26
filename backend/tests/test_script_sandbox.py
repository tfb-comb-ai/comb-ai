from __future__ import annotations

import pytest

from contracts.errors import AppError
from modules.capability import plugin
from modules.scripting import sandbox

BLOCKED = sandbox.preflight()
pytestmark = pytest.mark.skipif(bool(BLOCKED), reason=f"拿不到内核隔离：{BLOCKED}")

ROWS = [{"entity": "SHUZI-001", "amount": "1234.56"}]


def run(code: str, **kw):
    return sandbox.run(
        code, ROWS, timeout_s=kw.pop("timeout_s", 8), memory_mb=kw.pop("memory_mb", 128)
    )


def test_正常的脚本跑得通():
    got = run("def handle(rows):\n    return [{**r, 'ok': 1} for r in rows]")
    assert got.ok and got.is_rows
    assert got.rows[0]["entity"] == "SHUZI-001"


def test_金额不经过_float():

    got = run("def handle(rows):\n    return [{'a': r['amount']} for r in rows]")
    assert got.rows[0]["a"] == "1234.56"
    assert isinstance(got.rows[0]["a"], str)


def test_读不到宿主机的任何文件():
    assert not run("def handle(rows):\n    return [{'x': open('/etc/passwd').read()}]").ok
    got = run("def handle(rows):\n    return [{'x': open('/home/user/app/backend/.env').read()}]")
    assert not got.ok, "读到了项目的 .env——隔离塌了"


def test_出不了网():

    got = run(
        "import socket\ndef handle(rows):\n    socket.create_connection(('1.1.1.1',80),timeout=3)\n    return []"
    )
    assert not got.ok
    assert "unreachable" in got.error or "Network" in got.error


def test_环境变量里看不到凭证(monkeypatch: pytest.MonkeyPatch):

    monkeypatch.setenv("DATABASE_URL", "postgresql://u:SUPERSECRET@h/db")
    monkeypatch.setenv("SECRET_ENCRYPTION_KEY", "key-abc-123")
    result = sandbox.run(
        "import os\ndef handle(rows):\n    return [{'names': sorted(os.environ)}]\n",
        [],
    )
    assert result.ok, result.error
    names = set(result.rows[0]["names"])
    assert not (names & {"DATABASE_URL", "SECRET_ENCRYPTION_KEY", "JWT_SIGNING_KEYS"})

    assert names <= {"HOME", "LANG", "PATH", "PWD"}


def test_死循环会被墙钟杀掉():

    got = run("def handle(rows):\n    while True: pass", timeout_s=4)
    assert not got.ok
    assert "太久" in got.error, f"超时的说法要有指向性，实际是：{got.error}"


def test_吃内存会被杀掉():
    got = run("def handle(rows):\n    x=bytearray(900*1024*1024)\n    return []", memory_mb=128)
    assert not got.ok
    assert "内存" in got.error


@pytest.mark.parametrize("code", [-15, 143])
def test_没到时限就被_SIGTERM_停掉的按内存说(code):

    assert "内存" in sandbox._why_empty(code, b"", timed_out=False)
    assert "太久" in sandbox._why_empty(code, b"", timed_out=True)
    assert "内存" in plugin._why_empty(code, timed_out=False)
    assert "太久" in plugin._why_empty(code, timed_out=True)


def test_fork_炸弹起不来():
    got = run("import os\ndef handle(rows):\n    [os.fork() for _ in range(400)]\n    return []")
    assert not got.ok


def test_爬类树也拿不到危险的东西():

    got = run(
        "def handle(rows):\n"
        "    names=[c.__name__ for c in ().__class__.__base__.__subclasses__()]\n"
        "    return [{'popen': 'Popen' in names}]"
    )
    assert got.ok and got.rows[0]["popen"] is False


def test_没有_handle_要说清楚缺什么():
    assert "handle(rows)" in run("x = 1").error


def test_返回非字典要报出来():

    got = run("def handle(rows):\n    return [1, 2, 3]")
    assert not got.ok and "字典" in got.error


def test_返回一个值也支持():
    got = run("def handle(rows):\n    return len(rows)")
    assert got.ok and not got.is_rows and got.value == 1


def test_拿不到隔离就拒绝执行(monkeypatch: pytest.MonkeyPatch):

    monkeypatch.setattr(sandbox, "preflight", lambda: "假装这台机器不支持")
    with pytest.raises(AppError) as caught:
        sandbox.run("def handle(rows): return []", [])
    assert "假装这台机器不支持" in caught.value.message


def test_数据集_Python_表的输入边取边给_金额照旧是字符串():

    import duckdb

    from modules.data_platform.preparation_sql import _rows

    conn = duckdb.connect()
    conn.execute(
        "create table a as select i as id, (i / 100)::decimal(18,2) as amount from range(25000) t(i)"
    )
    conn.execute("create table b as select 'x' as name")
    code = (
        "def handle(inputs):\n"
        "    return [{'a': len(inputs['a']), 'b': len(inputs['b']),"
        " 'last': inputs['a'][-1]['amount']}]\n"
    )
    got = sandbox.run(
        code, {"a": _rows(conn, "a"), "b": _rows(conn, "b")}, timeout_s=30, memory_mb=256
    )
    assert got.ok, got.error
    assert got.rows == [{"a": 25000, "b": 1, "last": "249.99"}]
