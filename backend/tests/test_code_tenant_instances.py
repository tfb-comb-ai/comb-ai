from __future__ import annotations

import uuid

import pytest
from sqlalchemy import create_engine

from core.settings import get_settings
from db.models import DatasetCollection, SemanticModel, TableAsset
from db.report_models import LibraryEntry
from modules.codebase import instances
from modules.codebase.codecs import report_id
from modules.cube_gateway import registry
from modules.data_platform import snapshot_readers
from modules.data_platform.materialize import internal_asset_id
from tests.test_code_deploy import (  # noqa: F401  pytest
    CHART,
    DATASET,
    MODEL,
    default_env,
    env,
    run,
    ship,
)
from tests.test_code_repository import Env, purge_projections
from tests.test_code_repository import env as repo_env  # noqa: F401

pytestmark = pytest.mark.integration


@pytest.fixture
def other(repo_env: Env) -> Env:  # noqa: F811
    repo_env.ok(
        "PUT",
        "/settings",
        json={
            "required_approvals": 0,
            "require_code_owner_review": False,
            "allow_self_approval": False,
        },
    )
    yield repo_env
    engine = create_engine(get_settings().database_url)
    with engine.begin() as conn:
        purge_projections(conn, repo_env.sid)
    engine.dispose()


def _definitions(sales: str, finance: str) -> list[tuple[str, str, dict, dict]]:
    table = DATASET["tables"][0]
    model = MODEL | {
        "id": finance,
        "bindings": {
            "orders": {"collection_id": sales, "definition_revision": 1, "table_id": "orders"}
        },
    }
    chart = CHART | {
        "binding": CHART["binding"] | {"model": CHART["binding"]["model"] | {"id": finance}},
        "config": CHART["config"]
        | {
            "tableName": f"{finance}__revenue",
            "metricQuery": CHART["config"]["metricQuery"] | {"exploreName": f"{finance}__revenue"},
        },
    }
    return [
        ("dataset", sales, DATASET | {"id": sales, "tables": [table]}, {}),
        ("model", finance, model, {}),
        ("chart", "monthly", chart, {"name": "月度成交"}),
    ]


def _deploy(target: Env, sales: str, finance: str) -> None:
    production = target.ok("GET", "/environments")[0]
    target.ok(
        "PUT",
        "/environments/production",
        json={
            "auto_deploy": False,
            "row_policies": {finance: {"unrestricted": True}},
            "expected_revision": production["revision"],
        },
    )
    ship(target, _definitions(sales, finance))
    deployment = target.ok("POST", "/environments/production/deployments", admin=True, json={})
    done = run(target, deployment["id"])
    assert done.status == "succeeded", done.error


def test_two_tenants_deploy_the_same_codes(env: Env, other: Env) -> None:  # noqa: F811
    tag = uuid.uuid4().hex[:8]
    sales, finance = f"sales_t{tag}", f"finance_t{tag}"
    _deploy(env, sales, finance)
    _deploy(other, sales, finance)

    mine = {"dataset": sales, "model": finance}
    theirs = {k: instances.instance_id(other.tenant, "production", v) for k, v in mine.items()}
    assert theirs["dataset"] != sales
    for target, ids in ((env, mine), (other, theirs)):
        with target.factory() as session:
            session.info["tenant_id"] = target.tenant
            collection = session.get(DatasetCollection, ids["dataset"])
            assert collection is not None and collection.space_id == target.sid
            assert collection.published_revision is not None
            model = session.get(SemanticModel, ids["model"])
            assert model is not None and model.published_release_id

            assert model.draft["bindings"]["orders"]["collection_id"] == ids["dataset"]
            internal = session.get(TableAsset, internal_asset_id(ids["dataset"], "orders"))
            assert internal is not None and internal.tenant_id == target.tenant

            report = session.get(LibraryEntry, report_id(target.sid, "chart", "monthly"))
            assert report.document["binding"]["model"]["id"] == ids["model"]
            assert report.document["config"]["tableName"] == f"{ids['model']}__revenue"

            artifact = registry.fetch(session, model.published_artifact_id)
            sources = {cube.get("data_source") for cube in artifact.model["cubes"]}
            expected = (
                None if target.tenant == "default" else snapshot_readers.data_source(target.tenant)
            )
            assert sources == {expected}
