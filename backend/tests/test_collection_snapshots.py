from __future__ import annotations

import importlib.util
import os
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from sqlalchemy import create_engine, delete, func, select, text, update
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import NullPool

from core.settings import get_settings

MIGRATION = (
    Path(__file__).resolve().parents[1] / "db/migrations/versions/0086_collection_snapshots.py"
)


@pytest.fixture
def factory():
    engine = create_engine(get_settings().database_url, poolclass=NullPool)
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1 FROM collection_snapshot LIMIT 0"))
    except Exception as exc:  # noqa: BLE001
        pytest.skip(f"无可用 PostgreSQL（make db-up && make migrate）：{exc}")
    yield sessionmaker(bind=engine, expire_on_commit=False)
    engine.dispose()


def _entry(table_id: str, *, kind: str = "table_asset", mode: str = "materialized") -> dict:
    source = (
        {"kind": "table_asset", "table_asset_id": "src"}
        if kind == "table_asset"
        else {"kind": "sql", "sql": "SELECT 1 AS id", "inputs": [], "externals": []}
    )
    return {
        "id": table_id,
        "name": table_id,
        "description": "",
        "source": source,
        "prep_steps": [],
        "columns": [{"column": "id", "type": "string", "nullable": False}],
        "grain": ["id"],
        "storage_mode": mode,
    }


def _load_backfill():
    spec = importlib.util.spec_from_file_location("m0086", MIGRATION)
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module.backfill


def test_回填按发布修订和最新产出生成第1版(factory) -> None:
    from db.models import (
        CollectionOutput,
        CollectionRevision,
        CollectionSnapshot,
        DatasetCollection,
    )

    cid = "ds_bf_" + uuid.uuid4().hex[:8]
    definition = {"id": cid, "name": cid, "tables": [_entry("a"), _entry("b", kind="sql")]}
    with factory.begin() as s:
        s.add(
            DatasetCollection(
                id=cid,
                draft=definition,
                draft_revision=3,
                published_revision=3,
                published_draft=definition,
            )
        )
        s.add(CollectionRevision(collection_id=cid, revision=3, definition=definition))

        s.add(
            CollectionOutput(
                job_id=uuid.uuid4().hex[:32],
                collection_id=cid,
                revision=2,
                table_id="a",
                asset_id="ta_a",
                version_id="v1",
                definition=_entry("a"),
                inputs={},
            )
        )
        s.add(
            CollectionOutput(
                job_id=uuid.uuid4().hex[:32],
                collection_id=cid,
                revision=3,
                table_id="b",
                asset_id="ta_b",
                version_id="v2",
                definition=_entry("b", kind="sql"),
                inputs={},
            )
        )
    try:
        with factory.begin() as s:
            _load_backfill()(s.connection())
        with factory() as s:
            snap = s.scalars(
                select(CollectionSnapshot).where(CollectionSnapshot.collection_id == cid)
            ).one()
            assert (snap.number, snap.status, snap.definition_revision, snap.trigger) == (
                1,
                "ready",
                3,
                "publish",
            )
            assert snap.tables["a"]["version_id"] == "v1" and snap.tables["a"]["origin"] == "built"
            assert snap.tables["b"]["asset_id"] == "ta_b"
    finally:
        with factory.begin() as s:
            s.execute(delete(CollectionSnapshot).where(CollectionSnapshot.collection_id == cid))
            s.execute(delete(CollectionOutput).where(CollectionOutput.collection_id == cid))
            s.execute(delete(CollectionRevision).where(CollectionRevision.collection_id == cid))
            s.execute(delete(DatasetCollection).where(DatasetCollection.id == cid))


def test_缺产出的数据集不回填(factory) -> None:
    from db.models import CollectionRevision, CollectionSnapshot, DatasetCollection

    cid = "ds_bf_" + uuid.uuid4().hex[:8]
    definition = {"id": cid, "name": cid, "tables": [_entry("a")]}
    with factory.begin() as s:
        s.add(
            DatasetCollection(
                id=cid,
                draft=definition,
                draft_revision=1,
                published_revision=1,
                published_draft=definition,
            )
        )
        s.add(CollectionRevision(collection_id=cid, revision=1, definition=definition))
    try:
        with factory.begin() as s:
            _load_backfill()(s.connection())
        with factory() as s:
            assert (
                s.scalars(
                    select(CollectionSnapshot).where(CollectionSnapshot.collection_id == cid)
                ).all()
                == []
            )
    finally:
        with factory.begin() as s:
            s.execute(delete(CollectionRevision).where(CollectionRevision.collection_id == cid))
            s.execute(delete(DatasetCollection).where(DatasetCollection.id == cid))


