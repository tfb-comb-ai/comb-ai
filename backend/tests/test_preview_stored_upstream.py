from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import MagicMock

import pyarrow as pa
import pyarrow.parquet as pq
import pytest

from contracts.dataset_collection import DatasetCollectionDraft, DatasetTableEntry
from contracts.errors import AppError
from modules.data_platform import collection_jobs, preparation_sql
from modules.data_platform.preview_store import PreviewWriter

AMOUNT = pa.decimal128(38, 6)


def _hive(sql: str = "SELECT building, sum(amount) AS amount FROM leases GROUP BY building"):
    return DatasetTableEntry(
        id="a",
        name="租约汇总",
        storage_mode="materialized",
        source={"kind": "sql", "sql": sql, "query_context": {"connection_id": "hive"}},
    )


def _downstream(upstream: str = "a") -> DatasetTableEntry:
    return DatasetTableEntry(
        id="c",
        name="出租率",
        storage_mode="materialized",
        source={
            "kind": "sql",
            "sql": f"SELECT building, amount * 2 AS doubled FROM {upstream}",
            "inputs": [{"alias": upstream, "table_id": upstream}],
        },
    )


def _session(draft: DatasetCollectionDraft) -> MagicMock:
    session = MagicMock()
    session.info = {"collection_definition": draft, "collection_job_id": "job_c"}
    session.get.return_value = SimpleNamespace(kind="duckdb", enabled=True, tenant_id="default")
    return session


def test_预览下游读上游存下的结果_不再查数据源(tmp_path, monkeypatch):
    draft = DatasetCollectionDraft(id="ds", name="ds", tables=[_hive(), _downstream()])
    stored = tmp_path / "a.parquet"
    pq.write_table(
        pa.table(
            {
                "building": ["B1"],
                "amount": pa.array([Decimal("9007199254740993.123456")], AMOUNT),
            }
        ),
        stored,
    )
    asked = []
    monkeypatch.setattr(
        collection_jobs,
        "_stored_result",
        lambda session, collection_id, draft, entry, root, directory, sampled=None: (
            asked.append(entry.id) or [stored]
        ),
    )
    monkeypatch.setattr(
        preparation_sql.external_sql,
        "resolve",
        lambda *args, **kwargs: pytest.fail("预览下游不该再查上游的数据源"),
    )

    settings = collection_jobs.get_settings()
    monkeypatch.setattr(
        collection_jobs,
        "get_settings",
        lambda: settings.model_copy(update={"data_root": tmp_path}),
    )
    result = collection_jobs._run_preview(_session(draft), draft, "c", None, "ds", tmp_path)
    assert asked == ["a"]
    assert result["rows"] == [{"building": "B1", "doubled": "18014398509481986.246912"}]

    assert result["capped"] is False and result["total_rows"] == 1


def test_上游预览只读了前N行_下游的结果也标成样本(tmp_path, monkeypatch):

    draft = DatasetCollectionDraft(id="ds", name="ds", tables=[_hive(), _downstream()])
    stored = tmp_path / "a.parquet"
    pq.write_table(
        pa.table({"building": ["B1"], "amount": pa.array([Decimal("1.5")], AMOUNT)}), stored
    )

    def sampled_upstream(session, collection_id, draft, entry, root, directory, sampled=None):
        sampled.append(True)
        return [stored]

    monkeypatch.setattr(collection_jobs, "_stored_result", sampled_upstream)
    settings = collection_jobs.get_settings()
    monkeypatch.setattr(
        collection_jobs,
        "get_settings",
        lambda: settings.model_copy(update={"data_root": tmp_path}),
    )
    result = collection_jobs._run_preview(_session(draft), draft, "c", None, "ds", tmp_path)
    assert result["capped"] is True and result["complete"] is True
    assert result["total_rows"] is None and result["available_rows"] == 1


def test_上游没有一致的结果时报先运行(tmp_path, monkeypatch):
    draft = DatasetCollectionDraft(id="ds", name="ds", tables=[_hive(), _downstream()])
    monkeypatch.setattr(collection_jobs, "_stored_result", lambda *args: None)
    with pytest.raises(AppError, match="「租约汇总」.*请先运行"):
        collection_jobs._run_preview(_session(draft), draft, "c", None, "ds", tmp_path)


def test_只读平台数据的上游照旧现算(tmp_path, monkeypatch):
    local = DatasetTableEntry(
        id="b",
        name="本地",
        storage_mode="materialized",
        source={
            "kind": "sql",
            "sql": "SELECT 'B1' AS building, CAST('1.5' AS DECIMAL(38,6)) AS amount",
        },
    )
    draft = DatasetCollectionDraft(id="ds", name="ds", tables=[local, _downstream("b")])
    monkeypatch.setattr(
        collection_jobs, "_stored_result", lambda *args: pytest.fail("本地上游不需要先运行")
    )
    result = collection_jobs._run_preview(_session(draft), draft, "c", None, "ds", tmp_path)
    assert result["rows"] == [{"building": "B1", "doubled": "3.000000"}]


