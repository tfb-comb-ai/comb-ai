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
SECRET = "cube-js-snapshot-pruning-secret-at-least-32b"
MODEL = "b" * 64
pytestmark = pytest.mark.skipif(shutil.which("node") is None, reason="需要 node 跑 cube.js")


def cube(name: str, *, measures: list | None = None, **extra: object) -> dict:
    return {
        "name": name,
        "sql": "SELECT 1",
        "dimensions": [{"name": "key", "sql": "{CUBE}.key", "type": "string"}],
        "measures": measures or [],
        **extra,
    }


def star(**changes: object) -> dict:
    model = {
        "cubes": [
            cube(
                "Fact",
                measures=[{"name": "total", "sql": "{CUBE}.amount", "type": "sum"}],
                joins=[
                    {"name": "Dim", "sql": "{CUBE}.key = {Dim}.key"},
                    {"name": "Other", "sql": "{CUBE}.key = {Other}.key"},
                ],
            ),
            cube("Dim", dimensions=[{"name": "label", "sql": "{CUBE}.label", "type": "string"}]),
            cube("Other"),
        ],
        "views": [
            {
                "name": "v",
                "cubes": [
                    {"join_path": "Fact", "includes": ["total"]},
                    {
                        "join_path": "Fact.Dim",
                        "includes": [{"name": "label", "alias": "dim_label"}],
                    },
                    {"join_path": "Fact.Other", "includes": ["key"]},
                ],
            }
        ],
    }
    model.update(changes)
    return model


def run_cube_js(call: str, model: dict, row_filter: dict | None = None, **extra: object) -> object:

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            is_model = self.path.startswith("/internal/cube/model/")
            body = json.dumps(model if is_model else row_filter or {"all": True}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *args: object) -> None:
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    context = {
        "kind": "cube-query",
        "model": MODEL,
        "tenant": "default",
        "actor": "u1",
        "actorType": "user",
        "artifact": "b" * 64,
        "snapshotRequired": True,
        "snapshots": {name: c * 64 for name, c in (("Fact", "1"), ("Dim", "2"), ("Other", "3"))},
        **extra,
    }
    script = (
        f"const c = require({json.dumps(str(CUBE_JS))});"
        f"const ctx = {{securityContext: {json.dumps(context)}}};"
        f"{call}"
        ".then(q => process.stdout.write(JSON.stringify(q)))"
        ".catch(e => { process.stdout.write(JSON.stringify({error: e.message})); });"
    )
    env = {
        "PATH": os.environ.get("PATH", ""),
        "CUBEJS_API_SECRET": SECRET,
        "SHUZI_MODEL_API_URL": f"http://127.0.0.1:{server.server_address[1]}",
    }
    try:
        out = subprocess.run(
            ["node", "-e", script], capture_output=True, text=True, env=env, timeout=30
        )
    finally:
        server.shutdown()
    result = json.loads(out.stdout)
    assert "error" not in result, result
    return result


def pinned(query: dict, model: dict, row_filter: dict | None = None) -> set[str]:
    result = run_cube_js(f"c.queryRewrite({json.dumps(query)}, ctx)", model, row_filter)
    return {
        f["member"].split(".")[0]
        for f in result["filters"]
        if f.get("member", "").endswith(".__shuzi_snapshot_id")
    }


def schema(model: dict, channel: str | None = None) -> dict:

    extra = {"channel": channel} if channel else {}
    files = run_cube_js("c.repositoryFactory(ctx).dataSchemaFiles()", model, **extra)
    assert len(files) == 1
    return json.loads(files[0]["content"])


def test_只查事实表度量_只钉事实表() -> None:
    assert pinned({"measures": ["v.total"]}, star()) == {"Fact"}


def test_维度沿关联路径钉_别名和筛选里的成员都算() -> None:
    assert pinned({"measures": ["v.total"], "dimensions": ["v.dim_label"]}, star()) == {
        "Fact",
        "Dim",
    }
    query = {
        "measures": ["v.total"],
        "filters": [{"or": [{"member": "v.key", "operator": "set"}]}],
    }
    assert pinned(query, star()) == {"Fact", "Other"}


def test_成员SQL引用别的cube_那个cube也钉() -> None:
    model = star()
    model["cubes"][0]["measures"].append(
        {"name": "ratio", "sql": "{CUBE}.amount / {Other.key}", "type": "number"}
    )
    model["views"][0]["cubes"][0]["includes"].append("ratio")
    assert pinned({"measures": ["v.ratio"]}, model) == {"Fact", "Other"}