def _snap(s, cid: str, number: int, revision: int, status: str, tables: dict) -> str:
    from db.models import CollectionSnapshot

    snap = CollectionSnapshot(
        collection_id=cid,
        number=number,
        definition_revision=revision,
        trigger="manual",
        status=status,
        tables=tables,
    )
    s.add(snap)
    s.flush()
    return snap.id


def _cleanup(factory, cid: str, versions: list[tuple[str, str]] = ()) -> None:
    from db.models import CollectionSnapshot, CubeSnapshotPublication

    with factory.begin() as s:
        s.execute(delete(CollectionSnapshot).where(CollectionSnapshot.collection_id == cid))
        for source, version in versions:
            s.execute(
                delete(CubeSnapshotPublication).where(
                    CubeSnapshotPublication.source_id == source,
                    CubeSnapshotPublication.version_id == version,
                )
            )


def test_跟随时优先副本齐全的最新版本(factory) -> None:
    from db.models import CubeSnapshotPublication
    from modules.data_platform.collection_snapshots import resolve_table

    cid = "ds_rs_" + uuid.uuid4().hex[:8]

    def t(v: str) -> dict:
        return {
            "a": {"asset_id": f"{cid}_a", "version_id": v, "rows": 1, "origin": "built"},
            "b": {"asset_id": f"{cid}_b", "version_id": v, "rows": 1, "origin": "built"},
        }

    try:
        with factory.begin() as s:
            _snap(s, cid, 1, 4, "ready", t("v1"))
            _snap(s, cid, 2, 4, "ready", t("v2"))
            _snap(s, cid, 3, 6, "ready", t("v3"))
            for table in ("a", "b"):
                s.add(
                    CubeSnapshotPublication(source_id=f"{cid}_{table}", version_id="v1", tables={})
                )

            s.add(CubeSnapshotPublication(source_id=f"{cid}_a", version_id="v2", tables={}))
        with factory() as s:
            assert resolve_table(s, cid, 4, "a") == (f"{cid}_a", "v1")
            assert resolve_table(s, cid, 4, "a", "v2") == (f"{cid}_a", "v2")
            assert resolve_table(s, cid, 6, "a") == (f"{cid}_a", "v3")
            assert resolve_table(s, cid, 5, "a") is None
    finally:
        _cleanup(factory, cid, [(f"{cid}_a", "v1"), (f"{cid}_b", "v1"), (f"{cid}_a", "v2")])


def test_版本列表认部署暂存和预览版本(factory) -> None:

    from modules.data_platform.collection_snapshots import list_records

    cid = "ds_st_" + uuid.uuid4().hex[:8]
    table = {"a": {"asset_id": "x", "version_id": "v1", "rows": 1, "origin": "built"}}
    try:
        with factory.begin() as s:
            _snap(s, cid, 1, 1, "ready", table)
            _snap(s, cid, 2, 2, "staged", table)
            _snap(s, cid, 3, 2, "preview", table)
        with factory() as s:
            records = list_records(s, cid)
        assert [(r.number, r.status, r.current) for r in records] == [
            (3, "preview", False),
            (2, "staged", False),
            (1, "ready", True),
        ]
    finally:
        _cleanup(factory, cid)


def test_失败的版本不参与解析(factory) -> None:
    from modules.data_platform.collection_snapshots import latest_ready, resolve_table

    cid = "ds_rs_" + uuid.uuid4().hex[:8]
    try:
        with factory.begin() as s:
            _snap(
                s,
                cid,
                1,
                1,
                "ready",
                {"a": {"asset_id": "x", "version_id": "v1", "rows": 1, "origin": "built"}},
            )
            _snap(
                s,
                cid,
                2,
                1,
                "failed",
                {"a": {"asset_id": "x", "version_id": "v2", "rows": 1, "origin": "built"}},
            )
        with factory() as s:
            assert latest_ready(s, cid).number == 1
            assert resolve_table(s, cid, 1, "a") == ("x", "v1")
    finally:
        _cleanup(factory, cid)


