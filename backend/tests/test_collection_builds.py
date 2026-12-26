from __future__ import annotations

import shutil
import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path
from typing import Any

import pyarrow.parquet as pq
import pytest
from sqlalchemy import delete, select

from contracts.errors import ConflictError
from tests.test_api import (
    _auth,
    _collection_draft,
    _drain_collection_jobs,
    admin_token,  # noqa: F401
    api_env,  # noqa: F401
    client,  # noqa: F401
    viewer_token,  # noqa: F401
)

pytestmark = pytest.mark.integration


def _sql_entry(
    table_id: str, sql: str, inputs: tuple[str, ...] = (), *, grain=("id",)
) -> dict[str, Any]:
    return {
        "id": table_id,
        "name": f"表{table_id}",
        "description": "",
        "source": {
            "kind": "sql",
            "sql": sql,
            "inputs": [{"alias": f"in_{i}", "table_id": i} for i in inputs],
            "externals": [],
        },
        "prep_steps": [],
        "columns": [
            {"column": "id", "type": "string", "nullable": False},
            {"column": "amount", "type": "decimal", "precision": 38, "scale": 6},
        ],
        "grain": list(grain),
        "storage_mode": "materialized",
    }


A = _sql_entry("a", "SELECT 'x' AS id, CAST('1.000001' AS DECIMAL(38,6)) AS amount")
B = _sql_entry("b", "SELECT id, amount * 2 AS amount FROM in_a", ("a",))
C = _sql_entry("c", "SELECT 'y' AS id, CAST('3' AS DECIMAL(38,6)) AS amount")

A_WIDE = _sql_entry(
    "a", "SELECT 'x' AS id, CAST('1.000001' AS DECIMAL(38,6)) AS amount, 'e' AS extra"
)


class World:
    def __init__(self, env: dict[str, Any]) -> None:
        self.factory = env["factory"]
        self.source_id = env["source_id"]
        self.cid = f"ds_build_{uuid.uuid4().hex[:8]}"

    def create(self, *tables: dict) -> None:
        from db.models import DatasetCollection

        with self.factory() as s:
            s.add(
                DatasetCollection(
                    id=self.cid,
                    tenant_id="default",
                    draft=_collection_draft(self.cid, list(tables)),
                    draft_revision=1,
                )
            )
            s.commit()
        _drain_collection_jobs(self.factory)

    def save(self, *tables: dict) -> None:
        from db.models import DatasetCollection

        with self.factory() as s:
            record = s.get(DatasetCollection, self.cid)
            record.draft = _collection_draft(self.cid, list(tables))
            record.draft_revision += 1
            s.commit()

    def publish(self, retry_of: str | None = None) -> str:
        from modules.data_platform import collection_jobs

        with self.factory() as s:
            job = collection_jobs.enqueue(
                s, collection_id=self.cid, kind="publish", actor_id="tester", retry_of=retry_of
            )
            s.commit()
            return job.id

    def refresh(self, tables: list[str] | None, retry_of: str | None = None) -> str:
        from modules.data_platform import collection_jobs

        with self.factory() as s:
            job = collection_jobs.enqueue_refresh(
                s,
                collection_id=self.cid,
                actor_id="tester",
                trigger="manual",
                tables=tables,
                retry_of=retry_of,
            )
            s.commit()
            return job.id

    def run(self) -> None:
        _drain_collection_jobs(self.factory)

    def job(self, job_id: str):
        from db.models import CollectionJob

        with self.factory() as s:
            return s.get(CollectionJob, job_id)

    def snapshots(self):
        from db.models import CollectionSnapshot

        with self.factory() as s:
            return list(
                s.scalars(
                    select(CollectionSnapshot)
                    .where(CollectionSnapshot.collection_id == self.cid)
                    .order_by(CollectionSnapshot.number)
                )
            )

    def collection(self):
        from db.models import DatasetCollection

        with self.factory() as s:
            return s.get(DatasetCollection, self.cid)

    def registered_columns(self, table_id: str) -> list[str]:

        from db.models import TableAsset
        from modules.data_platform.materialize import internal_asset_id

        with self.factory() as s:
            asset = s.get(TableAsset, internal_asset_id(self.cid, table_id))
            return [c["column"] for c in asset.columns]

    def current_versions(self) -> dict[str, str]:

        from db.models import DataVersion, TableAsset

        with self.factory() as s:
            rows = s.execute(
                select(TableAsset.id, DataVersion.version_id)
                .join(DataVersion, DataVersion.source_id == TableAsset.id)
                .where(TableAsset.owner_dataset_id == self.cid, DataVersion.is_current.is_(True))
            )
            return {asset: version for asset, version in rows}

    def cleanup(self) -> None:
        from core.settings import get_settings
        from db.models import (
            CollectionJob,
            CollectionOutput,
            CollectionRevision,
            CollectionSnapshot,
            DatasetCollection,
            DataVersion,
            TableAsset,
        )

        with self.factory() as s:
            s.info["include_recycled"] = True
            assets = [
                a.id
                for a in s.scalars(
                    select(TableAsset).where(TableAsset.owner_dataset_id == self.cid)
                )
            ]
            for model, column in (
                (CollectionSnapshot, CollectionSnapshot.collection_id),
                (CollectionOutput, CollectionOutput.collection_id),
                (CollectionJob, CollectionJob.collection_id),
                (CollectionRevision, CollectionRevision.collection_id),
            ):
                s.execute(delete(model).where(column == self.cid))
            from db.recycle_models import RecycleEntry
            from modules.data_platform import version_references

            for entry_id in s.scalars(
                select(RecycleEntry.id).where(RecycleEntry.resource_id == self.cid)
            ).all():
                version_references.release(s, kind="recycle", owner_id=entry_id)
            s.execute(delete(RecycleEntry).where(RecycleEntry.resource_id == self.cid))
            s.execute(delete(DataVersion).where(DataVersion.source_id.in_(assets)))
            s.execute(delete(TableAsset).where(TableAsset.id.in_(assets)))
            s.execute(delete(DatasetCollection).where(DatasetCollection.id == self.cid))
            s.commit()
        for asset in assets:
            shutil.rmtree(Path(get_settings().data_root) / asset, ignore_errors=True)


@pytest.fixture
def world(api_env):  # noqa: F811
    w = World(api_env)
    yield w
    w.cleanup()


def _job_record(job):

    from contracts.dataset_collection import CollectionJobRecord

    return CollectionJobRecord(
        job_id=job.id,
        collection_id=job.collection_id,
        kind=job.kind,
        table_id=job.table_id,
        status=job.status,
        result=job.result,
        error=job.error,
    )


