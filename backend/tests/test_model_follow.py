from __future__ import annotations

import hashlib
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

import pyarrow as pa
import pyarrow.parquet as pq
import pytest
from sqlalchemy import create_engine, delete, select, text

from apps.scheduler.main import SchedulerApp, reachable_for_job
from contracts.dataset import DatasetSpec
from contracts.errors import AppError
from core.settings import get_settings
from db.code_models import CodeDeployment
from db.models import (
    CollectionJob,
    CollectionSnapshot,
    CubeModelArtifact,
    CubeSnapshotPublication,
    CubeSnapshotSet,
    DatasetCollection,
    DataVersion,
    SemanticModel,
    TableAsset,
)
from db.version_references import VersionReference
from modules.codebase import deploy
from modules.cube_gateway import execution, registry
from modules.data_platform import collection_builds, collection_jobs, repository, versioning
from modules.data_platform.storage import VersionLayout
from modules.governance.collection_execution import bind_runtime
from modules.semantic_models import service as models
from tests.test_code_deploy import (
    FakeCube,
    codes,
    env,  # noqa: F401  pytest
    request,
    run,
    ship,
)
from tests.test_code_repository import (
    Env,
    default_env,  # noqa: F401
)

pytestmark = pytest.mark.integration


@pytest.fixture
def chain(env: Env):  # noqa: F811

    source = "follow_src_" + uuid4().hex[:10]
    state = SimpleNamespace(env=env, source=source, settings=get_settings(), clock=0)
    with env.factory.begin() as session:
        session.info["tenant_id"] = "default"
        repository.save_dataset(
            session,
            DatasetSpec(
                id=source,
                name="跟随来源",
                primary_key=["id"],
                columns=[
                    {"column": "id", "type": "integer", "nullable": False},
                    {"column": "name", "type": "string"},
                    {"column": "amount", "type": "decimal", "precision": 18, "scale": 2},
                ],
            ),
        )
    yield state
    with env.factory.begin() as session:
        session.info["tenant_id"] = "default"
        session.execute(delete(VersionReference).where(VersionReference.source_id == source))
        session.execute(delete(DataVersion).where(DataVersion.source_id == source))
        session.execute(delete(TableAsset).where(TableAsset.id == source))
        spaced = select(DatasetCollection.__table__.c.id).where(
            DatasetCollection.__table__.c.space_id == env.sid
        )
        internal = {
            item["asset_id"]
            for (tables,) in session.execute(
                select(CollectionSnapshot.__table__.c.tables).where(
                    CollectionSnapshot.__table__.c.collection_id.in_(spaced)
                )
            )
            for item in (tables or {}).values()
        }
        session.execute(
            delete(CubeSnapshotPublication).where(CubeSnapshotPublication.source_id.in_(internal))
        )


def write_source(chain, amount: str, *, kind: pa.DataType | None = None) -> str:

    chain.clock += 1
    version = f"v20261122T{chain.clock:02d}0000000"
    layout = VersionLayout(chain.settings.data_root, chain.source, version)
    layout.ensure_directory()
    pq.write_table(
        pa.table(
            {
                "id": pa.array([1], pa.int64()),
                "name": ["a"],
                "amount": pa.array([Decimal(amount)]).cast(kind or pa.decimal128(18, 2)),
            }
        ),
        layout.table_path(chain.source),
    )
    with chain.env.factory.begin() as session:
        session.info["tenant_id"] = "default"
        versioning.begin_version(session, source_id=chain.source, layout=layout)
        versioning.publish_version(
            session, source_id=chain.source, version_id=version, row_counts={chain.source: 1}
        )
    return version


def table(chain, table_id: str = "orders") -> dict:
    return {
        "id": table_id,
        "name": "订单" if table_id == "orders" else table_id,
        "source": {
            "kind": "sql",
            "sql": "select id, name, amount from src",
            "inputs": [{"alias": "src", "table_asset_id": chain.source}],
        },
        "grain": ["id"],
        "storage_mode": "materialized",
        "columns": [
            {"column": "id", "type": "integer", "nullable": False},
            {"column": "name", "type": "string"},
            {"column": "amount", "type": "decimal", "precision": 18, "scale": 2},
        ],
    }


def dataset(chain, code: str | None = None, tables: tuple[str, ...] = ("orders",)) -> dict:
    sales, _ = codes(chain.env)
    return {
        "id": code or sales,
        "name": "跟随",
        "tables": [table(chain, t) for t in tables],
    }


def cube(name: str) -> dict:
    return {
        "name": name,
        "dimensions": [
            {"name": "id", "sql": '"id"', "type": "number", "primary_key": True},
            {"name": "name", "sql": '"name"', "type": "string"},
        ],
        "measures": [{"name": "n", "type": "count"}],
    }


def model(chain, bindings: dict[str, str] | None = None) -> dict:

    sales, finance = codes(chain.env)
    bindings = bindings or {"orders": sales}
    return {
        "id": finance,
        "name": "跟随",
        "native": {
            "cubes": [cube(name) for name in bindings],
            "views": [
                {"name": "revenue", "cubes": [{"join_path": "orders", "includes": ["n", "name"]}]}
            ],
        },
        "bindings": {
            name: {"collection_id": code, "definition_revision": 1, "table_id": "orders"}
            for name, code in bindings.items()
        },
    }