def test_无版本记录才退回逐表产出解析(factory) -> None:
    from contracts.errors import ConflictError
    from db.models import CollectionOutput, CollectionRevision, DatasetCollection
    from modules.data_platform.collection_revisions import resolve_entry

    cid = "ds_fb_" + uuid.uuid4().hex[:8]
    definition = {"id": cid, "name": cid, "tables": [_entry("a")]}
    with factory.begin() as s:
        s.add(
            DatasetCollection(
                id=cid,
                draft=definition,
                draft_revision=1,
                published_revision=1,
                published_draft=definition,
            )
        )
        s.add(CollectionRevision(collection_id=cid, revision=1, definition=definition))
        s.add(
            CollectionOutput(
                job_id=uuid.uuid4().hex[:32],
                collection_id=cid,
                revision=1,
                table_id="a",
                asset_id="ta_a",
                version_id="v1",
                definition=_entry("a"),
                inputs={},
            )
        )
    try:
        with factory() as s:
            assert resolve_entry(s, cid, 1, "a", reachable=None)[1:] == ("ta_a", "v1")
        with factory.begin() as s:
            _snap(s, cid, 1, 1, "failed", {})
        with (
            factory() as s,
            pytest.raises(ConflictError, match="还没有可用的数据版本"),
        ):
            resolve_entry(s, cid, 1, "a", reachable=None)
    finally:
        _cleanup(factory, cid)
        with factory.begin() as s:
            s.execute(delete(CollectionOutput).where(CollectionOutput.collection_id == cid))
            s.execute(delete(CollectionRevision).where(CollectionRevision.collection_id == cid))
            s.execute(delete(DatasetCollection).where(DatasetCollection.id == cid))


def _seed_collection(
    factory, cid: str, revisions: list[int], outputs: list[tuple[int, str]]
) -> None:
    from db.models import CollectionOutput, CollectionRevision, DatasetCollection

    definition = {"id": cid, "name": cid, "tables": [_entry("a")]}
    with factory.begin() as s:
        s.add(
            DatasetCollection(
                id=cid,
                draft=definition,
                draft_revision=max(revisions),
                published_revision=max(revisions),
                published_draft=definition,
            )
        )
        for r in revisions:
            s.add(CollectionRevision(collection_id=cid, revision=r, definition=definition))
        for r, v in outputs:
            s.add(
                CollectionOutput(
                    job_id=uuid.uuid4().hex[:32],
                    collection_id=cid,
                    revision=r,
                    table_id="a",
                    asset_id="ta_a",
                    version_id=v,
                    definition=_entry("a"),
                    inputs={},
                )
            )


def _drop_collection(factory, cid: str) -> None:
    from db.models import CollectionOutput, CollectionRevision, DatasetCollection

    _cleanup(factory, cid)
    with factory.begin() as s:
        s.execute(delete(CollectionOutput).where(CollectionOutput.collection_id == cid))
        s.execute(delete(CollectionRevision).where(CollectionRevision.collection_id == cid))
        s.execute(delete(DatasetCollection).where(DatasetCollection.id == cid))


def test_旧修订没有版本记录时跟随回退到该修订的产出(factory) -> None:
    from modules.data_platform.collection_revisions import resolve_entry

    cid = "ds_fb_" + uuid.uuid4().hex[:8]
    _seed_collection(factory, cid, [1, 2], [(1, "v1")])
    try:
        with factory.begin() as s:
            _snap(
                s,
                cid,
                1,
                2,
                "ready",
                {"a": {"asset_id": "ta_a", "version_id": "v9", "rows": 1, "origin": "built"}},
            )
        with factory() as s:
            assert resolve_entry(s, cid, 1, "a", reachable=None)[1:] == ("ta_a", "v1")
            assert resolve_entry(s, cid, 2, "a", reachable=None)[1:] == ("ta_a", "v9")
    finally:
        _drop_collection(factory, cid)


def test_该修订有失败版本记录时跟随不回退(factory) -> None:
    from contracts.errors import ConflictError
    from modules.data_platform.collection_revisions import resolve_entry

    cid = "ds_fb_" + uuid.uuid4().hex[:8]
    _seed_collection(factory, cid, [1], [(1, "v1")])
    try:
        with factory.begin() as s:
            _snap(s, cid, 1, 1, "failed", {})
        with factory() as s, pytest.raises(ConflictError, match="还没有可用的数据版本"):
            resolve_entry(s, cid, 1, "a", reachable=None)
    finally:
        _drop_collection(factory, cid)


def test_固定版本不在任何版本里时按精确产出解析(factory) -> None:
    from modules.data_platform.collection_revisions import resolve_entry

    cid = "ds_fb_" + uuid.uuid4().hex[:8]
    _seed_collection(factory, cid, [1], [(1, "v1"), (1, "v2")])
    try:
        with factory.begin() as s:
            _snap(
                s,
                cid,
                1,
                1,
                "ready",
                {"a": {"asset_id": "ta_a", "version_id": "v2", "rows": 1, "origin": "built"}},
            )
        with factory() as s:
            assert resolve_entry(s, cid, 1, "a", reachable=None, version="v1")[1:] == ("ta_a", "v1")
    finally:
        _drop_collection(factory, cid)


