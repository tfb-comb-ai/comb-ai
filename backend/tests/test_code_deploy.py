from __future__ import annotations

import copy
import hashlib
import json
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import select, text

from contracts.errors import ConflictError, InvalidQueryError
from core.settings import get_settings
from db.code_models import CodeDeployment, CodeEnvironment
from db.models import (
    CollectionJob,
    CollectionSnapshot,
    CubeSnapshotPublication,
    DatasetCollection,
    DataVersion,
    SemanticModel,
    SemanticModelRelease,
    TableAsset,
    Workflow,
)
from db.recycle_models import RecycleEntry
from db.report_models import LibraryEntry
from db.task_models import TaskRun
from modules.codebase import deploy, service
from modules.codebase.codecs import report_id
from modules.data_platform import collection_builds, collections, version_references
from modules.governance.collection_execution import bind_runtime
from modules.scripting import sandbox
from modules.semantic_models import service as models
from tests.test_code_repository import (
    Env,
    default_env,  # noqa: F401  pytest
)

pytestmark = pytest.mark.integration


def codes(env: Env) -> tuple[str, str]:

    suffix = env.sid.replace("-", "")[:8]
    return f"sales_{suffix}", f"finance_{suffix}"


def dataset(env: Env, sql: str = "select 1 as id, 'a' as name") -> dict:
    sales, _ = codes(env)
    table = DATASET["tables"][0] | {"source": {"kind": "sql", "sql": sql}}
    return DATASET | {"id": sales, "tables": [table]}


def model(env: Env, table: str = "orders") -> dict:
    sales, finance = codes(env)
    return MODEL | {
        "id": finance,
        "bindings": {
            "orders": {"collection_id": sales, "definition_revision": 1, "table_id": table}
        },
    }


def chart(env: Env) -> dict:
    _, finance = codes(env)
    binding = CHART["binding"] | {"model": CHART["binding"]["model"] | {"id": finance}}
    config = CHART["config"] | {
        "tableName": f"{finance}__revenue",
        "metricQuery": CHART["config"]["metricQuery"] | {"exploreName": f"{finance}__revenue"},
    }
    return CHART | {"binding": binding, "config": config}


DATASET = {
    "id": "sales",
    "name": "销售",
    "tables": [
        {
            "id": "orders",
            "name": "订单",
            "source": {"kind": "sql", "sql": "select 1 as id, 'a' as name"},
            "grain": ["id"],
            "storage_mode": "materialized",
            "columns": [
                {"column": "id", "type": "integer", "nullable": False},
                {"column": "name", "type": "string"},
            ],
        }
    ],
}
MODEL = {
    "id": "finance",
    "name": "财务",
    "native": {
        "cubes": [
            {
                "name": "orders",
                "dimensions": [
                    {"name": "id", "sql": '"id"', "type": "number", "primary_key": True},
                    {"name": "name", "sql": '"name"', "type": "string"},
                ],
                "measures": [{"name": "n", "type": "count"}],
            }
        ],
        "views": [
            {"name": "revenue", "cubes": [{"join_path": "orders", "includes": ["n", "name"]}]}
        ],
    },
    "bindings": {
        "orders": {"collection_id": "sales", "definition_revision": 1, "table_id": "orders"}
    },
}
CHART = {
    "kind": "chart",
    "binding": {
        "kind": "cube",
        "model": {
            "id": "finance",
            "name": "财务",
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
        "metricQuery": {
            "exploreName": "finance__revenue",
            "limit": 500,
            "dimensions": [],
            "metrics": [],
        },
        "chartConfig": {"type": "table"},
    },
}


class FakeCube:
    fail = False

    def __init__(self, *_args, **_kwargs) -> None:
        pass

    def __enter__(self) -> FakeCube:
        return self

    def __exit__(self, *_args) -> bool:
        return False

    def meta(self, _context, detail: bool = False) -> dict:

        if not _context.get("tenant"):
            raise InvalidQueryError("Missing trusted tenant context")
        if FakeCube.fail:
            raise InvalidQueryError("Cube 编译失败（模拟）")
        return {
            "cubes": [
                {
                    "name": "revenue",
                    "title": "收入",
                    "measures": [{"name": "revenue.n", "type": "number", "aggType": "count"}],
                    "dimensions": [{"name": "revenue.name", "type": "string"}],
                }
            ]
        }


@pytest.fixture
def env(default_env: Env, monkeypatch) -> Env:  # noqa: F811
    FakeCube.fail = False
    monkeypatch.setattr(models, "CubeClient", FakeCube)
    monkeypatch.setattr(
        models.cluster, "query_urls", lambda _session, _fallback: ["http://cube.invalid"]
    )
    default_env.ok(
        "PUT",
        "/settings",
        json={
            "required_approvals": 0,
            "require_code_owner_review": False,
            "allow_self_approval": False,
        },
    )
    production = default_env.ok("GET", "/environments")[0]
    default_env.ok(
        "PUT",
        "/environments/production",
        json={
            "auto_deploy": False,
            "row_policies": {codes(default_env)[1]: {"unrestricted": True}},
            "expected_revision": production["revision"],
        },
    )
    return default_env


def ship(env: Env, resources: list[tuple[str, str, dict, dict]]) -> str:
    change = env.change("owner")
    for kind, code, definition, extra in resources:
        current = env.call("GET", f"/changes/{change}/resources/{kind}/{code}", "owner")
        base = current.json()["files"] if current.status_code == 200 else {}
        response = env.call(
            "PUT",
            f"/changes/{change}/resources/{kind}/{code}",
            "owner",
            json={"definition": definition, "base": base, **extra},
        )
        assert response.status_code == 200, response.text
    env.ok("POST", f"/changes/{change}/commit", "owner", json={})
    return env.ok("POST", f"/changes/{change}/merge", "owner")["merge_commit"]


def run(env: Env, deployment_id: str, *, publish_replicas: bool = True) -> CodeDeployment:

    settings = get_settings()
    for _ in range(20):
        if deploy.advance(env.factory, settings, deployment_id):
            break
        with env.factory.begin() as session:
            row = session.get(CodeDeployment, deployment_id)
            jobs = [item["job"] for item in row.state.get("datasets", {}).values() if item["job"]]
            queued = [j for j in jobs if session.get(CollectionJob, j).status == "queued"]
            for job_id in queued:
                session.get(CollectionJob, job_id).status = "running"
        for job_id in queued:
            collection_builds.run_build(
                job_id,
                env.factory,
                data_root=settings.data_root,
                reachable_space_ids={env.sid},
                bind_execution=bind_runtime,
            )
        if publish_replicas and row.phase == "replicas":
            _publish_replicas(env, jobs)
    with env.factory() as session:
        return session.get(CodeDeployment, deployment_id)


def _publish_replicas(env: Env, jobs: list[str]) -> None:
    with env.factory.begin() as session:
        for job_id in jobs:
            snapshot = session.get(
                CollectionSnapshot, session.get(CollectionJob, job_id).snapshot_id
            )
            for table in snapshot.tables.values():
                key = (table["asset_id"], table["version_id"])
                if session.get(CubeSnapshotPublication, key) is None:
                    session.add(
                        CubeSnapshotPublication(
                            source_id=key[0],
                            version_id=key[1],
                            tables={
                                key[0]: {
                                    "schema": "snap",
                                    "table": key[0],
                                    "columns": ["id", "name"],
                                    "snapshot_id": hashlib.sha256(
                                        "|".join(key).encode()
                                    ).hexdigest(),
                                }
                            },
                        )
                    )


def request(env: Env, **body) -> str:

    return env.ok("POST", "/environments/production/deployments", admin=True, json=body)["id"]


def test_a_deployment_goes_live_only_after_build_and_publish_and_all_at_once(env: Env) -> None:
    sales, finance = codes(env)
    head = ship(
        env,
        [
            ("dataset", sales, dataset(env), {}),
            ("model", finance, model(env), {}),
            ("chart", "monthly", chart(env), {"name": "月度成交"}),
        ],
    )
    deployment_id = request(env)
    settings = get_settings()

    for _ in range(3):
        deploy.advance(env.factory, settings, deployment_id)
    with env.factory.begin() as session:
        progress = session.get(CodeDeployment, deployment_id)
        assert progress.status == "running", progress.error
        job_id = progress.state["datasets"][sales]["job"]
        session.get(CollectionJob, job_id).status = "running"
    collection_builds.run_build(
        job_id,
        env.factory,
        data_root=settings.data_root,
        reachable_space_ids={env.sid},
        bind_execution=bind_runtime,
    )
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        job = session.get(CollectionJob, job_id)
        assert job.status == "success", job.error
        snapshot = session.get(CollectionSnapshot, job.snapshot_id)
        assert snapshot.status == "staged"
        assert session.get(DatasetCollection, sales).published_revision is None
        version = next(iter(snapshot.tables.values()))
        assert not session.scalar(
            select(DataVersion.is_current).where(DataVersion.version_id == version["version_id"])
        )
        assert session.get(SemanticModel, finance) is None
    done = run(env, deployment_id)
    assert done.status == "succeeded", done.error
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        assert session.get(CollectionSnapshot, snapshot.id).status == "ready"
        assert session.get(DatasetCollection, sales).published_revision is not None
        assert session.scalar(
            select(DataVersion.is_current).where(DataVersion.version_id == version["version_id"])
        )
        release = session.get(SemanticModel, finance).published_release_id
        assert release
        report = session.get(LibraryEntry, report_id(env.sid, "chart", "monthly"))
        assert report.name == "月度成交" and report.published_version == report.latest_version
        assert report.document["binding"]["model"]["release_id"] == release
    production = env.ok("GET", "/environments")[0]
    assert production["deployed_commit"] == head and production["active"] is None
    detail = env.ok("GET", f"/deployments/{deployment_id}", "reader")
    assert detail["status"] == "succeeded" and any("已上线" in i["message"] for i in detail["log"])

    timings = detail["timings"]
    phases = ["compile", "build", "wait_builds", "replicas", "models", "switch"]
    assert set(phases) <= set(timings) and "queued" in timings
    assert all(timings[p]["work"] >= 0 and timings[p]["wall"] is not None for p in phases)
    assert timings["wait_builds"]["wall"] >= timings["wait_builds"]["work"]
    assert set(detail["model_compile"]) == {finance}

    again = run(env, request(env))
    assert again.status == "succeeded", again.error
    assert again.state["datasets"][sales]["job"] is None


def test_数据集加了列_上线后模型编辑页的候选里有它_模型加上它再上线就有这个字段(env: Env) -> None:

    sales, finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {}), ("model", finance, model(env), {})])
    assert run(env, request(env)).status == "succeeded"

    wider = dataset(env, "select 1 as id, 'a' as name, '东' as region")
    wider["tables"][0]["columns"] = [
        *wider["tables"][0]["columns"],
        {"column": "region", "type": "string"},
    ]
    ship(env, [("dataset", sales, wider, {})])
    done = run(env, request(env))
    assert done.status == "succeeded", done.error
    rows = env.client.get(
        "/api/v1/dataset-collections/binding-candidates",
        params={"space_id": env.sid},
        headers=env.auth("owner"),
    ).json()
    same = [c for c in rows if c["collection_id"] == sales and c["table_id"] == "orders"]
    latest = next(c for c in same if c["available"])
    assert latest["definition_revision"] == max(c["definition_revision"] for c in same)
    assert "region" in [c["column"] for c in latest["columns"]], "新列要出现在模型编辑页的候选里"

    added = copy.deepcopy(model(env))
    cube = added["native"]["cubes"][0]
    cube["dimensions"] = [
        *cube["dimensions"],
        {"name": "region", "sql": '"region"', "type": "string"},
    ]
    added["native"]["views"][0]["cubes"][0]["includes"] = ["n", "name", "region"]
    ship(env, [("model", finance, added, {})])
    done = run(env, request(env))
    assert done.status == "succeeded", done.error
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        artifact = models.registry.fetch(
            session, session.get(SemanticModel, finance).published_artifact_id
        )
        dimensions = artifact.definition["native"]["cubes"][0]["dimensions"]
        assert "region" in [d["name"] for d in dimensions]