def test_零行的上游预览也能被下游读到列(tmp_path):

    from contracts.dataset import DatasetColumn
    from modules.data_platform import preview_store

    writer = PreviewWriter(tmp_path, "empty")
    columns = [
        DatasetColumn(column="building", type="string"),
        DatasetColumn(column="amount", type="decimal", precision=38, scale=6),
    ]
    result = writer.finish(columns)
    [path] = preview_store.stored_files(tmp_path, "empty", result, tmp_path / "out.parquet")
    table = pq.read_table(path)
    assert table.num_rows == 0
    assert table.schema.names == ["building", "amount"]
    assert table.schema.field("amount").type == AMOUNT


def test_已发布版本的定义没变就读发布的文件(tmp_path, monkeypatch):
    from modules.data_platform import collection_snapshots

    draft = DatasetCollectionDraft(id="ds", name="ds", tables=[_hive(), _downstream()])
    published = tmp_path / "published.parquet"
    pq.write_table(pa.table({"building": ["B1"]}), published)
    session = MagicMock()
    session.scalars.return_value = []
    session.get.return_value = SimpleNamespace(published_revision=3)
    monkeypatch.setattr(
        collection_jobs,
        "require_revision",
        lambda s, cid, revision: SimpleNamespace(definition=draft.model_dump(mode="json")),
    )
    monkeypatch.setattr(
        collection_snapshots, "resolve_table", lambda s, cid, revision, table_id: ("asset", "v1")
    )
    monkeypatch.setattr(collection_snapshots, "table_path", lambda root, table: published)
    assert (
        collection_jobs._stored_result(session, "ds", draft, draft.tables[0], tmp_path, tmp_path)
        == published
    )
    changed = DatasetCollectionDraft(
        id="ds", name="ds", tables=[_hive("SELECT 1 AS building"), _downstream()]
    )
    assert (
        collection_jobs._stored_result(
            session, "ds", changed, changed.tables[0], tmp_path, tmp_path
        )
        is None
    ), "发布后改过定义，就不能拿发布的旧数据冒充"


from tests.test_api import api_env  # noqa: E402,F401
from tests.test_collection_builds import World, world  # noqa: E402,F401


def _preview_job(world: World, definition: DatasetCollectionDraft, value: str, **fields) -> str:  # noqa: F811
    from db.models import CollectionJob

    job_id = str(uuid.uuid4())
    writer = PreviewWriter(world.root, job_id)
    writer.append(pa.table({"building": [value]}))
    result = writer.finish()
    with world.factory() as s:
        s.add(
            CollectionJob(
                id=job_id,
                tenant_id="default",
                collection_id=world.cid,
                kind="preview",
                table_id="a",
                status=fields.pop("status", "success"),
                definition=definition.model_dump(mode="json"),
                definition_revision=1,
                result=result,
                finished_at=fields.pop("finished_at", datetime.now(timezone.utc)),
            )
        )
        s.commit()
    return job_id


@pytest.mark.integration
def test_按定义找最近一次成功预览(world: World, tmp_path) -> None:  # noqa: F811
    world.root = tmp_path
    current = DatasetCollectionDraft(id=world.cid, name="ds", tables=[_hive(), _downstream()])
    changed = DatasetCollectionDraft(
        id=world.cid, name="ds", tables=[_hive("SELECT 'z' AS building"), _downstream()]
    )
    world.create(*[t.model_dump(mode="json") for t in current.tables])
    now = datetime.now(timezone.utc)
    _preview_job(world, current, "很早", finished_at=now - timedelta(days=2))
    _preview_job(world, current, "一致", finished_at=now - timedelta(hours=1))
    _preview_job(world, changed, "定义不同", finished_at=now - timedelta(minutes=10))
    _preview_job(world, current, "失败", status="failed", finished_at=now)

    def read() -> list[str]:
        with world.factory() as s:
            found = collection_jobs._stored_result(
                s, world.cid, current, current.tables[0], tmp_path, tmp_path / "inline"
            )
        if found is None:
            return []
        return [row["building"] for path in found for row in pq.read_table(path).to_pylist()]

    assert read() == ["一致"]

    from db.models import CollectionJob

    with world.factory() as s:
        for job in s.query(CollectionJob).filter(CollectionJob.collection_id == world.cid):
            job.finished_at = now - timedelta(days=2)
        s.commit()
    assert read() == [], "过期（24 小时）的预览不再算数，未发布时就该报「先运行」"
