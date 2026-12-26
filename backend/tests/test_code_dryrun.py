from __future__ import annotations

import pytest

from contracts.errors import ConflictError, InvalidRequestError
from db.code_models import CodeRepo
from modules.codebase import preview, resources
from tests.test_code_repository import env  # noqa: F401

pytestmark = pytest.mark.integration

RAW = (
    "name: 原始订单\nprimary_key:\n- id\ncolumns:\n"
    "  id:\n    type: string\n    nullable: false\n  amount:\n    type: decimal\n"
    "    precision: 18\n    scale: 2\n"
)


def _issues(env, change: str) -> dict[str, list[str]]:  # noqa: F811
    out: dict[str, list[str]] = {}
    for item in env.ok("GET", f"/changes/{change}/check", "writer")["issues"]:
        out.setdefault(item["path"], []).append(f"{item['severity']}:{item['message']}")
    return out


def test_sql_tables_are_dry_run_against_their_declared_inputs(env) -> None:  # noqa: F811
    change = env.change("writer")
    files = {
        "raw/table.yaml": RAW,
        "sales/dataset.yaml": "name: 销售\n",
        "sales/orders.sql": "select id, amount from valuation.r\n",
        "sales/orders.yaml": (
            "inputs:\n  r: asset:raw\ngrain:\n- id\ncolumns:\n  id:\n    type: string\n"
            "    nullable: false\n"
        ),
        "sales/totals.sql": "select id, sum(price) as total from o group by id\n",
        "sales/totals.yaml": "inputs:\n  o: orders\n",
        "sales/ids.sql": "select id from r\n",
        "sales/ids.yaml": (
            "inputs:\n  r: asset:raw\ngrain:\n- order_id\ncolumns:\n  order_id:\n"
            "    type: string\n    nullable: false\n  label_only:\n    type: string\n"
        ),
        "sales/broken.sql": "select from where\n",
        "sales/broken.yaml": "inputs:\n  r: asset:raw\n",
        "sales/unknown.sql": "select nothing from x\n",
        "sales/unknown.yaml": "inputs:\n  x: asset:nowhere\n",
    }
    for path, content in files.items():
        env.write(change, path, content, "writer")

    issues = _issues(env, change)
    assert "sales/orders.sql" not in issues and "sales/orders.yaml" not in issues
    [totals] = issues["sales/totals.sql"]
    assert totals.startswith("error:SQL 干跑失败") and "price" in totals
    assert issues["sales/ids.yaml"] == [
        "error:结果唯一键（grain）的列不在 SQL 结果里：order_id",
        "warning:声明的列不在 SQL 结果里：order_id、label_only",
    ]

    assert issues["sales/broken.sql"] == [issues["sales/broken.sql"][0]]
    assert issues["sales/broken.sql"][0].startswith("error:SQL 解析不了")
    assert not any("干跑" in m for m in issues.get("sales/unknown.sql", []))

    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        repo = session.query(CodeRepo).filter_by(space_id=env.sid).one()
        found = resources.validate_files(session, repo, files | {"shuzi.yaml": "format: 1\n"})
    assert any(i.path == "sales/totals.sql" and "干跑" in i.message for i in found)


def test_compile_check_only_sends_touched_models_to_cube(env, monkeypatch) -> None:  # noqa: F811
    change = env.change("writer")
    for path, content in {
        "sales/dataset.yaml": "name: 销售\n",
        "sales/orders.sql": "select 1 as id\n",
        "finance/model.yaml": "name: 财务\n",
        "finance/cubes/orders.yml": "sql_table: sales.orders\ndimensions: []\n",
        "ops/model.yaml": "name: 运营\n",
        "ops/cubes/orders.yml": "sql_table: sales.orders\ndimensions: []\n",
    }.items():
        env.write(change, path, content, "writer")
    seen: list[str] = []

    def fake(session, principal, space_id, change_id, code, settings):
        seen.append(code)
        if code == "finance":
            raise ConflictError(
                "请有「设置模型的数据权限」权限的人先在「代码仓库（高级）」的「部署」里，"
                "用环境头部的「模型的数据权限」为模型 finance 选择行权限，才能预览"
            )
        raise InvalidRequestError("模型编译失败：orders 里没有 amount")

    monkeypatch.setattr(preview, "preview_model", fake)
    result = env.ok("POST", f"/changes/{change}/check/compile", "writer")
    assert sorted(seen) == ["finance", "ops"]
    assert [(i["path"], i["severity"]) for i in result["issues"]] == [
        ("finance/model.yaml", "warning"),
        ("ops/model.yaml", "error"),
    ]


def test_python_syntax_errors_are_reported_on_save_and_the_definition_still_reads(env) -> None:  # noqa: F811

    change = env.change("writer")
    for path, content in {
        "clean/script.yaml": "name: 清洗\n",
        "clean/main.py": "def handle(rows):\n    return [r for r in rows\n",
        "sales/dataset.yaml": "name: 销售\n",
        "sales/years.py": "def handle(inputs)\n    return []\n",
        "sales/years.yaml": "grain:\n- y\ncolumns:\n  y:\n    type: integer\n    nullable: false\n",
    }.items():
        env.write(change, path, content, "writer")
    issues = _issues(env, change)
    assert issues["clean/main.py"][0].startswith("error:Python 语法错误：第 2 行")
    assert issues["sales/years.py"][0].startswith("error:Python 语法错误：第 1 行")
    script = env.ok("GET", f"/changes/{change}/resources/script/clean", "writer")
    assert script["definition"]["code"].startswith("def handle")
    dataset = env.ok("GET", f"/changes/{change}/resources/dataset/sales", "writer")
    assert dataset["definition"]["tables"][0]["source"]["kind"] == "python"


def test_every_branch_pointer_move_is_audited_with_both_shas(env) -> None:  # noqa: F811

    from sqlalchemy import select

    from db.models import AuditLog

    change = env.change("writer")
    env.write(change, "notes/readme.md", "说明\n", "writer")
    merged = env.ship(change, "writer")
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        repo = session.query(CodeRepo).filter_by(space_id=env.sid).one()
        moves = session.scalars(
            select(AuditLog).where(AuditLog.action == "code.ref.move", AuditLog.resource == repo.id)
        ).all()
    refs = [m.detail["ref"] for m in moves]
    assert "refs/heads/main" in refs and f"refs/heads/changes/{change}" in refs
    main = next(m for m in moves if m.detail["ref"] == "refs/heads/main")
    assert main.detail["after"] == merged["merge_commit"] and main.detail["before"]