def test_a_lineage_only_change_rebuilds_nothing_and_republishes_nothing(env: Env) -> None:

    sales, finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {}), ("model", finance, model(env), {})])
    first = run(env, request(env))
    assert first.status == "succeeded", first.error
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        release = session.get(SemanticModel, finance).published_release_id

    tagged_dataset = dataset(env)
    tagged_dataset["tables"] = [
        tagged_dataset["tables"][0] | {"lineage": {"columns": {"name": "orders.legacy_name"}}}
    ]
    tagged_model = model(env) | {"lineage": {"orders": "legacy_orders", "orders.n": "legacy.n"}}
    ship(env, [("dataset", sales, tagged_dataset, {}), ("model", finance, tagged_model, {})])

    stored = env.ok("GET", f"/resources/model/{finance}")["definition"]
    assert stored["lineage"] == {"orders": "legacy_orders", "orders.n": "legacy.n"}

    again = run(env, request(env))
    assert again.status == "succeeded", again.error
    assert again.state["datasets"][sales]["job"] is None
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        assert session.get(SemanticModel, finance).published_release_id == release


def test_problems_list_finds_a_chart_pointing_at_a_field_the_model_does_not_have(
    env: Env, monkeypatch
) -> None:

    from modules.codebase import resources

    sales, finance = codes(env)

    def with_metrics(metrics: list[str]) -> dict:
        document = chart(env)
        query = document["config"]["metricQuery"] | {"metrics": metrics}
        return document | {"config": document["config"] | {"metricQuery": query}}

    ship(
        env,
        [
            ("dataset", sales, dataset(env), {}),
            ("model", finance, model(env), {}),
            ("chart", "monthly", with_metrics(["revenue_n"]), {"name": "月度成交"}),
        ],
    )
    assert run(env, request(env)).status == "succeeded"
    first = env.ok("GET", "/problems", "reader")
    assert first["problems"] == []
    production = env.ok("GET", "/environments")[0]
    assert (first["checked_commit"], first["environment"]) == (
        production["deployed_commit"],
        "production",
    )

    ship(env, [("chart", "monthly", with_metrics(["revenue_gone"]), {"name": "月度成交"})])
    assert env.ok("GET", "/problems", "reader")["problems"] == []

    real = resources._published_model

    def without_n(session, space_id, code):
        found = real(session, space_id, code)
        if found is None:
            return None
        found = found.model_copy(deep=True)
        for view in found.members:
            view.measures = [m for m in view.measures if m.name != "n"]
        return found

    monkeypatch.setattr(resources, "_published_model", without_n)
    found = env.ok("GET", "/problems", "reader")["problems"]
    assert [(p["kind"], p["code"], p["error_type"], p["field"]) for p in found] == [
        ("chart", "monthly", "metric", "revenue_n")
    ]
    assert found[0]["name"] == "月度成交" and found[0]["location"] == "指标"
    assert (found[0]["file"], found[0]["pointer"]) == (
        "chart.yaml",
        "/config/metricQuery/metrics/0",
    )


def test_published_model_lineage_source_for_the_explore_page(env: Env) -> None:

    sales, finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {}), ("model", finance, model(env), {})])
    assert run(env, request(env)).status == "succeeded"
    path = f"/api/v1/semantic-models/{finance}/lineage"
    lineage = env.client.get(path, headers=env.auth(admin=True))
    assert lineage.status_code == 200, lineage.text
    body = lineage.json()
    assert [c["name"] for c in body["native"]["cubes"]] == ["orders"]
    assert body["bindings"]["orders"]["collection_id"] == sales
    assert body["sources"]["orders"].startswith("销售")


def test_model_documents_show_the_live_dataset_revision(env: Env) -> None:

    sales, finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {}), ("model", finance, model(env), {})])
    before = env.ok("GET", f"/changes/{env.change('owner')}/resources/model/{finance}", "reader")
    assert before["definition"]["bindings"]["orders"]["definition_revision"] == 1
    assert run(env, request(env)).status == "succeeded"
    ship(env, [("dataset", sales, dataset(env, "select 2 as id, 'b' as name"), {})])
    assert run(env, request(env)).status == "succeeded"
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        live = session.get(DatasetCollection, sales).published_revision
    assert live == 2
    doc = env.ok("GET", f"/resources/model/{finance}", "reader")
    assert doc["definition"]["bindings"]["orders"]["definition_revision"] == 2


def test_a_model_compile_failure_lists_each_broken_member(env: Env) -> None:

    sales, finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {}), ("model", finance, model(env), {})])
    assert run(env, request(env)).status == "succeeded"
    ship(env, [("dataset", sales, dataset(env, "select 1 as id"), {})])
    failed = run(env, request(env))
    assert failed.status == "failed"
    assert "编译失败" in failed.error and len(failed.error) < 200, failed.error
    detail = env.ok("GET", f"/deployments/{failed.id}", "reader")
    hit = [i for i in detail["issues"] if i["path"] == ["cubes", "orders", "dimensions", "name"]]
    assert len(hit) == 1, detail["issues"]
    assert hit[0]["resource_kind"] == "model" and hit[0]["resource_code"] == finance
    assert hit[0]["resource_name"] == "财务"
    assert hit[0]["code"] == "unknown_column" and hit[0]["views"] == ["revenue"]


def test_any_failed_step_leaves_production_on_the_old_snapshot(env: Env) -> None:
    sales, finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {}), ("model", finance, model(env), {})])
    first = run(env, request(env))
    assert first.status == "succeeded", first.error
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        live_revision = session.get(DatasetCollection, sales).published_revision
        live_release = session.get(SemanticModel, finance).published_release_id
    head = ship(env, [("dataset", sales, dataset(env, "select 2 as id, 'b' as name"), {})])
    FakeCube.fail = True
    failed = run(env, request(env))
    assert failed.status == "failed" and "编译失败" in failed.error
    job_id = failed.state["datasets"][sales]["job"]
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        assert session.get(DatasetCollection, sales).published_revision == live_revision
        assert session.get(SemanticModel, finance).published_release_id == live_release
        staged = session.get(CollectionSnapshot, session.get(CollectionJob, job_id).snapshot_id)
        assert staged.status == "failed"
        assert not session.scalar(
            select(DataVersion.is_current).where(
                DataVersion.version_id == next(iter(staged.tables.values()))["version_id"]
            )
        )
        assert session.scalar(select(CodeEnvironment.deployed_commit)) != head
    FakeCube.fail = False
    retried = run(env, request(env))
    assert retried.status == "succeeded", retried.error
    assert env.ok("GET", "/environments")[0]["deployed_commit"] == head


def drop(env: Env, resources: list[tuple[str, str]]) -> str:
    change = env.change("owner")
    for kind, code in resources:
        files = env.ok("GET", f"/changes/{change}/resources/{kind}/{code}")["files"]
        stale = env.call("DELETE", f"/changes/{change}/resources/{kind}/{code}", json={"base": {}})
        assert stale.status_code == 409
        env.ok("DELETE", f"/changes/{change}/resources/{kind}/{code}", json={"base": files})
    env.ok("POST", f"/changes/{change}/commit", json={})
    return env.ok("POST", f"/changes/{change}/merge")["merge_commit"]


def test_模型改绑到别的数据集_同一次部署删掉原来的_上一版发布不挡它下线(env: Env) -> None:

    sales, finance = codes(env)
    other = f"{sales}_moved"
    ship(
        env,
        [
            ("dataset", sales, dataset(env), {}),
            ("dataset", other, dataset(env) | {"id": other}, {}),
            ("model", finance, model(env), {}),
        ],
    )
    assert run(env, request(env)).status == "succeeded"
    moved = model(env) | {
        "bindings": {
            "orders": {"collection_id": other, "definition_revision": 1, "table_id": "orders"}
        }
    }

    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        release = session.get(SemanticModel, finance).published_release_id
        artifact = session.scalar(
            select(SemanticModelRelease.artifact_id).where(SemanticModelRelease.id == release)
        )
        snapshot = session.scalar(
            select(CollectionSnapshot).where(
                CollectionSnapshot.collection_id == sales, CollectionSnapshot.status == "ready"
            )
        ).tables["orders"]
        version_references.acquire(
            session,
            [(snapshot["asset_id"], snapshot["version_id"])],
            kind="query",
            owner_id=artifact,
            ttl_seconds=86400,
        )
    ship(env, [("model", finance, moved, {})])
    drop(env, [("dataset", sales)])
    done = run(env, request(env))
    assert done.status == "succeeded", done.error
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        assert session.get(DatasetCollection, sales) is None
        assert session.get(DatasetCollection, other) is not None

    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        with pytest.raises(ConflictError, match=finance):
            collections.delete_collection(session, other)
        session.rollback()