def _asset_with_versions(
    s, root: Path, cid: str, table: str, versions: list[str], current: str
) -> str:
    from db.models import DataVersion, TableAsset

    asset = f"ta_int_{cid}_{table}"[:64]
    s.add(
        TableAsset(
            id=asset,
            name=asset,
            table_name=asset,
            origin="dataset_internal",
            owner_dataset_id=cid,
            retention={},
        )
    )
    s.flush()
    for version in versions:
        directory = root / asset / version
        directory.mkdir(parents=True, exist_ok=True)
        (directory / "t.parquet").write_bytes(b"x")
        s.add(
            DataVersion(
                source_id=asset,
                version_id=version,
                path=str(directory),
                status="ready",
                is_current=version == current,
                row_counts={"t": 1},
            )
        )
    return asset


def test_只留最新两版加被引用的_共用的文件不删(factory, tmp_path) -> None:
    from db.models import CubeSnapshotSet, DataVersion, SemanticModel, TableAsset
    from modules.data_platform.collection_snapshots import purge

    cid = "ds_pg_" + uuid.uuid4().hex[:8]
    now = datetime.now(timezone.utc)
    with factory.begin() as s:
        a = _asset_with_versions(s, tmp_path, cid, "a", ["v1", "v2", "v3", "v4"], current="v4")
        row = lambda v: {"a": {"asset_id": a, "version_id": v, "rows": 1, "origin": "built"}}  # noqa: E731
        _snap(s, cid, 1, 1, "ready", row("v1"))
        _snap(s, cid, 2, 1, "ready", row("v2"))
        _snap(s, cid, 3, 1, "ready", row("v3"))
        _snap(s, cid, 4, 1, "ready", row("v3"))
        failed = _snap(s, cid, 5, 1, "failed", row("v4"))
        model_set = "set_" + uuid.uuid4().hex[:8]
        s.add(
            CubeSnapshotSet(
                id=model_set,
                tenant_id="default",
                bindings={"cube": {"dataset_id": a, "version": "v1"}},
            )
        )
        s.add(SemanticModel(id="m_" + cid, draft={}, revision=1, current_snapshot_set_id=model_set))
    try:
        purge(factory, root=tmp_path, now=now)
        with factory() as s:
            status = {
                v.version_id: v.status
                for v in s.scalars(select(DataVersion).where(DataVersion.source_id == a))
            }
            numbers = [
                n
                for (n,) in s.execute(
                    text(
                        f"SELECT number FROM collection_snapshot WHERE collection_id = '{cid}' ORDER BY number"
                    )
                )
            ]
        assert status == {"v1": "ready", "v2": "expired", "v3": "ready", "v4": "ready"}
        assert numbers == [1, 3, 4, 5]
        assert not (tmp_path / a / "v2").exists() and (tmp_path / a / "v3").exists()

        purge(factory, root=tmp_path, now=now + timedelta(hours=13))
        with factory() as s:
            status = {
                v.version_id: v.status
                for v in s.scalars(select(DataVersion).where(DataVersion.source_id == a))
            }

            assert status == {"v1": "ready", "v2": "expired", "v3": "ready", "v4": "ready"}
            assert (
                s.execute(
                    text(f"SELECT count(*) FROM collection_snapshot WHERE id = '{failed}'")
                ).scalar()
                == 0
            )
    finally:
        with factory.begin() as s:
            s.execute(delete(SemanticModel).where(SemanticModel.id == "m_" + cid))
            s.execute(delete(CubeSnapshotSet).where(CubeSnapshotSet.id == model_set))
            s.execute(delete(DataVersion).where(DataVersion.source_id == a))
            s.execute(delete(TableAsset).where(TableAsset.id == a))
        _cleanup(factory, cid)


def test_被删掉的表留下的唯一版本不打断清理(factory, tmp_path) -> None:
    from db.models import DataVersion, TableAsset
    from modules.data_platform.collection_snapshots import purge

    cid = "ds_pg_" + uuid.uuid4().hex[:8]
    with factory.begin() as s:
        gone = _asset_with_versions(s, tmp_path, cid, "gone", ["v1"], current="v1")
        keep = _asset_with_versions(s, tmp_path, cid, "keep", ["v1", "v2", "v3"], current="v3")
        _snap(
            s,
            cid,
            1,
            1,
            "ready",
            {
                "gone": {"asset_id": gone, "version_id": "v1", "rows": 1, "origin": "built"},
                "keep": {"asset_id": keep, "version_id": "v1", "rows": 1, "origin": "built"},
            },
        )
        _snap(
            s,
            cid,
            2,
            2,
            "ready",
            {"keep": {"asset_id": keep, "version_id": "v2", "rows": 1, "origin": "built"}},
        )
        _snap(
            s,
            cid,
            3,
            2,
            "ready",
            {"keep": {"asset_id": keep, "version_id": "v3", "rows": 1, "origin": "built"}},
        )
    try:
        purge(factory, root=tmp_path, now=datetime.now(timezone.utc))
        with factory() as s:
            assert (
                s.scalars(select(DataVersion.status).where(DataVersion.source_id == gone)).one()
                == "ready"
            )
            assert (
                s.scalars(
                    select(DataVersion.status).where(
                        DataVersion.source_id == keep, DataVersion.version_id == "v1"
                    )
                ).one()
                == "expired"
            )
    finally:
        with factory.begin() as s:
            s.execute(delete(DataVersion).where(DataVersion.source_id.in_([gone, keep])))
            s.execute(delete(TableAsset).where(TableAsset.id.in_([gone, keep])))
        _cleanup(factory, cid)


