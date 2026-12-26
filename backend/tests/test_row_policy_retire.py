from __future__ import annotations

from uuid import uuid4

import pytest

from core.settings import get_settings
from db.code_models import CodeDeployment
from db.models import CubeModelArtifact, DatasetCollection, SemanticModel, TableAsset
from db.row_policy_models import RowPolicy
from modules.codebase import deploy
from modules.data_platform.materialize import internal_asset_id
from tests.test_code_apply_deploy import current
from tests.test_code_apply_model import check
from tests.test_code_deploy import (
    DATASET,
    codes,
    drop,
    env,  # noqa: F401  pytest
    model,
    request,
    run,
    ship,
)
from tests.test_code_repository import (
    Env,
    default_env,  # noqa: F401  pytest
)

pytestmark = pytest.mark.integration

PERM = {
    "id": "perm",
    "name": "权限清单",
    "source": {"kind": "sql", "sql": "select 'u1' as person, 'C1' as company"},
    "grain": ["person", "company"],
    "storage_mode": "materialized",
    "columns": [
        {"column": "person", "type": "string", "nullable": False},
        {"column": "company", "type": "string", "nullable": False},
    ],
}
SPARE = PERM | {"id": "spare", "name": "没人用的表"}


def with_tables(e: Env, *extra: dict) -> dict:
    sales, _ = codes(e)
    return DATASET | {"id": sales, "tables": [DATASET["tables"][0], *extra]}


def newer(e: Env) -> tuple[str, str]:

    sales, finance = codes(e)
    return f"{sales}_new", f"{finance}_new"


def row_policies(e: Env, *, auto_deploy: bool) -> None:

    _, finance = codes(e)
    production = e.ok("GET", "/environments")[0]
    e.ok(
        "PUT",
        "/environments/production",
        json={
            "auto_deploy": auto_deploy,
            "row_policies": {m: {"unrestricted": True} for m in (finance, newer(e)[1])},
            "expected_revision": production["revision"],
        },
    )


def setup(e: Env, perm: dict = PERM) -> str:

    sales, finance = codes(e)
    other, fresh = newer(e)
    row_policies(e, auto_deploy=False)
    ship(
        e,
        [
            ("dataset", sales, with_tables(e, perm, SPARE), {}),
            ("model", finance, model(e), {}),
            ("dataset", other, with_tables(e) | {"id": other}, {}),
            (
                "model",
                fresh,
                model(e)
                | {
                    "id": fresh,
                    "name": "新财务585",
                    "bindings": {
                        "orders": {
                            "collection_id": other,
                            "definition_revision": 1,
                            "table_id": "orders",
                        }
                    },
                },
                {},
            ),
        ],
    )
    done = run(e, request(e))
    assert done.status == "succeeded", done.error
    rule = f"rp_{uuid4().hex[:8]}"
    with e.factory.begin() as session:
        session.info["tenant_id"] = e.tenant
        session.add(
            RowPolicy(
                id=rule,
                tenant_id=e.tenant,
                space_id=e.sid,
                name="基金权限585",
                dataset_id=internal_asset_id(sales, "perm"),
                user_column="person",
                user_match="code",
                value_column="company",
                created_by="t",
                updated_by="t",
            )
        )

        for code in (finance, fresh):
            artifact = session.get(
                CubeModelArtifact, session.get(SemanticModel, code).published_artifact_id
            )
            artifact.definition = {
                **artifact.definition,
                "row_policy": {"policy_id": rule, "member": "orders.name"},
            }
    return rule


def perm_alive(e: Env) -> bool:
    sales, _ = codes(e)
    with e.factory() as session:
        session.info["tenant_id"] = e.tenant
        return session.get(TableAsset, internal_asset_id(sales, "perm")) is not None


def test_绕过检查直接部署下线_也拦_写出规则和在线模型_权限表还在(env: Env) -> None:  # noqa: F811
    sales, finance = codes(env)
    setup(env)
    drop(env, [("model", finance), ("dataset", sales)])
    done = run(env, request(env))
    assert done.status == "failed"

    assert "基金权限585" in done.error and "新财务585" in done.error, done.error
    assert perm_alive(env), "权限表不能被一起下线"
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        assert session.get(DatasetCollection, sales) is not None, "整个切换回滚"