def test_报表历史版本的数据引用不挡数据集进回收站(env: Env) -> None:

    sales, finance = codes(env)
    other = f"{sales}_moved"
    ship(
        env,
        [
            ("dataset", sales, dataset(env), {}),
            ("dataset", other, dataset(env) | {"id": other}, {}),
            ("model", finance, model(env), {}),
        ],
    )
    assert run(env, request(env)).status == "succeeded"
    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        snapshot = session.scalar(
            select(CollectionSnapshot).where(
                CollectionSnapshot.collection_id == sales, CollectionSnapshot.status == "ready"
            )
        ).tables["orders"]
        version_references.acquire(
            session,
            [(snapshot["asset_id"], snapshot["version_id"])],
            kind="report",
            owner_id=f"report_{sales}",
        )
    moved = model(env) | {
        "bindings": {
            "orders": {"collection_id": other, "definition_revision": 1, "table_id": "orders"}
        }
    }
    ship(env, [("model", finance, moved, {})])
    drop(env, [("dataset", sales)])
    done = run(env, request(env))
    assert done.status == "succeeded", done.error
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        assert session.get(DatasetCollection, sales) is None
        entry = session.scalar(select(RecycleEntry).where(RecycleEntry.resource_id == sales))

    purged = env.client.request(
        "DELETE",
        f"/api/v1/recycle/{entry.id}",
        params={"confirmation": "确认删除"},
        headers=env.auth(admin=True),
    )
    assert purged.status_code == 409, purged.text
    with env.factory.begin() as session:
        version_references.release(session, kind="report", owner_id=f"report_{sales}")


def test_resources_deleted_from_the_repository_go_offline_on_deploy(env: Env) -> None:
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

    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        release = session.get(SemanticModel, finance).published_release_id
        artifact = session.scalar(
            select(SemanticModelRelease.artifact_id).where(SemanticModelRelease.id == release)
        )
        snapshot = session.scalar(
            select(CollectionSnapshot).where(
                CollectionSnapshot.collection_id == sales, CollectionSnapshot.status == "ready"
            )
        ).tables["orders"]
        version_references.acquire(
            session,
            [(snapshot["asset_id"], snapshot["version_id"])],
            kind="query",
            owner_id=artifact,
            ttl_seconds=86400,
        )
    drop(env, [("chart", "monthly"), ("model", finance), ("dataset", sales)])
    done = run(env, request(env))
    assert done.status == "succeeded", done.error
    assert any("已下线" in item["message"] and sales in item["message"] for item in done.log)
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        assert session.get(LibraryEntry, report_id(env.sid, "chart", "monthly")).deleted_at
        assert session.get(SemanticModel, finance) is None
        assert session.get(DatasetCollection, sales) is None
        entry = session.scalar(select(RecycleEntry).where(RecycleEntry.resource_id == sales))

    restored = env.client.post(f"/api/v1/recycle/{entry.id}/restore", headers=env.auth(admin=True))
    assert restored.status_code == 409, restored.text

    ship(env, [("dataset", sales, dataset(env), {})])
    again = run(env, request(env))
    assert again.status == "succeeded", again.error
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        assert session.get(DatasetCollection, sales).published_revision is not None
        assert session.get(RecycleEntry, entry.id) is None


def test_explore_reports_deploy_into_the_library_and_go_offline_with_the_repository(
    env: Env,
) -> None:

    from contracts.report_library import LibraryCreate
    from modules.data_platform.materialize import internal_asset_id
    from modules.governance import report_library
    from modules.governance.tokens import Principal

    sales, finance = codes(env)
    table = internal_asset_id(sales, "orders")
    pivot_table = {
        "kind": "perspective",
        "binding": {"kind": "dataset", "dataset_id": table, "version": None},
        "config": {"plugin": "Datagrid"},
    }
    pivot = {
        "kind": "perspective",
        "binding": chart(env)["binding"],
        "config": {"plugin": "Datagrid"},
    }

    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        owner = Principal(actor_type="user", actor_id="owner", role="viewer", tenant_id=env.tenant)
        legacy = report_library.create(
            session, owner, env.sid, LibraryCreate(name="老报表", kind="graphic")
        ).id
    ship(
        env,
        [
            ("dataset", sales, dataset(env), {}),
            ("model", finance, model(env), {}),
            ("perspective", "明细", pivot_table, {"name": "订单明细"}),
            ("perspective", "透视", pivot, {}),
        ],
    )
    saved = env.ok("GET", "/resources/perspective/明细")
    assert set(saved["files"]) == {"perspective.yaml", "config.json"}
    assert saved["definition"]["binding"]["dataset_id"] == table
    done = run(env, request(env))
    assert done.status == "succeeded", done.error
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        report = session.get(LibraryEntry, report_id(env.sid, "perspective", "明细"))
        assert report.name == "订单明细" and report.published_version == report.latest_version
        assert report.document["binding"]["dataset_id"] == table
        assert report.document["config"] == {"plugin": "Datagrid"}
        release = session.get(SemanticModel, finance).published_release_id
        pivot_row = session.get(LibraryEntry, report_id(env.sid, "perspective", "透视"))
        assert pivot_row.document["binding"]["model"]["release_id"] == release

    rename = env.client.patch(
        f"/api/v1/spaces/{env.sid}/files/{report.id}",
        headers=env.auth(),
        json={"expected_revision": report.revision, "name": "改名"},
    )
    assert rename.status_code == 400 and "代码仓库" in rename.text
    drop(env, [("perspective", "明细")])
    assert run(env, request(env)).status == "succeeded"
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        assert session.get(LibraryEntry, report_id(env.sid, "perspective", "明细")).deleted_at
        assert (
            session.get(LibraryEntry, report_id(env.sid, "perspective", "透视")).deleted_at is None
        )
        assert session.get(LibraryEntry, legacy).deleted_at is None


def test_graphic_reports_reject_create_and_save_but_allow_read_and_delete(env: Env) -> None:

    from db.code_models import CodeRef, CodeRepo
    from modules.data_platform.materialize import internal_asset_id
    from modules.repository import engine

    sales, _ = codes(env)
    table = internal_asset_id(sales, "orders")
    ship(env, [("dataset", sales, dataset(env), {})])
    assert run(env, request(env)).status == "succeeded"

    graphic_doc = {
        "kind": "graphic",
        "binding": {"kind": "dataset", "dataset_id": table, "version": None},
        "config": [{"name": "图 1"}],
    }

    res = env.client.post(
        f"/api/v1/spaces/{env.sid}/files",
        headers=env.auth(),
        json={"name": "新自由探索", "kind": "graphic", "document": graphic_doc},
    )
    assert res.status_code == 400 and "已下线" in res.text

    prod = env.ok("GET", "/environments")[0]
    env.ok(
        "PUT",
        "/environments/production",
        json={"auto_deploy": True, "expected_revision": prod["revision"]},
    )
    apply_res = env.call(
        "POST",
        "/apply",
        "owner",
        json={
            "idempotency_key": "test-graphic-reject",
            "items": [
                {
                    "kind": "graphic",
                    "code": "new_g",
                    "op": "save",
                    "definition": graphic_doc,
                    "name": "新自由探索",
                    "base": {},
                }
            ],
        },
    )
    assert apply_res.status_code == 400 and "已下线" in apply_res.text
    prod = env.ok("GET", "/environments")[0]
    env.ok(
        "PUT",
        "/environments/production",
        json={"auto_deploy": False, "expected_revision": prod["revision"]},
    )

    change = env.change("owner")
    put_res = env.call(
        "PUT",
        f"/changes/{change}/resources/graphic/new_g",
        "owner",
        json={"definition": graphic_doc, "base": {}, "name": "新自由探索"},
    )
    assert put_res.status_code == 400 and "已下线" in put_res.text

    put_file = env.call(
        "PUT",
        f"/changes/{change}/files",
        "owner",
        json={"path": "new_g/graphic.yaml", "content": "name: 新自由探索\n"},
    )
    assert put_file.status_code == 400 and "已下线" in put_file.text

    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        repo = session.scalar(select(CodeRepo).where(CodeRepo.space_id == env.sid))
        assert repo is not None
        store = service._store(repo)
        ref = session.scalar(
            select(CodeRef).where(CodeRef.repo_id == repo.id, CodeRef.name == service.MAIN)
        )
        assert ref is not None
        files = engine.files_at(store, ref.commit_sha)
        files["legacy_g/graphic.yaml"] = engine.put_blob(
            store, f"name: 存量探索\ndataset: {sales}\ntable: orders\n".encode()
        )
        files["legacy_g/config.json"] = engine.put_blob(store, b'[{"name": "legacy"}]\n')
        tree = engine.write_tree(store, files)
        ref.commit_sha = engine.create_commit(
            store,
            tree=tree,
            parents=[ref.commit_sha],
            author="owner <owner@local>",
            message="seed legacy graphic",
        )
    assert run(env, request(env)).status == "succeeded"

    listed = env.ok("GET", "/resources")
    assert any(r["kind"] == "graphic" and r["code"] == "legacy_g" for r in listed)
    doc = env.ok("GET", "/resources/graphic/legacy_g")
    assert doc["name"] == "存量探索" and doc["definition"]["kind"] == "graphic"
    rid = report_id(env.sid, "graphic", "legacy_g")
    files_page = env.client.get(f"/api/v1/spaces/{env.sid}/files", headers=env.auth()).json()
    assert any(item["id"] == rid and item["kind"] == "graphic" for item in files_page["items"])
    detail = env.client.get(f"/api/v1/spaces/{env.sid}/files/{rid}", headers=env.auth())
    assert detail.status_code == 200 and detail.json()["kind"] == "graphic"

    edit_change = env.change("owner")
    edit_res = env.call(
        "PUT",
        f"/changes/{edit_change}/resources/graphic/legacy_g",
        "owner",
        json={"definition": graphic_doc, "base": doc["files"], "name": "存量探索"},
    )
    assert edit_res.status_code == 400 and "已下线" in edit_res.text

    edit_file = env.call(
        "PUT",
        f"/changes/{edit_change}/files",
        "owner",
        json={
            "path": "legacy_g/config.json",
            "content": "[]\n",
            "expected_blob": doc["files"]["config.json"],
        },
    )
    assert edit_file.status_code == 400 and "已下线" in edit_file.text

    copy_res = env.client.post(
        f"/api/v1/spaces/{env.sid}/files/copy-source",
        headers=env.auth(),
        json={"source_space_id": env.sid, "source_file_id": rid},
    )
    assert copy_res.status_code == 400 and "已下线" in copy_res.text

    rename_change = env.change("owner")
    env.ok(
        "POST",
        f"/changes/{rename_change}/resources/dataset/{sales}/rename",
        "owner",
        json={"to": f"{sales}_v2"},
    )
    manifest = env.ok(
        "GET", "/file", params={"path": "legacy_g/graphic.yaml", "change": rename_change}
    )
    assert f"dataset: {sales}_v2" in manifest["content"]

    move_draft = env.call(
        "POST",
        f"/changes/{edit_change}/resources/graphic/legacy_g/move",
        "owner",
        json={"parent": "归档"},
    )
    assert move_draft.status_code == 400 and "已下线" in move_draft.text
    prod = env.ok("GET", "/environments")[0]
    env.ok(
        "PUT",
        "/environments/production",
        json={"auto_deploy": True, "expected_revision": prod["revision"]},
    )
    move_apply = env.call(
        "POST",
        "/apply",
        "owner",
        json={
            "idempotency_key": "test-graphic-move",
            "items": [
                {
                    "kind": "graphic",
                    "code": "legacy_g",
                    "op": "move",
                    "parent": "归档",
                    "base": doc["files"],
                }
            ],
        },
    )
    assert move_apply.status_code == 400 and "已下线" in move_apply.text
    prod = env.ok("GET", "/environments")[0]
    env.ok(
        "PUT",
        "/environments/production",
        json={"auto_deploy": False, "expected_revision": prod["revision"]},
    )

    drop(env, [("graphic", "legacy_g")])
    assert run(env, request(env)).status == "succeeded"
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        assert session.get(LibraryEntry, rid).deleted_at is not None