def test_被杀掉的构建留下的半成品版本一小时后清掉_新的不碰(factory, tmp_path) -> None:
    from db.models import DataVersion, TableAsset
    from modules.data_platform.collection_snapshots import purge

    cid = "ds_pg_" + uuid.uuid4().hex[:8]
    now = datetime.now(timezone.utc)
    with factory.begin() as s:
        a = _asset_with_versions(s, tmp_path, cid, "a", ["v1", "v2"], current="v2")
        for v in ("b_old", "f_old", "b_new"):
            d = tmp_path / a / v
            d.mkdir(parents=True)
            (d / "t.parquet").write_bytes(b"x")
            s.add(
                DataVersion(
                    source_id=a,
                    version_id=v,
                    path=str(d),
                    status="failed" if v == "f_old" else "building",
                    row_counts={},
                )
            )
        s.flush()
        for v in ("b_old", "f_old"):
            s.execute(
                text(
                    "UPDATE data_version SET created_at = :t WHERE source_id = :a AND version_id = :v"
                ),
                {"t": now - timedelta(hours=3), "a": a, "v": v},
            )
        _snap(
            s,
            cid,
            1,
            1,
            "ready",
            {"a": {"asset_id": a, "version_id": "v1", "rows": 1, "origin": "built"}},
        )
        _snap(
            s,
            cid,
            2,
            1,
            "ready",
            {"a": {"asset_id": a, "version_id": "v2", "rows": 1, "origin": "built"}},
        )
    try:
        purge(factory, root=tmp_path, now=now)
        with factory() as s:
            status = {
                v.version_id: v.status
                for v in s.scalars(select(DataVersion).where(DataVersion.source_id == a))
            }
        assert status == {
            "v1": "ready",
            "v2": "ready",
            "b_old": "expired",
            "f_old": "expired",
            "b_new": "building",
        }
        assert not (tmp_path / a / "b_old").exists() and (tmp_path / a / "b_new").exists()
    finally:
        with factory.begin() as s:
            s.execute(delete(DataVersion).where(DataVersion.source_id == a))
            s.execute(delete(TableAsset).where(TableAsset.id == a))
        _cleanup(factory, cid)


def test_溢出目录只清没有在跑的作业且超过一小时的(factory, tmp_path) -> None:
    from db.models import CollectionJob
    from modules.data_platform.collection_snapshots import purge

    cid = "ds_pg_" + uuid.uuid4().hex[:8]
    now = datetime.now(timezone.utc)
    spill = tmp_path / "_collection_build"
    with factory.begin() as s:
        _snap(s, cid, 1, 1, "failed", {})
        job = CollectionJob(collection_id=cid, kind="refresh", status="running", actor_id="t")
        s.add(job)
        s.flush()
        running = job.id
    names = {"running": running, "orphan": "no-such-job", "fresh": "fresh-job"}
    for name in names.values():
        (spill / name).mkdir(parents=True)
        (spill / name / "x.bin").write_bytes(b"x")
    old = (now - timedelta(hours=3)).timestamp()
    for name in (running, "no-such-job"):
        os.utime(spill / name, (old, old))
    try:
        purge(factory, root=tmp_path, now=now)
        assert (spill / running).exists()
        assert not (spill / "no-such-job").exists()
        assert (spill / "fresh-job").exists()
        assert spill.exists()
    finally:
        with factory.begin() as s:
            s.execute(delete(CollectionJob).where(CollectionJob.id == running))
        _cleanup(factory, cid)


def _row(a: str, v: str) -> dict:
    return {"a": {"asset_id": a, "version_id": v, "rows": 1, "origin": "built"}}