def _fail_once(monkeypatch, table_id: str) -> list[str]:

    from modules.data_platform import collection_builds

    real = collection_builds.write_table_version
    calls: list[str] = []

    def flaky(session, **kwargs):
        calls.append(kwargs["entry"].id)
        if kwargs["entry"].id == table_id and calls.count(table_id) == 1:
            from contracts.errors import ConflictError

            raise ConflictError("模拟数据库超时")
        return real(session, **kwargs)

    monkeypatch.setattr(collection_builds, "write_table_version", flaky)
    return calls


C_NEW = _sql_entry("c", "SELECT 'w' AS id, CAST('8' AS DECIMAL(38,6)) AS amount")


def _publish_fails_on_c(world, monkeypatch):

    world.create(A, C)
    world.publish()
    world.run()
    calls = _fail_once(monkeypatch, "c")
    world.save(A_WIDE, C_NEW)
    current, draft = world.current_versions(), world.collection().draft
    job = world.publish()
    world.run()
    assert world.job(job).status == "failed"
    failed = world.snapshots()[-1]
    assert failed.status == "failed" and failed.tables["a"]["origin"] == "built"
    assert world.current_versions() == current
    assert world.collection().draft == draft
    assert world.collection().published_revision == 1
    return failed, calls


def test_首次发布生成全部表并切发布(world) -> None:
    from core.settings import get_settings
    from modules.data_platform.collection_snapshots import table_path

    world.create(A, B, C)
    job = world.job(world.publish())
    world.run()
    job = world.job(job.id)
    assert job.status == "success", job.error
    [snap] = world.snapshots()
    assert (snap.number, snap.status, snap.trigger) == (1, "ready", "publish")
    assert {t: v["origin"] for t, v in snap.tables.items()} == {
        "a": "built",
        "b": "built",
        "c": "built",
    }
    assert world.collection().published_revision == 1
    b = pq.read_table(table_path(get_settings().data_root, snap.tables["b"]))
    assert b.column("amount")[0].as_py() == Decimal("2.000002")
    assert _job_record(job).result.published_revision == 1
    assert (job.progress["done"], job.progress["total"]) == (3, 3)


def test_文件的可空性按声明写_不随数据统计变(world) -> None:

    from core.settings import get_settings
    from modules.data_platform.collection_snapshots import table_path

    entry = _sql_entry("a", "SELECT 'x' AS id, '5' AS n, CAST(1 AS DECIMAL(38,6)) AS amount")
    entry["columns"].insert(1, {"column": "n", "type": "integer", "nullable": False})
    entry["prep_steps"] = [
        {"id": "cast_n", "kind": "cast_column", "column": "n", "type": "integer"}
    ]
    world.create(entry)
    job = world.publish()
    world.run()
    assert world.job(job).status == "success", world.job(job).error
    [snap] = world.snapshots()
    schema = pq.read_schema(table_path(get_settings().data_root, snap.tables["a"]))
    assert {f.name: f.nullable for f in schema} == {"id": False, "n": False, "amount": True}


def test_再发布只重算改动的表和下游(world) -> None:
    world.create(A, B, C)
    world.publish()
    world.run()
    world.save(_sql_entry("a", "SELECT 'z' AS id, CAST('5' AS DECIMAL(38,6)) AS amount"), B, C)
    world.publish()
    world.run()
    first, second = world.snapshots()
    assert second.status == "ready"
    assert {t: v["origin"] for t, v in second.tables.items()} == {
        "a": "built",
        "b": "cascade",
        "c": "reused",
    }
    assert second.tables["c"]["version_id"] == first.tables["c"]["version_id"]
    assert second.tables["c"]["from_number"] == 1


def test_发布只改引用表_读它的物化表按新定义重算(world) -> None:

    from core.settings import get_settings
    from modules.data_platform.collection_snapshots import table_path

    m = {**_sql_entry("m", "SELECT id, amount FROM in_a", ("a",)), "storage_mode": "query_ref"}
    c = _sql_entry("c", "SELECT id, amount FROM in_m", ("m",))
    world.create(A, m, c)
    world.publish()
    world.run()
    times_ten = {
        **m,
        "source": {**m["source"], "sql": "SELECT id, amount * 10 AS amount FROM in_a"},
    }
    world.save(A, times_ten, c)
    job = world.publish()
    world.run()
    assert world.job(job).status == "success", world.job(job).error
    _, second = world.snapshots()
    assert {t: v["origin"] for t, v in second.tables.items()} == {"a": "reused", "c": "cascade"}
    data = pq.read_table(table_path(get_settings().data_root, second.tables["c"]))
    assert data.column("amount")[0].as_py() == Decimal("10.000010")


def test_一张表失败整体失败上一版继续用_重试只跑失败的(world, monkeypatch) -> None:
    from modules.data_platform import collection_builds

    world.create(A, C)
    world.publish()
    world.run()
    world.save(
        _sql_entry("a", "SELECT 'q' AS id, CAST('7' AS DECIMAL(38,6)) AS amount"),
        _sql_entry("c", "SELECT 'w' AS id, CAST('8' AS DECIMAL(38,6)) AS amount"),
    )
    real = collection_builds.write_table_version
    calls: list[str] = []

    def flaky(session, **kwargs):
        calls.append(kwargs["entry"].id)
        if kwargs["entry"].id == "c" and calls.count("c") == 1:
            from contracts.errors import ConflictError

            raise ConflictError("模拟数据库超时")
        return real(session, **kwargs)

    monkeypatch.setattr(collection_builds, "write_table_version", flaky)
    current, draft = world.current_versions(), world.collection().draft
    job_id = world.publish()
    world.run()
    job = world.job(job_id)
    assert job.status == "failed" and "表c" in job.error and "模拟数据库超时" in job.error
    failed = world.snapshots()[-1]
    assert failed.status == "failed" and "c" in failed.failed_tables
    assert world.collection().published_revision == 1

    assert world.current_versions() == current
    assert world.collection().draft == draft
    retry = world.publish(retry_of=failed.id)
    world.run()
    assert world.job(retry).status == "success", world.job(retry).error
    assert calls == ["a", "c", "c"]
    assert world.collection().published_revision == 2