def ungated(monkeypatch) -> None:

    monkeypatch.setattr(service, "_new_errors", lambda *args, **kwargs: [])


def test_an_explore_report_without_a_data_source_stops_at_compile(env: Env, monkeypatch) -> None:

    ungated(monkeypatch)
    change = env.change("owner")
    env.ok(
        "PUT",
        f"/changes/{change}/files",
        "owner",
        json={"path": "待配置/perspective.yaml", "content": "name: 待配置\n"},
    )
    doc = env.ok("GET", f"/changes/{change}/resources/perspective/待配置", "owner")
    assert doc["definition"] is None and "还没选数据来源" in doc["issues"][0]["message"]
    env.ok("POST", f"/changes/{change}/commit", "owner", json={})
    env.ok("POST", f"/changes/{change}/merge", "owner")
    failed = run(env, request(env))
    assert failed.status == "failed" and failed.phase == "compile"
    assert "还没选数据来源" in failed.error


def test_table_assets_deploy_from_table_yaml_and_only_deployed_ones_go_offline(env: Env) -> None:

    suffix = env.sid.replace("-", "")[:8]
    code, legacy = f"raw_{suffix}", f"legacy_{suffix}"
    spec = {
        "name": "原始订单",
        "primary_key": ["id"],
        "columns": [
            {"column": "id", "type": "string", "nullable": False},
            {"column": "amount", "type": "decimal", "precision": 18, "scale": 2},
        ],
    }
    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        session.add(
            TableAsset(
                id=legacy,
                tenant_id=env.tenant,
                name="老表",
                table_name=legacy,
                primary_key=["id"],
                columns=[{"column": "id", "type": "string", "nullable": False}],
                space_id=env.sid,
            )
        )
    ship(env, [("table", code, spec, {})])
    assert run(env, request(env)).status == "succeeded"
    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        row = session.get(TableAsset, code)
        assert row.code_managed and row.space_id == env.sid and row.name == "原始订单"
        row.enabled = False
    renamed = spec | {
        "name": "订单（改）",
        "columns": [*spec["columns"], {"column": "x", "type": "string"}],
    }
    ship(env, [("table", code, renamed, {})])
    assert run(env, request(env)).status == "succeeded"
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        row = session.get(TableAsset, code)
        assert row.name == "订单（改）" and len(row.columns) == 3 and row.enabled is False
        assert session.get(TableAsset, legacy).deleted_at is None

    put = env.client.put(f"/api/v1/datasets/{code}", headers=env.auth(admin=True), json={})
    assert put.status_code == 405, put.text
    delete = env.client.request("DELETE", f"/api/v1/datasets/{code}", headers=env.auth(admin=True))
    assert delete.status_code == 400 and "代码仓库" in delete.text
    drop(env, [("table", code)])
    done = run(env, request(env))
    assert done.status == "succeeded", done.error
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        assert session.get(TableAsset, code) is None
        assert session.get(TableAsset, legacy) is not None
        entry = session.scalar(select(RecycleEntry).where(RecycleEntry.resource_id == code))
    restored = env.client.post(f"/api/v1/recycle/{entry.id}/restore", headers=env.auth(admin=True))
    assert restored.status_code == 409 and "代码仓库" in restored.text
    ship(env, [("table", code, spec, {})])
    assert run(env, request(env)).status == "succeeded"
    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        assert session.get(TableAsset, code).name == "原始订单"
        assert session.get(RecycleEntry, entry.id) is None
        for identifier in (code, legacy):
            session.query(TableAsset).filter(TableAsset.id == identifier).delete()


def test_unsafe_native_sql_needs_a_platform_administrator_to_deploy(env: Env) -> None:

    import copy

    sales, finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {}), ("model", finance, model(env), {})])
    assert run(env, request(env)).status == "succeeded"
    unsafe = copy.deepcopy(model(env))
    unsafe["native"]["cubes"][0]["dimensions"].append(
        {"name": "secret", "sql": "(SELECT secret FROM private_table)", "type": "string"}
    )
    ship(env, [("model", finance, unsafe, {})])

    deployment = env.ok("POST", "/environments/production/deployments", "owner", json={})["id"]
    failed = run(env, deployment)
    assert failed.status == "failed" and failed.phase == "compile", failed.error
    assert "平台管理员" in failed.error

    change = env.change("owner")
    preview = env.call("POST", f"/changes/{change}/preview/models/{finance}", "owner")
    assert preview.status_code == 403 and "平台管理员" in preview.text, preview.text


def _flow(env: Env, script: str = "clean", **extra) -> dict:
    return {
        "name": "每日取数",
        "schedule": "0 2 * * *",
        "spec": {
            "nodes": [
                {"id": "s", "kind": "start", "label": "开始"},
                {"id": "p", "kind": "script", "label": "清洗", "config": {"script": script}},
                {"id": "e", "kind": "end", "label": "结束"},
            ],
            "edges": [{"source": "s", "target": "p"}, {"source": "p", "target": "e"}],
        },
    } | extra


def test_workflows_deploy_with_scripts_inlined_and_go_offline_with_the_repository(
    env: Env,
) -> None:

    from db.models import WorkflowRun, WorkflowVersion

    code = "daily_" + env.sid.replace("-", "")[:8]
    script = {"name": "清洗", "code": "def handle(rows):\n    return rows\n"}
    ship(env, [("script", "clean", script, {}), ("workflow", code, _flow(env), {})])
    saved = env.ok("GET", f"/resources/workflow/{code}")
    assert saved["files"].keys() == {"workflow.yaml"}

    owner_deploy = env.ok("POST", "/environments/production/deployments", "owner", json={})["id"]
    refused = run(env, owner_deploy)
    assert refused.status == "failed" and "平台管理员" in refused.error
    assert run(env, request(env)).status == "succeeded"
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        flow = session.get(Workflow, code)
        assert flow.code_managed and flow.space_id == env.sid and flow.schedule == "0 2 * * *"
        assert flow.published_version == 1 and flow.enabled
        published = session.scalar(
            select(WorkflowVersion).where(
                WorkflowVersion.workflow_id == code, WorkflowVersion.version == 1
            )
        )
        node = next(n for n in published.graph["nodes"] if n["id"] == "p")
        assert node["config"]["source"].startswith("def handle")

    paused = env.client.put(
        f"/api/v1/flows/{code}/enabled", headers=env.auth(admin=True), json={"enabled": False}
    )
    assert paused.status_code == 200, paused.text
    assert run(env, request(env)).status == "succeeded"
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        flow = session.get(Workflow, code)
        assert flow.published_version == 1 and flow.enabled is False
    ship(env, [("script", "clean", script | {"code": "def handle(rows):\n    return []\n"}, {})])
    assert run(env, request(env)).status == "succeeded"
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        assert session.get(Workflow, code).published_version == 2

    change = env.change("owner")
    path = f"/changes/{change}/workflows/{code}/runs"
    assert env.call("POST", path, "owner", json={}).status_code == 403
    queued = env.call("POST", path, admin=True, json={"until": "p"})
    assert queued.status_code == 202, queued.text
    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        row = session.get(WorkflowRun, queued.json()["id"])
        assert row.request["space_id"] == env.sid and row.request["change_id"] == change
        assert (
            row.request["spec"]["nodes"][1]["config"]["source"]
            == "def handle(rows):\n    return []\n"
        )
        row.status = "cancelled"
    drop(env, [("workflow", code)])
    assert run(env, request(env)).status == "succeeded"
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        assert session.get(Workflow, code) is None
        entry = session.scalar(select(RecycleEntry).where(RecycleEntry.resource_id == code))
    restored = env.client.post(f"/api/v1/recycle/{entry.id}/restore", headers=env.auth(admin=True))
    assert restored.status_code == 409 and "代码仓库" in restored.text

    land = _flow(env)
    land["spec"]["nodes"][1] = {
        "id": "p",
        "kind": "land",
        "label": "落地",
        "config": {
            "new_table": {
                "id": "t_new",
                "name": "新表",
                "primary_key": ["id"],
                "columns": [{"column": "id", "type": "string", "nullable": False}],
            }
        },
    }
    ship(env, [("workflow", code, land, {})])
    failed = run(env, request(env))
    assert failed.status == "failed" and failed.phase == "compile"
    assert "仓库里的表资产" in failed.error


def _python_dataset(env: Env) -> dict:
    code = (
        "def handle(inputs):\n"
        "    return [{'id': r['id'], 'twice': r['id'] * 2} for r in inputs['orders']]\n"
    )
    doubled = {
        "id": "doubled",
        "name": "翻倍",
        "source": {
            "kind": "python",
            "code": code,
            "inputs": [{"alias": "orders", "table_id": "orders"}],
        },
        "grain": ["id"],
        "storage_mode": "materialized",
        "columns": [
            {"column": "id", "type": "integer", "nullable": False},
            {"column": "twice", "type": "integer"},
        ],
    }
    definition = dataset(env)
    return definition | {"tables": [*definition["tables"], doubled]}


