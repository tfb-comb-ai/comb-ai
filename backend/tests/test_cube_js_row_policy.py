from __future__ import annotations

import json
import os
import shutil
import subprocess
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

CUBE_JS = Path(__file__).resolve().parents[2] / "cube" / "cube.js"
SECRET = "cube-js-row-policy-secret-at-least-32-bytes"
MODEL = "a" * 64
ARTIFACT = "b" * 64
pytestmark = pytest.mark.skipif(shutil.which("node") is None, reason="需要 node 跑 cube.js")


def rewrite(
    answer: tuple[int, object],
    context: dict | None = None,
    model: dict | None = None,
    cube_js: Path = CUBE_JS,
    query: dict | None = None,
) -> dict:
    seen: list[str] = []

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            seen.append(self.path)
            status, body = answer
            if model is not None and self.path.startswith("/internal/cube/model/"):
                status, body = 200, model
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps(body).encode())

        def do_POST(self) -> None:

            seen.append(self.path)
            self.send_response(204)
            self.end_headers()

        def log_message(self, *args: object) -> None:
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    ctx = context or {
        "kind": "cube-query",
        "model": MODEL,
        "tenant": "default",
        "actor": "u1",
        "actorType": "user",
        "artifact": ARTIFACT,
    }
    script = (
        f"const c = require({json.dumps(str(cube_js))});"
        "Promise.resolve(c.queryRewrite("
        f"{json.dumps(query or {'measures': ['v.n'], 'filters': [{'member': 'v.k', 'operator': 'set'}]})}, "
        f"{{securityContext: {json.dumps(ctx)}}}))"
        ".then(q => process.stdout.write(JSON.stringify({ok: q})))"
        ".catch(e => process.stdout.write(JSON.stringify({error: String(e.message)})));"
    )
    env = {
        "PATH": os.environ.get("PATH", ""),
        "CUBEJS_API_SECRET": SECRET,
        "SHUZI_MODEL_API_URL": f"http://127.0.0.1:{server.server_address[1]}",
    }
    try:
        out = subprocess.run(
            [shutil.which("node") or "node", "-e", script],
            capture_output=True,
            text=True,
            check=True,
            env=env,
            timeout=30,
        )
    finally:
        server.shutdown()
        server.server_close()
    return {**json.loads(out.stdout), "paths": seen}


def test_按决定加过滤_保留原有过滤() -> None:
    r = rewrite((200, {"member": "company.id", "values": ["C1", "C2"]}))
    assert r["ok"]["filters"] == [
        {"member": "v.k", "operator": "set"},
        {"member": "company.id", "operator": "equals", "values": ["C1", "C2"]},
    ]
    assert r["paths"][0].startswith("/internal/cube/row-filter?")
    assert "actor=u1" in r["paths"][0] and f"model={MODEL}" in r["paths"][0]
    assert "actor_type=user" in r["paths"][0] and "tenant=default" in r["paths"][0]


def test_没有值时用哨兵_全部和不受限时不加() -> None:
    empty = rewrite((200, {"member": "company.id", "values": []}))

    assert empty["ok"]["filters"][1:] == [
        {"member": "company.id", "operator": "equals", "values": ["__shuzi_no_access__"]},
        {"member": "company.id", "operator": "notSet"},
    ]
    assert len(rewrite((200, {"all": True}))["ok"]["filters"]) == 1
    assert len(rewrite((200, {"none": True}))["ok"]["filters"]) == 1


MULTI = {
    "filters": [
        {"member": "company.id", "values": ["C1", "C2"]},
        {"member": "region.code", "values": ["R1"]},
    ]
}


def test_多条规则_每条一个过滤_交集() -> None:
    r = rewrite((200, MULTI))
    assert r["ok"]["filters"][1:] == [
        {"member": "company.id", "operator": "equals", "values": ["C1", "C2"]},
        {"member": "region.code", "operator": "equals", "values": ["R1"]},
    ]