def _backdate(s, asset: str, hours: int = 3) -> None:
    s.flush()
    s.execute(
        text("UPDATE data_version SET created_at = :t WHERE source_id = :a"),
        {"t": datetime.now(timezone.utc) - timedelta(hours=hours), "a": asset},
    )


def _drop_asset(factory, *assets: str) -> None:
    from db.models import DataVersion, TableAsset
    from db.version_references import VersionReference

    with factory.begin() as s:
        s.execute(delete(VersionReference).where(VersionReference.source_id.in_(assets)))
        s.execute(delete(DataVersion).where(DataVersion.source_id.in_(assets)))
        s.execute(delete(TableAsset).where(TableAsset.id.in_(assets)))


def _statuses(factory, asset: str) -> dict[str, str]:
    from db.models import DataVersion

    with factory() as s:
        return {
            v.version_id: v.status
            for v in s.scalars(select(DataVersion).where(DataVersion.source_id == asset))
        }


def _numbers(factory, cid: str) -> list[int]:
    with factory() as s:
        return [
            n
            for (n,) in s.execute(
                text(
                    "SELECT number FROM collection_snapshot WHERE collection_id = :c ORDER BY number"
                ),
                {"c": cid},
            )
        ]


@pytest.mark.parametrize("how", ["running_job", "building_snapshot"])
def test_有构建在跑的数据集整个跳过(factory, tmp_path, how) -> None:
    from db.models import CollectionJob, DataVersion
    from modules.data_platform.collection_snapshots import purge

    cid = "ds_pg_" + uuid.uuid4().hex[:8]
    job_id = None
    with factory.begin() as s:
        a = _asset_with_versions(s, tmp_path, cid, "a", ["v1", "v2", "v3"], current="v3")
        d = tmp_path / a / "vb"
        d.mkdir(parents=True)
        (d / "t.parquet").write_bytes(b"x")
        s.add(
            DataVersion(source_id=a, version_id="vb", path=str(d), status="building", row_counts={})
        )
        s.flush()
        _backdate(s, a)
        for n, v in enumerate(["v1", "v2", "v3"], start=1):
            _snap(s, cid, n, 1, "ready", _row(a, v))
        _snap(s, cid, 4, 1, "building" if how == "building_snapshot" else "ready", {})
        if how == "running_job":
            job = CollectionJob(collection_id=cid, kind="publish", status="running", actor_id="t")
            s.add(job)
            s.flush()
            job_id = job.id
    try:
        purge(factory, root=tmp_path, now=datetime.now(timezone.utc))
        assert _statuses(factory, a) == {
            "v1": "ready",
            "v2": "ready",
            "v3": "ready",
            "vb": "building",
        }
        assert (tmp_path / a / "vb").exists()
        assert _numbers(factory, cid) == [1, 2, 3, 4]
    finally:
        if job_id:
            with factory.begin() as s:
                s.execute(delete(CollectionJob).where(CollectionJob.id == job_id))
        _drop_asset(factory, a)
        _cleanup(factory, cid)


def test_被引用的版本连同快照记录一起留着(factory, tmp_path) -> None:
    from modules.data_platform import version_references
    from modules.data_platform.collection_snapshots import purge

    cid = "ds_pg_" + uuid.uuid4().hex[:8]
    with factory.begin() as s:
        a = _asset_with_versions(s, tmp_path, cid, "a", ["v1", "v2", "v3", "v4"], current="v4")
        _backdate(s, a)
        for n, v in enumerate(["v1", "v2", "v3", "v4"], start=1):
            _snap(s, cid, n, 1, "ready", _row(a, v))
        version_references.acquire(s, [(a, "v1")], kind="query", owner_id="q_" + cid)
    try:
        purge(factory, root=tmp_path, now=datetime.now(timezone.utc))
        assert _statuses(factory, a) == {
            "v1": "ready",
            "v2": "expired",
            "v3": "ready",
            "v4": "ready",
        }
        assert _numbers(factory, cid) == [1, 3, 4]
    finally:
        _drop_asset(factory, a)
        _cleanup(factory, cid)


def test_提升成共享的表不按数据集规则清(factory, tmp_path) -> None:
    from db.models import TableAsset
    from modules.data_platform.collection_snapshots import purge

    cid = "ds_pg_" + uuid.uuid4().hex[:8]
    with factory.begin() as s:
        a = _asset_with_versions(s, tmp_path, cid, "a", ["v1", "v2", "v3", "v4"], current="v4")
        s.execute(update(TableAsset).where(TableAsset.id == a).values(origin="shared"))
        _backdate(s, a)
        for n, v in enumerate(["v1", "v2", "v3", "v4"], start=1):
            _snap(s, cid, n, 1, "ready", _row(a, v))
    try:
        purge(factory, root=tmp_path, now=datetime.now(timezone.utc))
        assert set(_statuses(factory, a).values()) == {"ready"}
        assert (tmp_path / a / "v1").exists()
    finally:
        _drop_asset(factory, a)
        _cleanup(factory, cid)