def test_部分刷新勾了上游下游跟着重算(world) -> None:
    world.create(A, B, C)
    world.publish()
    world.run()
    job = world.refresh(["a"])
    world.run()
    assert world.job(job).status == "success", world.job(job).error
    second = world.snapshots()[-1]
    assert second.trigger == "manual" and second.definition_revision == 1
    assert {t: v["origin"] for t, v in second.tables.items()} == {
        "a": "built",
        "b": "cascade",
        "c": "reused",
    }
    _job_record(world.job(job))


def test_取消后上一版照常可用(world) -> None:
    from db.models import CollectionJob

    world.create(A, C)
    world.publish()
    world.run()
    job_id = world.refresh(None)
    with world.factory() as s:
        job = s.get(CollectionJob, job_id)
        job.status, job.cancel_requested = "running", True
        s.commit()
    from core.settings import get_settings
    from modules.data_platform import collection_builds

    collection_builds.run_build(
        job_id, world.factory, data_root=get_settings().data_root, reachable_space_ids=None
    )
    assert world.job(job_id).status == "cancelled"

    assert [s.status for s in world.snapshots()] == ["ready"]
    assert not (Path(get_settings().data_root) / "_collection_build" / job_id).exists()


def test_外部查询卡在远端时构建按整体超时失败_说清是哪张外部表_不留落盘目录(
    world, monkeypatch
) -> None:

    import time

    from contracts.connection import ConnectionSpec
    from core.settings import get_settings
    from modules.data_platform import collection_builds, external_sql, preparation_sql

    dsn = get_settings().database_url
    spec = ConnectionSpec(id="dw", name="数仓", kind="postgresql", dsn=dsn, query_timeout=3600)
    monkeypatch.setattr(
        external_sql, "_prepare", lambda session, sources: [(s_, spec, dsn) for s_ in sources]
    )
    monkeypatch.setattr(preparation_sql.repository, "get_connection", lambda session, cid: spec)
    monkeypatch.setattr(preparation_sql, "_check_connection_usable", lambda session, cid: None)
    short = get_settings().model_copy(update={"collection_build_timeout_seconds": 2})
    monkeypatch.setattr(collection_builds, "get_settings", lambda: short)

    hung = _sql_entry(
        "a",
        "SELECT 'x' AS id, CAST(1 AS DECIMAL(38,6)) AS amount, "
        "pg_sleep(20) AS waiting FROM pg_catalog.pg_class",
    )
    hung["source"]["externals"] = [
        {
            "alias": "pg_class",
            "connection_id": "dw",
            "sql": "SELECT * FROM pg_catalog.pg_class",
            "max_rows": 1,
        }
    ]
    world.create(hung)
    job_id = world.publish()
    started = time.monotonic()
    world.run()
    assert time.monotonic() - started < 15, "卡住的外部查询没被整体超时收住"
    job = world.job(job_id)
    assert job.status == "failed", job.status
    assert "表a（这段 SQL（数据源「数仓」）取数超时" in job.error, job.error
    assert "__shuzi" not in job.error
    assert not (Path(get_settings().data_root) / "_collection_build" / job_id).exists()


def test_整体时限过了剩下的表不再去连源库_直接判超时(world, monkeypatch) -> None:

    import time

    from core.settings import get_settings
    from modules.data_platform import collection_builds

    short = get_settings().model_copy(update={"collection_build_timeout_seconds": 1})
    monkeypatch.setattr(collection_builds, "get_settings", lambda: short)
    real = collection_builds.run_entry
    calls: list[str] = []

    def slow(session, entry, **kwargs):
        calls.append(entry.id)

        started = time.monotonic()
        result = real(session, entry, **{**kwargs, "timeout_seconds": 60})
        time.sleep(max(0.0, 1.2 - (time.monotonic() - started)))
        return result

    monkeypatch.setattr(collection_builds, "run_entry", slow)
    world.create(A, B)
    job_id = world.publish()
    world.run()
    assert calls == ["a"], f"时限过了还去跑下一张表：{calls}"
    job = world.job(job_id)
    assert job.status == "failed", job.status
    assert "表b（构建超过整体时限 1 秒" in job.error, job.error


def test_发布时引用表核对结构不把来源整段取回_大表不撞行数上限(world, monkeypatch) -> None:

    from contracts.connection import ConnectionSpec
    from core.settings import get_settings
    from modules.data_platform import external_sql, preparation_sql

    dsn = get_settings().database_url
    spec = ConnectionSpec(id="dw", name="数仓", kind="postgresql", dsn=dsn)
    monkeypatch.setattr(
        external_sql, "_prepare", lambda session, sources: [(s_, spec, dsn) for s_ in sources]
    )
    monkeypatch.setattr(preparation_sql.repository, "get_connection", lambda session, cid: spec)
    monkeypatch.setattr(preparation_sql, "_check_connection_usable", lambda session, cid: None)

    from modules.data_platform import collection_builds

    monkeypatch.setattr(collection_builds.collections, "unreachable_sources", lambda *_a: {})
    big = {
        **_sql_entry(
            "a",
            "SELECT CAST(n AS VARCHAR) AS id, CAST(n AS DECIMAL(38,6)) AS amount FROM big",
        ),
        "storage_mode": "query_ref",
    }
    big["source"]["externals"] = [
        {
            "alias": "big",
            "connection_id": "dw",
            "sql": "SELECT n FROM generate_series(1, 50) AS n",
            "max_rows": 1,
        }
    ]
    world.create(big)
    job_id = world.publish()
    world.run()
    job = world.job(job_id)
    assert job.status == "success", job.error


def test_发布时引用表核对结构告诉取数层只要结构_预览和构建不带(world, monkeypatch) -> None:

    from contracts.connection import ConnectionSpec
    from core.settings import get_settings
    from modules.data_platform import external_sql, preparation_sql

    dsn = get_settings().database_url
    spec = ConnectionSpec(id="dw", name="数仓", kind="postgresql", dsn=dsn)
    monkeypatch.setattr(
        external_sql, "_prepare", lambda session, sources: [(s_, spec, dsn) for s_ in sources]
    )
    monkeypatch.setattr(preparation_sql.repository, "get_connection", lambda session, cid: spec)
    monkeypatch.setattr(preparation_sql, "_check_connection_usable", lambda session, cid: None)

    from modules.data_platform import collection_builds

    monkeypatch.setattr(collection_builds.collections, "unreachable_sources", lambda *_a: {})
    real = external_sql.db_engine.for_each_batch
    flags: list[bool] = []

    def recording(*args, **kwargs):  # type: ignore[no-untyped-def]
        flags.append(bool(kwargs.get("schema_only")))
        return real(*args, **kwargs)

    monkeypatch.setattr(external_sql.db_engine, "for_each_batch", recording)
    external = {
        "alias": "src",
        "connection_id": "dw",
        "sql": "SELECT n, count(*) AS c FROM generate_series(1, 5) AS n GROUP BY n",
    }
    sql = "SELECT CAST(n AS VARCHAR) AS id, CAST(c AS DECIMAL(38,6)) AS amount FROM src"
    ref = {**_sql_entry("a", sql), "storage_mode": "query_ref"}
    ref["source"]["externals"] = [external]
    built = _sql_entry("b", sql)
    built["source"]["externals"] = [external]
    world.create(ref, built)
    job_id = world.publish()
    world.run()
    job = world.job(job_id)
    assert job.status == "success", job.error

    assert flags == [False, True], flags

    [a] = [t for t in world.collection().published_draft["tables"] if t["id"] == "a"]
    assert [(c["column"], c["type"]) for c in a["columns"]] == [
        ("id", "string"),
        ("amount", "decimal"),
    ]


