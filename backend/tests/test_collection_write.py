from __future__ import annotations

import threading
import time
from contextlib import contextmanager
from decimal import Decimal
from pathlib import Path

import duckdb
import pyarrow.parquet as pq
import pytest

from contracts.dataset import DatasetColumn
from core.duckdb_sandbox import QueryCancelledError, interrupt_after
from modules.data_platform.mapping import RowMapper, duckdb_type

COLUMNS = [
    DatasetColumn(column="id", type="string", nullable=False),
    DatasetColumn(column="n", type="integer"),
    DatasetColumn(column="amount", type="decimal", precision=38, scale=6),
    DatasetColumn(column="flag", type="boolean"),
    DatasetColumn(column="d", type="date"),
    DatasetColumn(column="ts", type="timestamp"),
]


def test_duckdb写出的类型和RowMapper一致(tmp_path: Path) -> None:
    target = tmp_path / "t.parquet"
    select = ", ".join(f'CAST("{c.column}" AS {duckdb_type(c)}) AS "{c.column}"' for c in COLUMNS)
    with duckdb.connect() as conn:
        conn.execute(
            "CREATE TABLE src AS SELECT 'a' AS id, 1 AS n, "
            "CAST('12345678901234567890.123456' AS DECIMAL(38,6)) AS amount, true AS flag, "
            "DATE '2026-01-01' AS d, TIMESTAMPTZ '2026-01-01 08:00:00+08' AS ts"
        )
        conn.execute(f"COPY (SELECT {select} FROM src) TO '{target}' (FORMAT PARQUET)")
    written = pq.read_schema(target)
    expected = RowMapper(COLUMNS).to_arrow([]).schema
    assert [(f.name, f.type) for f in written] == [(f.name, f.type) for f in expected]
    assert pq.read_table(target).column("amount")[0].as_py() == Decimal(
        "12345678901234567890.123456"
    )


def test_should_stop为真时打断并报取消() -> None:
    stop = threading.Event()
    with duckdb.connect() as conn:
        threading.Timer(0.2, stop.set).start()
        started = time.monotonic()
        with (
            pytest.raises(QueryCancelledError),
            interrupt_after(conn, 60, should_stop=stop.is_set),
        ):
            conn.execute("SELECT count(*) FROM range(100000000000) a, range(10) b").fetchall()
        assert time.monotonic() - started < 5


@pytest.fixture
def pg():
    from sqlalchemy import create_engine, text
    from sqlalchemy.orm import sessionmaker
    from sqlalchemy.pool import NullPool

    from core.settings import get_settings

    engine = create_engine(get_settings().database_url, poolclass=NullPool)
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1 FROM table_asset LIMIT 0"))
    except Exception as exc:  # noqa: BLE001
        pytest.skip(f"无可用 PostgreSQL：{exc}")
    yield sessionmaker(bind=engine, expire_on_commit=False)
    engine.dispose()


@contextmanager
def _writer(pg, tmp_path, sql: str, columns=None, grain=("id",)):

    import uuid

    from sqlalchemy import delete

    from contracts.dataset_collection import DatasetTableEntry
    from core.duckdb_sandbox import sandboxed
    from db.models import DataVersion, TableAsset
    from modules.data_platform.materialize import new_layout, write_table_version

    cid = "ds_w_" + uuid.uuid4().hex[:8]
    entry = DatasetTableEntry.model_validate(
        {
            "id": "t",
            "name": "t",
            "storage_mode": "materialized",
            "source": {"kind": "sql", "sql": "SELECT 1", "inputs": [], "externals": []},
            "columns": [c.model_dump(mode="json") for c in (columns or COLUMNS[:3])],
            "grain": list(grain),
        }
    )
    with pg() as session:
        layout = new_layout(session, tmp_path, cid, "t")
        try:
            with sandboxed(
                tmp_path, allowed_paths=[layout.table_path(layout.source_id)], timezone="UTC"
            ) as conn:
                conn.execute(f"CREATE TEMP VIEW v AS {sql}")
                yield (
                    cid,
                    layout,
                    session,
                    lambda: write_table_version(
                        session,
                        entry=entry,
                        columns=entry.columns,
                        collection_id=cid,
                        space_id=None,
                        conn=conn,
                        view="v",
                        layout=layout,
                    ),
                )
        finally:
            session.rollback()
            session.execute(delete(DataVersion).where(DataVersion.source_id == layout.source_id))
            session.execute(delete(TableAsset).where(TableAsset.id == layout.source_id))
            session.commit()


def test_写成版本且金额精度不变(pg, tmp_path) -> None:
    from datetime import datetime, timezone

    from db.models import DataVersion, TableAsset

    sql = (
        "SELECT 'a' AS id, 1 AS n, CAST('1.000001' AS DECIMAL(38,6)) AS amount, "
        "TIMESTAMP '2026-01-01 08:00:00' AS ts "
        "UNION ALL SELECT 'b', 2, CAST('2.5' AS DECIMAL(38,6)), TIMESTAMP '2026-01-01 08:00:00'"
    )
    with _writer(pg, tmp_path, sql, COLUMNS[:3] + [COLUMNS[5]]) as (cid, layout, session, write):
        asset_id, version_id, rows = write()
        session.commit()
        assert rows == 2
        version = (
            session.query(DataVersion).filter_by(source_id=asset_id, version_id=version_id).one()
        )
        assert version.status == "ready" and version.is_current is False
        asset = session.get(TableAsset, asset_id)
        assert asset.origin == "dataset_internal" and asset.owner_dataset_id == cid
        table = pq.read_table(layout.table_path(asset_id))
        assert sorted(r.as_py() for r in table.column("amount")) == [
            Decimal("1.000001"),
            Decimal("2.500000"),
        ]

        assert table.column("ts")[0].as_py() == datetime(2026, 1, 1, 8, tzinfo=timezone.utc)


@pytest.mark.parametrize(
    "sql,reason",
    [
        (
            "SELECT 'a' AS id, 1 AS n, 1.0::DECIMAL(38,6) AS amount UNION ALL SELECT 'a', 2, 2.0",
            "声明的结果唯一键不唯一",
        ),
        (
            "SELECT NULL::VARCHAR AS id, 1 AS n, 1.0::DECIMAL(38,6) AS amount",
            "非空列 id 实际存在空值",
        ),
    ],
)
def test_粒度重复或非空列有空值时失败且不留目录(pg, tmp_path, sql, reason) -> None:
    from contracts.errors import ConflictError
    from db.models import DataVersion

    with _writer(pg, tmp_path, sql) as (_cid, layout, session, write):
        with pytest.raises(ConflictError, match=reason):
            write()
        assert not layout.directory.exists()
        failed = session.query(DataVersion).filter_by(version_id=layout.version_id).one()
        assert failed.status == "failed"


def test_没选结果唯一键也能生成数据_不校验唯一(pg, tmp_path) -> None:

    from db.models import TableAsset

    sql = "SELECT 'a' AS id, 1 AS n, 1.0::DECIMAL(38,6) AS amount UNION ALL SELECT 'a', 2, 2.0"
    nullable = [c.model_copy(update={"nullable": True}) for c in COLUMNS[:3]]
    with _writer(pg, tmp_path, sql, nullable, grain=()) as (_cid, _layout, session, write):
        asset_id, _version_id, rows = write()
        session.commit()
        assert rows == 2
        assert session.get(TableAsset, asset_id).primary_key == []
