from __future__ import annotations

from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path
from typing import Any

import duckdb
import pytest

from contracts.dataset import DatasetSpec
from contracts.version import VersionManifest
from modules.data_platform.mapping import RowMapper, logical_type_name
from modules.data_platform.merge import merge_into_new_version
from modules.data_platform.storage import new_version_layout

FACT_SPEC = DatasetSpec(
    id="src_valuation",
    name="估值主表",
    table="fact_valuation",
    primary_key=["record_id"],
    columns=[
        {"column": "record_id", "type": "string", "nullable": False},
        {"column": "entity_id", "type": "string"},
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


INITIAL_RECORDS: list[dict[str, Any]] = [
    {
        "record_id": "r1",
        "entity_id": "E001",
        "period": "2026-07",
        "amount": Decimal("123456789.123456"),
        "updated_at": "2026-08-01T00:00:00Z",
    },
    {
        "record_id": "r2",
        "entity_id": "E002",
        "period": "2026-07",
        "amount": Decimal("1000.000001"),
        "updated_at": "2026-08-01T00:00:00Z",
    },
    {
        "record_id": "r3",
        "entity_id": "E003",
        "period": "2026-07",
        "amount": Decimal("0.000001"),
        "updated_at": "2026-08-01T00:00:00Z",
    },
]


def _read_rows(parquet: Path) -> list[tuple[Any, ...]]:
    conn = duckdb.connect()
    try:
        return conn.execute(
            f"SELECT record_id, entity_id, amount FROM read_parquet('{parquet}') ORDER BY record_id"
        ).fetchall()
    finally:
        conn.close()


async def test_first_sync_writes_full_version(tmp_path: Path) -> None:
    extractor = RowMapper(FACT_SPEC.columns)
    records = INITIAL_RECORDS
    assert len(records) == 3

    layout = new_version_layout(tmp_path, FACT_SPEC.id)
    layout.ensure_directory()
    written = merge_into_new_version(
        delta=extractor.to_arrow(records),
        previous_parquet=None,
        output_parquet=layout.table_path(FACT_SPEC.table),
        primary_key=FACT_SPEC.primary_key,
        updated_at_column="updated_at",
    )

    assert written == 3
    assert layout.table_path("fact_valuation").is_file()


async def test_decimal_precision_survives_the_whole_pipeline(tmp_path: Path) -> None:

    extractor = RowMapper(FACT_SPEC.columns)
    records = INITIAL_RECORDS

    layout = new_version_layout(tmp_path, FACT_SPEC.id)
    layout.ensure_directory()
    target = layout.table_path("fact_valuation")
    merge_into_new_version(
        delta=extractor.to_arrow(records),
        previous_parquet=None,
        output_parquet=target,
        primary_key=["record_id"],
        updated_at_column="updated_at",
    )

    amounts = {row[0]: row[2] for row in _read_rows(target)}
    assert amounts["r1"] == Decimal("123456789.123456")
    assert amounts["r2"] == Decimal("1000.000001")
    assert amounts["r3"] == Decimal("0.000001")
    assert all(isinstance(v, Decimal) for v in amounts.values())


async def test_incremental_merge_updates_and_appends(tmp_path: Path) -> None:

    extractor = RowMapper(FACT_SPEC.columns)

    v1 = new_version_layout(tmp_path, FACT_SPEC.id, datetime(2026, 9, 1, 10, tzinfo=timezone.utc))
    v1.ensure_directory()
    merge_into_new_version(
        delta=extractor.to_arrow(INITIAL_RECORDS),
        previous_parquet=None,
        output_parquet=v1.table_path("fact_valuation"),
        primary_key=["record_id"],
        updated_at_column="updated_at",
    )

    delta_records = [
        {
            "record_id": "r2",
            "entity_id": "E002",
            "period": "2026-07",
            "amount": Decimal("2000.500000"),
            "updated_at": "2026-09-01T00:00:00Z",
        },
        {
            "record_id": "r4",
            "entity_id": "E004",
            "period": "2026-08",
            "amount": Decimal("55.250000"),
            "updated_at": "2026-09-01T00:00:00Z",
        },
    ]
    v2 = new_version_layout(tmp_path, FACT_SPEC.id, datetime(2026, 9, 1, 18, tzinfo=timezone.utc))
    v2.ensure_directory()
    written = merge_into_new_version(
        delta=extractor.to_arrow(delta_records),
        previous_parquet=v1.table_path("fact_valuation"),
        output_parquet=v2.table_path("fact_valuation"),
        primary_key=["record_id"],
        updated_at_column="updated_at",
    )

    assert written == 4, "3 条旧记录 + 1 条新增，r2 被覆盖而不是重复"
    rows = {row[0]: row[2] for row in _read_rows(v2.table_path("fact_valuation"))}
    assert rows["r2"] == Decimal("2000.500000"), "被重估的记录应取新值"
    assert rows["r1"] == Decimal("123456789.123456"), "未变更的记录保持不变"
    assert rows["r4"] == Decimal("55.250000")

    assert {r[0]: r[2] for r in _read_rows(v1.table_path("fact_valuation"))}["r2"] == Decimal(
        "1000.000001"
    )


async def test_merge_is_idempotent_with_overlapping_window(tmp_path: Path) -> None:

    extractor = RowMapper(FACT_SPEC.columns)
    v1 = new_version_layout(tmp_path, FACT_SPEC.id, datetime(2026, 9, 1, 10, tzinfo=timezone.utc))
    v1.ensure_directory()
    merge_into_new_version(
        delta=extractor.to_arrow(INITIAL_RECORDS),
        previous_parquet=None,
        output_parquet=v1.table_path("fact_valuation"),
        primary_key=["record_id"],
        updated_at_column="updated_at",
    )

    v2 = new_version_layout(tmp_path, FACT_SPEC.id, datetime(2026, 9, 1, 11, tzinfo=timezone.utc))
    v2.ensure_directory()
    written = merge_into_new_version(
        delta=extractor.to_arrow(INITIAL_RECORDS),
        previous_parquet=v1.table_path("fact_valuation"),
        output_parquet=v2.table_path("fact_valuation"),
        primary_key=["record_id"],
        updated_at_column="updated_at",
    )
    assert written == 3, "重复拉取不应产生重复行"


async def test_delta_with_duplicate_primary_keys_takes_latest(tmp_path: Path) -> None:

    extractor = RowMapper(FACT_SPEC.columns)
    duplicated = [
        {
            "record_id": "r9",
            "entity_id": "E009",
            "period": "2026-07",
            "amount": Decimal("1.000000"),
            "updated_at": "2026-09-01T00:00:00Z",
        },
        {
            "record_id": "r9",
            "entity_id": "E009",
            "period": "2026-07",
            "amount": Decimal("9.000000"),
            "updated_at": "2026-09-02T00:00:00Z",
        },
    ]
    layout = new_version_layout(tmp_path, FACT_SPEC.id)
    layout.ensure_directory()
    written = merge_into_new_version(
        delta=extractor.to_arrow(duplicated),
        previous_parquet=None,
        output_parquet=layout.table_path("fact_valuation"),
        primary_key=["record_id"],
        updated_at_column="updated_at",
    )
    assert written == 1
    assert _read_rows(layout.table_path("fact_valuation"))[0][2] == Decimal("9.000000")


async def test_delta_without_updated_at_takes_the_last_occurrence(tmp_path: Path) -> None:

    extractor = RowMapper(FACT_SPEC.columns)
    duplicated = [
        {
            "record_id": "r9",
            "entity_id": "E009",
            "period": "2026-07",
            "amount": Decimal("1.000000"),
            "updated_at": "2026-09-01T00:00:00Z",
        },
        {
            "record_id": "r9",
            "entity_id": "E009",
            "period": "2026-07",
            "amount": Decimal("9.000000"),
            "updated_at": "2026-09-01T00:00:00Z",
        },
    ]
    layout = new_version_layout(tmp_path, FACT_SPEC.id)
    layout.ensure_directory()
    written = merge_into_new_version(
        delta=extractor.to_arrow(duplicated),
        previous_parquet=None,
        output_parquet=layout.table_path("fact_valuation"),
        primary_key=["record_id"],
    )
    assert written == 1
    assert _read_rows(layout.table_path("fact_valuation"))[0][2] == Decimal("9.000000")


async def test_schema_change_is_rejected_not_silently_filled(tmp_path: Path) -> None:

    extractor = RowMapper(FACT_SPEC.columns)
    v1 = new_version_layout(tmp_path, FACT_SPEC.id, datetime(2026, 9, 1, 10, tzinfo=timezone.utc))
    v1.ensure_directory()
    merge_into_new_version(
        delta=extractor.to_arrow(INITIAL_RECORDS),
        previous_parquet=None,
        output_parquet=v1.table_path("fact_valuation"),
        primary_key=["record_id"],
        updated_at_column="updated_at",
    )

    extended = DatasetSpec.model_validate(
        {
            **FACT_SPEC.model_dump(),
            "columns": [
                *[m.model_dump() for m in FACT_SPEC.columns],
                {"column": "currency", "type": "string"},
            ],
        }
    )
    new_extractor = RowMapper(extended.columns)
    v2 = new_version_layout(tmp_path, FACT_SPEC.id, datetime(2026, 9, 1, 12, tzinfo=timezone.utc))
    v2.ensure_directory()

    from contracts.errors import AppError

    with pytest.raises(AppError, match="全量重建"):
        merge_into_new_version(
            delta=new_extractor.to_arrow([{**INITIAL_RECORDS[0], "currency": "CNY"}]),
            previous_parquet=v1.table_path("fact_valuation"),
            output_parquet=v2.table_path("fact_valuation"),
            primary_key=["record_id"],
            updated_at_column="updated_at",
        )


@pytest.mark.parametrize("by_frame", [False, True])
def test_整数主键改为文本后增量合并按文本比较(tmp_path: Path, by_frame: bool) -> None:
    import pyarrow as pa
    import pyarrow.parquet as pq

    previous = tmp_path / "previous.parquet"
    output = tmp_path / "merged.parquet"
    schema = pa.schema(
        [("entity_id", pa.int64()), ("period", pa.string()), ("amount", pa.decimal128(38, 6))]
    )
    pq.write_table(
        pa.Table.from_pylist(
            [
                {"entity_id": 21204, "period": "01", "amount": Decimal("1.000001")},
                {
                    "entity_id": 21205,
                    "period": "01",
                    "amount": Decimal("9007199254740993.123456"),
                },
            ],
            schema=schema,
        ),
        previous,
    )
    original = previous.read_bytes()
    delta = pa.Table.from_pylist(
        [
            {"entity_id": "21204", "period": "01", "amount": Decimal("2.000002")},
            {"entity_id": "21204A1", "period": "01", "amount": Decimal("3.000003")},
            {"entity_id": "021204", "period": "01", "amount": Decimal("4.000004")},
        ],
        schema=schema.set(0, pa.field("entity_id", pa.string())),
    )
    delta_path = tmp_path / "delta.parquet"
    pq.write_table(delta, delta_path)
    written = merge_into_new_version(
        delta=delta_path if by_frame else delta,
        previous_parquet=previous,
        output_parquet=output,
        primary_key=["entity_id", "period"],
    )

    assert written == 4
    assert pq.read_schema(output).field("entity_id").type == pa.string()
    assert {row["entity_id"]: row["amount"] for row in pq.read_table(output).to_pylist()} == {
        "21204": Decimal("2.000002"),
        "21205": Decimal("9007199254740993.123456"),
        "21204A1": Decimal("3.000003"),
        "021204": Decimal("4.000004"),
    }
    assert previous.read_bytes() == original


async def test_manifest_allows_rebuilding_registry_from_disk(tmp_path: Path) -> None:

    extractor = RowMapper(FACT_SPEC.columns)
    layout = new_version_layout(tmp_path, FACT_SPEC.id)
    layout.ensure_directory()
    rows = merge_into_new_version(
        delta=extractor.to_arrow(INITIAL_RECORDS),
        previous_parquet=None,
        output_parquet=layout.table_path("fact_valuation"),
        primary_key=["record_id"],
        updated_at_column="updated_at",
    )

    layout.write_manifest(
        VersionManifest(
            source_id=FACT_SPEC.id,
            version_id=layout.version_id,
            created_at=datetime.now(timezone.utc),
            row_counts={"fact_valuation": rows},
            schemas={"fact_valuation": {m.column: logical_type_name(m) for m in FACT_SPEC.columns}},
        )
    )

    restored = layout.read_manifest()
    assert restored.row_counts["fact_valuation"] == 3
    assert restored.schemas["fact_valuation"]["amount"] == "decimal(38,6)"


def test_primary_key_columns_cannot_be_nullable() -> None:

    with pytest.raises(ValueError, match="主键列不能可空"):
        DatasetSpec(
            id="bad",
            name="主键可空",
            table="fact_bad",
            primary_key=["record_id"],
            columns=[
                {"column": "record_id", "type": "string", "nullable": True},
                {"column": "amount", "type": "decimal", "precision": 38, "scale": 6},
            ],
        )


def test_retired_manifest_metadata_does_not_change_historical_snapshot(tmp_path: Path) -> None:
    import json
    from datetime import datetime, timezone

    layout = new_version_layout(tmp_path, "old_asset")
    layout.ensure_directory()
    payload = {
        "source_id": "old_asset",
        "version_id": layout.version_id,
        "created_at": datetime.now(timezone.utc).isoformat(),
        "row_counts": {"old_asset": 1},
        "schemas": {"old_asset": {"id": "string"}},
        "companions": {"old_dimension": {"source_id": "old", "version_id": "v0", "row_count": 1}},
    }
    content = json.dumps(payload)
    layout.manifest_path.write_text(content)
    manifest = layout.read_manifest()
    assert manifest.row_counts == {"old_asset": 1}
    assert "companions" not in manifest.model_dump()
    assert layout.manifest_path.read_text() == content


@pytest.mark.parametrize("content", ["null", "[]", "1", "{broken"])
def test_unreadable_manifest_keeps_existing_fallback(tmp_path: Path, content: str) -> None:
    from modules.data_platform.storage import read_manifest_at

    layout = new_version_layout(tmp_path, "old_asset")
    layout.ensure_directory()
    layout.manifest_path.write_text(content)
    assert read_manifest_at(tmp_path, "old_asset", layout.version_id) is None


def test_声明非空的列在旧数据里有空值_落地报清楚是哪一列(tmp_path: Path) -> None:

    import pyarrow as pa
    import pyarrow.parquet as pq

    from contracts.dataset import DatasetColumn
    from contracts.errors import InvalidRequestError
    from modules.data_platform.mapping import declare_nullability

    path = tmp_path / "t.parquet"
    pq.write_table(pa.table({"id": ["a", "b"], "code": ["x", None]}), path)
    before = path.read_bytes()
    columns = [
        DatasetColumn(column="id", type="string", nullable=False),
        DatasetColumn(column="code", type="string", nullable=False),
    ]
    with pytest.raises(InvalidRequestError, match="列 code 声明为非空.*全量重新落地"):
        declare_nullability(path, columns)
    assert path.read_bytes() == before
    assert sorted(p.name for p in tmp_path.iterdir()) == ["t.parquet"]
