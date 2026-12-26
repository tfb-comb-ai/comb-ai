from __future__ import annotations

import pytest

from tests.test_code_repository import Env
from tests.test_code_repository import env as repo_env  # noqa: F401  pytest

pytestmark = pytest.mark.integration


@pytest.fixture
def env(repo_env: Env) -> Env:  # noqa: F811

    return repo_env


DATASET = {
    "id": "sales",
    "name": "销售数据",
    "tables": [
        {
            "id": "raw",
            "name": "raw",
            "source": {"kind": "table_asset", "table_asset_id": "ta_orders"},
        },
        {
            "id": "orders",
            "name": "订单",
            "source": {
                "kind": "sql",
                "sql": "select order_id, amount from raw",
                "inputs": [{"alias": "raw", "table_id": "raw"}],
            },
            "grain": ["order_id"],
            "storage_mode": "materialized",
            "columns": [
                {"column": "order_id", "type": "string", "nullable": False},
                {"column": "amount", "type": "decimal", "precision": 18, "scale": 2},
            ],
        },
    ],
}

MODEL = {
    "id": "finance",
    "name": "财务模型",
    "native": {
        "cubes": [
            {
                "name": "orders",
                "dimensions": [
                    {"name": "order_id", "sql": "order_id", "type": "string", "primary_key": True}
                ],
                "measures": [{"name": "amount", "sql": "amount", "type": "sum"}],
            }
        ],
        "views": [{"name": "revenue", "cubes": [{"join_path": "orders", "includes": "*"}]}],
    },
    "bindings": {
        "orders": {"collection_id": "sales", "definition_revision": 1, "table_id": "orders"}
    },
}


def put(env: Env, change: str, kind: str, code: str, definition: dict, base=None, **extra):
    return env.call(
        "PUT",
        f"/changes/{change}/resources/{kind}/{code}",
        "writer",
        json={"definition": definition, "base": base or {}, **extra},
    )


def test_resources_are_written_as_files_and_read_back_as_contracts(env: Env) -> None:
    change = env.change("writer", "建数据集与模型")
    created = put(env, change, "dataset", "sales", DATASET, directory="经营分析/sales")
    assert created.status_code == 200, created.text
    doc = created.json()
    assert doc["directory"] == "经营分析/sales"
    assert set(doc["files"]) == {"dataset.yaml", "orders.sql", "orders.yaml", "raw.yaml"}
    assert doc["definition"]["tables"][1]["source"]["sql"] == "select order_id, amount from raw"
    sql = env.ok(
        "GET", "/file", "writer", params={"path": "经营分析/sales/orders.sql", "change": change}
    )
    assert sql["content"] == "select order_id, amount from raw\n"

    stale = put(env, change, "dataset", "sales", DATASET | {"name": "改名"}, base={})
    assert stale.status_code == 409
    renamed = put(env, change, "dataset", "sales", DATASET | {"name": "改名"}, base=doc["files"])
    assert renamed.status_code == 200 and renamed.json()["name"] == "改名"
    assert renamed.json()["files"]["orders.sql"] == doc["files"]["orders.sql"]

    model = put(env, change, "model", "finance", MODEL)
    assert model.status_code == 200, model.text
    cube = env.ok(
        "GET", "/file", "writer", params={"path": "finance/cubes/orders.yml", "change": change}
    )
    assert cube["content"].startswith("name: orders\nsql_table: sales.orders\n")
    assert env.ok("GET", f"/changes/{change}/check", "writer")["issues"] == []
    listed = {
        (r["kind"], r["code"]): r for r in env.ok("GET", f"/changes/{change}/resources", "reader")
    }
    assert set(listed) == {("dataset", "sales"), ("model", "finance")}

    assert (
        put(
            env, change, "chart", "sales", {"kind": "dataapp", "config": {"html": "<p>"}}
        ).status_code
        == 400
    )
    app = put(env, change, "dataapp", "board", {"kind": "dataapp", "config": {"html": "<p>"}})
    assert app.status_code == 200, app.text

    assert (
        put(
            env, change, "chart", "board", {"kind": "dataapp", "config": {"html": "<p>"}}
        ).status_code
        == 409
    )


def test_problems_point_at_the_broken_file(env: Env) -> None:
    change = env.change("writer")
    put(env, change, "dataset", "sales", DATASET)
    broken_model = MODEL | {
        "bindings": {
            "orders": {"collection_id": "sales", "definition_revision": 1, "table_id": "nope"}
        }
    }
    assert put(env, change, "model", "finance", broken_model).status_code == 200
    issues = env.ok("GET", f"/changes/{change}/check", "writer")["issues"]
    assert [(i["path"], i["message"]) for i in issues] == [
        ("finance/cubes/orders.yml", "数据集 sales 里没有表 nope；可用表：raw、orders（订单）")
    ]

    yaml_file = env.ok(
        "GET", "/file", "writer", params={"path": "sales/orders.yaml", "change": change}
    )
    env.save(change, "sales/orders.yaml", "grain: [order_id\n", "writer", yaml_file["blob"])
    issues = env.ok("GET", f"/changes/{change}/check", "writer")["issues"]
    assert any(i["path"] == "sales/orders.yaml" and "YAML 语法错误" in i["message"] for i in issues)
    resource = env.ok("GET", f"/changes/{change}/resources/dataset/sales", "writer")
    assert resource["definition"] is None and resource["issues"]
    listed = env.ok("GET", f"/changes/{change}/resources", "writer")
    assert next(r for r in listed if r["code"] == "sales")["errors"] >= 1