def test_python_tables_build_in_the_sandbox(env: Env) -> None:

    from pathlib import Path

    import duckdb

    blocked = sandbox.preflight()
    if blocked:
        pytest.skip(f"拿不到内核隔离：{blocked}")
    sales, _ = codes(env)
    ship(env, [("dataset", sales, _python_dataset(env), {})])
    assert set(env.ok("GET", f"/resources/dataset/{sales}")["files"]) >= {"doubled.py"}
    done = run(env, request(env))
    assert done.status == "succeeded", done.error
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        snapshot = session.scalar(
            select(CollectionSnapshot).where(
                CollectionSnapshot.collection_id == sales, CollectionSnapshot.status == "ready"
            )
        )
        built = snapshot.tables["doubled"]
        version = session.scalar(
            select(DataVersion).where(
                DataVersion.source_id == built["asset_id"],
                DataVersion.version_id == built["version_id"],
            )
        )
        files = [str(p) for p in Path(version.path).rglob("*.parquet")]
    rows = duckdb.sql(f"select id, twice from read_parquet({files!r})").fetchall()
    assert rows == [(1, 2)]


def test_python_table_deployment_requires_sandbox_isolation(env: Env, monkeypatch) -> None:

    blocked = "test-python-table-isolation-unavailable"
    monkeypatch.setattr(sandbox, "preflight", lambda: blocked)
    sales, _ = codes(env)
    ship(env, [("dataset", sales, _python_dataset(env), {})])
    failed = run(env, request(env))
    assert failed.status == "failed" and failed.phase == "wait_builds"
    assert blocked in failed.error
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        snapshots = list(
            session.scalars(
                select(CollectionSnapshot).where(CollectionSnapshot.collection_id == sales)
            )
        )
        assert snapshots and all(snapshot.status == "failed" for snapshot in snapshots)
        assert session.get(DatasetCollection, sales).published_revision is None
        assert not session.scalar(
            select(DataVersion.id)
            .join(TableAsset, TableAsset.id == DataVersion.source_id)
            .where(TableAsset.owner_dataset_id == sales, DataVersion.is_current)
        )
        production = session.get(CodeEnvironment, failed.environment_id)
        assert production.deployed_commit is None


def test_a_platform_database_error_hides_the_sql_but_says_which_deployment(
    env: Env,  # noqa: F811
    monkeypatch,
) -> None:

    from sqlalchemy.exc import ProgrammingError

    sales, finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {}), ("model", finance, model(env), {})])

    def broken(*_args, **_kwargs):
        raise ProgrammingError(
            "UPDATE semantic_model SET draft = %(draft)s", {"draft": "参数里的值"}, Exception("x")
        )

    monkeypatch.setattr(deploy, "_compile", broken)
    deployment_id = request(env)
    failed = run(env, deployment_id)
    assert failed.status == "failed"
    assert "平台数据库出错" in failed.error and deployment_id in failed.error
    assert "UPDATE" not in failed.error and "参数里的值" not in failed.error


def test_reasons_users_fix_themselves_are_still_shown_as_they_are(
    env: Env,  # noqa: F811
    monkeypatch,
) -> None:

    import duckdb

    from contracts.errors import UpstreamError

    sales, _ = codes(env)
    ship(env, [("dataset", sales, dataset(env), {})])

    def bad_sql(*_args, **_kwargs):

        raise duckdb.CatalogException("Table with name no_such_tbl does not exist!")

    monkeypatch.setattr(collection_builds, "_build_all", bad_sql)
    failed = run(env, request(env))
    assert failed.status == "failed" and "no_such_tbl" in failed.error, failed.error
    assert "平台数据库出错" not in failed.error
    monkeypatch.undo()

    def unreachable(*_args, **_kwargs):
        raise UpstreamError("orders 读取数仓表结构失败，请联系连接维护者并提供请求编号")

    monkeypatch.setattr(deploy, "_compile", unreachable)
    ship(env, [("dataset", sales, dataset(env, "select 2 as id, 'b' as name"), {})])
    failed = run(env, request(env))
    assert failed.status == "failed"
    assert failed.error == "orders 读取数仓表结构失败，请联系连接维护者并提供请求编号"


def test_compile_errors_stop_before_anything_is_built(env: Env, monkeypatch) -> None:
    ungated(monkeypatch)
    sales, finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {}), ("model", finance, model(env, "nope"), {})])
    deployment_id = request(env)

    assert request(env) == deployment_id
    ship(env, [("dataset", sales, dataset(env, "select 2 as id, 'b' as name"), {})])
    assert env.call("POST", "/environments/production/deployments", json={}).status_code == 409
    failed = run(env, deployment_id)
    assert failed.status == "failed" and failed.phase == "compile"
    assert "里没有表 nope" in failed.error
    with env.factory() as session:
        built = session.scalar(
            select(CollectionJob.id).where(CollectionJob.deployment_id == deployment_id)
        )
        assert built is None


def test_a_materialized_table_without_a_unique_key_compiles_and_builds(
    env: Env, monkeypatch
) -> None:

    ungated(monkeypatch)
    sales, _ = codes(env)
    table = dataset(env)["tables"][0] | {"grain": []}
    ship(env, [("dataset", sales, dataset(env) | {"tables": [table]}, {})])
    document = env.ok("GET", f"/resources/dataset/{sales}", "reader")
    assert not any("结果唯一键" in i["message"] for i in document["issues"])
    deployed = run(env, request(env))
    assert deployed.phase != "compile", deployed.error
    with env.factory() as session:
        assert session.scalar(
            select(CollectionJob.id).where(CollectionJob.deployment_id == deployed.id)
        )


def test_reading_a_resource_uses_the_environment_uploads(env: Env) -> None:

    sales, _ = codes(env)
    table = {
        "id": "sheet",
        "name": "上传表",
        "source": {"kind": "upload", "upload_id": "__none__", "sheet": "S1"},
    }
    ship(env, [("dataset", sales, dataset(env) | {"tables": [table]}, {})])
    path = f"/resources/dataset/{sales}"
    before = env.ok("GET", path, "reader")
    assert any("还没有上传文件" in i["message"] for i in before["issues"])
    production = env.ok("GET", "/environments")[0]
    env.ok(
        "PUT",
        "/environments/production",
        json={
            "auto_deploy": False,
            "uploads": {f"{sales}.sheet": "upload-1"},
            "expected_revision": production["revision"],
        },
    )
    after = env.ok("GET", path, "reader")
    assert not any("还没有上传文件" in i["message"] for i in after["issues"])
    assert after["definition"]["tables"][0]["source"]["upload_id"] == "upload-1"


def test_codes_held_elsewhere_get_this_spaces_own_instance(env: Env) -> None:

    from modules.codebase import instances

    sales, _finance = codes(env)
    with env.factory.begin() as session:
        session.execute(
            DatasetCollection.__table__.insert().values(
                id=sales, tenant_id="someone_else", draft={}, draft_revision=1
            )
        )
    try:
        ship(env, [("dataset", sales, dataset(env), {})])
        done = run(env, request(env))
        assert done.status == "succeeded", done.error
        own = instances.space_instance_id(env.tenant, "production", env.sid, sales)
        with env.factory.begin() as session:
            rows = dict(
                session.execute(
                    text("SELECT id, tenant_id FROM dataset_collection WHERE id IN (:a, :b)"),
                    {"a": sales, "b": own},
                ).all()
            )
        assert rows == {sales: "someone_else", own: env.tenant}
    finally:
        with env.factory.begin() as session:
            session.execute(
                DatasetCollection.__table__.delete().where(DatasetCollection.id == sales)
            )


def test_building_datasets_needs_the_space_publish_permission(env: Env) -> None:

    sales, _finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {})])
    deployment_id = env.ok("POST", "/environments/production/deployments", "maint", json={})["id"]
    failed = run(env, deployment_id)
    assert failed.status == "failed" and "发布数据集" in failed.error


def _grant_role(env: Env, user: str, system: str) -> None:
    roles = env.client.get(f"/api/v1/spaces/{env.sid}/roles", headers=env.auth()).json()
    role = next(r for r in roles if r["system"] == system)
    put = env.client.put(
        f"/api/v1/spaces/{env.sid}/members/{user}",
        headers=env.auth(),
        json={"actions": [], "role_ids": [role["id"]]},
    )
    assert put.status_code == 200, put.text


def test_models_need_a_row_policy_choice_from_the_environment(env: Env) -> None:
    sales, finance = codes(env)
    production = env.ok("GET", "/environments")[0]
    env.ok(
        "PUT",
        "/environments/production",
        json={
            "auto_deploy": False,
            "row_policies": {},
            "expected_revision": production["revision"],
        },
    )
    denied = env.call("PUT", "/environments/production", "maint", json={"expected_revision": 1})
    assert denied.status_code == 403
    ship(env, [("dataset", sales, dataset(env), {}), ("model", finance, model(env), {})])
    failed = run(env, request(env))
    assert failed.status == "failed" and "还没有选择行权限" in failed.error


def test_scheduled_refresh_runs_for_the_space_not_the_person_who_set_it(env: Env) -> None:

    sales, finance = codes(env)
    production = env.ok("GET", "/environments")[0]
    production = env.ok(
        "PUT",
        "/environments/production",
        admin=True,
        json={
            "auto_deploy": False,
            "row_policies": {finance: {"unrestricted": True}},
            "expected_revision": production["revision"],
        },
    )
    path = "/environments/production/refresh-schedule"
    body = {"refresh_cron": "0 2 * * *", "expected_revision": production["revision"]}
    assert env.call("PUT", path, "maint", json=body).status_code == 403
    _grant_role(env, "writer", "data_analyst")
    bad = env.call("PUT", path, "writer", json=body | {"refresh_cron": "nope"})
    assert bad.status_code == 400
    saved = env.ok("PUT", path, "writer", json=body)
    assert saved["refresh_cron"] == "0 2 * * *"
    ship(env, [("dataset", sales, dataset(env), {}), ("model", finance, model(env), {})])
    assert run(env, request(env)).status == "succeeded"
    from modules.tasks import executor, firing, schedules

    def fire_now() -> str:

        with env.factory.begin() as session:
            session.info["tenant_id"] = env.tenant
            row = schedules.find(session, "environment", saved["id"])
            assert row is not None and row.cron == "0 2 * * *" and row.timezone == "UTC"
            row.next_fire_at = datetime.now(timezone.utc) - timedelta(seconds=5)
            schedule_id = row.id
        with env.factory() as session:
            fired = firing.fire_due(session, datetime.now(timezone.utc))
            session.commit()
        (run_id,) = [f.run_id for f in fired if f.schedule_id == schedule_id]
        executor.advance(env.factory, get_settings(), only={run_id})
        return run_id

    from types import SimpleNamespace

    from db.models import CollectionJob
    from tests.test_model_follow import build_queued, publish

    chain = SimpleNamespace(env=env, settings=get_settings())
    gone = env.client.delete(f"/api/v1/spaces/{env.sid}/members/writer", headers=env.auth())
    assert gone.status_code == 204, gone.text
    run_id = fire_now()

    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        plan = session.get(TaskRun, run_id).plan
        assert [n["key"] for n in plan["nodes"]] == [f"dataset:{sales}", "models"]
        (job,) = session.scalars(select(CollectionJob).where(CollectionJob.task_run_id == run_id))
        assert (job.kind, job.trigger, job.actor_id) == ("refresh", "schedule", "writer")
        assert (
            session.scalar(
                select(CodeDeployment).where(
                    CodeDeployment.environment_id == saved["id"], CodeDeployment.kind == "refresh"
                )
            )
            is None
        )
    build_queued(chain)
    with env.factory() as session:
        built = session.get(CollectionJob, job.id)
        assert built.status == "success", built.error
    publish(chain, job.id)
    executor.advance(env.factory, get_settings(), only={run_id})
    executor.advance(env.factory, get_settings(), only={run_id})
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        assert session.get(TaskRun, run_id).status == "succeeded"

    env.ok("POST", "/environments/production/deployments", admin=True, json={})
    waiting = fire_now()
    build_queued(chain)
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        (job,) = session.scalars(select(CollectionJob).where(CollectionJob.task_run_id == waiting))
        assert job.status == "queued", "部署进行中，这个环境的数据集刷新不被领走"
        assert session.get(TaskRun, waiting).status == "running"