def test_发布时核对结构_上游喂Python表的照旧取真实的行(world, monkeypatch) -> None:

    from contracts.connection import ConnectionSpec
    from core.settings import get_settings
    from modules.data_platform import collection_builds, external_sql, preparation_sql

    dsn = get_settings().database_url
    spec = ConnectionSpec(id="dw", name="数仓", kind="postgresql", dsn=dsn)
    monkeypatch.setattr(
        external_sql, "_prepare", lambda session, sources: [(s_, spec, dsn) for s_ in sources]
    )
    monkeypatch.setattr(preparation_sql.repository, "get_connection", lambda session, cid: spec)
    monkeypatch.setattr(preparation_sql, "_check_connection_usable", lambda session, cid: None)
    monkeypatch.setattr(collection_builds.collections, "unreachable_sources", lambda *_a: {})
    real = external_sql.db_engine.for_each_batch

    def like_clickhouse(*args, **kwargs):  # type: ignore[no-untyped-def]

        if kwargs.get("schema_only"):
            consume = kwargs["consume"]
            kwargs["consume"] = lambda t: consume(t.slice(0, 0))
        return real(*args, **kwargs)

    monkeypatch.setattr(external_sql.db_engine, "for_each_batch", like_clickhouse)

    def run_python(code, inputs, timeout_s, memory_mb):  # type: ignore[no-untyped-def]

        first = next(iter(inputs["in_a"]))
        return [{"id": first["id"], "amount": first["amount"]}]

    factory = world.factory

    def with_python():  # type: ignore[no-untyped-def]
        session = factory()
        session.info["run_python"] = run_python
        return session

    monkeypatch.setattr(world, "factory", with_python)
    src = _sql_entry(
        "a", "SELECT CAST(n AS VARCHAR) AS id, CAST(c AS DECIMAL(38,6)) AS amount FROM src"
    )
    src["source"]["externals"] = [
        {
            "alias": "src",
            "connection_id": "dw",
            "sql": "SELECT n, count(*) AS c FROM generate_series(1, 5) AS n GROUP BY n",
        }
    ]
    py = {
        **_sql_entry("p", "SELECT 1"),
        "source": {
            "kind": "python",
            "code": "def handle(inputs):\n    return []\n",
            "inputs": [{"alias": "in_a", "table_id": "a"}],
        },
    }
    ref = {**_sql_entry("r", "SELECT id, amount FROM in_p", ("p",)), "storage_mode": "query_ref"}
    world.create(src, py, ref)
    job_id = world.publish()
    world.run()
    job = world.job(job_id)
    assert job.status == "success", job.error


def test_发布只有引用表的数据集秒完成(world) -> None:
    ref = {
        "id": "r",
        "name": "引用",
        "source": {"kind": "table_asset", "table_asset_id": world.source_id},
        "prep_steps": [],
        "columns": [],
        "grain": [],
        "storage_mode": "query_ref",
    }
    world.create(ref)
    job = world.publish()
    world.run()

    assert world.job(job).status == "success", world.job(job).error
    [snap] = world.snapshots()
    assert snap.status == "ready" and snap.tables == {}
    assert world.collection().published_revision == 1


def test_入队后草稿变了_照常发布入队时的修订_新草稿留着(world) -> None:

    world.create(A)
    job = world.publish()
    world.save(C)
    world.run()
    done = world.job(job)
    assert done.status == "success", done.error
    record = world.collection()
    assert (record.published_revision, record.draft_revision) == (1, 2)
    assert [t["id"] for t in record.draft["tables"]] == ["c"]
    assert [t["id"] for t in record.published_draft["tables"]] == ["a"]
    [snap] = world.snapshots()
    assert snap.status == "ready" and set(snap.tables) == {"a"}


def test_上游失败时经引用表读它的表也不生成_重试两张都重算(world, monkeypatch) -> None:

    m = {**_sql_entry("m", "SELECT id, amount FROM in_a", ("a",)), "storage_mode": "query_ref"}
    c = _sql_entry("c", "SELECT id, amount FROM in_m", ("m",))
    world.create(A, m, c)
    calls = _fail_once(monkeypatch, "a")
    job = world.publish()
    world.run()
    assert world.job(job).status == "failed"
    failed = world.snapshots()[-1]
    assert "模拟数据库超时" in failed.failed_tables["a"]
    assert "上游「表a」没有生成成功" in failed.failed_tables["c"]
    assert "c" not in failed.tables
    assert calls == ["a"]
    retry = world.publish(retry_of=failed.id)
    world.run()
    assert world.job(retry).status == "success", world.job(retry).error
    assert calls == ["a", "a", "c"]
    snap = world.snapshots()[-1]
    assert {t: v["origin"] for t, v in snap.tables.items()} == {"a": "built", "c": "built"}


def test_上游失败时下游标明原因(world) -> None:
    bad = _sql_entry("a", "SELECT 'x' AS id, 1 AS amount UNION ALL SELECT 'x', 2")
    world.create(bad, B)
    job = world.publish()
    world.run()
    failed = world.snapshots()[-1]
    assert world.job(job).status == "failed"
    assert "结果唯一键不唯一" in failed.failed_tables["a"]
    assert "上游「表a」没有生成成功" in failed.failed_tables["b"]