def publish(chain, job_id: str, only: set[str] | None = None) -> None:

    with chain.env.factory.begin() as session:
        snapshot = session.get(CollectionSnapshot, session.get(CollectionJob, job_id).snapshot_id)
        for table_id, item in snapshot.tables.items():
            if only is not None and table_id not in only:
                continue
            key = (item["asset_id"], item["version_id"])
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
                                "snapshot_id": hashlib.sha256("|".join(key).encode()).hexdigest(),
                            }
                        },
                    )
                )


def refresh(chain, code: str | None = None) -> str:

    with chain.env.factory.begin() as session:
        session.info["tenant_id"] = chain.env.tenant
        job = collection_jobs.enqueue_refresh(
            session,
            collection_id=code or codes(chain.env)[0],
            actor_id="owner",
            trigger="schedule",
            tables=None,
        )
        job_id = job.id
    build_queued(chain)
    return job_id


def build_queued(chain) -> None:
    factory = chain.env.factory
    while True:
        with factory() as session:
            claimed = collection_jobs.claim_next_build(session)
            if claimed is None:
                session.commit()
                return
            claimed_id, reachable = claimed.id, reachable_for_job(session, claimed)
            session.commit()
        collection_builds.run_build(
            claimed_id,
            factory,
            data_root=chain.settings.data_root,
            reachable_space_ids=reachable,
            bind_execution=bind_runtime,
        )


class _OwnScheduler(SchedulerApp):
    sid: str

    def _pending_follows(self) -> list[tuple[str, str]]:
        collections, jobs = DatasetCollection.__table__, CollectionJob.__table__
        with self.session_factory() as session:
            own = set(
                session.scalars(
                    select(jobs.c.id).where(
                        jobs.c.collection_id.in_(
                            select(collections.c.id).where(collections.c.space_id == self.sid)
                        )
                    )
                )
            )
        return [(job, tenant) for job, tenant in super()._pending_follows() if job in own]


def scheduler(chain) -> SchedulerApp:
    app = _OwnScheduler.__new__(_OwnScheduler)
    app.settings = chain.settings
    app.session_factory = chain.env.factory
    app.scheduler = SimpleNamespace(get_job=lambda *_a: None)
    app.sid = chain.env.sid
    return app


def job_of(chain, job_id: str) -> CollectionJob:
    with chain.env.factory() as session:
        return session.get(CollectionJob, job_id)


def held(chain) -> dict:

    _, finance = codes(chain.env)
    with chain.env.factory() as session:
        session.info["tenant_id"] = chain.env.tenant
        row = session.get(SemanticModel, finance)
        bindings = session.get(CubeSnapshotSet, row.current_snapshot_set_id).bindings
        return {name: entry["version"] for name, entry in bindings.items()}


def version_of(chain, job_id: str, table_id: str = "orders") -> str:
    with chain.env.factory() as session:
        snapshot = session.get(CollectionSnapshot, job_of(chain, job_id).snapshot_id)
        return snapshot.tables[table_id]["version_id"]


def live(chain, extra: list[tuple[str, str, dict, dict]] | None = None) -> None:
    sales, finance = codes(chain.env)
    write_source(chain, "10.00")
    ship(
        chain.env,
        extra or [("dataset", sales, dataset(chain), {}), ("model", finance, model(chain), {})],
    )
    done = run(chain.env, request(chain.env))
    assert done.status == "succeeded", done.error


def deployed_job(chain, code: str | None = None) -> str:
    with chain.env.factory() as session:
        return session.scalar(
            select(CollectionJob.id)
            .where(
                CollectionJob.collection_id == (code or codes(chain.env)[0]),
                CollectionJob.deployment_id.is_not(None),
            )
            .order_by(CollectionJob.created_at.desc())
        )


def publication_refs(chain) -> set[tuple[str, str]]:
    _, finance = codes(chain.env)
    with chain.env.factory() as session:
        return {
            (r.source_id, r.version_id)
            for r in session.scalars(
                select(VersionReference).where(
                    VersionReference.kind == "publication", VersionReference.owner_id == finance
                )
            )
        }


def test_刷新后模型跟到同一修订的新版本_新版本挂上引用_旧版本放掉(chain) -> None:

    live(chain)
    first = version_of(chain, deployed_job(chain))
    assert held(chain) == {"orders": first}
    write_source(chain, "99.00")
    job_id = refresh(chain)
    publish(chain, job_id)
    scheduler(chain).follow_collection_refreshes()
    second = version_of(chain, job_id)
    job = job_of(chain, job_id)
    assert job.status == "success", job.error
    assert job.follow["stage"] == "done"
    _, finance = codes(chain.env)
    assert [(m["model_id"], m["status"], m["from_version"], m["to_version"])
            for m in job.follow["models"]] == [(finance, "advanced", 1, 2)]  # fmt: skip
    assert held(chain) == {"orders": second}
    asset = job_of(chain, job_id)
    with chain.env.factory() as session:
        snapshot = session.get(CollectionSnapshot, asset.snapshot_id)
        internal = snapshot.tables["orders"]["asset_id"]
    assert publication_refs(chain) == {(internal, second)}