def test_被丢掉的快照和保留的快照共用的版本不清(factory, tmp_path) -> None:
    from modules.data_platform.collection_snapshots import purge

    cid = "ds_pg_" + uuid.uuid4().hex[:8]
    now = datetime.now(timezone.utc)
    with factory.begin() as s:
        a = _asset_with_versions(s, tmp_path, cid, "a", ["v1", "v2", "v3", "v4"], current="v4")
        _backdate(s, a)
        _snap(s, cid, 1, 1, "failed", _row(a, "v1"))
        _snap(s, cid, 2, 1, "ready", _row(a, "v1"))
        _snap(s, cid, 3, 1, "ready", _row(a, "v3"))
        _snap(s, cid, 4, 1, "ready", _row(a, "v4"))
    try:
        purge(factory, root=tmp_path, now=now)
        assert _statuses(factory, a) == {
            "v1": "ready",
            "v2": "expired",
            "v3": "ready",
            "v4": "ready",
        }
        assert _numbers(factory, cid) == [1, 3, 4]
        assert (tmp_path / a / "v1").exists()
    finally:
        _drop_asset(factory, a)
        _cleanup(factory, cid)


def test_删除被拒时_产出引用不丢(factory, tmp_path) -> None:
    from db.models import CollectionOutput
    from db.version_references import VersionReference
    from modules.data_platform import version_references
    from modules.data_platform.collection_snapshots import _expire

    cid = "ds_pg_" + uuid.uuid4().hex[:8]
    job = str(uuid.uuid4())
    with factory.begin() as s:
        a = _asset_with_versions(s, tmp_path, cid, "a", ["v1", "v2"], current="v2")
        s.add(
            CollectionOutput(
                job_id=job,
                collection_id=cid,
                revision=1,
                table_id="a",
                asset_id=a,
                version_id="v2",
                definition={},
            )
        )
        version_references.acquire(s, [(a, "v2")], kind="collection_output", owner_id=job)
    try:
        with factory() as s:
            assert _expire(s, a, "v2", root=tmp_path, now=datetime.now(timezone.utc)) == 0
            s.commit()
        with factory() as s:
            assert (
                s.scalar(
                    select(func.count())
                    .select_from(VersionReference)
                    .where(VersionReference.owner_id == job)
                )
                == 1
            )
    finally:
        with factory.begin() as s:
            s.execute(delete(CollectionOutput).where(CollectionOutput.job_id == job))
        _drop_asset(factory, a)


def test_模型绑定残缺不抛(factory) -> None:
    from db.models import CubeSnapshotSet, SemanticModel
    from modules.data_platform.collection_snapshots import _models_in_use

    sid = "set_" + uuid.uuid4().hex[:8]
    with factory.begin() as s:
        s.add(
            CubeSnapshotSet(
                id=sid,
                tenant_id="default",
                bindings={
                    "x": {"version": "v1"},
                    "y": "oops",
                    "z": {"dataset_id": "d", "version": "v2"},
                },
            )
        )
        s.add(SemanticModel(id="m_" + sid, draft={}, revision=1, current_snapshot_set_id=sid))
    try:
        with factory() as s:
            assert ("d", "v2") in _models_in_use(s)
    finally:
        with factory.begin() as s:
            s.execute(delete(SemanticModel).where(SemanticModel.id == "m_" + sid))
            s.execute(delete(CubeSnapshotSet).where(CubeSnapshotSet.id == sid))