def test_整版失败时已有表资产登记的列不变_重试成功才改(world, monkeypatch) -> None:

    failed, calls = _publish_fails_on_c(world, monkeypatch)
    assert world.registered_columns("a") == ["id", "amount"]

    retry = world.publish(retry_of=failed.id)
    world.run()
    assert world.job(retry).status == "success", world.job(retry).error
    assert calls == ["a", "c", "c"]
    assert world.registered_columns("a") == ["id", "amount", "extra"]

    from db.models import CollectionRevision

    with world.factory() as s:
        stored = s.get(CollectionRevision, (world.cid, 2)).definition
    [entry] = [t for t in stored["tables"] if t["id"] == "a"]
    assert [c["column"] for c in entry["columns"]] == ["id", "amount", "extra"]


def test_整版成功后表资产登记新列(world) -> None:
    world.create(A, C)
    world.publish()
    world.run()
    world.save(A_WIDE, C)
    job = world.publish()
    world.run()
    assert world.job(job).status == "success", world.job(job).error
    assert world.registered_columns("a") == ["id", "amount", "extra"]


def test_发布拒绝粒度重复且不切发布(world) -> None:

    world.create(_sql_entry("a", "SELECT 'x' AS id, 1 AS amount UNION ALL SELECT 'x', 2"))
    job_id = world.publish()
    world.run()
    job = world.job(job_id)
    assert job.status == "failed" and "结果唯一键不唯一" in job.error
    assert world.collection().published_revision is None
    assert world.current_versions() == {}


def test_历史逐表物化作业由调度器清队_读取不崩_陈旧running被回收(world) -> None:

    from apps.scheduler.main import SchedulerApp
    from db.models import CollectionJob
    from modules.data_platform import collection_jobs

    world.create(A)
    old_result = {
        "table_id": "a",
        "table_asset_id": "ta_int_x",
        "readiness": "ready",
        "version_id": "v1",
        "definition_revision": 1,
    }
    long_ago = datetime.now(timezone.utc) - timedelta(days=1)
    with world.factory() as s:
        queued = CollectionJob(
            collection_id=world.cid,
            kind="materialize",
            table_id="a",
            definition=world.collection().draft,
            definition_revision=1,
        )
        done = CollectionJob(
            collection_id=world.cid,
            kind="materialize",
            table_id="a",
            status="success",
            result=old_result,
        )
        running = CollectionJob(
            collection_id=world.cid,
            kind="materialize",
            table_id="a",
            status="running",
            started_at=long_ago,
            heartbeat_at=long_ago,
        )
        s.add_all([queued, done, running])
        s.commit()
        queued_id, done_id, running_id = queued.id, done.id, running.id
    world.save(A_WIDE)
    assert _job_record(world.job(done_id)).result.table_asset_id == "ta_int_x"

    with world.factory() as s:
        collection_jobs.reclaim_stale_builds(s, now=datetime.now(timezone.utc))
        s.commit()
    reclaimed = world.job(running_id)
    assert reclaimed.status == "failed" and "逐表物化已下线" in reclaimed.error

    world.run()
    assert world.job(queued_id).status == "queued"
    app = SchedulerApp()
    app.drain_collection_jobs()
    app._preview_workers.shutdown(wait=True)
    failed = world.job(queued_id)
    assert failed.status == "failed" and "逐表物化已下线" in failed.error


def test_刷新重试重跑失败的表而不是沿用旧数据(world, monkeypatch) -> None:

    world.create(A, C)
    world.publish()
    world.run()
    first = world.snapshots()[0]
    calls = _fail_once(monkeypatch, "c")
    job = world.refresh(["a", "c"])
    world.run()
    assert world.job(job).status == "failed"
    failed = world.snapshots()[-1]
    retry = world.refresh([], retry_of=failed.id)
    world.run()
    assert world.job(retry).status == "success", world.job(retry).error
    snap = world.snapshots()[-1]
    assert {t: v["origin"] for t, v in snap.tables.items()} == {"a": "built", "c": "built"}
    assert snap.tables["c"]["version_id"] != first.tables["c"]["version_id"]
    assert calls == ["a", "c", "c"]

    assert world.job(retry).requested_tables == ["a", "c"]


def test_不能拿别的数据集的失败版本重试(world, monkeypatch, api_env) -> None:  # noqa: F811

    other = World(api_env)
    try:
        foreign, _ = _publish_fails_on_c(other, monkeypatch)
        before = other.current_versions()
        world.create(A, C)
        world.save(A, C)
        with pytest.raises(ConflictError, match="要重试的版本不存在"):
            world.publish(retry_of=foreign.id)
        world.run()
        assert world.snapshots() == []
        assert other.current_versions() == before
        assert world.collection().published_revision is None
    finally:
        other.cleanup()


def test_有更新的可用版本后不能再重试旧的失败版本(world, monkeypatch) -> None:

    failed, _ = _publish_fails_on_c(world, monkeypatch)
    refresh = world.refresh(None)

    retry = world.publish(retry_of=failed.id)
    world.run()
    assert world.job(refresh).status == "success", world.job(refresh).error
    done = world.job(retry)
    assert done.status == "failed" and "已有更新的可用版本" in done.error, done.error
    assert world.collection().published_revision == 1
    with pytest.raises(ConflictError, match="已有更新的可用版本"):
        world.publish(retry_of=failed.id)


def test_重试沿用的表没有产出记录时整版失败(world, monkeypatch) -> None:

    from db.models import CollectionOutput

    failed, _ = _publish_fails_on_c(world, monkeypatch)
    with world.factory() as s:
        s.execute(
            delete(CollectionOutput).where(
                CollectionOutput.job_id == failed.job_id, CollectionOutput.table_id == "a"
            )
        )
        s.commit()
    retry = world.publish(retry_of=failed.id)
    world.run()
    done = world.job(retry)
    assert done.status == "failed" and "产出记录" in done.error, done.error
    assert world.collection().published_revision == 1
    assert world.registered_columns("a") == ["id", "amount"]


def test_被回收判失败的构建不再切发布(world, monkeypatch) -> None:

    from db.models import CollectionJob, CollectionSnapshot
    from modules.data_platform import collection_builds

    world.create(A)
    world.publish()
    world.run()
    current = world.current_versions()
    real = collection_builds._finish_ready

    def reclaimed_first(session, job, *args):
        with world.factory() as s:
            s.get(CollectionJob, job.id).status = "failed"
            s.get(CollectionJob, job.id).error = "执行中断，请重试"
            s.get(CollectionSnapshot, job.snapshot_id).status = "failed"
            s.commit()
        return real(session, job, *args)

    monkeypatch.setattr(collection_builds, "_finish_ready", reclaimed_first)
    world.save(_sql_entry("a", "SELECT 'z' AS id, CAST('5' AS DECIMAL(38,6)) AS amount"))
    job = world.publish()
    world.run()
    done = world.job(job)
    assert (done.status, done.error) == ("failed", "执行中断，请重试")
    assert world.snapshots()[-1].status == "failed"
    assert world.current_versions() == current
    assert world.collection().published_revision == 1