def test_table_data_exports_a_version_as_parquet_and_imports_back(env: Env, monkeypatch) -> None:
    from db.models import ExportJobRecord
    from modules.data_platform import tabular
    from modules.governance import download_jobs

    sales, finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {}), ("model", finance, model(env), {})])
    assert run(env, request(env)).status == "succeeded"
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        snapshot = session.scalar(
            select(CollectionSnapshot).where(
                CollectionSnapshot.collection_id == sales, CollectionSnapshot.status == "ready"
            )
        )
        table = snapshot.tables["orders"]
    path = f"/api/v1/datasets/{table['asset_id']}/versions/{table['version_id']}/export"
    headers = env.auth(admin=True)

    from db.models import AppUser

    with env.factory.begin() as session:
        created = session.get(AppUser, "owner") is None
        if created:
            session.add(
                AppUser(id="owner", tenant_id="default", code="owner", role="admin", auth_version=0)
            )
    try:
        queued = env.client.post(path, headers=headers)
        assert queued.status_code == 202, queued.text
        with env.factory() as session:
            record = session.get(ExportJobRecord, queued.json()["id"])
            content = download_jobs.build_table_data(session, record, get_settings())
        sheet = tabular.parse(content, "orders.parquet")[0]
        assert sheet.rows == [{"id": "1", "name": "a"}]

        payload = {
            "dataset_id": table["asset_id"],
            "name": "orders",
            "sheet": sheet.name,
            "primary_key": ["id"],
            "columns": [{"column": "id", "type": "string", "nullable": False}],
            "existing": True,
        }
        refused = env.client.post(
            "/api/v1/uploads",
            headers=headers,
            files={"file": ("orders.parquet", content, "application/octet-stream")},
            data={"payload": json.dumps(payload)},
        )
        assert refused.status_code == 409, refused.text
        assert "转为共享表资产" in refused.json()["error"]["message"]
    finally:
        if created:
            with env.factory.begin() as session:
                session.delete(session.get(AppUser, "owner"))


def test_protected_production_waits_for_an_approver_who_is_not_an_author(env: Env) -> None:

    sales, finance = codes(env)
    production = env.ok("GET", "/environments")[0]
    env.ok(
        "PUT",
        "/environments/production",
        json={
            "auto_deploy": False,
            "row_policies": {finance: {"unrestricted": True}},
            "approvers": ["owner", "maint"],
            "separate_author": True,
            "expected_revision": production["revision"],
        },
    )

    current = env.ok("GET", "/environments")[0]
    env.ok(
        "PUT",
        "/environments/production",
        json={
            "auto_deploy": False,
            "row_policies": {finance: {"unrestricted": True}},
            "uploads": {"x.y": "upload-1"},
            "expected_revision": current["revision"],
        },
    )
    assert env.ok("GET", "/environments")[0]["approvers"] == ["maint", "owner"]
    ship(env, [("dataset", sales, dataset(env), {}), ("model", finance, model(env), {})])
    first = request(env)
    assert request(env) == first

    ship(env, [("dataset", sales, dataset(env, "select 3 as id, 'c' as name"), {})])
    second = request(env)
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        assert session.get(CodeDeployment, first).status == "cancelled"
        assert session.get(CodeDeployment, second).status == "pending"
    assert run(env, second).status == "pending"
    assert env.ok("GET", "/environments")[0]["pending"]["id"] == second

    approve = f"/environments/production/deployments/{second}/approve"
    assert env.call("POST", approve, "writer").status_code == 403
    refused = env.call("POST", approve, "owner")
    assert refused.status_code == 403 and "别的审批人" in refused.text
    approved = env.ok("POST", approve, "maint")
    assert approved["status"] == "queued" and approved["approved_by"] == "maint"
    assert run(env, second).status == "succeeded"

    ship(env, [("dataset", sales, dataset(env, "select 2 as id, 'b' as name"), {})])
    third = request(env)
    rejected = env.ok("POST", f"/environments/production/deployments/{third}/reject", "maint")
    assert rejected["status"] == "cancelled"

    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        refresh = session.get(CodeDeployment, request(env, kind="refresh"))
        assert refresh.status == "queued"


def test_custom_data_tests_run_on_the_build_and_a_failure_keeps_the_old_snapshot(env: Env) -> None:

    sales, finance = codes(env)
    table = dataset(env)["tables"][0] | {
        "tests": [{"name": "编号为正", "sql": "select * from this where id <= 0"}]
    }
    ship(
        env,
        [
            ("dataset", sales, dataset(env) | {"tables": [table]}, {}),
            ("model", finance, model(env), {}),
        ],
    )
    saved = env.ok("GET", f"/resources/dataset/{sales}", "reader")
    assert saved["definition"]["tables"][0]["tests"][0]["name"] == "编号为正"
    first = run(env, request(env))
    assert first.status == "succeeded", first.error
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        live = session.get(DatasetCollection, sales).published_revision

    failing = table | {
        "source": {"kind": "sql", "sql": "select 2 as id, 'b' as name"},
        "tests": [{"name": "只能是 1 号", "sql": "select * from this where id <> 1"}],
    }
    ship(env, [("dataset", sales, dataset(env) | {"tables": [failing]}, {})])
    failed = run(env, request(env))
    assert failed.status == "failed" and "数据测试「只能是 1 号」没通过：1 行不符合" in failed.error
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        assert session.get(DatasetCollection, sales).published_revision == live


def test_a_crash_in_the_middle_of_the_switch_rolls_everything_back(env: Env, monkeypatch) -> None:

    sales, finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {}), ("model", finance, model(env), {})])
    assert run(env, request(env)).status == "succeeded"
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        live_revision = session.get(DatasetCollection, sales).published_revision
        live_release = session.get(SemanticModel, finance).published_release_id
        live_commit = session.scalar(select(CodeEnvironment.deployed_commit))
    ship(
        env,
        [
            ("dataset", sales, dataset(env, "select 2 as id, 'b' as name"), {}),
            ("chart", "monthly", chart(env), {"name": "月度成交"}),
        ],
    )

    def crash(*_args, **_kwargs):
        raise RuntimeError("切换时崩溃（模拟）")

    monkeypatch.setattr(deploy, "_upsert_report", crash)
    failed = run(env, request(env))
    assert failed.status == "failed" and "切换时崩溃" in failed.error
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        assert session.get(DatasetCollection, sales).published_revision == live_revision
        assert session.get(SemanticModel, finance).published_release_id == live_release
        assert session.scalar(select(CodeEnvironment.deployed_commit)) == live_commit
        assert session.get(LibraryEntry, report_id(env.sid, "chart", "monthly")) is None


WAREHOUSE = "wh_direct_deploy"


def _direct(env: Env, monkeypatch, *, register: bool = True, grain=("id",)) -> dict:

    from sqlalchemy import text

    from contracts.dataset import DatasetColumn
    from modules.data_platform import warehouse

    with env.factory.begin() as session:
        session.execute(
            text(
                "INSERT INTO data_connection (id,tenant_id,name,description,kind,dsn,default_schema,"
                "read_only,enabled,last_check_error,direct_query) VALUES (:id,'default','直连数仓',"
                "'','hive',:dsn,'dw',true,true,'',true) ON CONFLICT (id) DO UPDATE SET "
                "enabled=true, direct_query=true"
            ),
            {"id": WAREHOUSE, "dsn": "impala://u:p@hive.example:10000/dw?auth_mechanism=PLAIN"},
        )
    if register:
        response = env.client.put(
            f"/api/v1/spaces/{env.sid}/connections/{WAREHOUSE}/registration",
            json={"all_tables": True},
            headers=env.auth(admin=True),
        )
        assert response.status_code == 200, response.text
    live = [
        DatasetColumn(column="id", type="integer", nullable=False),
        DatasetColumn(column="name", type="string"),
    ]
    monkeypatch.setattr(warehouse, "sql_columns", lambda *_a, **_k: (list(live), []))
    original = collection_builds.run_entry

    def structure(*args, **kwargs):

        if (
            kwargs.get("limit") == 0
            and args[1].source.kind == "sql"
            and args[1].source.query_context
        ):
            return list(live), None, ""
        return original(*args, **kwargs)

    monkeypatch.setattr(collection_builds, "run_entry", structure)
    sales, _ = codes(env)
    table = DATASET["tables"][0] | {
        "source": {
            "kind": "sql",
            "sql": "select id, name from orders",
            "query_context": {"connection_id": WAREHOUSE, "schema_name": "dw"},
        },
        "storage_mode": "query_ref",
        "grain": list(grain),
    }
    return DATASET | {"id": sales, "tables": [table]}


def direct_model(env: Env) -> dict:

    built = model(env)
    cube = built["native"]["cubes"][0] | {
        "dimensions": [
            {"name": "id", "sql": '{CUBE}."id"', "type": "number", "primary_key": True},
            {"name": "name", "sql": '{CUBE}."name"', "type": "string"},
        ]
    }
    return built | {"native": built["native"] | {"cubes": [cube]}}


