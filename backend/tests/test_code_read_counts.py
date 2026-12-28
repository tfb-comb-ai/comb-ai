# ruff: noqa: F811  pytest


from __future__ import annotations

from collections import Counter

import pytest
from sqlalchemy import event

from contracts.errors import NotFoundError
from modules.codebase import resources, visibility
from modules.data_platform import member_sql
from modules.semantic_models import service as models
from tests.test_code_deploy import default_env, env  # noqa: F401
from tests.test_code_read_bench import build_repo, connection  # noqa: F401
from tests.test_code_repository import Env

pytestmark = pytest.mark.integration


def _full_scan_read(session, principal, space_id, change_id, kind, code):

    decoded, extra, _files, blobs = resources._scan_for_read(
        session, principal, space_id, change_id
    )
    item = resources._find(decoded, kind, code)
    if item is None or item.resource.kind != kind:
        raise NotFoundError("资源不存在")
    return resources._document(item, extra, blobs)


def _board(*charts: str) -> str:
    tiles = "".join(f"- type: saved_chart\n  properties:\n    chart: {c}\n" for c in charts)
    return f"name: 看板\ntiles:\n{tiles}"


def _body(response) -> dict:
    body = response.json()
    body.get("error", {}).pop("request_id", None)
    return body


def _resources(e: Env, prefix: str = "") -> list[dict]:
    return e.ok("GET", f"{prefix}/resources")


def test_read_one_matches_full_scan(env: Env, connection, monkeypatch) -> None:
    codes = build_repo(env, connection, 3, 1, 4)
    listed = {(r["kind"], r["code"]): r["directory"] for r in _resources(env)}
    model, chart = codes["model"], codes["chart"]
    other_model = model[:-1] + "1"
    broken_chart = chart[:-1] + "2"
    chart_dir = listed[("chart", chart)]
    root = chart_dir.rpartition("/")[0]
    board = f"{root}/bd_board" if root else "bd_board"

    change = env.change("owner")
    tree = env.ok("GET", "/tree", params={"change": change})["files"]

    def read(path: str) -> str:
        return env.ok("GET", "/file", params={"path": path, "change": change})["content"]

    for entry in tree:
        if entry["path"].startswith(listed[("model", other_model)] + "/"):
            gone = env.call(
                "DELETE",
                f"/changes/{change}/files",
                params={"path": entry["path"], "expected_blob": entry["blob"]},
            )
            assert gone.status_code == 204, gone.text
    blobs = {e["path"]: e["blob"] for e in tree}
    broken = f"{listed[('chart', broken_chart)]}/chart.yaml"
    assert env.save(change, broken, "name: [坏\n", "owner", blobs[broken]).status_code == 200
    made = env.save(change, f"{board}/dashboard.yaml", _board(chart, "no_such"), "owner")
    assert made.status_code == 200, made.text
    dataset_dir = listed[("dataset", codes["dataset"])] + "/"
    rewired = 0
    for path, blob in blobs.items():
        if path.startswith(dataset_dir) and connection in (content := read(path)):
            rewired += 1
            saved = env.save(change, path, content.replace(connection, "wh_missing"), "owner", blob)
            assert saved.status_code == 200, saved.text
    assert rewired

    extra = {
        "bt_raw/table.yaml": "name: 原始\ncolumns:\n  id:\n    type: integer\n    nullable: false\n",
        "bt_clean/script.yaml": "name: 清洗\ntimeout_seconds: 60\n",
        "bt_clean/main.py": "def handle(rows):\n    return rows\n",
        "bt_flow/workflow.yaml": (
            "name: 落地\nnodes:\n"
            "- {id: s, kind: start, label: 开始}\n"
            "- {id: p, kind: script, label: 清洗, config: {script: bt_clean}}\n"
            "- {id: l, kind: land, label: 写入, config: {dataset_id: bt_raw, mode: incremental}}\n"
            "- {id: e, kind: end, label: 结束}\n"
            "edges:\n- {source: s, target: p}\n- {source: p, target: l}\n- {source: l, target: e}\n"
        ),
        "bt_pivot/perspective.yaml": f"name: 透视\nmodel: {model}\nview: revenue\n",
        "bt_pivot/config.json": '{\n  "plugin": "Datagrid"\n}\n',
        "bt_gone/perspective.yaml": "name: 透视2\ndataset: no_such\ntable: t\n",
    }
    for path, content in extra.items():
        made = env.save(change, path, content, "owner")
        assert made.status_code == 200, (path, made.text)

    def compare(prefix: str) -> None:
        targets = [(r["kind"], r["code"]) for r in _resources(env, prefix)]

        targets += [("model", "no_such"), ("dashboard", chart), ("chart", "bd_board")]
        for kind, code in targets:
            path = f"{prefix}/resources/{kind}/{code}"
            fast = env.call("GET", path)
            with monkeypatch.context() as m:
                m.setattr(resources, "get_resource", _full_scan_read)
                slow = env.call("GET", path)
            assert (fast.status_code, _body(fast)) == (slow.status_code, _body(slow)), path

    compare("")
    compare(f"/changes/{change}")
    issues = env.ok("GET", f"/changes/{change}/resources/dashboard/bd_board")["issues"]
    assert any("no_such" in i["message"] for i in issues), "看板对照图表编码的检查要还在"
    flow = env.ok("GET", f"/changes/{change}/resources/workflow/bt_flow")["issues"]
    assert any("没有主键" in i["message"] for i in flow), "工作流对照表资产的检查要还在"
    gone = env.ok("GET", f"/changes/{change}/resources/perspective/bt_gone")["issues"]
    assert any("no_such" in i["message"] for i in gone), "透视表对照数据集的检查要还在"
    kinds = {r["kind"] for r in _resources(env, f"/changes/{change}")}
    assert {"workflow", "table", "script", "perspective", "dashboard"} <= kinds, kinds

    monkeypatch.setattr(
        visibility, "hidden", lambda *_a, **_k: visibility.Hidden((chart_dir + "/",))
    )
    compare(f"/changes/{change}")
    assert env.call("GET", f"/resources/chart/{chart}").status_code == 404