def test_跟到的新版本过了保留期也不会被回收_模型照样能查(chain) -> None:

    live(chain)
    first = version_of(chain, deployed_job(chain))
    write_source(chain, "99.00")
    second_job = refresh(chain)
    publish(chain, second_job)
    scheduler(chain).follow_collection_refreshes()
    second = version_of(chain, second_job)
    assert held(chain) == {"orders": second}

    write_source(chain, "7.00", kind=pa.decimal128(20, 4))
    third_job = refresh(chain)
    publish(chain, third_job)
    scheduler(chain).follow_collection_refreshes()
    assert job_of(chain, third_job).status == "failed"
    assert held(chain) == {"orders": second}
    with chain.env.factory() as session:
        snapshot = session.get(CollectionSnapshot, job_of(chain, second_job).snapshot_id)
        internal = snapshot.tables["orders"]["asset_id"]
    far = datetime.now(timezone.utc) + timedelta(days=3650)
    with chain.env.factory() as session:
        session.info["tenant_id"] = chain.env.tenant
        current = versioning.current_version(session, internal).version_id
        assert current not in (first, second)

        with pytest.raises(AppError), session.begin_nested():
            versioning.delete_version(
                session,
                source_id=internal,
                version_id=second,
                root=chain.settings.data_root,
                now=far,
            )

        with session.begin_nested():
            versioning.delete_version(
                session,
                source_id=internal,
                version_id=first,
                root=chain.settings.data_root,
                now=far,
            )
        session.commit()
    _, finance = codes(chain.env)
    with chain.env.factory() as session:
        session.info["tenant_id"] = chain.env.tenant
        row = session.get(SemanticModel, finance)
        record = session.scalar(
            select(CubeModelArtifact.id).where(
                CubeModelArtifact.snapshot_set_id == row.current_snapshot_set_id,
                CubeModelArtifact.definition["semantic_model"].astext == finance,
            )
        )

        models.validate_snapshots(session, registry.fetch(session, record))


def test_暂存的版本和别的定义修订都不算_模型不往那里跟(chain) -> None:

    live(chain)
    first = version_of(chain, deployed_job(chain))
    sales, _ = codes(chain.env)
    with chain.env.factory.begin() as session:
        session.info["tenant_id"] = chain.env.tenant
        base = session.scalar(
            select(CollectionSnapshot).where(CollectionSnapshot.collection_id == sales)
        )
        for number, status, revision in ((5, "staged", 1), (6, "ready", 2)):
            tables = {
                "orders": {**base.tables["orders"], "version_id": f"v_fake_{number}"},
            }
            session.add(
                CollectionSnapshot(
                    collection_id=sales,
                    tenant_id=chain.env.tenant,
                    number=number,
                    definition_revision=revision,
                    trigger="schedule",
                    status=status,
                    tables=tables,
                    created_by="system",
                )
            )
            session.add(
                CubeSnapshotPublication(
                    source_id=tables["orders"]["asset_id"],
                    version_id=f"v_fake_{number}",
                    tables={},
                )
            )
    with chain.env.factory.begin() as session:
        session.info["tenant_id"] = chain.env.tenant
        results = models.follow_dataset(session, chain.settings, sales)
    assert [r.status for r in results] == ["unchanged"]
    assert held(chain) == {"orders": first}
    with chain.env.factory.begin() as session:
        session.info["tenant_id"] = chain.env.tenant
        session.execute(
            delete(CubeSnapshotPublication).where(
                CubeSnapshotPublication.version_id.in_(["v_fake_5", "v_fake_6"])
            )
        )


class _LoadingCube(FakeCube):
    loads: list[str] = []

    def load_response(self, _query, context) -> dict:
        _LoadingCube.loads.append(context.get("snapshotSetId") or "")
        return {"data": [{"revenue.n": 1}], "annotation": {"measures": {}, "dimensions": {}}}


def query_with_release(chain, monkeypatch, *, release_id: str | None) -> dict:

    _, finance = codes(chain.env)
    monkeypatch.setattr(execution, "CubeClient", _LoadingCube)
    body: dict = {"model_id": finance, "view": "revenue", "query": {"measures": ["revenue.n"]}}
    if release_id is not None:
        body["release_id"] = release_id
    response = chain.env.client.post("/api/v1/query", headers=chain.env.auth("owner"), json=body)
    return {"status": response.status_code, "body": response.json()}


def published_release(chain) -> tuple[str, str]:

    _, finance = codes(chain.env)
    with chain.env.factory() as session:
        session.info["tenant_id"] = chain.env.tenant
        row = session.get(SemanticModel, finance)
        return row.published_release_id, row.current_snapshot_set_id


def test_带当前发布编号取数_读的是跟随后的新数据(chain, monkeypatch) -> None:

    live(chain)
    write_source(chain, "99.00")
    job_id = refresh(chain)
    publish(chain, job_id)
    scheduler(chain).follow_collection_refreshes()
    assert job_of(chain, job_id).status == "success", job_of(chain, job_id).error
    release_id, current = published_release(chain)
    unpinned = query_with_release(chain, monkeypatch, release_id=None)
    pinned = query_with_release(chain, monkeypatch, release_id=release_id)
    assert unpinned["status"] == 200, unpinned
    assert pinned["status"] == 200, pinned
    assert unpinned["body"]["snapshot_set_id"] == current
    assert pinned["body"]["snapshot_set_id"] == current, "带当前发布编号取数读的不是跟随后的数据"
    assert pinned["body"]["release_id"] == release_id


