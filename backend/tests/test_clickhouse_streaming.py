from __future__ import annotations

import os
import uuid
from datetime import date, datetime, timezone
from decimal import Decimal
from pathlib import Path

import pytest
from sqlalchemy import create_engine, text

from contracts.connection import ConnectionSpec
from modules.data_platform import connection as db_engine
from modules.flow.frames import FrameWriter

DSN = os.environ.get("SHUZI_CLICKHOUSE_TEST_DSN", "")
pytestmark = pytest.mark.skipif(
    not DSN, reason="设 SHUZI_CLICKHOUSE_TEST_DSN 指向一个真 ClickHouse 才跑"
)


@pytest.fixture
def table():
    name = "stream_" + uuid.uuid4().hex[:8]
    engine = create_engine(DSN)
    with engine.connect() as conn:
        conn.execute(
            text(
                f"CREATE TABLE {name} (entity String, period Date, "
                "ts DateTime('Asia/Shanghai'), uid UUID, kind Enum8('a'=1,'b'=2), "
                "amount Decimal(38,6), note Nullable(String)) ENGINE = MergeTree ORDER BY entity"
            )
        )
        conn.execute(
            text(
                f"INSERT INTO {name} SELECT concat('E', toString(number)), "
                "toDate('2026-01-01') + number, "
                "toDateTime('2026-09-24 10:00:00', 'Asia/Shanghai') + number, "
                "toUUID('00000000-0000-0000-0000-000000000001'), if(number = 0, 'a', 'b'), "
                "toDecimal128('12345678901234567890.123456', 6) + toDecimal128(number, 6), "
                "if(number = 0, NULL, 'x') FROM numbers(120000)"
            )
        )
    yield name
    with engine.connect() as conn:
        conn.execute(text(f"DROP TABLE {name}"))
    engine.dispose()


def test_clickhouse_streams_arrow_batches_with_the_right_types(table: str, tmp_path: Path) -> None:
    spec = ConnectionSpec(id="ch", name="ch", kind="clickhouse", dsn=DSN)
    writer = FrameWriter(tmp_path / "_flow_spool" / "run" / "db", source="取数")
    batches = []

    def consume(batch):  # type: ignore[no-untyped-def]
        batches.append(batch.num_rows)
        writer.add_table(batch)

    db_engine.for_each_batch(spec, DSN, f"SELECT * FROM {table} ORDER BY entity", consume=consume)
    frame = writer.finish()
    assert frame is not None and frame.rows == 120_000
    assert len(batches) > 1, "要按批来，不能一整份"

    first = next(row for batch in frame.iter_batches() for row in batch if row["entity"] == "E0")
    assert first["amount"] == Decimal("12345678901234567890.123456"), "金额是定点 DECIMAL"
    assert first["period"] == date(2026, 1, 1), "Date 不能是一个天数"

    assert first["ts"] == datetime(2026, 9, 24, 2, 0, tzinfo=timezone.utc), (
        "DateTime 不能是一个秒数"
    )
    assert first["uid"] == "00000000-0000-0000-0000-000000000001"
    assert first["kind"] == "a"
    assert first["note"] is None
