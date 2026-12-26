import os
from datetime import date
from decimal import Decimal

import pyarrow as pa
import pytest

from contracts.common import ColumnCondition
from contracts.errors import ConflictError
from modules.data_platform.preview_store import (
    PreviewWriter,
    distinct_values,
    preview_info,
    purge_previews,
    read_page,
)


def test_first_page_is_readable_before_the_query_finishes(tmp_path):
    progress = []
    writer = PreviewWriter(tmp_path, "stream", on_progress=progress.append)
    writer.append(pa.table({"id": range(200)}))
    assert progress[0]["total_rows"] is None
    assert progress[0]["available_rows"] == 200
    assert progress[0]["complete"] is False
    assert progress[0]["has_more"] is True
    assert read_page(tmp_path, "stream", inline_result=writer.result())[0] == [
        {"id": i} for i in range(200)
    ]
    with pytest.raises(ConflictError, match="尚未"):
        read_page(tmp_path, "stream", page=2, inline_result=writer.result())
    writer.append(pa.table({"id": range(200, 450)}))
    assert read_page(tmp_path, "stream", page=2)[0] == [{"id": i} for i in range(200, 400)]
    result = writer.finish()
    assert result["complete"] is True
    assert result["total_rows"] == 450
    assert result["has_more"] is False
    assert read_page(tmp_path, "stream", page=3)[0] == [{"id": i} for i in range(400, 450)]


def test_more_than_100000_rows_are_preserved_and_pageable(tmp_path):
    writer = PreviewWriter(tmp_path, "large")
    for start in range(0, 100001, 5000):
        writer.append(pa.table({"id": range(start, min(start + 5000, 100001))}))
    result = writer.finish()
    assert result["available_rows"] == result["total_rows"] == 100001
    assert read_page(tmp_path, "large", page=501)[0] == [{"id": 100000}]


def test_one_page_reuses_inline_result_without_parquet_and_supports_smaller_pages(tmp_path):
    writer = PreviewWriter(tmp_path, "inline")
    amount = Decimal("9007199254740993.123456")
    writer.append(
        pa.table({"id": range(150), "amount": [amount] * 150, "day": [date(2026, 10, 11)] * 150})
    )
    result = writer.finish()
    assert not list((tmp_path / "_collection_previews").rglob("*.parquet"))
    assert result["total_rows"] == 150
    rows, matched, total = read_page(
        tmp_path, "inline", page=2, page_size=100, inline_result=result
    )
    assert len(rows) == 50 and rows[0]["id"] == 100 and matched == total == 150
    assert rows[0]["amount"] == amount and rows[0]["day"] == date(2026, 10, 11)
    sorted_rows, _, _ = read_page(
        tmp_path, "inline", sort="id", descending=True, inline_result=result
    )
    assert sorted_rows[0]["id"] == 149
    assert distinct_values(tmp_path, "inline", column="amount", inline_result=result) == (
        [str(amount)],
        1,
    )


def test_inline_decimals_wider_than_declared_read_back(tmp_path):

    values = {
        "d10": (pa.decimal128(10, 2), [Decimal("5000000000.00"), Decimal("-5000000000.00"), None]),
        "d5": (pa.decimal128(5, 2), [Decimal("1000.00"), None, Decimal("1.50")]),
    }
    table = pa.table(
        {
            name: pa.array(column, pa.decimal128(38, kind.scale)).cast(kind, safe=False)
            for name, (kind, column) in values.items()
        }
    )
    writer = PreviewWriter(tmp_path, "wide")
    writer.append(table)
    result = writer.finish()
    rows, _, _ = read_page(tmp_path, "wide", inline_result=result)
    for name, (_, column) in values.items():
        assert [row[name] for row in rows] == column
    sorted_rows, _, _ = read_page(tmp_path, "wide", sort="d10", inline_result=result)
    assert sorted_rows[0]["d10"] == Decimal("-5000000000.00")


def test_inline_to_parts_does_not_duplicate_or_lose_rows(tmp_path):
    writer = PreviewWriter(tmp_path, "promote")
    writer.append(pa.table({"id": range(200)}))
    initial = writer.result()
    snapshot = preview_info(tmp_path, "promote")
    assert snapshot.get("inline") is True
    writer.append(pa.table({"id": range(200, 201)}))
    result = writer.finish()
    assert result["total_rows"] == 201
    assert read_page(tmp_path, "promote", page=2)[0] == [{"id": 200}]
    assert read_page(tmp_path, "promote", info=snapshot, inline_result=initial)[0] == [
        {"id": i} for i in range(200)
    ]


def test_inline_counts_match_the_database_result_snapshot(tmp_path):
    writer = PreviewWriter(tmp_path, "inline_snapshot")
    writer.append(pa.table({"id": range(100)}))
    older = writer.result()
    writer.append(pa.table({"id": range(100, 200)}))
    writer.finish()
    info = preview_info(tmp_path, "inline_snapshot", older)
    assert info["available_rows"] == 100 and info["total_rows"] is None and not info["complete"]
    rows, matched, total = read_page(tmp_path, "inline_snapshot", info=info, inline_result=older)
    assert len(rows) == matched == total == 100


@pytest.mark.parametrize("fail_at", [2, 3])
def test_failed_promotion_retains_all_already_published_inline_rows(tmp_path, monkeypatch, fail_at):
    writer = PreviewWriter(tmp_path, "promotion_failure")
    writer.append(pa.table({"id": range(100)}))
    writer.append(pa.table({"id": range(100, 200)}))
    cached = writer.result()
    write = writer._write_part
    calls = 0

    def fail(table):
        nonlocal calls
        calls += 1
        if calls == fail_at:
            raise OSError("disk full")
        write(table)

    monkeypatch.setattr(writer, "_write_part", fail)
    with pytest.raises(OSError, match="disk full"):
        writer.append(pa.table({"id": [200]}))
    writer.stop()
    info = preview_info(tmp_path, "promotion_failure", cached)
    assert info.get("inline") is True and info["available_rows"] == 200
    assert info["complete"] is False and info["total_rows"] is None
    assert read_page(tmp_path, "promotion_failure", inline_result=cached)[0] == [
        {"id": i} for i in range(200)
    ]
    assert not list((tmp_path / "_collection_previews").rglob("*.parquet"))