def test_read_one_decodes_only_what_it_needs(env: Env, connection, monkeypatch) -> None:
    codes = build_repo(env, connection, 2, 1, 6)
    decoded: Counter[str] = Counter()
    original = resources._decode

    def counting(resource, files, ctx):
        decoded[resource.kind] += 1
        return original(resource, files, ctx)

    monkeypatch.setattr(resources, "_decode", counting)
    kinds = Counter(r["kind"] for r in _resources(env))
    assert kinds["chart"] > 1
    decoded.clear()
    env.ok("GET", f"/resources/chart/{codes['chart']}")

    assert decoded == {"chart": 1, "model": kinds["model"]}, decoded
    decoded.clear()
    env.ok("GET", f"/resources/model/{codes['model']}")
    assert decoded == {"model": 1, "dataset": kinds["dataset"]}, decoded


def test_apply_check_decodes_each_tree_once(env: Env, connection, monkeypatch) -> None:
    codes = build_repo(env, connection, 2, 1, 2)
    dataset = env.ok("GET", f"/resources/dataset/{codes['dataset']}")
    definition = dataset["definition"]
    definition["tables"][0]["name"] = "改了名"
    item = {
        "kind": "dataset",
        "code": codes["dataset"],
        "op": "save",
        "definition": definition,
        "base": dataset["files"],
    }
    production = env.ok("GET", "/environments")[0]
    env.ok(
        "PUT",
        "/environments/production",
        json={"auto_deploy": True, "expected_revision": production["revision"]},
    )
    trees: list[frozenset] = []
    original = resources._decode_tree

    def counting(session, repo, files):
        trees.append(frozenset(files.items()))
        return original(session, repo, files)

    monkeypatch.setattr(resources, "_decode_tree", counting)
    checked = env.call("POST", "/apply/check", admin=True, json={"items": [item]})
    assert checked.status_code == 200, checked.text
    assert trees and len(trees) == len(set(trees)), f"同一棵树解码了多遍：{len(trees)} 次"


def test_direct_checks_do_not_query_per_model(env: Env, connection) -> None:
    build_repo(env, connection, 4, 0, 0)
    seen: Counter[str] = Counter()

    def count(_conn, _cursor, statement, *_a, **_k):
        if "FROM data_connection" in statement:
            seen["connection"] += 1
        if "FROM space_connection" in statement:
            seen["registration"] += 1

    bind = env.factory.kw["bind"]
    event.listen(bind, "before_cursor_execute", count)
    try:
        env.ok("GET", "/resources")
    finally:
        event.remove(bind, "before_cursor_execute", count)

    assert seen["connection"] <= 2, seen
    assert seen["registration"] <= 3, seen


def test_member_sql_parses_each_text_once(monkeypatch) -> None:
    calls: list[str] = []
    original = member_sql._check_once

    def counting(text, kind, **options):
        calls.append(text)
        return original(text, kind, **options)

    monkeypatch.setattr(member_sql, "_check_once", counting)
    member_sql._check_cached.cache_clear()
    for _ in range(3):
        member_sql._check('{CUBE}."amount_x1"', "postgres")
    assert calls == ['{CUBE}."amount_x1"']
    with pytest.raises(member_sql._BrokenError) as first:
        member_sql._check("SELECT (", "postgres")
    with pytest.raises(member_sql._BrokenError) as again:
        member_sql._check("SELECT (", "postgres")
    assert str(first.value) == str(again.value), "记住的是同一句原因"


def test_long_texts_are_not_cached(monkeypatch) -> None:

    calls: list[int] = []
    original = member_sql._check_once

    def counting(text, kind, **options):
        calls.append(len(text))
        return original(text, kind, **options)

    monkeypatch.setattr(member_sql, "_check_once", counting)
    member_sql._check_cached.cache_clear()
    long = 'CONCAT({CUBE}."name", \'' + "x" * member_sql.CACHED_TEXT + "')"
    assert len(long) > member_sql.CACHED_TEXT
    for _ in range(2):
        member_sql._check(long, "postgres")
    assert len(calls) == 2, "长文字每次现算"
    assert member_sql._check_cached.cache_info().currsize == 0
    with pytest.raises(member_sql._BrokenError):
        member_sql._check(long + "(", "postgres")
    member_sql._literal_cached.cache_clear()
    member_sql._literal("x" * (member_sql.CACHED_TEXT + 1), "postgres")
    assert member_sql._literal_cached.cache_info().currsize == 0

    models._qualified_cached.cache_clear()
    sql = "select id, '" + "x" * member_sql.CACHED_TEXT + "' as v from fact"
    assert len(sql) > member_sql.CACHED_TEXT
    assert models._qualified(sql, "postgres", "dw") == models._qualify(sql, "postgres", "dw")
    assert models._qualified_cached.cache_info().currsize == 0
    short = "select id from fact"
    assert models._qualified(short, "postgres", "dw") == models._qualify(short, "postgres", "dw")
    assert models._qualified_cached.cache_info().currsize == 1
