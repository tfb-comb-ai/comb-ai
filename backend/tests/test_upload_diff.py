from __future__ import annotations

from pathlib import Path
from typing import Any

import pyarrow.parquet as pq
import pytest

from contracts.dataset import DatasetSpec
from modules.data_platform.diff import diff_against_version
from modules.data_platform.mapping import RowMapper
from modules.data_platform.merge import merge_into_new_version

SPEC = DatasetSpec(
    id="auth_flags",
    name="权限标记",
    table="auth_flags",
    primary_key=["username"],
    columns=[
        {"column": "username", "type": "string", "nullable": False},
        {"column": "loc", "type": "string"},
        {"column": "entity_gov", "type": "boolean"},
        {"column": "amount", "type": "decimal", "precision": 38, "scale": 6},
    ],
)


def _publish(tmp_path: Path, rows: list[dict[str, Any]], name: str = "v1") -> Path:

    out = tmp_path / name / "auth_flags.parquet"
    merge_into_new_version(
        delta=RowMapper(SPEC.columns).to_arrow(rows),
        previous_parquet=None,
        output_parquet=out,
        primary_key=SPEC.primary_key,
    )
    return out


def _merged_rows(previous: Path | None, rows: list[dict[str, Any]], tmp_path: Path, mode: str):

    out = tmp_path / "merged" / "auth_flags.parquet"
    merge_into_new_version(
        delta=RowMapper(SPEC.columns).to_arrow(rows),
        previous_parquet=previous if mode == "incremental" else None,
        output_parquet=out,
        primary_key=SPEC.primary_key,
    )
    return {r["username"]: r for r in pq.read_table(out).to_pylist()}


async def test_no_previous_version_means_everything_is_added(tmp_path: Path) -> None:
    rows = [{"username": "a", "loc": "1", "entity_gov": "1", "amount": "1.5"}]
    result = diff_against_version(spec=SPEC, rows=rows, previous_parquet=None, mode="full")
    assert (result.added, result.changed, result.removed) == (1, 0, 0)


@pytest.mark.parametrize("mode,removed", [("full", 1), ("incremental", 0)])
def test_整数主键改为文本后预览与落地一致(tmp_path: Path, mode: str, removed: int) -> None:
    import pyarrow as pa

    spec = DatasetSpec(
        id="changed_key",
        name="changed_key",
        primary_key=["entity_id"],
        columns=[
            {"column": "entity_id", "type": "string", "nullable": False},
            {"column": "label", "type": "string"},
        ],
    )
    previous = tmp_path / "previous.parquet"
    pq.write_table(pa.table({"entity_id": [21204, 21205], "label": ["old", "kept"]}), previous)
    rows = [
        {"entity_id": "21204", "label": "updated"},
        {"entity_id": "21204A1", "label": "added"},
        {"entity_id": "021204", "label": "leading_zero"},
    ]
    result = diff_against_version(spec=spec, rows=rows, previous_parquet=previous, mode=mode)
    assert (result.added, result.changed, result.removed) == (2, 1, removed)
    assert result.changed_rows[0].before == {"entity_id": "21204", "label": "old"}
    assert result.changed_rows[0].after == {"entity_id": "21204", "label": "updated"}

    output = tmp_path / "merged.parquet"
    written = merge_into_new_version(
        delta=RowMapper(spec.columns).to_arrow(rows),
        previous_parquet=previous if mode == "incremental" else None,
        output_parquet=output,
        primary_key=spec.primary_key,
    )
    assert written == 4 - removed
    values = {r["entity_id"]: r["label"] for r in pq.read_table(output).to_pylist()}
    assert values["21204"] == "updated"
    assert values["21204A1"] == "added"
    assert values["021204"] == "leading_zero"
    assert ("21205" in values) == (mode == "incremental")


async def test_reuploading_the_same_file_shows_no_difference(tmp_path: Path) -> None:

    rows = [
        {"username": "a", "loc": "1", "entity_gov": "1", "amount": "1.500000"},
        {"username": "b", "loc": "0", "entity_gov": "0", "amount": "2.000000"},
    ]
    previous = _publish(tmp_path, rows)
    result = diff_against_version(spec=SPEC, rows=rows, previous_parquet=previous, mode="full")
    assert (result.added, result.changed, result.removed) == (0, 0, 0)


async def test_decimal_scale_difference_is_not_a_change(tmp_path: Path) -> None:

    previous = _publish(tmp_path, [{"username": "a", "entity_gov": "1", "amount": "1.500000"}])
    result = diff_against_version(
        spec=SPEC,
        rows=[{"username": "a", "entity_gov": "1", "amount": "1.5"}],
        previous_parquet=previous,
        mode="full",
    )
    assert result.changed == 0


async def test_changed_row_reports_only_the_columns_that_differ(tmp_path: Path) -> None:
    previous = _publish(
        tmp_path, [{"username": "a", "loc": "1", "entity_gov": "1", "amount": "1.5"}]
    )
    rows = [{"username": "a", "loc": "1", "entity_gov": "0", "amount": "1.5"}]
    result = diff_against_version(spec=SPEC, rows=rows, previous_parquet=previous, mode="full")

    assert result.changed == 1
    entry = result.changed_rows[0]
    assert entry.changed_keys == ["entity_gov"]
    assert entry.before["entity_gov"] is True
    assert entry.after["entity_gov"] is False

    assert _merged_rows(previous, rows, tmp_path, "full")["a"]["entity_gov"] is False