def test_多条规则_某条为空用哨兵() -> None:
    answer = {
        "filters": [
            {"member": "company.id", "values": ["C1"]},
            {"member": "region.code", "values": []},
        ]
    }
    assert rewrite((200, answer))["ok"]["filters"][1:] == [
        {"member": "company.id", "operator": "equals", "values": ["C1"]},
        {"member": "region.code", "operator": "equals", "values": ["__shuzi_no_access__"]},
        {"member": "region.code", "operator": "notSet"},
    ]


def test_老cube_js遇到多条规则安全拒绝(tmp_path: Path) -> None:

    shown = subprocess.run(
        ["git", "show", "07b0be1b:cube/cube.js"],
        cwd=CUBE_JS.parent,
        capture_output=True,
        text=True,
    )
    if shown.returncode:
        pytest.skip("取不到改造前的 cube.js（浅克隆）")
    old = shown.stdout
    path = tmp_path / "cube.js"
    path.write_text(old)
    assert rewrite((200, MULTI), cube_js=path)["error"] == "Invalid row policy decision"


@pytest.mark.parametrize(
    "answer",
    [
        (500, {"detail": "boom"}),
        (404, {}),
        (200, {"filters": [{"member": "bad member", "values": ["C1"]}]}),
        (200, {"filters": [{"member": "company.id", "values": [1]}]}),
        (200, {"filters": [{"member": "company.id"}]}),
        (200, {"filters": [None]}),
        (200, {}),
        (200, {"member": "company.id"}),
        (200, {"member": "company.id", "values": [1]}),
        (200, {"member": "bad member", "values": ["C1"]}),
        (200, {"member": "company.id", "values": ["C1"], "public_cubes": "dim_month"}),
        (200, {"member": "company.id", "values": ["C1"], "public_cubes": [1]}),
        (200, {"member": "company.id", "values": ["C1"], "public_cubes": ["bad name"]}),
    ],
)
def test_拿不到可信决定就拒绝(answer: tuple[int, object]) -> None:
    assert "error" in rewrite(answer)


@pytest.mark.parametrize(
    "key", ["pre_aggregations", "preAggregations", "PreAggregations", "Pre_aggregations"]
)
def test_带预聚合的模型和普通模型在公共维度上的行权限规则一致(key: str) -> None:

    def model(**extra: object) -> dict:
        fact = {
            "name": "fact",
            "dimensions": [],
            "measures": [{"name": "total", "sql": "{CUBE}.amount", "type": "sum"}],
            "joins": [{"name": "calendar", "sql": "{CUBE}.month = {calendar}.month"}],
            **extra,
        }
        month = {"name": "month", "sql": "{CUBE}.month", "type": "string"}
        paths = [
            {"join_path": "fact", "includes": ["total"]},
            {"join_path": "calendar", "includes": ["month"]},
            {"join_path": "fact.calendar", "includes": [{"name": "month", "alias": "sold_in"}]},
        ]
        return {
            "cubes": [fact, {"name": "calendar", "dimensions": [month], "measures": []}],
            "views": [{"name": "v", "cubes": paths}],
        }

    decision = {"member": "v.month", "values": ["2026-07"], "public_cubes": ["calendar"]}
    rollup = {key: [{"name": "r", "measures": ["total"]}]}
    for query, filtered in [
        ({"dimensions": ["v.month"]}, False),
        ({"dimensions": ["calendar.month"]}, False),
        ({"dimensions": ["v.sold_in"]}, True),
        ({"dimensions": ["v.sold_in"], "measures": ["v.total"]}, True),
    ]:
        plain = rewrite((200, decision), model=model(), query=query)["ok"]["filters"]
        assert bool(plain) == filtered
        assert (
            rewrite((200, decision), model=model(**rollup), query=query)["ok"]["filters"] == plain
        )


