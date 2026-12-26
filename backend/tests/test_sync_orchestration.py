from __future__ import annotations

import os
import uuid
from collections.abc import Iterator
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest
from sqlalchemy import Engine, create_engine, select, text
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import NullPool

from contracts.dataset import DatasetSpec
from db.models import SyncRun
from modules.data_platform import repository, versioning
from modules.data_platform.sync import SourceLock, land_rows

pytestmark = pytest.mark.integration

FACT_TABLE = "fact_valuation"


@pytest.fixture(scope="module")
def engine() -> Iterator[Engine]:
    from core.settings import get_settings

    eng = create_engine(get_settings().database_url, poolclass=NullPool)
    try:
        with eng.connect() as conn:
            conn.execute(text("SELECT 1 FROM table_asset LIMIT 0"))
    except Exception as exc:
        pytest.skip(f"无可用 PostgreSQL：{exc}")
    yield eng
    eng.dispose()


@pytest.fixture
def factory(engine: Engine) -> sessionmaker[Session]:
    return sessionmaker(bind=engine, expire_on_commit=False)


@pytest.fixture
def spec(engine: Engine, factory: sessionmaker[Session], tmp_path: Path) -> Iterator[DatasetSpec]:
    os.environ["DATA_ROOT"] = str(tmp_path / "data")
    from core.settings import get_settings

    get_settings.cache_clear()

    source = DatasetSpec(
        id=f"src_{uuid.uuid4().hex[:8]}",
        name="估值主表",
        table=FACT_TABLE,
        primary_key=["record_id"],
        columns=[
            {"column": "record_id", "type": "string", "nullable": False},
            {"column": "period", "type": "string"},
            {
                "column": "amount",
                "type": "decimal",
                "precision": 38,
                "scale": 6,
            },
            {"column": "updated_at", "type": "timestamp"},
        ],
    )
    with factory() as session:
        repository.save_dataset(session, source)
        session.commit()
    yield source
    with engine.begin() as conn:
        conn.execute(text("DELETE FROM table_asset WHERE id = :i"), {"i": source.id})
    get_settings.cache_clear()


def _records(
    count: int, *, amount: str = "100.000000", prefix: str = "r", fresh: bool = True
) -> list[dict[str, Any]]:

    moment = datetime.now(timezone.utc) + timedelta(hours=1 if fresh else -240)
    return [
        {
            "record_id": f"{prefix}{i}",
            "period": "2026-07",
            "amount": Decimal(amount),
            "updated_at": moment.isoformat(),
        }
        for i in range(count)
    ]


def test_successful_landing_publishes_a_version(
    spec: DatasetSpec, factory: sessionmaker[Session], tmp_path: Path
) -> None:
    outcome = land_rows(
        spec=spec,
        rows=_records(3),
        session_factory=factory,
        data_root=tmp_path / "data",
    )
    assert outcome.status == "success"
    assert outcome.rows_written == 3
    assert outcome.version_id is not None
    directory = tmp_path / "data" / spec.id / outcome.version_id
    assert sorted(p.name for p in directory.iterdir()) == [
        "_manifest.json",
        f"{spec.table}.parquet",
    ]
    assert '"companions"' not in (directory / "_manifest.json").read_text()

    with factory() as session:
        current = versioning.current_version(session, spec.id)
        assert current.version_id == outcome.version_id
        run = session.execute(select(SyncRun).where(SyncRun.source_id == spec.id)).scalar_one()
        assert run.status == "success"


def test_failed_landing_keeps_the_previous_version(
    spec: DatasetSpec, factory: sessionmaker[Session], tmp_path: Path
) -> None:

    data_root = tmp_path / "data"
    good = land_rows(
        spec=spec,
        rows=_records(3),
        session_factory=factory,
        data_root=data_root,
    )

    failed = land_rows(
        spec=spec,
        rows=[{"entity_id": "e1"}],
        session_factory=factory,
        data_root=data_root,
    )
    assert failed.status == "failed"
    assert "不允许为空" in (failed.error or "")

    with factory() as session:
        assert versioning.current_version(session, spec.id).version_id == good.version_id