def test_刷新接口入队并能在版本列表和状态里看到(world, client, admin_token) -> None:  # noqa: F811
    headers = _auth(admin_token)
    world.create(A, B, C)
    world.publish()
    world.run()
    resp = client.post(
        f"/api/v1/dataset-collections/{world.cid}/refresh", json={"tables": ["c"]}, headers=headers
    )
    assert resp.status_code == 202
    active = client.get(
        f"/api/v1/dataset-collections/{world.cid}/active-job", headers=headers
    ).json()
    assert active["kind"] == "refresh" and active["status"] == "queued"
    jobs = client.get("/api/v1/jobs", params={"kind": "dataset"}, headers=headers).json()["items"]
    assert any(j["id"] == resp.json()["job_id"] and j["collection_id"] == world.cid for j in jobs)
    world.run()
    snaps = client.get(f"/api/v1/dataset-collections/{world.cid}/snapshots", headers=headers).json()
    assert [s["number"] for s in snaps] == [2, 1] and snaps[0]["current"] is True
    assert snaps[0]["tables"]["c"]["origin"] == "built"
    assert snaps[0]["tables"]["a"]["origin"] == "reused"
    status = {
        s["collection_id"]: s
        for s in client.get("/api/v1/dataset-collections/status", headers=headers).json()
    }
    assert status[world.cid]["current"]["number"] == 2 and status[world.cid]["active"] is None


def test_状态接口不含已删除的数据集(world, client, admin_token) -> None:  # noqa: F811
    from datetime import datetime, timezone

    headers = _auth(admin_token)
    world.create(A)
    ids = lambda: {  # noqa: E731
        s["collection_id"]
        for s in client.get("/api/v1/dataset-collections/status", headers=headers).json()
    }
    assert world.cid in ids()
    with world.factory() as s:
        from db.models import DatasetCollection

        s.get(DatasetCollection, world.cid).deleted_at = datetime.now(timezone.utc)
        s.commit()
    assert world.cid not in ids()


def test_从统一作业列表取消(world, client, admin_token) -> None:  # noqa: F811
    headers = _auth(admin_token)
    world.create(A)
    world.publish()
    world.run()
    job_id = client.post(
        f"/api/v1/dataset-collections/{world.cid}/refresh", json={}, headers=headers
    ).json()["job_id"]
    resp = client.post(f"/api/v1/jobs/dataset/{job_id}/cancel", headers=headers)
    assert resp.status_code == 200 and resp.json()["status"] == "cancelled"
    assert world.job(job_id).status == "cancelled"


def test_数据集作业可直接取消(world, client, admin_token) -> None:  # noqa: F811
    headers = _auth(admin_token)
    world.create(A)
    world.publish()
    world.run()
    job_id = world.refresh(None)
    resp = client.post(f"/api/v1/dataset-collections/jobs/{job_id}/cancel", headers=headers)
    assert resp.status_code == 200 and resp.json()["status"] == "cancelled"


def test_预览作业跑着时在任务列表里_跑完不进历史(world, client, admin_token) -> None:  # noqa: F811

    headers = _auth(admin_token)
    world.create(A)
    world.publish()
    world.run()

    def snapshot():
        page = client.get("/api/v1/jobs", params={"kind": "dataset"}, headers=headers).json()
        return {j["id"] for j in page["items"]}, page["active_count"]

    _, before = snapshot()
    from db.models import CollectionJob
    from modules.data_platform import collection_jobs

    with world.factory() as s:
        preview = collection_jobs.enqueue(
            s, collection_id=world.cid, kind="preview", table_id="a", actor_id="tester"
        ).id
        s.commit()
    ids, after = snapshot()
    assert preview in ids and after == before + 1
    with world.factory() as s:
        s.get(CollectionJob, preview).status = "success"
        s.commit()
    done = client.get("/api/v1/jobs", params={"bucket": "done"}, headers=headers).json()
    assert preview not in {j["id"] for j in done["items"]}
    assert snapshot()[1] == before


def test_普通用户不能取消别人的数据集作业(world, client, admin_token, viewer_token) -> None:  # noqa: F811
    world.create(A)
    world.publish()
    world.run()
    job_id = world.refresh(None)
    resp = client.post(f"/api/v1/jobs/dataset/{job_id}/cancel", headers=_auth(viewer_token))
    assert resp.status_code == 403
    assert world.job(job_id).status == "queued"


def test_状态接口对管理员含别的空间里的数据集(world, client, admin_token) -> None:  # noqa: F811
    from db.models import DatasetCollection
    from db.space_models import Space

    world.create(A)
    space_id = f"space_{uuid.uuid4().hex[:8]}"
    try:
        with world.factory() as s:
            s.add(
                Space(
                    id=space_id,
                    tenant_id="default",
                    name="别人的空间",
                    kind="team",
                    owner_id="someone_else",
                )
            )
            s.flush()
            s.get(DatasetCollection, world.cid).space_id = space_id
            s.commit()
        got = client.get("/api/v1/dataset-collections/status", headers=_auth(admin_token)).json()

        assert world.cid in {r["collection_id"] for r in got}
    finally:
        with world.factory() as s:
            s.get(DatasetCollection, world.cid).space_id = None
            s.execute(delete(Space).where(Space.id == space_id))
            s.commit()


def test_重试入队时就校验_不白烧版本号(world, monkeypatch) -> None:

    failed, _ = _publish_fails_on_c(world, monkeypatch)
    world.save(A, C)
    with pytest.raises(ConflictError, match="要重试的版本定义已变化"):
        world.publish(retry_of=failed.id)
    world.run()
    assert [s.number for s in world.snapshots()] == [1, 2]


def test_构建期间草稿又保存了_照常发布这一修订_新草稿留着(world, monkeypatch) -> None:

    from db.models import CollectionRevision
    from modules.data_platform import collection_builds

    world.create(A)
    real = collection_builds._finish_ready

    def save_midway(session, job, *args):
        world.save(A, C)
        return real(session, job, *args)

    monkeypatch.setattr(collection_builds, "_finish_ready", save_midway)
    job = world.publish()
    world.run()
    assert world.job(job).status == "success", world.job(job).error
    record = world.collection()
    assert (record.published_revision, record.draft_revision) == (1, 2)
    assert [t["id"] for t in record.draft["tables"]] == ["a", "c"]
    assert [t["id"] for t in record.published_draft["tables"]] == ["a"]
    [snap] = world.snapshots()
    assert snap.status == "ready"
    with world.factory() as s:
        assert s.get(CollectionRevision, (world.cid, 1)) is not None