def test_后端的固定报错原文原样带出() -> None:

    r = rewrite((403, {"error": {"code": "FORBIDDEN", "message": "直连授权已撤销"}}))
    assert r["error"] == "直连授权已撤销"


@pytest.mark.parametrize(
    "answer",
    [
        (500, {"detail": "boom"}),
        (500, {"error": {"code": "INTERNAL"}}),
        (500, {"error": {"message": {"nested": "x"}}}),
        (502, "<html>bad gateway</html>"),
    ],
)
def test_没有固定报错原文时只给状态码(answer: tuple[int, object]) -> None:
    assert rewrite(answer)["error"] == f"Model repository returned {answer[0]}"


def test_上下文里没有调用方就拒绝_也不去问() -> None:
    r = rewrite((200, {"none": True}), {"kind": "cube-query", "model": MODEL, "tenant": "default"})
    assert "error" in r and r["paths"] == []


def test_接口客户端带上类型() -> None:
    ctx = {
        "kind": "cube-query",
        "model": MODEL,
        "tenant": "default",
        "actor": "etl",
        "actorType": "client",
        "artifact": ARTIFACT,
    }
    r = rewrite((200, {"none": True}), ctx)
    assert "actor_type=client" in r["paths"][0]
    assert f"artifact={ARTIFACT}" in r["paths"][0]


def test_上下文里没有产物编号就拒绝_也不去问() -> None:

    ctx = {"kind": "cube-query", "model": MODEL, "tenant": "default", "actor": "u1"}
    r = rewrite((200, {"none": True}), ctx)
    assert r["error"] == "Missing trusted artifact context" and r["paths"] == []


def test_试查询以某人身份查看时带上被模拟的账号() -> None:

    ctx = {
        "kind": "cube-query",
        "model": MODEL,
        "tenant": "default",
        "actor": "u1",
        "actorType": "user",
        "artifact": ARTIFACT,
        "viewAs": "u2-b",
    }
    r = rewrite((200, {"member": "company.id", "values": ["C2"]}), ctx)
    path = r["paths"][0]
    assert "view_as=u2-b" in path and "actor=u1" in path
    assert r["ok"]["filters"][-1] == {
        "member": "company.id",
        "operator": "equals",
        "values": ["C2"],
    }


def test_平时的上下文不带viewAs_形状不对的也不带() -> None:

    base = {
        "kind": "cube-query",
        "model": MODEL,
        "tenant": "default",
        "actor": "u1",
        "actorType": "user",
        "artifact": ARTIFACT,
    }
    assert "view_as" not in rewrite((200, {"none": True}), base)["paths"][0]
    for bad in ("u2&actor=admin", "", "x" * 37, 7, None):
        path = rewrite((200, {"none": True}), {**base, "viewAs": bad})["paths"][0]
        assert "view_as" not in path and "admin" not in path, bad


def _sql_ctx(groups: list[str], channel: str | None = "sql") -> dict:
    return {
        "kind": "cube-query",
        "model": MODEL,
        "tenant": "default",
        "actor": "u1",
        "actorType": "user",
        "artifact": ARTIFACT,
        "groups": groups,
        **({"channel": channel} if channel else {}),
    }


def test_PG长连接_被移出访问组后这条查询被拒() -> None:

    stale = rewrite((200, {"none": True, "groups": []}), _sql_ctx(["user", "dag_park"]))
    assert stale.get("error") == "数据范围访问组有变化，请重新连接"
    still = rewrite((200, {"none": True, "groups": ["dag_park"]}), _sql_ctx(["user", "dag_park"]))
    assert "ok" in still

    assert "ok" in rewrite((200, {"none": True, "groups": []}), _sql_ctx(["user"]))
    assert "ok" in rewrite((200, {"none": True}), _sql_ctx(["user", "dag_park"]))


def test_JSON通道不比访问组() -> None:

    r = rewrite((200, {"none": True, "groups": []}), _sql_ctx(["user", "dag_park"], None))
    assert "ok" in r