def test_page_uses_the_same_snapshot_as_its_response_counts(tmp_path):
    writer = PreviewWriter(tmp_path, "snapshot")
    writer.append(pa.table({"id": range(250)}))
    snapshot = preview_info(tmp_path, "snapshot")
    writer.append(pa.table({"id": range(250, 400)}))
    writer.finish()
    rows, matched, total = read_page(tmp_path, "snapshot", page=2, info=snapshot)
    assert rows == [{"id": i} for i in range(200, 250)]
    assert matched == total == snapshot["available_rows"] == 250
    assert snapshot["complete"] is False


def test_partial_results_cannot_be_sorted_filtered_or_used_for_distinct_values(tmp_path):
    writer = PreviewWriter(tmp_path, "partial")
    writer.append(pa.table({"id": [2, 1]}))
    for arguments in [
        {"sort": "id"},
        {"filters": [ColumnCondition(column="id", operator="eq", values=["1"])]},
    ]:
        with pytest.raises(ConflictError, match="完整"):
            read_page(tmp_path, "partial", **arguments)
    with pytest.raises(ConflictError, match="完整"):
        distinct_values(tmp_path, "partial", column="id")
    writer.append(pa.table({"id": [3, 0]}))
    result = writer.finish()
    assert read_page(tmp_path, "partial", sort="id", inline_result=result)[0] == [
        {"id": i} for i in range(4)
    ]
    rows, matched, total = read_page(
        tmp_path,
        "partial",
        filters=[ColumnCondition(column="id", operator="eq", values=["99"])],
        inline_result=result,
    )
    assert rows == [] and matched == 0 and total == 4
    assert distinct_values(tmp_path, "partial", column="id", inline_result=result) == (
        ["0", "1", "2", "3"],
        4,
    )


def test_cancelled_or_failed_preview_retains_only_explicitly_incomplete_data(tmp_path):
    writer = PreviewWriter(tmp_path, "cancelled")
    writer.append(pa.table({"id": [1, 2]}))
    result = writer.stop()
    assert result["complete"] is False
    assert result["total_rows"] is None
    assert result["has_more"] is False
    assert preview_info(tmp_path, "cancelled")["has_more"] is False
    assert read_page(tmp_path, "cancelled", inline_result=result)[0] == [{"id": 1}, {"id": 2}]
    with pytest.raises(ConflictError, match="完整"):
        read_page(tmp_path, "cancelled", sort="id")


def test_expression_names_duplicates_and_decimal_are_not_lost_in_progress(tmp_path):
    writer = PreviewWriter(tmp_path, "names")
    amount = Decimal("9007199254740993.123456")
    writer.append(
        pa.Table.from_arrays(
            [pa.array([amount]), pa.array([amount + 1]), pa.array([7])],
            names=["sum(amount)", "sum(amount)", "sum_amount"],
        )
    )
    result = writer.finish()
    columns = result["columns"]
    names = [column["column"] for column in columns]
    assert len(set(name.casefold() for name in names)) == 3
    assert names[-1] == "sum_amount"
    assert columns[0]["label"] == columns[1]["label"] == "sum(amount)"
    rows = read_page(tmp_path, "names", inline_result=result)[0]
    assert rows[0][names[0]] == amount
    assert rows[0][names[1]] == amount + 1
    assert result["rows"][0][names[0]] == str(amount)


def test_empty_stream_has_columns_and_a_known_zero_only_at_completion(tmp_path):
    writer = PreviewWriter(tmp_path, "empty")
    writer.append(pa.table({"id": pa.array([], pa.int64())}))
    assert preview_info(tmp_path, "empty")["total_rows"] is None
    result = writer.finish()
    assert result["total_rows"] == 0 and result["complete"] is True
    assert result["columns"][0]["column"] == "id"
    assert read_page(tmp_path, "empty", inline_result=result) == ([], 0, 0)


def test_purge_reclaims_crashed_spill_but_keeps_active_workers(tmp_path):
    spill = tmp_path / "_collection_preview_spill"
    active, abandoned = spill / "job-active-abc123", spill / "job-failed-xyz123"
    active.mkdir(parents=True)
    abandoned.mkdir()
    (active / "input.parquet").write_bytes(b"active")
    (abandoned / "input.parquet").write_bytes(b"abandoned")
    os.utime(abandoned, (50, 50))
    recent = spill / "job-new-def456"
    recent.mkdir()
    os.utime(recent, (200, 200))
    purge_previews(tmp_path)
    assert abandoned.exists()
    purge_previews(tmp_path, active_spill_jobs={"job-active"}, spill_before=100)
    assert active.exists() and recent.exists() and not abandoned.exists()


def test_excluding_values_keeps_the_rows_where_the_column_is_empty(tmp_path):

    writer = PreviewWriter(tmp_path, "exclude")
    writer.append(pa.table({"region": ["华东", None, "华南", "华东"]}))
    result = writer.finish()
    rows, matched, _ = read_page(
        tmp_path,
        "exclude",
        inline_result=result,
        filters=[ColumnCondition(column="region", operator="not_in", values=["华东"])],
    )
    assert matched == 2
    assert rows == [{"region": None}, {"region": "华南"}]