def test_行权限成员所在的cube也钉() -> None:
    decision = {"member": "v.dim_label", "values": ["a"]}
    assert pinned({"measures": ["v.total"]}, star(), decision) == {"Fact", "Dim"}


def prefixed(entry: dict) -> dict:

    model = star()
    model["views"][0]["cubes"].append(entry)
    return model


@pytest.mark.parametrize(
    ("member", "entry", "expected"),
    [
        (
            "v.Dim_label",
            {"join_path": "Fact.Dim", "prefix": True, "includes": ["label"]},
            {"Fact", "Dim"},
        ),
        (
            "v.d_lbl",
            {
                "join_path": "Fact.Dim",
                "prefix": True,
                "alias": "d",
                "includes": [{"name": "label", "alias": "lbl"}],
            },
            {"Fact", "Dim"},
        ),
        (
            "v.Other_key",
            {"join_path": "Fact.Other", "prefix": True, "includes": "*"},
            {"Fact", "Other"},
        ),
    ],
)
def test_带前缀的视图成员也能找到所在的cube_不再全钉(
    member: str, entry: dict, expected: set
) -> None:

    assert pinned({"measures": ["v.total"], "dimensions": [member]}, prefixed(entry)) == expected


@pytest.mark.parametrize(
    ("query", "model"),
    [
        (
            {"dimensions": ["v.Dim_label"]},
            prefixed(
                {"join_path": "Fact.Other", "includes": [{"name": "key", "alias": "Dim_label"}]}
            )
            | {
                "views": [
                    {
                        "name": "v",
                        "cubes": [
                            {"join_path": "Fact", "includes": ["total"]},
                            {"join_path": "Fact.Dim", "prefix": True, "includes": ["label"]},
                            {
                                "join_path": "Fact.Other",
                                "includes": [{"name": "key", "alias": "Dim_label"}],
                            },
                        ],
                    }
                ]
            },
        ),
        ({"measures": ["v.unknown"]}, star()),
        ({"measures": [{"expression": "sum(1)"}]}, star()),
        ({"measures": ["v.total"]}, star(views=[{**star()["views"][0], "measures": []}])),
    ],
)
def test_拿不准就全钉(query: dict, model: dict) -> None:
    assert pinned(query, model) == {"Fact", "Dim", "Other"}


@pytest.mark.parametrize(
    "key", ["pre_aggregations", "preAggregations", "PreAggregations", "Pre_aggregations"]
)
def test_预聚合停用_带着定义的模型照常只钉用到的cube(key: str) -> None:

    model = star()
    model["cubes"][0][key] = [{"name": "r", "measures": ["total"]}]
    assert pinned({"measures": ["v.total"]}, model) == {"Fact"}


@pytest.mark.parametrize(
    "key", ["pre_aggregations", "preAggregations", "PreAggregations", "Pre_aggregations"]
)
@pytest.mark.parametrize("channel", [None, "sql"])
def test_预聚合停用_交给Cube编译的模型里没有预聚合(key: str, channel: str | None) -> None:

    rollup = [{"name": "r", "measures": ["total"]}]
    snapshot = bound(star(), "Fact")
    direct = {**cube("Direct"), "sql": "SELECT * FROM dw.t", "data_source": "wh"}
    snapshot["cubes"].append(direct)
    plain = json.loads(json.dumps(snapshot))
    for item in snapshot["cubes"]:
        item[key] = rollup
    compiled = schema(snapshot, channel)
    assert compiled == schema(plain, channel)
    assert "ggregations" not in json.dumps(compiled)
    assert [c["name"] for c in compiled["cubes"]] == ["Fact", "Dim", "Other", "Direct"]


def bound(model: dict, *names: str) -> dict:

    for item in model["cubes"]:
        if item["name"] in names:
            item["sql"] = (
                'SELECT * FROM "s"."t" WHERE '
                f"{{SECURITY_CONTEXT.snapshots.{item['name']}.requiredFilter('__shuzi_snapshot_id')}}"
            )
    return model


@pytest.mark.parametrize(
    "query",
    [
        {"measures": ["v.total"], "dimensions": ["v.dim_label"]},
        {"measures": ["v.unknown"]},
    ],
)
def test_快照写在cube自己SQL里的不加查询筛选(query: dict) -> None:

    assert pinned(query, bound(star(), "Fact", "Dim", "Other")) == set()


def test_新老写法混着_只给老写法的cube加() -> None:

    model = bound(star(), "Fact")
    assert pinned({"measures": ["v.total"], "dimensions": ["v.dim_label"]}, model) == {"Dim"}
    assert pinned({"measures": ["v.unknown"]}, model) == {"Dim", "Other"}