def test_访问组名单形状不对时不影响行权限判断() -> None:
    r = rewrite((200, {"member": "company.id", "values": ["C1"], "groups": ["dag_a"]}))
    assert r["ok"]["filters"][-1]["values"] == ["C1"]


def _field_model(*policies: dict) -> dict:

    return {"cubes": [], "views": [{"name": "v", "access_policy": list(policies)}]}


def _grant(group: str, **level: object) -> dict:
    return {"group": group, "member_level": {"includes": "*", **level}}


def test_字段级_拿看不到的字段做筛选被拒() -> None:

    model = _field_model(_grant("dag_mgr", excludes=["k"]))
    r = rewrite((200, {"none": True}), _sql_ctx(["user", "dag_mgr"], None), model)
    assert r.get("error") == "没有权限使用字段 v.k"


def test_字段级_能看的字段照常_几个组取并集() -> None:
    ok = _field_model(_grant("dag_mgr", excludes=["x"]))
    assert "ok" in rewrite((200, {"none": True}), _sql_ctx(["user", "dag_mgr"], None), ok)
    union = _field_model(_grant("dag_mgr", excludes=["k"]), _grant("dag_lease"))
    ctx = _sql_ctx(["user", "dag_mgr", "dag_lease"], None)
    assert "ok" in rewrite((200, {"none": True}), ctx, union)
    only = _field_model({"group": "dag_mgr", "member_level": {"includes": ["n"]}})
    r = rewrite((200, {"none": True}), _sql_ctx(["user", "dag_mgr"], None), only)
    assert r.get("error") == "没有权限使用字段 v.k", "只给 n：筛选用的 k 也不行"


def test_字段级_上下文里没有访问组就不取模型() -> None:
    r = rewrite((200, {"none": True}), _sql_ctx(["user"], None), _field_model(_grant("dag_a")))
    assert "ok" in r and not any(p.startswith("/internal/cube/model/") for p in r["paths"])


def _masked(*extra: dict) -> dict:
    return _field_model(
        {
            "group": "dag_m",
            "member_level": {"includes": "*", "excludes": ["k", "n"]},
            "member_masking": {"includes": ["k", "n"]},
        },
        *extra,
    )


def test_脱敏_拿来筛选被拒_只放在列里可以() -> None:

    r = rewrite((200, {"none": True}), _sql_ctx(["user", "dag_m"], None), _masked())
    assert r.get("error") == "字段 v.k 已脱敏，不能用来筛选或排序"


def test_脱敏_别的组给了完整权限就不拦() -> None:
    model = _masked({"group": "dag_full", "member_level": {"includes": "*"}})
    ctx = _sql_ctx(["user", "dag_m", "dag_full"], None)
    assert "ok" in rewrite((200, {"none": True}), ctx, model)


DETAIL = {
    "dimensions": ["v.k", "v.x"],
    "filters": [{"member": "v.x", "operator": "equals", "values": ["A"]}],
    "ungrouped": True,
}


def test_明细查询_多条规则照样取交集() -> None:
    r = rewrite((200, MULTI), query=DETAIL)
    assert r["ok"]["ungrouped"] is True
    assert r["ok"]["filters"][1:] == [
        {"member": "company.id", "operator": "equals", "values": ["C1", "C2"]},
        {"member": "region.code", "operator": "equals", "values": ["R1"]},
    ]


def test_明细查询_拿不到决定照样拒绝() -> None:
    assert "error" in rewrite((500, {}), query=DETAIL)


def test_下钻带着脱敏字段的值做筛选被拒() -> None:

    query = {
        "measures": ["v.n"],
        "dimensions": ["v.x"],
        "filters": [{"member": "v.k", "operator": "equals", "values": ["A"]}],
    }
    r = rewrite((200, {"none": True}), _sql_ctx(["user", "dag_m"], None), _masked(), query=query)
    assert r.get("error") == "字段 v.k 已脱敏，不能用来筛选或排序"
