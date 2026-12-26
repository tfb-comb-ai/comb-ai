from __future__ import annotations

from typing import Any

import pytest
from sqlalchemy import select

from db.code_models import CodeEnvironment
from db.models import DatasetCollection, DataVersion, SemanticModel, TableAsset, Workflow
from db.recycle_models import RecycleEntry
from db.report_models import LibraryEntry
from modules.codebase import instances
from modules.codebase.codecs import report_id
from modules.data_platform.materialize import internal_asset_id
from tests.test_code_deploy import (  # noqa: F401  pytest
    DATASET,
    chart,
    codes,
    dataset,
    default_env,
    env,
    model,
    request,
    run,
    ship,
)
from tests.test_code_repository import Env

pytestmark = pytest.mark.integration


def _aux(env: Env) -> tuple[str, dict]:  # noqa: F811

    code = f"aux_{env.sid.replace('-', '')[:8]}"
    return code, DATASET | {"id": code, "tables": DATASET["tables"]}


def _production(env: Env) -> dict[str, list[dict[str, Any]]]:  # noqa: F811

    out: dict[str, list[dict[str, Any]]] = {}
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        for orm in (DatasetCollection, SemanticModel, TableAsset, Workflow, LibraryEntry):
            table = orm.__table__
            rows = session.execute(
                select(table)
                .where(table.c.space_id == env.sid, table.c.environment_id.is_(None))
                .order_by(table.c.id)
            )
            out[table.name] = [dict(row._mapping) for row in rows]
        collections = [row["id"] for row in out["dataset_collection"]]
        versions = DataVersion.__table__
        assets = TableAsset.__table__
        out["data_version"] = [
            dict(row._mapping)
            for row in session.execute(
                select(versions)
                .join(assets, assets.c.id == versions.c.source_id)
                .where(assets.c.owner_dataset_id.in_(collections))
                .order_by(versions.c.id)
            )
        ]
    return out


def _deploy_to(env: Env, name: str) -> None:  # noqa: F811
    deployment = env.ok("POST", f"/environments/{name}/deployments", admin=True, json={})
    done = run(env, deployment["id"])
    assert done.status == "succeeded", done.error


def test_test_environment_leaves_production_untouched(env: Env) -> None:  # noqa: F811
    sales, finance = codes(env)
    aux, aux_definition = _aux(env)
    ship(
        env,
        [
            ("dataset", sales, dataset(env), {}),
            ("dataset", aux, aux_definition, {}),
            ("model", finance, model(env), {}),
            ("chart", "monthly", chart(env), {"name": "月度成交"}),
        ],
    )
    assert run(env, request(env)).status == "succeeded"
    created = env.ok("POST", "/environments", json={"name": "test"})
    assert created["inherit"] is True and created["auto_deploy"] is False

    assert created["row_policies"][finance]["unrestricted"] is True
    assert [e["name"] for e in env.ok("GET", "/environments")] == ["production", "test"]
    before = _production(env)

    ship(env, [("dataset", sales, dataset(env, "select 2 as id, 'b' as name"), {})])
    _deploy_to(env, "test")
    assert _production(env) == before

    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        test = session.scalar(
            select(CodeEnvironment).where(
                CodeEnvironment.repo_id.is_not(None), CodeEnvironment.id == created["id"]
            )
        )
        mine = {code: instances.instance_id(env.tenant, "test", code) for code in (sales, finance)}
        collection = session.get(DatasetCollection, mine[sales])
        assert collection is not None and collection.environment_id == test.id
        assert collection.published_revision is not None
        assert (
            session.get(DatasetCollection, instances.instance_id(env.tenant, "test", aux)) is None
        )
        own_model = session.get(SemanticModel, mine[finance])
        assert own_model is not None and own_model.environment_id == test.id
        assert own_model.draft["bindings"]["orders"]["collection_id"] == mine[sales]
        internal = session.get(TableAsset, internal_asset_id(mine[sales], "orders"))
        assert internal is not None and internal.environment_id == test.id
        report = session.get(LibraryEntry, report_id(env.sid, "chart", "monthly", "test"))
        assert report is not None and report.environment_id == test.id
        assert report.document["binding"]["model"]["id"] == mine[finance]
        assert report.document["config"]["tableName"] == f"{mine[finance]}__revenue"
        deployment = test.deployment_id
    detail = env.ok("GET", f"/deployments/{deployment}", "reader")
    assert detail["status"] == "succeeded"