def test_跟随两轮_部署那一版被回收后_带发布编号取数照样能查(chain, monkeypatch) -> None:

    live(chain)
    first = version_of(chain, deployed_job(chain))
    release_id, _ = published_release(chain)

    assert query_with_release(chain, monkeypatch, release_id=release_id)["status"] == 200
    for amount in ("99.00", "55.00"):
        write_source(chain, amount)
        job_id = refresh(chain)
        publish(chain, job_id)
        scheduler(chain).follow_collection_refreshes()
        assert job_of(chain, job_id).status == "success", job_of(chain, job_id).error
    with chain.env.factory() as session:
        internal = session.get(CollectionSnapshot, job_of(chain, job_id).snapshot_id).tables[
            "orders"
        ]["asset_id"]
    far = datetime.now(timezone.utc) + timedelta(days=2)
    with chain.env.factory.begin() as session:
        session.info["tenant_id"] = chain.env.tenant

        versioning.delete_version(
            session, source_id=internal, version_id=first, root=chain.settings.data_root, now=far
        )
    release_after, current = published_release(chain)
    assert release_after == release_id
    pinned = query_with_release(chain, monkeypatch, release_id=release_id)
    assert pinned["status"] == 200, pinned
    assert pinned["body"]["snapshot_set_id"] == current


def test_带发布编号的入口还读旧数据时_终点核对不让作业成功(chain, monkeypatch) -> None:

    live(chain)
    write_source(chain, "99.00")
    job_id = refresh(chain)
    publish(chain, job_id)
    original = execution._snapshot_set_for

    def stale(model, release, *, pinned):
        return release.snapshot_set_id if pinned else original(model, release, pinned=pinned)

    monkeypatch.setattr(execution, "_snapshot_set_for", stale)
    scheduler(chain).follow_collection_refreshes()
    job = job_of(chain, job_id)
    assert job.status == "failed"
    assert "带当前发布编号取数时" in job.error and "还在读第 1 版" in job.error, job.error


def test_带已被换掉的旧发布编号取数_照旧读旧发布自己那一版(chain, monkeypatch) -> None:

    renv = chain.env
    _, finance = codes(renv)
    live(chain)
    old_release, _ = published_release(chain)
    with renv.factory() as session:
        session.info["tenant_id"] = renv.tenant
        old_set = session.scalar(
            select(models.SemanticModelRelease.snapshot_set_id).where(
                models.SemanticModelRelease.id == old_release
            )
        )
    changed = model(chain)

    changed["native"]["cubes"][0]["dimensions"].append(
        {"name": "label", "sql": '"name"', "type": "string"}
    )
    ship(renv, [("model", finance, changed, {})])
    done = run(renv, request(renv))
    assert done.status == "succeeded", done.error
    new_release, _ = published_release(chain)
    assert new_release != old_release
    pinned = query_with_release(chain, monkeypatch, release_id=old_release)
    assert pinned["status"] == 200, pinned
    assert pinned["body"]["release_id"] == old_release
    assert pinned["body"]["snapshot_set_id"] == old_set


def test_同一修订下列类型变了_不切_作业失败并写明哪张表哪一列(chain) -> None:

    live(chain)
    first = version_of(chain, deployed_job(chain))
    write_source(chain, "7.00", kind=pa.decimal128(20, 4))
    job_id = refresh(chain)
    publish(chain, job_id)
    scheduler(chain).follow_collection_refreshes()
    job = job_of(chain, job_id)
    assert job.status == "failed"
    assert "模型切换这一步失败" in job.error and "amount" in job.error, job.error
    assert "orders" in job.error and "第 2 版数据已生成可用" in job.error, job.error
    [result] = job.follow["models"]
    assert result["status"] == "blocked" and "类型" in result["reason"], result

    assert held(chain) == {"orders": first}
    with chain.env.factory() as session:
        assert session.get(CollectionSnapshot, job.snapshot_id).status == "ready"


def test_最后一张表的副本晚于整版可用才发布_模型最终仍切过去(chain) -> None:

    sales, finance = codes(chain.env)
    live(
        chain,
        [
            ("dataset", sales, dataset(chain, tables=("orders", "extra")), {}),
            ("model", finance, model(chain), {}),
        ],
    )
    first = version_of(chain, deployed_job(chain))
    write_source(chain, "99.00")
    job_id = refresh(chain)
    publish(chain, job_id, only={"orders"})
    app = scheduler(chain)
    app.follow_collection_refreshes()
    job = job_of(chain, job_id)

    assert job.status == "running" and job.follow["stage"] == "replicas", job.follow
    assert "extra" in job.follow["waiting"]
    assert held(chain) == {"orders": first}

    with chain.env.factory.begin() as session:
        session.info["tenant_id"] = chain.env.tenant
        models.refresh_current_snapshots(session, chain.settings)
    assert held(chain) == {"orders": first}

    with chain.env.factory.begin() as session:
        collection_jobs.reclaim_stale_builds(
            session, now=datetime.now(timezone.utc) + timedelta(hours=1)
        )
    assert job_of(chain, job_id).status == "running"
    publish(chain, job_id)
    app.follow_collection_refreshes()
    job = job_of(chain, job_id)
    assert job.status == "success", job.error
    assert held(chain) == {"orders": version_of(chain, job_id)}

    app.follow_collection_refreshes()
    assert job_of(chain, job_id).follow == job.follow