def test_规则换到别的权限表之后_同一个数据集可以下线(env: Env) -> None:  # noqa: F811
    sales, finance = codes(env)
    rule = setup(env)
    other = f"perm2_{uuid4().hex[:8]}"
    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        session.add(
            TableAsset(
                id=other,
                tenant_id=env.tenant,
                name="新权限表",
                table_name=other,
                primary_key=["person", "company"],
                columns=PERM["columns"],
                space_id=env.sid,
            )
        )
        session.flush()
        session.get(RowPolicy, rule).dataset_id = other
    try:
        drop(env, [("model", finance), ("dataset", sales)])
        done = run(env, request(env))
        assert done.status == "succeeded", done.error
        assert not perm_alive(env)
    finally:
        with env.factory.begin() as session:
            session.query(RowPolicy).filter(RowPolicy.id == rule).delete()
            session.query(TableAsset).filter(TableAsset.id == other).delete()


def test_从数据集里删掉权限表_编译就拦_只删没人用的表可以(env: Env) -> None:  # noqa: F811
    sales, _ = codes(env)
    setup(env)
    ship(env, [("dataset", sales, with_tables(env, SPARE), {})])
    done = run(env, request(env))
    assert done.status == "failed" and "基金权限585" in done.error, done.error
    ship(env, [("dataset", sales, with_tables(env, PERM), {})])
    done = run(env, request(env))
    assert done.status == "succeeded", done.error
    assert perm_alive(env)


@pytest.mark.parametrize("column", ["person", "company"])
def test_删掉或改名规则用到的列_部署被拒(env: Env, column: str) -> None:  # noqa: F811

    sales, _ = codes(env)
    setup(env)
    renamed = PERM | {
        "grain": [],
        "columns": [c | {"column": "who"} if c["column"] == column else c for c in PERM["columns"]],
        "source": {
            "kind": "sql",
            "sql": PERM["source"]["sql"].replace(f"as {column}", "as who"),
        },
    }
    ship(env, [("dataset", sales, with_tables(env, renamed, SPARE), {})])
    done = run(env, request(env))
    assert done.status == "failed", done.error
    assert "基金权限585" in done.error and column in done.error, done.error


def test_表资产作权限表_下线和删列都拦(env: Env) -> None:  # noqa: F811
    suffix = env.sid.replace("-", "")[:8]
    code = f"permtbl_{suffix}"
    spec = {
        "name": "权限表资产",
        "primary_key": ["person", "company"],
        "columns": PERM["columns"],
    }
    ship(env, [("table", code, spec, {})])
    assert run(env, request(env)).status == "succeeded"
    rule = f"rp_{uuid4().hex[:8]}"
    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        session.add(
            RowPolicy(
                id=rule,
                tenant_id=env.tenant,
                space_id=env.sid,
                name="表资产权限585",
                dataset_id=code,
                user_column="person",
                user_match="code",
                value_column="company",
                created_by="t",
                updated_by="t",
            )
        )
    try:
        narrowed = spec | {"primary_key": ["company"], "columns": PERM["columns"][1:]}
        ship(env, [("table", code, narrowed, {})])
        done = run(env, request(env))
        assert done.status == "failed" and "表资产权限585" in done.error, done.error
        drop(env, [("table", code)])
        done = run(env, request(env))
        assert done.status == "failed" and "表资产权限585" in done.error, done.error
        with env.factory() as session:
            session.info["tenant_id"] = env.tenant
            assert session.get(TableAsset, code) is not None
    finally:
        with env.factory.begin() as session:
            session.query(RowPolicy).filter(RowPolicy.id == rule).delete()
            session.query(TableAsset).filter(TableAsset.id == code).delete()