def test_an_inherited_dataset_after_a_changed_one_still_deploys(env: Env) -> None:  # noqa: F811

    sales, _finance = codes(env)
    aux, aux_definition = _aux(env)
    ship(env, [("dataset", sales, dataset(env), {}), ("dataset", aux, aux_definition, {})])
    assert run(env, request(env)).status == "succeeded"
    env.ok("POST", "/environments", json={"name": "test"})
    changed = aux_definition | {
        "tables": [
            DATASET["tables"][0] | {"source": {"kind": "sql", "sql": "select 5 as id, 'e' as name"}}
        ]
    }
    ship(env, [("dataset", aux, changed, {})])
    _deploy_to(env, "test")


def test_model_bound_to_changed_dataset_is_not_inherited(env: Env) -> None:  # noqa: F811

    sales, finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {}), ("model", finance, model(env), {})])
    assert run(env, request(env)).status == "succeeded"
    env.ok("POST", "/environments", json={"name": "test"})
    _deploy_to(env, "test")
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        for model_class in (DatasetCollection, SemanticModel):
            table = model_class.__table__
            assert (
                session.execute(
                    select(table.c.id).where(
                        table.c.space_id == env.sid, table.c.environment_id.is_not(None)
                    )
                ).all()
                == []
            ), model_class.__name__

    ship(env, [("dataset", sales, dataset(env, "select 3 as id, 'c' as name"), {})])
    _deploy_to(env, "test")
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        own = session.get(SemanticModel, instances.instance_id(env.tenant, "test", finance))
        assert own is not None
        assert own.draft["bindings"]["orders"]["collection_id"] == instances.instance_id(
            env.tenant, "test", sales
        )


def test_production_takedown_ignores_other_environments(env: Env) -> None:  # noqa: F811
    sales, finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {}), ("model", finance, model(env), {})])
    assert run(env, request(env)).status == "succeeded"
    env.ok("POST", "/environments", json={"name": "test"})
    ship(env, [("dataset", sales, dataset(env, "select 4 as id, 'd' as name"), {})])
    _deploy_to(env, "test")

    assert run(env, request(env)).status == "succeeded"
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        mine = instances.instance_id(env.tenant, "test", sales)
        assert session.get(DatasetCollection, mine).deleted_at is None
        assert (
            session.scalar(select(RecycleEntry.id).where(RecycleEntry.resource_id == mine)) is None
        )


def test_deleting_environment_drops_its_rows(env: Env) -> None:  # noqa: F811
    sales, finance = codes(env)
    ship(
        env,
        [
            ("dataset", sales, dataset(env), {}),
            ("model", finance, model(env), {}),
            ("chart", "monthly", chart(env), {"name": "月度成交"}),
        ],
    )
    assert run(env, request(env)).status == "succeeded"
    env.ok("POST", "/environments", json={"name": "test", "inherit": False})
    _deploy_to(env, "test")
    before = _production(env)
    assert env.call("DELETE", "/environments/production").status_code == 400
    assert env.call("DELETE", "/environments/test", "maint").status_code == 403
    env.ok("DELETE", "/environments/test")
    assert [e["name"] for e in env.ok("GET", "/environments")] == ["production"]
    assert _production(env) == before
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        for model_class in (DatasetCollection, SemanticModel, TableAsset, LibraryEntry):
            table = model_class.__table__
            left = session.execute(
                select(table.c.id).where(
                    table.c.environment_id.is_not(None),
                    table.c.space_id == env.sid
                    if "space_id" in table.c
                    else table.c.id.is_not(None),
                )
            ).all()
            assert left == [], model_class.__name__
        mine = instances.instance_id(env.tenant, "test", sales)
        assert (
            session.scalar(select(RecycleEntry.id).where(RecycleEntry.resource_id == mine)) is None
        )
        assert session.get(TableAsset, internal_asset_id(mine, "orders")) is None

    assert env.call("POST", "/environments", json={"name": "production"}).status_code == 400
    assert env.call("POST", "/environments", json={"name": "preview-x"}).status_code == 400
    env.ok("POST", "/environments", json={"name": "test"})
    assert env.call("POST", "/environments", json={"name": "test"}).status_code == 409