def _candidate(env: Env) -> dict:
    sales, _ = codes(env)
    rows = env.client.get(
        "/api/v1/dataset-collections/binding-candidates",
        params={"space_id": env.sid},
        headers=env.auth("owner"),
    ).json()
    return next(c for c in rows if c["collection_id"] == sales and c["table_id"] == "orders")


def test_模型绑数据集里的数仓直连表_部署上线_查询时数仓现跑(env: Env, monkeypatch) -> None:
    sales, finance = codes(env)
    ship(
        env,
        [
            ("dataset", sales, _direct(env, monkeypatch), {}),
            ("model", finance, direct_model(env), {}),
        ],
    )
    done = run(env, request(env))
    assert done.status == "succeeded", done.error
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        published = session.get(SemanticModel, finance).published_artifact_id
        artifact = models.registry.fetch(session, published)
        binding = artifact.definition["bindings"]["orders"]
        assert binding["registration_id"] and binding["sql"]
        assert artifact.definition["direct_sources"]["orders"]["collection_id"] == sales

        snapshot = session.scalar(
            select(CollectionSnapshot).where(CollectionSnapshot.collection_id == sales)
        )
        assert snapshot is None or "orders" not in snapshot.tables
    candidate = _candidate(env)
    assert candidate["direct"] and candidate["available"], candidate


def test_没登记连接_合并前就拦下并说清楚(env: Env, monkeypatch) -> None:

    sales, finance = codes(env)
    change = env.change("owner")
    for kind, code, definition in (
        ("dataset", sales, _direct(env, monkeypatch, register=False)),
        ("model", finance, direct_model(env)),
    ):
        saved = env.call(
            "PUT",
            f"/changes/{change}/resources/{kind}/{code}",
            json={"definition": definition, "base": {}},
        )
        assert saved.status_code == 200, saved.text
    issues = env.ok("GET", f"/changes/{change}/check")["issues"]
    problem = next(i for i in issues if "订单" in i["message"])
    assert problem["severity"] == "error" and "直连数仓" in problem["message"]
    assert problem["path"].endswith("cubes/orders.yml")
    env.ok("POST", f"/changes/{change}/commit", json={})
    merged = env.call("POST", f"/changes/{change}/merge")

    assert merged.status_code == 409 and "cubes/orders.yml" in merged.text, merged.text
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        assert session.get(SemanticModel, finance) is None


def test_模型混用数仓直连表和本地物化表_合并前就拦下(env: Env, monkeypatch) -> None:
    sales, finance = codes(env)
    other = f"{sales}_local"
    mixed = direct_model(env)
    local_cube = model(env)["native"]["cubes"][0] | {"name": "local"}
    mixed = mixed | {
        "native": mixed["native"] | {"cubes": [*mixed["native"]["cubes"], local_cube]},
        "bindings": mixed["bindings"]
        | {"local": {"collection_id": other, "definition_revision": 1, "table_id": "orders"}},
    }
    change = env.change("owner")
    for kind, code, definition in (
        ("dataset", sales, _direct(env, monkeypatch)),
        ("dataset", other, dataset(env) | {"id": other}),
        ("model", finance, mixed),
    ):
        saved = env.call(
            "PUT",
            f"/changes/{change}/resources/{kind}/{code}",
            json={"definition": definition, "base": {}},
        )
        assert saved.status_code == 200, saved.text
    issues = env.ok("GET", f"/changes/{change}/check")["issues"]
    assert any("一个模型只能有一个数据源" in i["message"] for i in issues), issues


def test_候选表标出数仓直连和用不了的原因(env: Env, monkeypatch) -> None:
    sales, _ = codes(env)
    ship(env, [("dataset", sales, _direct(env, monkeypatch, grain=()), {})])
    assert run(env, request(env)).status == "succeeded"
    candidate = _candidate(env)
    assert candidate["direct"] and not candidate["available"]
    assert "结果唯一键" in candidate["reason"]
    with env.factory.begin() as session:
        from sqlalchemy import text

        session.execute(
            text("UPDATE data_connection SET direct_query=false WHERE id=:id"), {"id": WAREHOUSE}
        )
    try:
        assert "允许语义模型直连" in _candidate(env)["reason"]
    finally:
        with env.factory.begin() as session:
            session.execute(
                text("UPDATE data_connection SET direct_query=true WHERE id=:id"),
                {"id": WAREHOUSE},
            )


def _merge_drop(env: Env, kind: str, code: str):

    change = env.change("owner")
    files = env.ok("GET", f"/changes/{change}/resources/{kind}/{code}")["files"]
    env.ok("DELETE", f"/changes/{change}/resources/{kind}/{code}", json={"base": files})
    env.ok("POST", f"/changes/{change}/commit", json={})
    return env.call("POST", f"/changes/{change}/merge")


def test_线上模型绑着数仓直连表_数据集不能下线(env: Env, monkeypatch) -> None:

    sales, finance = codes(env)
    ship(
        env,
        [
            ("dataset", sales, _direct(env, monkeypatch), {}),
            ("model", finance, direct_model(env), {}),
        ],
    )
    assert run(env, request(env)).status == "succeeded"
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        with pytest.raises(ConflictError, match=finance):
            collections.delete_collection(session, sales)
        session.rollback()

    merged = _merge_drop(env, "dataset", sales)
    assert merged.status_code >= 400, merged.text
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        assert session.get(DatasetCollection, sales) is not None
        assert session.get(SemanticModel, finance).published_artifact_id


def test_模型从直连表改绑到物化表_同一次部署删掉原数据集(env: Env, monkeypatch) -> None:
    sales, finance = codes(env)
    other = f"{sales}_local"
    ship(
        env,
        [
            ("dataset", sales, _direct(env, monkeypatch), {}),
            ("model", finance, direct_model(env), {}),
        ],
    )
    assert run(env, request(env)).status == "succeeded"
    local = model(env) | {
        "bindings": {
            "orders": {"collection_id": other, "definition_revision": 1, "table_id": "orders"}
        }
    }
    ship(env, [("dataset", other, dataset(env) | {"id": other}, {}), ("model", finance, local, {})])
    drop(env, [("dataset", sales)])
    done = run(env, request(env))
    assert done.status == "succeeded", done.error
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        assert session.get(DatasetCollection, sales) is None
        assert session.scalar(select(RecycleEntry).where(RecycleEntry.resource_id == sales))
        artifact = models.registry.fetch(
            session, session.get(SemanticModel, finance).published_artifact_id
        )
        assert "direct_sources" not in artifact.definition


def test_模型删掉之后_它绑的数仓直连数据集能下线(env: Env, monkeypatch) -> None:
    sales, finance = codes(env)
    ship(
        env,
        [
            ("dataset", sales, _direct(env, monkeypatch), {}),
            ("model", finance, direct_model(env), {}),
        ],
    )
    assert run(env, request(env)).status == "succeeded"
    drop(env, [("model", finance)])
    assert run(env, request(env)).status == "succeeded"
    drop(env, [("dataset", sales)])
    done = run(env, request(env))
    assert done.status == "succeeded", done.error
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        assert session.get(DatasetCollection, sales) is None


def test_只有直连表的数据集_回收硬删和加回仓库都干净(env: Env, monkeypatch) -> None:

    sales, _ = codes(env)
    definition = _direct(env, monkeypatch)
    ship(env, [("dataset", sales, definition, {})])
    assert run(env, request(env)).status == "succeeded"
    drop(env, [("dataset", sales)])
    assert run(env, request(env)).status == "succeeded"
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        assert session.get(DatasetCollection, sales) is None
        entry = session.scalar(select(RecycleEntry).where(RecycleEntry.resource_id == sales))

    ship(env, [("dataset", sales, definition, {})])
    again = run(env, request(env))
    assert again.status == "succeeded", again.error
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        assert session.get(DatasetCollection, sales) is not None
        assert session.get(RecycleEntry, entry.id) is None

    drop(env, [("dataset", sales)])
    assert run(env, request(env)).status == "succeeded"
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        entry = session.scalar(select(RecycleEntry).where(RecycleEntry.resource_id == sales))
    purged = env.client.delete(
        f"/api/v1/recycle/{entry.id}",
        params={"recycle": "false", "confirmation": "确认删除"},
        headers=env.auth(admin=True),
    )
    assert purged.status_code == 204, purged.text
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        assert session.get(RecycleEntry, entry.id) is None
        assert session.get(DatasetCollection, sales) is None


def test_数据集里删掉被模型用的直连表_说清楚是哪张表(env: Env, monkeypatch) -> None:
    sales, finance = codes(env)
    definition = _direct(env, monkeypatch)
    ship(env, [("dataset", sales, definition, {}), ("model", finance, direct_model(env), {})])
    assert run(env, request(env)).status == "succeeded"
    renamed = definition | {"tables": [definition["tables"][0] | {"id": "orders_v2"}]}
    change = env.change("owner")
    files = env.ok("GET", f"/changes/{change}/resources/dataset/{sales}")["files"]
    saved = env.call(
        "PUT",
        f"/changes/{change}/resources/dataset/{sales}",
        json={"definition": renamed, "base": files},
    )
    assert saved.status_code == 200, saved.text
    env.ok("POST", f"/changes/{change}/commit", json={})
    merged = env.call("POST", f"/changes/{change}/merge")
    if merged.status_code >= 400:
        assert "orders" in merged.text
        return
    done = run(env, request(env))
    assert done.status == "failed"
    assert "orders" in done.error and finance in done.error
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        artifact = models.registry.fetch(
            session, session.get(SemanticModel, finance).published_artifact_id
        )
        assert artifact.definition["direct_sources"]["orders"]["table_id"] == "orders"


def test_候选表里同一张数仓直连表的各版定义只解析一次(env: Env, monkeypatch) -> None:

    sales, _ = codes(env)
    definition = _direct(env, monkeypatch)
    ship(env, [("dataset", sales, definition, {})])
    assert run(env, request(env)).status == "succeeded"

    ship(env, [("dataset", sales, definition | {"name": "销售（改名）"}, {})])
    assert run(env, request(env)).status == "succeeded"
    calls = []
    original = models.direct_dataset
    monkeypatch.setattr(
        models, "direct_dataset", lambda *a, **k: calls.append(1) or original(*a, **k)
    )
    rows = env.client.get(
        "/api/v1/dataset-collections/binding-candidates",
        params={"space_id": env.sid},
        headers=env.auth("owner"),
    ).json()
    mine = [c for c in rows if c["collection_id"] == sales and c["table_id"] == "orders"]

    assert len(mine) == 1 and mine[0]["direct"] and mine[0]["available"]
    assert len(calls) == 1