def test_reports_need_a_deployed_model_to_resolve_but_still_save_as_files(env: Env) -> None:
    change = env.change("writer")
    put(env, change, "dataset", "sales", DATASET)
    put(env, change, "model", "finance", MODEL)
    chart = {
        "kind": "chart",
        "binding": {
            "kind": "cube",
            "model": {
                "id": "finance",
                "name": "财务模型",
                "semantic_revision": "r",
                "views": ["revenue"],
                "release_id": "rel",
                "artifact_id": "art",
                "members": [],
            },
            "view_name": "revenue",
        },
        "config": {
            "tableName": "finance__revenue",
            "metricQuery": {"exploreName": "finance__revenue", "limit": 500},
            "chartConfig": {"type": "table"},
        },
    }
    saved = put(env, change, "chart", "monthly", chart, name="月度成交")
    assert saved.status_code == 200, saved.text
    doc = saved.json()
    assert doc["name"] == "月度成交" and doc["definition"] is None
    assert [i["severity"] for i in doc["issues"]] == ["warning"]
    text = env.ok(
        "GET", "/file", "writer", params={"path": "monthly/chart.yaml", "change": change}
    )["content"]
    assert "model: finance\nview: revenue\n" in text and "release" not in text

    wrong = chart | {"binding": chart["binding"] | {"view_name": "ghost"}}
    wrong["config"] = chart["config"] | {
        "tableName": "finance__ghost",
        "metricQuery": {"exploreName": "finance__ghost", "limit": 5},
    }
    put(env, change, "chart", "monthly", wrong, base=doc["files"])
    issues = env.ok("GET", f"/changes/{change}/check", "writer")["issues"]
    assert any(i["message"] == "模型 finance 里没有视图 ghost" for i in issues)


def test_main_resources_are_read_only_views_of_the_merged_files(env: Env) -> None:
    env.ok(
        "PUT",
        "/settings",
        json={
            "required_approvals": 0,
            "require_code_owner_review": False,
            "allow_self_approval": False,
        },
    )
    change = env.change("writer")
    put(env, change, "dataset", "sales", DATASET)
    env.ok("POST", f"/changes/{change}/commit", "writer", json={})
    env.ok("POST", f"/changes/{change}/merge", "writer")
    assert [r["code"] for r in env.ok("GET", "/resources", "reader")] == ["sales"]
    main = env.ok("GET", "/resources/dataset/sales", "reader")
    assert main["definition"]["id"] == "sales"
    assert env.call("GET", "/resources/model/sales", "reader").status_code == 404
    assert put(env, change, "dataset", "sales", DATASET).status_code == 409


def test_a_new_model_gets_the_system_timezone_an_explicit_one_is_kept(env: Env) -> None:

    from modules.governance import system_timezone

    with env.factory() as session:
        system = system_timezone.rules(session).timezone
    assert system != "UTC"
    change = env.change("writer", "建模型")
    assert put(env, change, "dataset", "sales", DATASET).status_code == 200
    fresh = put(env, change, "model", "finance", MODEL)
    assert fresh.status_code == 200, fresh.text
    assert fresh.json()["definition"]["timezone"] == system
    manifest = env.ok(
        "GET", "/file", "writer", params={"path": "finance/model.yaml", "change": change}
    )
    assert f"timezone: {system}" in manifest["content"]

    base = fresh.json()["files"]
    again = put(env, change, "model", "finance", MODEL | {"name": "改名"}, base=base)
    assert again.status_code == 200 and again.json()["definition"]["timezone"] == system
    kept = put(
        env, change, "model", "finance_utc", MODEL | {"id": "finance_utc", "timezone": "UTC"}
    )
    assert kept.status_code == 200 and kept.json()["definition"]["timezone"] == "UTC"


def test_a_resource_can_be_read_as_it_was_at_a_commit_and_its_parent(env: Env) -> None:

    first_change = env.change("writer", "建模型")
    assert put(env, first_change, "dataset", "sales", DATASET).status_code == 200
    assert put(env, first_change, "model", "finance", MODEL).status_code == 200
    first = env.ship(first_change, "writer")["merge_commit"]

    second_change = env.change("writer", "改名")
    current = env.ok("GET", f"/changes/{second_change}/resources/model/finance", "writer")
    renamed = put(
        env,
        second_change,
        "model",
        "finance",
        current["definition"] | {"name": "财务模型 v2"},
        base=current["files"],
    )
    assert renamed.status_code == 200, renamed.text
    second = env.ship(second_change, "writer")["merge_commit"]

    def at(sha: str, parent: bool = False):
        return env.call(
            "GET",
            "/resources/model/finance",
            "reader",
            params={"at": sha, "parent": str(parent).lower()},
        )

    assert at(second).json()["definition"]["name"] == "财务模型 v2"
    assert at(second, parent=True).json()["definition"]["name"] == "财务模型"
    assert at(first, parent=True).status_code == 404
    assert at("0" * 40).status_code == 404
    assert at("not-a-sha").status_code == 422