def test_构建期间有了更新的发布_不盖过它_版本带着原因(world, monkeypatch) -> None:

    from unittest.mock import Mock

    from db.models import DatasetCollection
    from modules.data_platform import collection_builds, collection_snapshots

    logger = Mock()
    monkeypatch.setattr(collection_builds, "logger", logger)
    world.create(A)
    real = collection_builds._finish_ready

    def newer_published(session, job, *args):
        with world.factory() as s:
            record = s.get(DatasetCollection, world.cid)
            record.draft_revision += 1
            record.published_revision = record.draft_revision
            s.commit()
        return real(session, job, *args)

    monkeypatch.setattr(collection_builds, "_finish_ready", newer_published)
    job = world.publish()
    world.run()
    done = world.job(job)
    assert done.status == "failed" and "更新的定义" in done.error, done.error
    assert world.collection().published_revision == 2
    with world.factory() as s:
        [record] = collection_snapshots.list_records(s, world.cid)
        status = collection_snapshots.status_of(s, world.cid)
    assert record.status == "failed" and record.failed_tables == {}
    assert record.error == done.error
    assert status.last_failure is not None and status.last_failure.error == done.error
    logger.exception.assert_not_called()


def test_构建时带上来源列的备注_手写说明优先(world, monkeypatch) -> None:

    from db.models import TableAsset
    from modules.data_platform import collection_builds
    from modules.data_platform.materialize import internal_asset_id

    monkeypatch.setattr(
        collection_builds, "source_comments", lambda _session, _entry: lambda _column: "来源表备注"
    )
    id_col, amount_col = C["columns"]
    written = {**C, "columns": [id_col, {**amount_col, "description": "手写说明"}]}
    world.create(A, written)
    job = world.publish()
    world.run()
    assert world.job(job).status == "success", world.job(job).error
    with world.factory() as s:
        asset = s.get(TableAsset, internal_asset_id(world.cid, "c"))
        columns = {c["column"]: c["description"] for c in asset.columns}
    assert columns == {"id": "来源表备注", "amount": "手写说明"}


def test_发布只改列的显示名和说明_沿用数据但表资产登记跟上(world) -> None:

    from db.models import DataVersion, TableAsset
    from modules.data_platform.materialize import internal_asset_id

    world.create(A, C)
    world.publish()
    world.run()
    current = world.current_versions()
    id_col, amount_col = C["columns"]
    relabeled = {
        **C,
        "name": "改了名的表c",
        "columns": [
            {**id_col, "label": "编号", "localizations": {"en": {"label": "ID"}}},
            {**amount_col, "label": "金额", "description": "人民币"},
        ],
    }
    world.save(A, relabeled)
    job = world.publish()
    world.run()
    assert world.job(job).status == "success", world.job(job).error
    assert world.snapshots()[-1].tables["c"]["origin"] == "reused"
    assert world.current_versions() == current
    with world.factory() as s:
        asset = s.get(TableAsset, internal_asset_id(world.cid, "c"))
        columns = {c["column"]: (c["label"], c["description"], c["type"]) for c in asset.columns}
        versions = list(s.scalars(select(DataVersion).where(DataVersion.source_id == asset.id)))
    assert columns == {"id": ("编号", "", "string"), "amount": ("金额", "人民币", "decimal")}
    assert asset.name == "改了名的表c"
    assert len(versions) == 1

    id_loc = next(c for c in asset.columns if c["column"] == "id")["localizations"]
    assert id_loc["en"]["label"] == "ID"


def test_硬删数据集连作业记录一起删_软删保留(world) -> None:

    from db.models import CollectionJob
    from db.recycle_models import RecycleEntry
    from modules.governance import recycle
    from modules.governance.tokens import Principal

    admin = Principal(actor_type="user", actor_id="tester", role="admin", tenant_id="default")
    other = World({"factory": world.factory, "source_id": world.source_id})
    try:
        for w in (world, other):
            w.create(A)
            w.publish()
        world.run()

        def jobs(w: World) -> int:
            with w.factory() as s:
                return len(
                    s.scalars(
                        select(CollectionJob).where(CollectionJob.collection_id == w.cid)
                    ).all()
                )

        assert jobs(world) >= 1 and jobs(other) >= 1
        from db.version_references import VersionReference

        with other.factory() as s:
            job_ids = list(
                s.scalars(select(CollectionJob.id).where(CollectionJob.collection_id == other.cid))
            )
            [(asset, version)] = other.current_versions().items()
            s.add(
                VersionReference(
                    source_id=asset,
                    version_id=version,
                    kind="collection_job",
                    owner_id=job_ids[0],
                )
            )
            s.commit()
        for w in (world, other):
            with w.factory.begin() as s:
                recycle.retire(s, admin, "collection", w.cid)
        assert jobs(world) >= 1, "软删进回收站，作业记录要留着（恢复后还在）"
        with other.factory.begin() as s:
            recycle._purge(
                s, s.scalar(select(RecycleEntry).where(RecycleEntry.resource_id == other.cid))
            )
        with other.factory() as s:
            left = s.scalars(
                select(VersionReference).where(
                    VersionReference.kind == "collection_job",
                    VersionReference.owner_id.in_(job_ids),
                )
            ).all()
        assert left == [], "作业的版本锁没释放，会永远钉住输入版本"
        assert jobs(other) == 0, "硬删后作业中心会用裸 collection_id 列出它，详情链接是死的"
    finally:
        other.cleanup()


