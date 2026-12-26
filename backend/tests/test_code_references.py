from __future__ import annotations

import pytest

from db.code_models import CodeRepo
from modules.codebase import service
from modules.governance.tokens import Principal
from tests.test_code_repository import env  # noqa: F401

pytestmark = pytest.mark.integration

FILES = {
    "raw/table.yaml": "name: 原始订单\nprimary_key:\n- id\ncolumns:\n  id:\n    type: string\n    nullable: false\n",
    "sales/dataset.yaml": "name: 销售\n",
    "sales/orders.sql": "select * from r\n",
    "sales/orders.yaml": "inputs:\n  r: asset:raw\n",
    "finance/model.yaml": "name: 财务\n",
    "finance/cubes/orders.yml": "# 订单 cube，绑销售数据集\nsql_table: sales.orders\ndimensions: []\n",
    "clean/script.yaml": "name: 清洗\n",
    "clean/main.py": "def handle(rows):\n    return rows\n",
    "daily/workflow.yaml": (
        "name: 每日\n"
        "nodes:\n"
        "- id: s\n  kind: start\n  label: 开始\n"
        "- id: p\n  kind: script\n  label: 清洗\n  config:\n    script: clean\n"
        "- id: l\n  kind: land\n  label: 落地\n  config:\n    dataset_id: raw\n"
        "- id: e\n  kind: end\n  label: 结束\n"
        "edges: []\n"
    ),
}


def _seed(env) -> str:  # noqa: F811
    change = env.change("writer")
    for path, content in FILES.items():
        env.write(change, path, content, "writer")
    return change


def _refs(items: list[dict]) -> set[tuple[str, str]]:
    return {(i["kind"], i["code"]) for i in items}


def test_references_both_ways_and_the_impact_of_a_change(env) -> None:  # noqa: F811
    change = _seed(env)
    refs = env.ok("GET", f"/changes/{change}/resources/dataset/sales/references", "writer")
    assert _refs(refs["uses"]) == {("table", "raw")}
    assert _refs(refs["used_by"]) == {("model", "finance")}
    raw = env.ok("GET", f"/changes/{change}/resources/table/raw/references", "writer")
    assert _refs(raw["used_by"]) == {("dataset", "sales"), ("workflow", "daily")}

    assert _refs(raw["downstream"]) == {
        ("dataset", "sales"),
        ("model", "finance"),
        ("workflow", "daily"),
    }
    assert _refs(refs["downstream"]) == {("model", "finance")}

    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        repo = session.query(CodeRepo).filter_by(space_id=env.sid).one()
        owner = Principal(actor_type="user", actor_id="owner", role="viewer", tenant_id=env.tenant)
        service.commit_to_main(session, repo, FILES, owner, "种子")
    later = env.change("writer")
    env.write(
        later, "raw/table.yaml", FILES["raw/table.yaml"].replace("原始订单", "原始订单表"), "writer"
    )
    impact = env.ok("GET", f"/changes/{later}/impact", "writer")
    assert _refs(impact["changed"]) == {("table", "raw")}
    assert _refs(impact["affected"]) == {
        ("dataset", "sales"),
        ("model", "finance"),
        ("workflow", "daily"),
    }


def test_renaming_rewrites_every_reference_in_the_same_change(env) -> None:  # noqa: F811
    change = _seed(env)

    def text(path: str) -> str:
        return env.ok("GET", "/file", "writer", params={"path": path, "change": change})["content"]

    renamed = env.ok(
        "POST",
        f"/changes/{change}/resources/dataset/sales/rename",
        "writer",
        json={"to": "sales_v2"},
    )
    assert renamed["code"] == "sales_v2" and renamed["directory"] == "sales_v2"
    assert (
        env.call(
            "GET", "/file", "writer", params={"path": "sales/orders.sql", "change": change}
        ).status_code
        == 404
    )
    assert text("sales_v2/orders.sql") == "select * from r\n"

    assert text("finance/cubes/orders.yml") == FILES["finance/cubes/orders.yml"].replace(
        "sales.orders", "sales_v2.orders"
    )

    env.ok(
        "POST", f"/changes/{change}/resources/table/raw/rename", "writer", json={"to": "raw_orders"}
    )
    assert "asset:raw_orders" in text("sales_v2/orders.yaml")
    assert "dataset_id: raw_orders" in text("daily/workflow.yaml")

    env.ok(
        "POST", f"/changes/{change}/resources/script/clean/rename", "writer", json={"to": "tidy"}
    )
    assert "script: tidy" in text("daily/workflow.yaml")
    assert text("tidy/main.py") == FILES["clean/main.py"]

    taken = env.call(
        "POST",
        f"/changes/{change}/resources/model/finance/rename",
        "writer",
        json={"to": "finance"},
    )
    assert taken.status_code == 400
    bad = env.call(
        "POST", f"/changes/{change}/resources/model/finance/rename", "writer", json={"to": "财务"}
    )
    assert bad.status_code == 400
    assert (
        env.call(
            "POST",
            f"/changes/{change}/resources/model/finance/rename",
            "reader",
            json={"to": "fin"},
        ).status_code
        == 403
    )


def test_search_finds_paths_and_lines_in_main_or_a_change(env) -> None:  # noqa: F811

    change = _seed(env)
    found = env.ok("GET", "/search", "reader", params={"q": "FROM R", "change": change})
    assert {(m["path"], m["line"]) for m in found["matches"]} >= {("sales/orders.sql", 1)}
    by_path = env.ok("GET", "/search", "reader", params={"q": "cubes/orders", "change": change})
    assert by_path["matches"][0] == {
        "path": "finance/cubes/orders.yml",
        "line": 0,
        "text": "finance/cubes/orders.yml",
    }

    assert env.ok("GET", "/search", "reader", params={"q": "from r"})["matches"] == []
    assert env.call("GET", "/search", "reader", params={"q": "x"}).status_code in (400, 422)