def test_副本一直发布不出来_超时记失败并写明卡在发布这一步(chain) -> None:
    live(chain)
    first = version_of(chain, deployed_job(chain))
    write_source(chain, "99.00")
    job_id = refresh(chain)
    later = datetime.now(timezone.utc) + timedelta(
        seconds=chain.settings.collection_follow_timeout_seconds + 60
    )
    with chain.env.factory.begin() as session:
        session.info["tenant_id"] = chain.env.tenant
        job = session.get(CollectionJob, job_id)
        models.advance_follow(session, chain.settings, job, datetime.now(timezone.utc))
        assert job.status == "running"
        models.advance_follow(session, chain.settings, job, later)
    job = job_of(chain, job_id)
    assert job.status == "failed"
    assert "发布到查询库这一步没有完成" in job.error and "orders" in job.error, job.error
    assert held(chain) == {"orders": first}


def unfinished_jobs(chain, code: str | None = None) -> list[str]:

    with chain.env.factory() as session:
        return list(
            session.scalars(
                select(CollectionJob.id).where(
                    CollectionJob.collection_id == (code or codes(chain.env)[0]),
                    CollectionJob.status.in_(("queued", "running")),
                )
            )
        )


def assert_not_blocking(chain) -> None:

    from modules.data_platform import collection_snapshots

    sales, _ = codes(chain.env)
    assert unfinished_jobs(chain) == []
    with chain.env.factory() as session:
        session.info["tenant_id"] = chain.env.tenant
        assert not collection_snapshots._building(session, sales)
        assert sales not in models._following_collections(session)

    with chain.env.factory.begin() as session:
        session.info["tenant_id"] = chain.env.tenant
        again = collection_jobs.enqueue_refresh(
            session, collection_id=sales, actor_id="owner", trigger="schedule", tables=None
        ).id
    build_queued(chain)
    assert job_of(chain, again).status in ("running", "success"), job_of(chain, again).error
    assert job_of(chain, again).snapshot_id is not None


def test_每轮都抛意外异常_超时后作业照样有结局_不再挡后面的刷新(chain, monkeypatch) -> None:

    live(chain)
    write_source(chain, "99.00")
    job_id = refresh(chain)
    publish(chain, job_id)

    def broken(_session):
        raise RuntimeError("模拟：读部署状态时库连接断了")

    monkeypatch.setattr(models, "_deploying_collections", broken)
    app = scheduler(chain)
    app.follow_collection_refreshes()
    job = job_of(chain, job_id)
    assert job.status == "running"
    assert "模拟：读部署状态时库连接断了" in job.follow["waiting"], job.follow

    app.settings = chain.settings.model_copy(update={"collection_follow_timeout_seconds": 0})
    app.follow_collection_refreshes()
    job = job_of(chain, job_id)
    assert job.status == "failed", job.follow
    assert "模拟：读部署状态时库连接断了" in job.error and "仍未完成" in job.error, job.error
    monkeypatch.undo()
    assert_not_blocking(chain)


def test_一个模型跟随时抛意外异常_只它记失败_别的模型照切(chain, monkeypatch) -> None:

    renv = chain.env
    sales, finance = codes(renv)
    second = finance + "_b"
    production = renv.ok("GET", "/environments")[0]
    renv.ok(
        "PUT",
        "/environments/production",
        json={
            "row_policies": {finance: {"unrestricted": True}, second: {"unrestricted": True}},
            "expected_revision": production["revision"],
        },
    )
    live(
        chain,
        [
            ("dataset", sales, dataset(chain), {}),
            ("model", finance, model(chain), {}),
            ("model", second, model(chain) | {"id": second, "name": "跟随二"}, {}),
        ],
    )
    first = version_of(chain, deployed_job(chain))
    write_source(chain, "99.00")
    job_id = refresh(chain)
    publish(chain, job_id)
    original = models._advance

    def flaky(session, settings, row, **kwargs):
        if row.id == finance:
            raise ValueError("模拟：构造草稿时校验失败")
        return original(session, settings, row, **kwargs)

    monkeypatch.setattr(models, "_advance", flaky)
    scheduler(chain).follow_collection_refreshes()
    job = job_of(chain, job_id)
    assert job.status == "failed", job.follow
    outcome = {m["model_id"]: m for m in job.follow["models"]}
    assert outcome[finance]["status"] == "blocked"
    assert "模拟：构造草稿时校验失败" in outcome[finance]["reason"]
    assert outcome[second]["status"] == "advanced", outcome[second]
    assert f"模型 {finance}" in job.error and second not in job.error, job.error
    second_version = version_of(chain, job_id)
    with renv.factory() as session:
        session.info["tenant_id"] = renv.tenant
        for model_id, expected in ((finance, first), (second, second_version)):
            row = session.get(SemanticModel, model_id)
            bindings = session.get(CubeSnapshotSet, row.current_snapshot_set_id).bindings
            assert bindings["orders"]["version"] == expected, model_id
    monkeypatch.undo()
    assert_not_blocking(chain)


def replica(chain, source_id: str, version_id: str) -> dict:
    return {
        source_id: {
            "schema": "snap",
            "table": source_id,
            "columns": ["id", "name"],
            "snapshot_id": hashlib.sha256(f"{source_id}|{version_id}".encode()).hexdigest(),
        }
    }