def test_孤儿内部资产目录只清无任何引用且超过宽限期的(factory, tmp_path) -> None:
    from db.models import CollectionJob, CollectionOutput, DataVersion, TableAsset
    from modules.data_platform.collection_snapshots import purge

    def _id() -> str:
        return "ta_int_" + uuid.uuid4().hex[:24]

    now = datetime.now(timezone.utc)
    old = (now - timedelta(hours=30)).timestamp()
    orphan, recent, has_asset, has_version, in_snap, in_job, in_out = (_id() for _ in range(7))
    others = [
        tmp_path / "_collection_build",
        tmp_path / "ta_valuation_prices",
        tmp_path / "random_dir",
        tmp_path / ("ta_int_" + "g" * 24),
    ]
    cid = "ds_pg_" + uuid.uuid4().hex[:8]
    for name in (orphan, recent, has_asset, has_version, in_snap, in_job, in_out):
        (tmp_path / name / "v1").mkdir(parents=True)
        (tmp_path / name / "v1" / "t.parquet").write_bytes(b"x")
    for d in others:
        d.mkdir()
    for d in [
        tmp_path / n for n in (orphan, has_asset, has_version, in_snap, in_job, in_out)
    ] + others:
        os.utime(d, (old, old))

    def _asset(s, asset: str, tenant: str) -> None:
        s.add(
            TableAsset(
                id=asset, name=asset, table_name=asset, origin="dataset_internal",
                owner_dataset_id=cid, tenant_id=tenant, retention={},
            )
        )  # fmt: skip
        s.flush()

    with factory.begin() as s:
        s.info["tenant_id"] = "other-tenant"
        _asset(s, has_asset, "other-tenant")
        s.info["tenant_id"] = "default"
        _asset(s, has_version, "default")
        s.add(DataVersion(source_id=has_version, version_id="v1", path="x", status="ready",
                          is_current=True, row_counts={}))  # fmt: skip
        _snap(s, cid, 1, 1, "ready", _row(in_snap, "v1"))
        s.add(
            CollectionOutput(
                job_id=str(uuid.uuid4()), collection_id=cid, revision=1, table_id="t",
                asset_id=in_out, version_id="v1", definition={},
            )
        )  # fmt: skip
        job = CollectionJob(collection_id=cid, kind="refresh", status="running", actor_id="t",
                            progress={"tables": {"a": {"asset_id": in_job}}})  # fmt: skip
        s.add(job)
        s.flush()
        job_id = job.id
    try:
        purge(factory, root=tmp_path, now=now)
        assert not (tmp_path / orphan).exists()
        for name in (recent, has_asset, has_version, in_snap, in_job, in_out):
            assert (tmp_path / name).exists(), name
        assert all(d.exists() for d in others)
    finally:
        with factory.begin() as s:
            s.execute(delete(CollectionJob).where(CollectionJob.id == job_id))
            s.execute(delete(CollectionOutput).where(CollectionOutput.collection_id == cid))
            s.execute(delete(DataVersion).where(DataVersion.source_id == has_version))
            s.execute(
                text("DELETE FROM table_asset WHERE id IN (:a, :b)"),
                {"a": has_asset, "b": has_version},
            )
        _cleanup(factory, cid)


def _old_dirs(root: Path, names: list[str]) -> None:
    old = (datetime.now(timezone.utc) - timedelta(hours=30)).timestamp()
    for name in names:
        (root / name).mkdir()
        os.utime(root / name, (old, old))


def _tripped(monkeypatch) -> list[str]:
    from modules.data_platform import collection_snapshots as cs

    errors: list[str] = []
    monkeypatch.setattr(cs.logger, "error", lambda event, **kw: errors.append(event))
    return errors


def test_熔断判定_纯函数() -> None:
    from modules.data_platform.collection_snapshots import _abort_reason as r

    assert r(0, 0, False, None) is None
    assert r(3, 3, False, None) == "no_internal_assets_in_db"
    assert r(20, 40, True, None) is None
    assert r(21, 40, True, None) == "too_many"
    assert r(30, 200, True, None) is None
    assert r(51, 200, True, None) == "too_many"
    assert r(30, 40, True, 30) is None
    assert r(31, 40, True, 30) == "too_many"
    assert r(3, 3, False, 1000) == "no_internal_assets_in_db"


def test_熔断_一晚要删的数量异常多时整体不删(factory, tmp_path, monkeypatch) -> None:
    from db.models import TableAsset
    from modules.data_platform.collection_snapshots import _purge_orphan_assets

    live = "ta_int_" + uuid.uuid4().hex[:24]
    with factory.begin() as s:
        s.add(TableAsset(id=live, name=live, table_name=live, origin="dataset_internal",
                         owner_dataset_id="ds_x", retention={}))  # fmt: skip
    names = ["ta_int_" + uuid.uuid4().hex[:24] for _ in range(21)]
    _old_dirs(tmp_path, names + [live])
    errors = _tripped(monkeypatch)
    now = datetime.now(timezone.utc)
    try:
        with factory() as s:
            assert _purge_orphan_assets(s, root=tmp_path, now=now) == 0
        assert all((tmp_path / n).exists() for n in names)
        assert errors == ["orphan_asset_purge_aborted"]
        with factory() as s:
            assert _purge_orphan_assets(s, root=tmp_path, now=now, cap=21) == 21
        assert not any((tmp_path / n).exists() for n in names)
        assert (tmp_path / live).exists()
    finally:
        with factory.begin() as s:
            s.execute(text("DELETE FROM table_asset WHERE id = :a"), {"a": live})