async def test_missing_row_is_removed_in_full_mode_but_kept_in_incremental(
    tmp_path: Path,
) -> None:

    previous = _publish(
        tmp_path,
        [
            {"username": "a", "entity_gov": "1", "amount": "1"},
            {"username": "b", "entity_gov": "1", "amount": "2"},
        ],
    )
    rows = [{"username": "a", "entity_gov": "1", "amount": "1"}]

    full = diff_against_version(spec=SPEC, rows=rows, previous_parquet=previous, mode="full")
    assert full.removed == 1
    assert full.removed_rows[0]["username"] == "b"
    assert "b" not in _merged_rows(previous, rows, tmp_path, "full")

    incremental = diff_against_version(
        spec=SPEC, rows=rows, previous_parquet=previous, mode="incremental"
    )
    assert incremental.removed == 0
    assert "b" in _merged_rows(previous, rows, tmp_path, "incremental")


async def test_conflicting_duplicate_keys_take_the_last_row_and_are_reported(
    tmp_path: Path,
) -> None:

    previous = _publish(tmp_path, [{"username": "a", "entity_gov": "1", "amount": "1"}])
    rows = [
        {"username": "a", "entity_gov": "1", "amount": "1"},
        {"username": "a", "entity_gov": "0", "amount": "1"},
    ]
    result = diff_against_version(spec=SPEC, rows=rows, previous_parquet=previous, mode="full")

    assert result.duplicate_keys == 1
    assert result.conflicting_keys == 1

    assert result.changed == 1
    assert result.changed_rows[0].after["entity_gov"] is False

    assert _merged_rows(previous, rows, tmp_path, "full")["a"]["entity_gov"] is False


async def test_identical_duplicate_rows_are_counted_but_not_flagged_as_conflicting(
    tmp_path: Path,
) -> None:

    previous = _publish(tmp_path, [{"username": "a", "entity_gov": "1", "amount": "1"}])
    rows = [
        {"username": "a", "entity_gov": "1", "amount": "1"},
        {"username": "a", "entity_gov": "1", "amount": "1"},
    ]
    result = diff_against_version(spec=SPEC, rows=rows, previous_parquet=previous, mode="full")

    assert result.duplicate_keys == 1
    assert result.conflicting_keys == 0
    assert result.changed == 0


async def test_row_order_alone_is_not_a_change(tmp_path: Path) -> None:

    rows = [
        {"username": "a", "entity_gov": "1", "amount": "1"},
        {"username": "b", "entity_gov": "0", "amount": "2"},
    ]
    previous = _publish(tmp_path, rows)
    result = diff_against_version(
        spec=SPEC, rows=list(reversed(rows)), previous_parquet=previous, mode="full"
    )
    assert (result.added, result.changed, result.removed) == (0, 0, 0)


async def test_samples_are_bounded_but_counts_are_exact(tmp_path: Path) -> None:

    rows = [{"username": f"u{i}", "entity_gov": "1", "amount": "1"} for i in range(50)]
    result = diff_against_version(
        spec=SPEC, rows=rows, previous_parquet=None, mode="full", sample_limit=10
    )
    assert result.added == 50
    assert len(result.added_rows) == 10
    assert result.truncated is True


def test_没有主键只报行数不做按键对比(tmp_path: Path) -> None:

    import pyarrow as pa

    spec = DatasetSpec(id="t", name="t", columns=[{"column": "name", "type": "string"}])
    previous = tmp_path / "t.parquet"
    pq.write_table(pa.table({"name": ["x", "y"]}), previous)
    rows = [{"name": "a"}, {"name": "a"}, {"name": "b"}]
    result = diff_against_version(spec=spec, rows=rows, previous_parquet=previous, mode="full")
    assert (result.added, result.removed, result.changed) == (3, 2, 0)
    assert (result.duplicate_keys, result.conflicting_keys) == (0, 0)
    assert result.removed_rows == [] and result.changed_rows == []
    assert result.added_rows == rows and result.truncated is False


def test_没有主键_样本截断时标出来(tmp_path: Path) -> None:
    spec = DatasetSpec(id="t", name="t", columns=[{"column": "name", "type": "string"}])
    rows = [{"name": str(i)} for i in range(5)]
    result = diff_against_version(
        spec=spec, rows=rows, previous_parquet=None, mode="full", sample_limit=2
    )
    assert (result.added, result.removed, len(result.added_rows)) == (5, 0, 2)
    assert result.truncated is True


def test_没有主键不能预览增量(tmp_path: Path) -> None:
    from contracts.errors import InvalidRequestError

    spec = DatasetSpec(id="t", name="t", columns=[{"column": "name", "type": "string"}])
    with pytest.raises(InvalidRequestError, match="没有主键"):
        diff_against_version(
            spec=spec, rows=[{"name": "a"}], previous_parquet=None, mode="incremental"
        )