def test_状态接口多个数据集各自状态与逐个取一致(world, client, admin_token) -> None:  # noqa: F811
    from modules.data_platform import collection_snapshots

    headers = _auth(admin_token)
    world.create(A)
    world.publish()
    world.run()
    other = World({"factory": world.factory, "source_id": world.source_id})
    third = World({"factory": world.factory, "source_id": world.source_id})
    try:
        other.create(A)
        third.create(A)
        other.publish()
        third.publish()
        other.run()
        failed = third.refresh(None)

        other.refresh(None)
        with third.factory() as s:
            from db.models import CollectionJob, CollectionSnapshot

            job = s.get(CollectionJob, failed)
            job.status, job.error = "failed", "上游挂了"
            s.add(
                CollectionSnapshot(
                    collection_id=third.cid,
                    number=2,
                    definition_revision=1,
                    trigger="manual",
                    status="failed",
                    job_id=failed,
                )
            )
            s.commit()
        got = {
            s["collection_id"]: s
            for s in client.get("/api/v1/dataset-collections/status", headers=headers).json()
        }
        assert got[world.cid]["current"]["number"] == 1
        assert got[world.cid]["active"] is None and got[world.cid]["last_failure"] is None
        assert got[other.cid]["current"]["number"] == 1
        assert got[other.cid]["active"]["status"] == "queued"
        assert got[third.cid]["last_failure"]["number"] == 2
        assert got[third.cid]["last_failure"]["error"] == "上游挂了"
        assert got[third.cid]["active"] is None
        for w in (world, other, third):
            with w.factory() as s:
                assert (
                    collection_snapshots.status_of(s, w.cid).model_dump(mode="json") == got[w.cid]
                )
    finally:
        other.cleanup()
        third.cleanup()


def test_刷新请求写错字段名报422而不是当成刷新全部(world, client, admin_token) -> None:  # noqa: F811
    headers = _auth(admin_token)
    world.create(A)
    world.publish()
    world.run()
    url = f"/api/v1/dataset-collections/{world.cid}"
    assert client.post(f"{url}/refresh", json={"table": ["a"]}, headers=headers).status_code == 422


def test_构建相关设置不接受不合理的值(monkeypatch) -> None:
    from pydantic import ValidationError

    from core.settings import Settings

    for key, bad in (
        ("COLLECTION_BUILD_WORKERS", "0"),
        ("COLLECTION_BUILD_TIMEOUT_SECONDS", "0"),
        ("COLLECTION_SPILL_MIN_FREE_MB", "-1"),
    ):
        monkeypatch.setenv(key, bad)
        with pytest.raises(ValidationError):
            Settings(_env_file=None)
        monkeypatch.delenv(key)


def test_状态接口失败版本只在比当前版本新时才算(world, client, admin_token) -> None:  # noqa: F811
    from db.models import CollectionSnapshot

    headers = _auth(admin_token)
    other = World({"factory": world.factory, "source_id": world.source_id})
    try:
        world.create(A)
        other.create(A)

        def snap(w: World, number: int, status: str) -> None:
            with w.factory() as s:
                s.add(
                    CollectionSnapshot(
                        collection_id=w.cid,
                        number=number,
                        definition_revision=1,
                        trigger="manual",
                        status=status,
                    )
                )
                s.commit()

        snap(world, 1, "failed")
        snap(world, 2, "ready")
        snap(other, 1, "ready")
        snap(other, 2, "failed")
        got = {
            s["collection_id"]: s
            for s in client.get("/api/v1/dataset-collections/status", headers=headers).json()
        }
        assert got[world.cid]["current"]["number"] == 2 and got[world.cid]["last_failure"] is None
        assert got[other.cid]["current"]["number"] == 1
        assert got[other.cid]["last_failure"]["number"] == 2
    finally:
        other.cleanup()


@pytest.mark.parametrize("emptied", ["零行", "整列为空", "真的变成整数"])
def test_连接来源的SQL读出零行或整列为空_刷新后的数据结构和有数据时一样(
    world, monkeypatch, emptied
) -> None:

    from contracts.connection import ConnectionSpec
    from core.settings import get_settings
    from db.models import CollectionSnapshot
    from modules.data_platform import external_sql, preparation_sql, repository
    from modules.semantic_models import service as models

    settings = get_settings()
    dsn = settings.database_url
    spec = ConnectionSpec(id="dw", name="数仓", kind="postgresql", dsn=dsn)
    monkeypatch.setattr(
        external_sql, "_prepare", lambda session, sources: [(s_, spec, dsn) for s_ in sources]
    )
    monkeypatch.setattr(preparation_sql.repository, "get_connection", lambda session, cid: spec)
    monkeypatch.setattr(repository, "connection_spec", lambda *_a, **_k: spec)
    monkeypatch.setattr(preparation_sql, "_check_connection_usable", lambda session, cid: None)
    probe = f"follow_probe_{uuid.uuid4().hex[:8]}"
    from sqlalchemy import create_engine, text

    engine = create_engine(dsn)
    with engine.begin() as conn:
        conn.execute(text(f"CREATE TABLE {probe} (id text, name text, amount numeric(38,6))"))
        conn.execute(text(f"INSERT INTO {probe} VALUES ('x', 'a', 1.5)"))
    try:
        entry = {
            **_sql_entry("a", f"SELECT id, name, amount FROM {probe}"),
            "columns": [
                {"column": "id", "type": "string", "nullable": False},
                {"column": "name", "type": "string"},
                {"column": "amount", "type": "decimal", "precision": 38, "scale": 6},
            ],
        }
        entry["source"] = {
            "kind": "sql",
            "sql": f"SELECT id, name, amount FROM {probe}",
            "query_context": {"connection_id": "dw", "schema_name": ""},
        }
        world.create(entry)
        first_job = world.publish()
        world.run()
        assert world.job(first_job).status == "success", world.job(first_job).error
        with engine.begin() as conn:
            if emptied == "零行":
                conn.execute(text(f"DELETE FROM {probe}"))
            elif emptied == "整列为空":
                conn.execute(text(f"UPDATE {probe} SET name = NULL, amount = NULL"))
            else:
                conn.execute(text(f"ALTER TABLE {probe} ALTER COLUMN name TYPE integer USING 7"))
        second_job = world.refresh(None)
        world.run()
        assert world.job(second_job).status == "success", world.job(second_job).error
        with world.factory() as s:
            first, second = (
                s.get(CollectionSnapshot, world.job(j).snapshot_id).tables["a"]
                for j in (first_job, second_job)
            )
            assert first["asset_id"] == second["asset_id"]
            changed = models._structure_change(
                settings, s, first["asset_id"], first["version_id"], second["version_id"], "表 a"
            )
        if emptied == "真的变成整数":
            assert changed is not None and "列 name 的类型" in changed, changed
        else:
            assert changed is None, changed

            with world.factory() as s:
                from db.models import TableAsset

                asset = s.get(TableAsset, second["asset_id"])
                kinds = {c["column"]: c["type"] for c in asset.columns}
            assert kinds == {"id": "string", "name": "string", "amount": "decimal"}, kinds
    finally:
        with engine.begin() as conn:
            conn.execute(text(f"DROP TABLE IF EXISTS {probe}"))
        engine.dispose()