def test_直接绑表资产的模型_兜底扫那一刻模型行被锁_之后仍会跟上(chain, monkeypatch) -> None:

    from modules.data_platform import cube_snapshot, snapshot_readers

    renv = chain.env
    _, finance = codes(renv)
    first = write_source(chain, "10.00")
    with renv.factory.begin() as session:
        session.add(
            CubeSnapshotPublication(
                source_id=chain.source, version_id=first, tables=replica(chain, chain.source, first)
            )
        )
    direct = model(chain) | {"bindings": {"orders": {"dataset_id": chain.source}}}
    ship(renv, [("model", finance, direct, {})])
    done = run(renv, request(renv))
    assert done.status == "succeeded", done.error
    assert held(chain) == {"orders": first}

    second = write_source(chain, "99.00")
    app = scheduler(chain)
    app.settings = chain.settings.model_copy(
        update={"cube_snapshot_database_url": chain.settings.database_url}
    )

    def fake_publish(_engine, source_id, version_id, _directory, reader_role):
        if source_id != chain.source:
            raise RuntimeError("不是这条用例的版本")
        return replica(chain, source_id, version_id)

    monkeypatch.setattr(cube_snapshot, "publish_query_snapshot", fake_publish)
    monkeypatch.setattr(snapshot_readers, "reader_role", lambda *_a: "reader")

    def tick() -> None:

        app.publish_cube_snapshots()
        periodic = getattr(app, "refresh_published_models", None)
        if periodic is not None:
            periodic()

    with renv.factory() as locker:
        locker.execute(
            select(SemanticModel.__table__.c.id)
            .where(SemanticModel.__table__.c.id == finance)
            .with_for_update()
        )
        for _ in range(5):
            tick()
            with renv.factory() as session:
                if session.get(CubeSnapshotPublication, (chain.source, second)) is not None:
                    break
        with renv.factory() as session:
            assert session.get(CubeSnapshotPublication, (chain.source, second)) is not None
        assert held(chain) == {"orders": first}
        locker.rollback()
    for _ in range(3):
        tick()
    assert held(chain) == {"orders": second}, "放锁之后模型应当被兜底扫跟上"
    assert publication_refs(chain) == {(chain.source, second)}


def test_切模型之前被取消_兜底扫不替它把模型切过去_下一次成功的刷新照常跟(chain) -> None:

    live(chain)
    first = version_of(chain, deployed_job(chain))
    write_source(chain, "99.00")
    job_id = refresh(chain)
    publish(chain, job_id)
    with chain.env.factory.begin() as session:
        session.get(CollectionJob, job_id).cancel_requested = True
    app = scheduler(chain)
    app.follow_collection_refreshes()
    job = job_of(chain, job_id)
    assert job.status == "cancelled" and "模型没有切换" in job.error, job.error
    app.refresh_published_models()
    assert held(chain) == {"orders": first}, "被取消的那一版不能被兜底扫悄悄切过去"

    write_source(chain, "55.00")
    third = refresh(chain)
    publish(chain, third)
    app.follow_collection_refreshes()
    assert job_of(chain, third).status == "success", job_of(chain, third).error
    assert held(chain) == {"orders": version_of(chain, third)}
    app.refresh_published_models()
    assert held(chain) == {"orders": version_of(chain, third)}


def test_副本超时失败后_副本齐了兜底扫照样切过去_作业上的话不说没切(chain) -> None:

    live(chain)
    write_source(chain, "99.00")
    job_id = refresh(chain)
    app = scheduler(chain)
    app.settings = chain.settings.model_copy(update={"collection_follow_timeout_seconds": 0})
    app.follow_collection_refreshes()
    job = job_of(chain, job_id)
    assert job.status == "failed"
    assert "模型没有切换" not in job.error and "兜底" in job.error, job.error
    publish(chain, job_id)
    app.refresh_published_models()
    assert held(chain) == {"orders": version_of(chain, job_id)}


def test_没有已发布模型绑着的数据集_刷新照旧直接成功(chain) -> None:

    sales, _ = codes(chain.env)
    write_source(chain, "10.00")
    ship(chain.env, [("dataset", sales, dataset(chain), {})])
    assert run(chain.env, request(chain.env)).status == "succeeded"
    job_id = refresh(chain)
    job = job_of(chain, job_id)
    assert job.status == "success" and job.follow is None


def test_模型绑两个数据集_只刷新其中一个_只那个绑定前移(chain) -> None:

    sales, finance = codes(chain.env)
    other = sales + "_b"
    live(
        chain,
        [
            ("dataset", sales, dataset(chain), {}),
            ("dataset", other, dataset(chain, code=other), {}),
            ("model", finance, model(chain, {"orders": sales, "items": other}), {}),
        ],
    )
    start = held(chain)
    write_source(chain, "99.00")

    other_job = refresh(chain, other)
    publish(chain, other_job)
    scheduler(chain).follow_collection_refreshes()
    assert job_of(chain, other_job).status == "success", job_of(chain, other_job).error
    after_other = held(chain)
    assert after_other["orders"] == start["orders"]
    assert after_other["items"] == version_of(chain, other_job) != start["items"]

    write_source(chain, "55.00")
    sales_job = refresh(chain, sales)
    publish(chain, sales_job)
    scheduler(chain).follow_collection_refreshes()
    assert job_of(chain, sales_job).status == "success", job_of(chain, sales_job).error
    assert held(chain) == {"orders": version_of(chain, sales_job), "items": after_other["items"]}
    with chain.env.factory() as session:
        session.info["tenant_id"] = chain.env.tenant
        row = session.get(SemanticModel, finance)
        record = session.scalar(
            select(CubeModelArtifact.id).where(
                CubeModelArtifact.snapshot_set_id == row.current_snapshot_set_id,
                CubeModelArtifact.definition["semantic_model"].astext == finance,
            )
        )
        models.validate_snapshots(session, registry.fetch(session, record))