def test_应用前检查和一起下线的数据集_都写明规则(env: Env) -> None:  # noqa: F811
    sales, finance = codes(env)
    setup(env)
    row_policies(env, auto_deploy=True)

    delete_model = {
        "kind": "model",
        "code": finance,
        "op": "delete",
        "base": current(env, finance, "model")["files"],
    }
    found = check(env, delete_model).json()["retire_datasets"]
    assert found and any("基金权限585" in b for b in found[0]["blocked"]), found
    picked = env.call(
        "POST", "/apply/check", "owner", json={"items": [delete_model], "with_datasets": [sales]}
    )
    assert picked.status_code == 400, picked.text

    base = current(env, sales, "dataset")["files"]
    for item in (
        {"kind": "dataset", "code": sales, "op": "delete", "base": base},
        {
            "kind": "dataset",
            "code": sales,
            "op": "save",
            "definition": with_tables(env, SPARE),
            "base": base,
        },
    ):
        blockers = check(env, item).json()["blockers"]
        held = [b for b in blockers if b["kind"] == "row_policy"]
        assert held and "基金权限585" in held[0]["message"], blockers

    fine = {
        "kind": "dataset",
        "code": sales,
        "op": "save",
        "definition": with_tables(env, PERM),
        "base": base,
    }
    assert not [b for b in check(env, fine).json()["blockers"] if b["kind"] == "row_policy"]


def move_rule(e: Env, rule: str, target: str) -> None:
    with e.factory.begin() as session:
        session.get(RowPolicy, rule).dataset_id = target


def test_规则指向早先移除的残留表_刷新和无关部署都成功(env: Env) -> None:  # noqa: F811

    sales, _ = codes(env)
    rule = setup(env)
    ship(env, [("dataset", sales, with_tables(env, PERM), {})])
    assert run(env, request(env)).status == "succeeded"
    move_rule(env, rule, internal_asset_id(sales, "spare"))
    assert run(env, request(env, kind="refresh")).status == "succeeded"
    changed = with_tables(env, PERM)
    changed["tables"][0] = changed["tables"][0] | {"name": "订单（改）"}
    ship(env, [("dataset", sales, changed, {})])
    done = run(env, request(env))
    assert done.status == "succeeded", done.error


def test_规则不能存到已经不在数据集里的表上(env: Env) -> None:  # noqa: F811
    sales, _ = codes(env)
    setup(env)
    ship(env, [("dataset", sales, with_tables(env, PERM), {})])
    assert run(env, request(env)).status == "succeeded"

    def create(table: str):
        return env.client.post(
            "/api/v1/row-policies",
            headers=env.auth(admin=True),
            json={
                "space_id": env.sid,
                "name": f"规则{uuid4().hex[:6]}",
                "dataset_id": internal_asset_id(sales, table),
                "user_column": "person",
                "value_column": "company",
            },
        )

    refused = create("spare")
    assert refused.status_code == 400 and "不在数据集" in refused.text, refused.text
    assert create("perm").status_code == 200


def test_编译之后存进来的规则_切换时照样拦(env: Env) -> None:  # noqa: F811
    sales, _ = codes(env)
    rule = setup(env)
    elsewhere = internal_asset_id(sales, "spare")
    move_rule(env, rule, elsewhere)
    ship(env, [("dataset", sales, with_tables(env, SPARE), {})])
    deployment = request(env)
    deploy.advance(env.factory, get_settings(), deployment, chain=False)
    with env.factory() as session:
        assert session.get(CodeDeployment, deployment).phase == "build"
    move_rule(env, rule, internal_asset_id(sales, "perm"))
    done = run(env, deployment)
    assert done.status == "failed" and "基金权限585" in done.error, done.error
    assert perm_alive(env)


def test_规则用的列构建了但没声明_原样部署成功_从SQL去掉仍被拒(env: Env) -> None:  # noqa: F811
    sales, _ = codes(env)
    partial = PERM | {"grain": [], "columns": PERM["columns"][1:]}
    setup(env, partial)
    ship(env, [("dataset", sales, with_tables(env, partial), {})])
    done = run(env, request(env))
    assert done.status == "succeeded", done.error
    dropped = partial | {"source": {"kind": "sql", "sql": "select 'C1' as company"}}
    ship(env, [("dataset", sales, with_tables(env, dropped), {})])
    done = run(env, request(env))
    assert done.status == "failed" and "基金权限585" in done.error, done.error


def test_规则在用的表改成引用_不再生成数据_也拦(env: Env) -> None:  # noqa: F811
    sales, _ = codes(env)
    setup(env)
    referenced = PERM | {"storage_mode": "query_ref", "grain": []}
    ship(env, [("dataset", sales, with_tables(env, referenced, SPARE), {})])
    done = run(env, request(env))
    assert done.status == "failed" and "基金权限585" in done.error, done.error
