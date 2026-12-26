from __future__ import annotations

import pytest
from sqlalchemy import select

from db.code_models import CodeDeployment, CodeEnvironment
from db.models import CollectionJob, CollectionSnapshot, DatasetCollection, TableAsset
from modules.codebase import deploy, instances
from modules.cube_gateway import registry
from modules.data_platform.materialize import internal_asset_id
from tests.test_code_deploy import (  # noqa: F401  pytest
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


def _save(env: Env, change: str, kind: str, code: str, definition: dict) -> None:  # noqa: F811
    current = env.call("GET", f"/changes/{change}/resources/{kind}/{code}", "owner")
    env.ok(
        "PUT",
        f"/changes/{change}/resources/{kind}/{code}",
        "owner",
        json={
            "definition": definition,
            "base": current.json()["files"] if current.status_code == 200 else {},
        },
    )


def _preview(env: Env, change: str) -> CodeEnvironment:  # noqa: F811
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        return session.scalar(select(CodeEnvironment).where(CodeEnvironment.change_id == change))


def _built_version(env: Env, deployment_id: str, collection: str) -> str:  # noqa: F811
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        row = session.get(CodeDeployment, deployment_id)
        job = session.get(CollectionJob, row.state["datasets"][collection]["job"])
        snapshot = session.get(CollectionSnapshot, job.snapshot_id)
        return str(snapshot.tables["orders"]["version_id"])


def _model_version(env: Env, change: str, finance: str) -> str:  # noqa: F811
    compiled = env.ok("POST", f"/changes/{change}/preview/models/{finance}", "owner")
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        artifact = registry.fetch(session, compiled["artifact_id"])
    return str(artifact.definition["snapshots"]["orders"]["version"])


def test_preview_build_feeds_the_change_preview_and_never_goes_live(env: Env) -> None:  # noqa: F811
    sales, finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {}), ("model", finance, model(env), {})])
    assert run(env, request(env)).status == "succeeded"
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        before = session.get(DatasetCollection, sales)
        live, drafts = before.published_revision, before.draft_revision

    change = env.change("owner")
    _save(env, change, "dataset", sales, dataset(env, "select 1 as id, 'b' as name"))
    path = f"/changes/{change}/preview/datasets/{sales}/build"

    assert env.call("POST", path, "writer").status_code == 403
    deployment = env.ok("POST", path, "owner", admin=True)["deployment_id"]

    assert env.ok("POST", path, "owner", admin=True)["deployment_id"] == deployment
    assert run(env, deployment).status == "succeeded"

    preview = _preview(env, change)
    mine = instances.instance_id(env.tenant, preview.name, sales)
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        record = session.get(DatasetCollection, sales)

        assert (record.published_revision, record.draft_revision) == (live, drafts)
        own = session.get(DatasetCollection, mine)
        assert own is not None and own.environment_id == preview.id

    ids = {
        r["draft"]["id"]
        for r in env.client.get("/api/v1/dataset-collections", headers=env.auth()).json()
    }
    assert sales in ids and mine not in ids
    listed = env.ok("GET", f"/changes/{change}/preview/builds", "reader")
    assert (
        listed[0]["dataset"] == sales and listed[0]["usable"] and listed[0]["status"] == "success"
    )

    assert _model_version(env, change, finance) == _built_version(env, deployment, mine)

    env.ok("POST", f"/changes/{change}/close", "owner")
    deploy._drop_previews(env.factory)
    assert _preview(env, change) is None
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        assert session.get(DatasetCollection, mine) is None
        assert session.get(TableAsset, internal_asset_id(mine, "orders")) is None
        assert session.get(DatasetCollection, sales).published_revision == live
    assert env.ok("GET", f"/changes/{change}/preview/builds", "reader") == []


def test_new_datasets_can_be_preview_built(env: Env) -> None:  # noqa: F811

    sales, finance = codes(env)
    change = env.change("owner")
    _save(env, change, "dataset", sales, dataset(env))
    _save(env, change, "model", finance, model(env))

    response = env.call("POST", f"/changes/{change}/preview/models/{finance}", "owner")
    assert response.status_code == 400 and "预览构建" in response.text
    deployment = env.ok(
        "POST", f"/changes/{change}/preview/datasets/{sales}/build", "owner", admin=True
    )["deployment_id"]
    assert run(env, deployment).status == "succeeded"
    mine = instances.instance_id(env.tenant, _preview(env, change).name, sales)
    assert _model_version(env, change, finance) == _built_version(env, deployment, mine)
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        assert session.get(DatasetCollection, sales) is None

    ids = {
        r["draft"]["id"]
        for r in env.client.get("/api/v1/dataset-collections", headers=env.auth()).json()
    }
    assert mine not in ids and sales not in ids


def test_stash_preview_build_goes_to_my_own_hidden_environment(env: Env) -> None:  # noqa: F811

    from datetime import datetime, timedelta, timezone

    sales, _finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {})])
    assert run(env, request(env)).status == "succeeded"
    env.ok(
        "PUT",
        f"/stash/dataset/{sales}",
        json={"definition": dataset(env, "select 9 as id, 'q' as name")},
    )
    path = f"/changes/stash/preview/datasets/{sales}/build"
    assert env.call("POST", path, "writer").status_code == 403
    deployment = env.ok("POST", path)["deployment_id"]
    assert run(env, deployment).status == "succeeded"
    listed = env.ok("GET", "/changes/stash/preview/builds")
    assert listed[0]["dataset"] == sales and listed[0]["usable"], listed
    assert env.ok("GET", "/changes/stash/preview/builds", "maint") == [], "别人的暂存预览看不到"
    assert env.ok("GET", "/draft") is None, "预览构建暂存不建草稿"
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        mine = session.get(CodeDeployment, deployment).environment_id
        assert session.get(CodeEnvironment, mine).change_id is not None
        assert session.get(DatasetCollection, sales).published_revision is not None

    deploy._drop_previews(env.factory)
    assert env.ok("GET", "/changes/stash/preview/builds")
    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        old = datetime.now(timezone.utc) - timedelta(days=deploy.STASH_PREVIEW_DAYS + 1)
        session.get(CodeEnvironment, mine).created_at = old
        session.get(CodeDeployment, deployment).created_at = old
    deploy._drop_previews(env.factory)
    assert env.ok("GET", "/changes/stash/preview/builds") == []


def test_a_stash_preview_is_reclaimed_once_the_stash_is_gone(env: Env) -> None:  # noqa: F811

    sales, _finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {})])
    assert run(env, request(env)).status == "succeeded"
    env.ok(
        "PUT",
        f"/stash/dataset/{sales}",
        json={"definition": dataset(env, "select 5 as id, 'x' as name")},
    )
    deployment = env.ok("POST", f"/changes/stash/preview/datasets/{sales}/build")["deployment_id"]
    assert run(env, deployment).status == "succeeded"
    deploy._drop_previews(env.factory)
    assert env.ok("GET", "/changes/stash/preview/builds"), "暂存还在：不回收"
    assert env.call("DELETE", f"/stash/dataset/{sales}").status_code == 204
    deploy._drop_previews(env.factory)
    assert env.ok("GET", "/changes/stash/preview/builds") == []