def test_跟随说没变_但模型其实还在旧版本_作业照样记失败(chain, monkeypatch) -> None:

    live(chain)
    write_source(chain, "99.00")
    job_id = refresh(chain)
    publish(chain, job_id)
    _, finance = codes(chain.env)
    monkeypatch.setattr(
        models,
        "follow_dataset",
        lambda *_a, **_k: [models.ModelFollow(model_id=finance, status="unchanged")],
    )
    scheduler(chain).follow_collection_refreshes()
    job = job_of(chain, job_id)
    assert job.status == "failed"
    assert "还在读第 1 版，没有切到第 2 版" in job.error, job.error


def test_部署进行中来了一次定时刷新_刷新等部署结束_切换后模型和内部表当前版本一致(chain) -> None:

    renv = chain.env
    sales, finance = codes(renv)
    live(chain)
    write_source(chain, "99.00")
    ship(renv, [("model", finance, model(chain) | {"name": "跟随（改名）"}, {})])
    deployment_id = request(renv)
    with renv.factory.begin() as session:
        session.info["tenant_id"] = renv.tenant
        refresh_id = collection_jobs.enqueue_refresh(
            session, collection_id=sales, actor_id="owner", trigger="schedule", tables=None
        ).id
    app = scheduler(chain)
    settings = chain.settings
    for _ in range(20):
        build_queued(chain)
        assert job_of(chain, refresh_id).status == "queued", "部署进行中，刷新不能被领走"
        app.follow_collection_refreshes()
        if deploy.advance(renv.factory, settings, deployment_id):
            break

    with renv.factory() as session:
        done = session.get(CodeDeployment, deployment_id)
        assert done.status == "succeeded", done.error

    build_queued(chain)
    publish(chain, refresh_id)
    app.follow_collection_refreshes()
    job = job_of(chain, refresh_id)
    assert job.status == "success", job.error
    with renv.factory() as session:
        session.info["tenant_id"] = renv.tenant
        snapshot = session.get(CollectionSnapshot, job.snapshot_id)
        internal = snapshot.tables["orders"]["asset_id"]
        current = versioning.current_version(session, internal).version_id
    assert held(chain) == {"orders": current} == {"orders": snapshot.tables["orders"]["version_id"]}


def test_刷新已经构建完_这时来了部署_切模型等部署结束再做(chain) -> None:

    renv = chain.env
    live(chain)
    write_source(chain, "99.00")
    job_id = refresh(chain)
    publish(chain, job_id)
    deployment_id = request(renv)
    app = scheduler(chain)
    app.follow_collection_refreshes()
    job = job_of(chain, job_id)
    assert job.status == "running" and job.follow["stage"] == "models", job.follow
    assert "部署" in job.follow["waiting"]
    assert job_of(chain, job_id).follow["models"] == []
    done = run(renv, deployment_id)
    assert done.status == "succeeded", done.error
    app.follow_collection_refreshes()
    job = job_of(chain, job_id)
    assert job.status == "success", job.error
    with renv.factory() as session:
        session.info["tenant_id"] = renv.tenant
        snapshot = session.get(CollectionSnapshot, job.snapshot_id)
        internal = snapshot.tables["orders"]["asset_id"]
        current = versioning.current_version(session, internal).version_id
    assert held(chain) == {"orders": current} == {"orders": snapshot.tables["orders"]["version_id"]}


def test_结构检查_旧版本整列为空时不比类型_新版本整列为空且类型不同照拦(tmp_path) -> None:

    def write(name: str, column: pa.Array) -> str:
        path = tmp_path / f"{name}.parquet"
        pq.write_table(pa.table({"id": pa.array([1, 2], pa.int64()), "name": column}), path)
        return str(path)

    empty_int = write("empty_int", pa.array([None, None], pa.int64()))
    texts = write("texts", pa.array(["a", "b"]))
    empty_text = write("empty_text", pa.array([None, None], pa.string()))
    ints = write("ints", pa.array([1, 2], pa.int64()))
    assert models._structure_diff(empty_int, texts) == []
    assert models._structure_diff(texts, empty_int) == ["列 name 的类型 string → int64"]
    assert models._structure_diff(ints, texts) == ["列 name 的类型 int64 → string"]
    assert models._structure_diff(texts, empty_text) == []