def test_候选表标出存量的未物化表(env: Env) -> None:

    sales, _ = codes(env)
    table = DATASET["tables"][0] | {"storage_mode": "query_ref", "readiness": "ready"}
    ship(env, [("dataset", sales, DATASET | {"id": sales, "tables": [table]}, {})])
    assert run(env, request(env)).status == "succeeded"
    rows = env.client.get(
        "/api/v1/dataset-collections/binding-candidates",
        params={"space_id": env.sid},
        headers=env.auth("owner"),
    ).json()
    [candidate] = [c for c in rows if c["collection_id"] == sales and c["table_id"] == "orders"]
    assert candidate["unstored"] and not candidate["direct"] and not candidate["available"]


def test_数据集改了直连表的SQL_重新部署后模型用的是新SQL(env: Env, monkeypatch) -> None:

    sales, finance = codes(env)
    definition = _direct(env, monkeypatch)
    ship(env, [("dataset", sales, definition, {}), ("model", finance, direct_model(env), {})])
    assert run(env, request(env)).status == "succeeded"
    table = definition["tables"][0]
    changed = table | {"source": table["source"] | {"sql": "select id, name from orders_v2"}}
    ship(env, [("dataset", sales, definition | {"tables": [changed]}, {})])
    done = run(env, request(env))
    assert done.status == "succeeded", done.error
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        artifact = models.registry.fetch(
            session, session.get(SemanticModel, finance).published_artifact_id
        )
        assert "orders_v2" in artifact.definition["bindings"]["orders"]["sql"]
        assert artifact.definition["direct_sources"]["orders"]["definition_revision"] == 2


def test_连点部署_同一次部署还在排队_就是那一单(env: Env) -> None:

    sales, _finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {})])
    first = request(env)
    assert request(env) == first
    assert run(env, first).status == "succeeded"
    assert request(env) != first, "上一单结束了，再请求是新的一次"


def _second(env: Env) -> str:
    return codes(env)[1] + "_b"


def _two_models_live(env: Env) -> None:

    sales, finance = codes(env)
    production = env.ok("GET", "/environments")[0]
    env.ok(
        "PUT",
        "/environments/production",
        json={
            "auto_deploy": False,
            "row_policies": {
                finance: {"unrestricted": True},
                _second(env): {"unrestricted": True},
            },
            "expected_revision": production["revision"],
        },
    )
    ship(
        env,
        [
            ("dataset", sales, dataset(env), {}),
            ("model", finance, model(env), {}),
            ("model", _second(env), model(env) | {"id": _second(env)}, {}),
        ],
    )
    done = run(env, request(env))
    assert done.status == "succeeded", done.error


def _with_measure(env: Env) -> dict:

    native = json.loads(json.dumps(MODEL["native"]))
    native["cubes"][0]["measures"].append({"name": "n2", "type": "count"})
    return model(env) | {"native": native}


def _count_compiles(monkeypatch) -> list[str]:
    seen: list[str] = []
    original = models.validate_model

    def counted(session, model_id, *args, **kwargs):
        seen.append(model_id)
        return original(session, model_id, *args, **kwargs)

    monkeypatch.setattr(models, "validate_model", counted)
    return seen


def test_a_deployment_without_builds_finishes_in_one_advance(env: Env) -> None:

    _two_models_live(env)
    _, finance = codes(env)
    ship(env, [("model", finance, _with_measure(env), {})])
    deployment_id = request(env)
    assert deploy.advance(env.factory, get_settings(), deployment_id) is True
    with env.factory() as session:
        row = session.get(CodeDeployment, deployment_id)
        assert row.status == "succeeded", row.error

    ship(env, [("model", finance, model(env) | {"name": "财务·再改"}, {})])
    step = request(env)
    assert deploy.advance(env.factory, get_settings(), step, chain=False) is False
    with env.factory() as session:
        assert session.get(CodeDeployment, step).phase == "build"
    assert run(env, step).status == "succeeded"


def test_a_deployment_with_builds_stops_where_it_has_to_wait(env: Env) -> None:
    sales, finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {}), ("model", finance, model(env), {})])
    deployment_id = request(env)
    assert deploy.advance(env.factory, get_settings(), deployment_id) is False
    with env.factory() as session:
        row = session.get(CodeDeployment, deployment_id)
        assert row.status == "running" and row.phase == "wait_builds"


def test_only_changed_models_are_compiled_again(env: Env, monkeypatch) -> None:
    _two_models_live(env)
    _, finance = codes(env)
    seen = _count_compiles(monkeypatch)
    ship(env, [("model", finance, _with_measure(env), {})])
    done = run(env, request(env))
    assert done.status == "succeeded", done.error
    assert seen == [finance], "没改的模型不该再调 Cube"
    assert done.state["models_reused"] == [_second(env)]
    with env.factory() as session:
        assert session.get(SemanticModel, _second(env)).published_release_id

    seen.clear()
    ship(env, [("model", finance, _with_measure(env) | {"name": "财务·新名"}, {})])
    assert run(env, request(env)).status == "succeeded"
    assert seen == []
    with env.factory() as session:
        assert session.get(SemanticModel, finance).draft["name"] == "财务·新名"

    seen.clear()
    ship(env, [("chart", "monthly", chart(env), {"name": "月度"})])
    assert run(env, request(env)).status == "succeeded"
    assert seen == []


def test_rebuilt_data_recompiles_the_models_bound_to_it(env: Env, monkeypatch) -> None:

    _two_models_live(env)
    sales, _ = codes(env)
    seen = _count_compiles(monkeypatch)
    ship(env, [("dataset", sales, dataset(env, "select 2 as id, 'b' as name"), {})])
    assert run(env, request(env)).status == "succeeded"
    assert sorted(seen) == sorted([codes(env)[1], _second(env)])


def test_cube_version_or_epoch_change_recompiles(env: Env, monkeypatch) -> None:
    _two_models_live(env)
    _, finance = codes(env)
    seen = _count_compiles(monkeypatch)

    def redeploy_with_chart(name: str) -> None:
        ship(env, [("chart", "monthly", chart(env), {"name": name})])
        assert run(env, request(env)).status == "succeeded"

    monkeypatch.setattr(deploy, "_cube_versions", lambda _s, _st: ["9.9.9"])
    redeploy_with_chart("一")
    assert sorted(seen) == sorted([finance, _second(env)]), "Cube 版本变了要全部重编译"
    seen.clear()

    monkeypatch.setattr(deploy, "COMPILE_EPOCH", deploy.COMPILE_EPOCH + 1)
    redeploy_with_chart("二")
    assert sorted(seen) == sorted([finance, _second(env)]), "COMPILE_EPOCH 变了要全部重编译"
    seen.clear()
    redeploy_with_chart("三")
    assert seen == [], "什么都没变又不编译了"


def test_the_reuse_key_covers_artifact_row_policy_cube_and_epoch(monkeypatch) -> None:

    from types import SimpleNamespace

    from contracts.row_policy import RowPolicyChoice
    from contracts.semantic_model import SemanticModelDraft

    artifact = {"id": "art-1"}
    monkeypatch.setattr(models, "bind_model", lambda *_a, **_k: SimpleNamespace(id=artifact["id"]))
    draft = SemanticModelDraft.model_validate(
        MODEL | {"id": "m", "row_policy": {"unrestricted": True}}
    )

    def key(d=draft, cube=("1.7.8",)):
        return deploy._model_key(None, d, get_settings(), list(cube))  # type: ignore[arg-type]

    base = key()
    assert base == key(), "同样的输入同样的键"
    ruled = draft.model_copy(
        update={"row_policy": RowPolicyChoice(policy_id="p1", member="revenue.name")}
    )
    assert key(ruled) != base, "行权限"
    assert key(cube=("1.7.9",)) != base, "Cube 版本"
    monkeypatch.setattr(deploy, "COMPILE_EPOCH", deploy.COMPILE_EPOCH + 1)
    assert key() != base, "COMPILE_EPOCH"
    monkeypatch.setattr(deploy, "COMPILE_EPOCH", deploy.COMPILE_EPOCH - 1)
    artifact["id"] = "art-2"
    assert key() != base, "产物编号（定义、绑定解析、钉住的版本）"


def test_a_model_that_cannot_be_bound_locally_is_compiled_as_before(monkeypatch) -> None:

    from contracts.errors import InvalidRequestError
    from contracts.semantic_model import SemanticModelDraft

    def broken(*_a, **_k):
        raise InvalidRequestError("坏了")

    monkeypatch.setattr(models, "bind_model", broken)
    draft = SemanticModelDraft.model_validate(MODEL | {"id": "m"})
    assert deploy._model_key(None, draft, get_settings(), []) is None  # type: ignore[arg-type]


def test_a_first_deployment_failing_at_the_switch_leaves_nothing_behind(  # noqa: F811
    env: Env, monkeypatch
) -> None:

    from db.space_models import Space
    from modules.governance import space_deletion

    sales, finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {}), ("model", finance, model(env), {})])

    def boom(*_args, **_kwargs):
        raise RuntimeError("切换中途崩了")

    with monkeypatch.context() as patch:
        patch.setattr(deploy, "_take_down", boom)
        failed = run(env, request(env))
    assert failed.status == "failed" and "切换中途崩了" in failed.error

    change = env.change("owner")
    for kind, code in (("model", finance), ("dataset", sales)):
        current = env.ok("GET", f"/changes/{change}/resources/{kind}/{code}", "owner")
        response = env.call(
            "DELETE",
            f"/changes/{change}/resources/{kind}/{code}",
            "owner",
            json={"base": current["files"]},
        )
        assert response.status_code == 204, response.text
    env.ok("POST", f"/changes/{change}/commit", "owner", json={})
    env.ok("POST", f"/changes/{change}/merge", "owner")
    assert run(env, request(env)).status == "succeeded"

    params = {"recycle": "false", "confirmation": "确认删除"}
    entries = env.client.get("/api/v1/recycle", headers=env.auth(admin=True)).json()
    mine = [e for e in entries if e["space_id"] == env.sid]
    assert {e["kind"] for e in mine} >= {"collection"}, mine
    for entry in mine:
        purged = env.client.delete(
            f"/api/v1/recycle/{entry['id']}", params=params, headers=env.auth(admin=True)
        )
        assert purged.status_code == 204, purged.text
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        space = session.get(Space, env.sid)
        kinds = {b.kind for b in space_deletion._blockers(session, space)}
    assert not kinds & {"model", "collection", "table", "recycle"}, kinds