def test_empty_result_with_existing_data_is_rejected(
    spec: DatasetSpec, factory: sessionmaker[Session], tmp_path: Path
) -> None:

    data_root = tmp_path / "data"
    good = land_rows(
        spec=spec,
        rows=_records(5),
        session_factory=factory,
        data_root=data_root,
    )

    outcome = land_rows(
        spec=spec,
        rows=[],
        session_factory=factory,
        data_root=data_root,
    )
    assert outcome.status == "failed"
    assert "疑似上游异常" in (outcome.error or "")

    with factory() as session:
        assert versioning.current_version(session, spec.id).version_id == good.version_id


def test_large_row_drop_still_publishes(
    spec: DatasetSpec, factory: sessionmaker[Session], tmp_path: Path
) -> None:

    data_root = tmp_path / "data"
    land_rows(
        spec=spec,
        rows=_records(100),
        session_factory=factory,
        data_root=data_root,
    )
    outcome = land_rows(
        spec=spec,
        rows=_records(10),
        session_factory=factory,
        data_root=data_root,
    )
    assert outcome.status == "success", outcome.error


def test_incremental_merge_across_runs(
    spec: DatasetSpec, factory: sessionmaker[Session], tmp_path: Path
) -> None:

    data_root = tmp_path / "data"
    land_rows(
        spec=spec,
        rows=_records(3),
        session_factory=factory,
        data_root=data_root,
        mode="incremental",
    )
    second = land_rows(
        spec=spec,
        rows=_records(1, amount="999.000000", prefix="new"),
        session_factory=factory,
        data_root=data_root,
        mode="incremental",
    )
    assert second.status == "success"
    assert second.rows_written == 4, "3 条旧 + 1 条新"


def test_concurrent_sync_is_skipped_not_queued(
    spec: DatasetSpec, factory: sessionmaker[Session], tmp_path: Path
) -> None:

    with SourceLock(f"dataset:{spec.id}") as held:
        assert held, "第一次应当拿到锁"
        outcome = land_rows(
            spec=spec,
            rows=_records(3),
            session_factory=factory,
            data_root=tmp_path / "data",
        )
        assert outcome.status == "skipped"


def test_lock_is_released_after_use(
    spec: DatasetSpec, factory: sessionmaker[Session], tmp_path: Path
) -> None:

    key = f"dataset:{spec.id}"
    with SourceLock(key) as first:
        assert first
    with SourceLock(key) as second:
        assert second, "上一次用完后锁应当已经释放"


def test_落地文件的可空标记按声明_不随数据和写入路径变(
    spec: DatasetSpec, factory: sessionmaker[Session], tmp_path: Path
) -> None:

    import duckdb
    import pyarrow.parquet as pq

    from modules.data_platform import sync

    data_root = tmp_path / "data"
    declared = {c.column: c.nullable for c in spec.columns}
    rows = _records(2)
    rows[0]["period"] = None

    by_rows = land_rows(spec=spec, rows=rows, session_factory=factory, data_root=data_root)

    delta = tmp_path / "delta.parquet"
    with duckdb.connect() as conn:
        conn.execute(
            "COPY (SELECT 'f' || i AS record_id, '2026-07' AS period, "
            "CAST('1.5' AS DECIMAL(38,6)) AS amount, "
            "TIMESTAMPTZ '2026-07-01 00:00:00+00' AS updated_at FROM range(3) t(i)) "
            f"TO '{delta}' (FORMAT PARQUET)"
        )
    by_frame = sync._land_locked(
        spec=spec,
        rows=None,
        delta=delta,
        session_factory=factory,
        data_root=data_root,
        trigger="push",
        mode="full",
    )

    merged = land_rows(
        spec=spec,
        rows=_records(1, prefix="m"),
        session_factory=factory,
        data_root=data_root,
        mode="incremental",
    )
    for outcome in (by_rows, by_frame, merged):
        assert outcome.status == "success", outcome.error
        assert outcome.version_id is not None
        path = data_root / spec.id / outcome.version_id / f"{spec.table}.parquet"
        assert {f.name: f.nullable for f in pq.read_schema(path)} == declared
    assert merged.rows_written == 4