@pytest.fixture
def replicas(chain, monkeypatch):

    from modules.data_platform import analytical_snapshot, cube_snapshot, snapshot_readers

    published: set[str] = set()
    real = cube_snapshot.publish_query_snapshot
    engine = create_engine(chain.settings.database_url)

    def own(_engine, source_id, *args, **kwargs):
        with chain.env.factory() as session:
            session.info["tenant_id"] = chain.env.tenant
            snapshots = session.scalars(
                select(CollectionSnapshot).where(
                    CollectionSnapshot.collection_id == codes(chain.env)[0]
                )
            )
            mine = {t["asset_id"] for s in snapshots for t in (s.tables or {}).values()}
        if source_id not in mine:
            raise RuntimeError("不是这条用例的版本")
        published.add(source_id)
        return real(_engine, source_id, *args, **kwargs)

    monkeypatch.setattr(cube_snapshot, "publish_query_snapshot", own)
    monkeypatch.setattr(snapshot_readers, "reader_role", lambda *_a: "")
    app = scheduler(chain)
    app.settings = chain.settings.model_copy(
        update={"cube_snapshot_database_url": chain.settings.database_url}
    )

    def location(job_id: str) -> dict:
        with chain.env.factory() as session:
            item = session.get(CollectionSnapshot, job_of(chain, job_id).snapshot_id).tables[
                "orders"
            ]
            key = (item["asset_id"], item["version_id"])
            return session.get(CubeSnapshotPublication, key).tables[item["asset_id"]]

    def start(amount: str, kind: pa.DataType) -> dict:
        sales, finance = codes(chain.env)
        write_source(chain, amount, kind=kind)
        ship(
            chain.env,
            [("dataset", sales, dataset(chain), {}), ("model", finance, model(chain), {})],
        )
        deployment_id = request(chain.env)
        for _ in range(20):
            if deploy.advance(chain.env.factory, app.settings, deployment_id):
                break
            build_queued(chain)
            app.publish_cube_snapshots()
        with chain.env.factory() as session:
            done = session.get(CodeDeployment, deployment_id)
            assert done.status == "succeeded", done.error
        return location(deployed_job(chain))

    def follow(amount: str, kind: pa.DataType) -> tuple[CollectionJob, dict]:
        write_source(chain, amount, kind=kind)
        job_id = refresh(chain)
        tick()
        return job_of(chain, job_id), location(job_id)

    def tick() -> None:
        app.publish_cube_snapshots()
        app.follow_collection_refreshes()

    yield SimpleNamespace(
        start=start,
        follow=follow,
        tick=tick,
        retry_now=analytical_snapshot._retry_after.clear,
        engine=engine,
    )
    with engine.begin() as conn:
        for source_id in published:
            schema = analytical_snapshot.namespace(source_id)
            conn.execute(text(f'DROP SCHEMA IF EXISTS "{schema}" CASCADE'))
    engine.dispose()


def test_只有DECIMAL精度变了_升级前发布的模型不用重发就跟上_中间一版全是整数也一样(
    chain, replicas
) -> None:

    first = replicas.start("1.50", pa.decimal128(3, 2))
    parent = f'"{first["schema"]}"."{first["table"]}"'

    with replicas.engine.begin() as conn:
        conn.execute(text(f"ALTER TABLE {parent} ALTER COLUMN amount TYPE NUMERIC(3,2)"))
        conn.execute(
            text(
                f'UPDATE "{first["schema"]}".__shuzi_snapshots SET tables = '
                "(SELECT jsonb_object_agg(key, value - 'numeric') FROM jsonb_each(tables))"
            )
        )
    with chain.env.factory.begin() as session:
        for row in session.scalars(
            select(CubeSnapshotPublication).where(
                CubeSnapshotPublication.version_id == version_of(chain, deployed_job(chain))
            )
        ):
            row.tables = {
                name: {k: v for k, v in item.items() if k != "numeric"}
                for name, item in row.tables.items()
            }
    expected = {first["snapshot_id"]: "1.50"}
    for amount, kind in [
        ("12345678.5000", pa.decimal128(12, 4)),
        ("7", pa.int64()),
        ("2.25", pa.decimal128(3, 2)),
        ("1.5", pa.decimal128(2, 1)),
    ]:
        job, location = replicas.follow(amount, kind)
        assert job.status == "success", job.error
        assert held(chain) == {"orders": version_of(chain, job.id)}
        assert location["table"] == first["table"]
        expected[location["snapshot_id"]] = amount
    with replicas.engine.connect() as conn:
        rows = conn.execute(text(f"SELECT __shuzi_snapshot_id, amount::text FROM {parent}")).all()
    assert dict(tuple(row) for row in rows) == expected


def test_整数列第一次出现小数_表里放不下_模型照旧停住并写明原因(chain, replicas) -> None:
    first = replicas.start("7", pa.int64())
    version = held(chain)
    job, location = replicas.follow("7.5", pa.decimal128(2, 1))
    assert job.status == "failed" and "重新发布" in job.error, job.error
    assert location["table"] != first["table"]
    assert held(chain) == version

    with chain.env.factory() as session:
        sql = (Path(__file__).parents[1] / "scripts" / "stalled_models.sql").read_text()
        rows = session.connection().exec_driver_sql(sql).mappings().all()
    [row] = [r for r in rows if r["model"] == codes(chain.env)[1]]
    assert row["cube"] == "orders" and row["structure_changed"] is True


def test_有查询占着表时副本推迟_作业写明在等什么_读完自动跟上(chain, replicas) -> None:

    first = replicas.start("1.50", pa.decimal128(3, 2))
    version = held(chain)
    parent = f'"{first["schema"]}"."{first["table"]}"'
    with replicas.engine.begin() as conn:
        conn.execute(text(f"ALTER TABLE {parent} ALTER COLUMN amount TYPE NUMERIC(3,2)"))
    with replicas.engine.connect() as slow:
        slow.execute(text(f"SELECT count(*) FROM {parent}"))
        write_source(chain, "12345678.5", kind=pa.decimal128(9, 1))
        job_id = refresh(chain)
        replicas.tick()
        job = job_of(chain, job_id)
        assert job.status == "running" and job.follow["stage"] == "replicas"
        assert "有查询正在读这张表" in job.follow["waiting"], job.follow
        assert held(chain) == version
        slow.rollback()
    replicas.retry_now()
    replicas.tick()
    job = job_of(chain, job_id)
    assert job.status == "success", job.error
    assert held(chain) == {"orders": version_of(chain, job_id)}
