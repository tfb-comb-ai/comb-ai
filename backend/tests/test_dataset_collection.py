from __future__ import annotations

import pytest

from contracts.dataset_collection import DatasetCollectionDraft, DatasetTableEntry


def _draft(**over):
    base = dict(
        id="ds_demo",
        name="演示集合",
        tables=[
            DatasetTableEntry(
                id="t_fact",
                name="事实",
                source={"kind": "table_asset", "table_asset_id": "demo_valuation"},
            )
        ],
    )
    base.update(over)
    return DatasetCollectionDraft(**base)


def test_entry_id_must_be_unique_within_a_collection() -> None:

    entry = DatasetTableEntry(
        id="dup", name="A", source={"kind": "table_asset", "table_asset_id": "x"}
    )
    other = DatasetTableEntry(
        id="dup", name="B", source={"kind": "table_asset", "table_asset_id": "y"}
    )
    with pytest.raises(ValueError, match="表入口 id 重复"):
        DatasetCollectionDraft(id="ds", name="集合", tables=[entry, other])


def test_entry_name_must_be_unique_within_a_collection() -> None:

    entry = DatasetTableEntry(
        id="a", name="同名", source={"kind": "table_asset", "table_asset_id": "x"}
    )
    other = DatasetTableEntry(
        id="b", name="同名", source={"kind": "table_asset", "table_asset_id": "y"}
    )
    with pytest.raises(ValueError, match="表入口名称重复"):
        DatasetCollectionDraft(id="ds", name="集合", tables=[entry, other])


def test_prep_steps_are_discriminated_by_kind() -> None:

    from contracts.prep_steps import PrepStepList

    steps = PrepStepList.validate_python(
        [
            {"kind": "select_columns", "id": "s1", "columns": ["a", "b"]},
            {"kind": "rename_column", "id": "s2", "column": "a", "to": "amount"},
        ]
    )
    assert steps[0].kind == "select_columns"
    assert steps[1].to == "amount"


def test_unknown_step_kind_is_rejected() -> None:
    from pydantic import ValidationError

    from contracts.prep_steps import PrepStepList

    with pytest.raises(ValidationError):
        PrepStepList.validate_python([{"kind": "renmae_column", "id": "s1"}])


def test_computed_column_expression_must_not_be_blank() -> None:

    from pydantic import ValidationError

    from contracts.prep_steps import ComputedColumn

    with pytest.raises(ValidationError):
        ComputedColumn(id="s1", column="total", type="integer", expression="   ")


def test_composite_key_needs_at_least_two_fields() -> None:

    from pydantic import ValidationError

    from contracts.prep_steps import CompositeKey

    with pytest.raises(ValidationError):
        CompositeKey(id="s1", column="ck", fields=["a"])


def test_composite_key_rejects_row_number_fields() -> None:

    from pydantic import ValidationError

    from contracts.prep_steps import CompositeKey

    with pytest.raises(ValidationError, match="不稳定"):
        CompositeKey(id="s1", column="ck", fields=["_seq", "project_id"])


def test_source_is_discriminated_and_rejects_unsupported_kinds() -> None:

    from pydantic import ValidationError

    from contracts.dataset_collection import DatasetTableEntry

    for kind in ("connection_table", "workflow_output"):
        with pytest.raises(ValidationError):
            DatasetTableEntry(id="t1", name="表", source={"kind": kind})


def test_date_table_range_must_be_ordered() -> None:
    from datetime import date

    from pydantic import ValidationError

    from contracts.dataset_collection import DatasetTableEntry

    with pytest.raises(ValidationError, match="结束日期"):
        DatasetTableEntry(
            id="t1",
            name="日历",
            source={
                "kind": "date_table",
                "start": date(2026, 1, 1),
                "end": date(2025, 1, 1),
            },
        )


def test_materialized_is_now_allowed() -> None:

    from contracts.dataset_collection import DatasetTableEntry

    entry = DatasetTableEntry(
        id="t1",
        name="表",
        source={"kind": "table_asset", "table_asset_id": "x"},
        storage_mode="materialized",
    )
    assert entry.storage_mode == "materialized"


def test_materialized_entry_may_be_never_refreshed() -> None:

    from contracts.dataset_collection import DatasetTableEntry

    entry = DatasetTableEntry(
        id="t1",
        name="表",
        source={"kind": "table_asset", "table_asset_id": "x"},
        storage_mode="materialized",
        readiness="never_refreshed",
    )
    assert entry.readiness == "never_refreshed"


def test_query_ref_is_still_pinned_to_ready() -> None:

    from pydantic import ValidationError

    from contracts.dataset_collection import DatasetTableEntry

    with pytest.raises(ValidationError, match="恒为 ready"):
        DatasetTableEntry(
            id="t1",
            name="表",
            source={"kind": "table_asset", "table_asset_id": "x"},
            storage_mode="query_ref",
            readiness="never_refreshed",
        )


def test_entry_column_names_must_be_unique() -> None:

    from pydantic import ValidationError

    from contracts.dataset_collection import DatasetTableEntry

    with pytest.raises(ValidationError, match="列名重复"):
        DatasetTableEntry(
            id="t1",
            name="表",
            source={"kind": "table_asset", "table_asset_id": "x"},
            columns=[
                {"column": "a", "type": "string"},
                {"column": "a", "type": "integer"},
            ],
        )


def test_grain_must_reference_declared_columns() -> None:

    from pydantic import ValidationError

    from contracts.dataset_collection import DatasetTableEntry

    with pytest.raises(ValidationError, match="grain"):
        DatasetTableEntry(
            id="t1",
            name="表",
            source={"kind": "table_asset", "table_asset_id": "x"},
            columns=[{"column": "a", "type": "string"}],
            grain=["b"],
        )


def test_grain_columns_must_not_be_nullable() -> None:

    from pydantic import ValidationError

    from contracts.dataset_collection import DatasetTableEntry

    with pytest.raises(ValidationError, match="可空"):
        DatasetTableEntry(
            id="t1",
            name="表",
            source={"kind": "table_asset", "table_asset_id": "x"},
            columns=[{"column": "a", "type": "string", "nullable": True}],
            grain=["a"],
        )


def test_computed_column_enforces_decimal_precision_like_cast_does() -> None:

    from pydantic import ValidationError

    from contracts.prep_steps import CastColumn, ComputedColumn

    with pytest.raises(ValidationError, match="必须显式指定 precision 与 scale"):
        ComputedColumn(id="s1", column="amt", type="decimal", expression="a + b")

    with pytest.raises(ValidationError, match="只有 decimal 列"):
        ComputedColumn(id="s2", column="n", type="integer", expression="1", precision=10, scale=2)

    with pytest.raises(ValidationError, match="scale 不能大于 precision"):
        ComputedColumn(id="s3", column="amt", type="decimal", expression="a", precision=2, scale=10)

    ok = ComputedColumn(
        id="s4", column="amt", type="decimal", expression="a + b", precision=18, scale=2
    )
    assert (ok.precision, ok.scale) == (18, 2)
    same = CastColumn(id="s5", column="amt", type="decimal", precision=18, scale=2)
    assert (same.precision, same.scale) == (ok.precision, ok.scale)


def test_publishing_keeps_the_declared_labels_and_descriptions() -> None:

    from contracts.dataset import DatasetColumn
    from contracts.dataset_collection import DatasetTableEntry
    from modules.data_platform.collection_jobs import _merge_published_entry

    entry = DatasetTableEntry(
        id="valuation",
        name="估值事实",
        source={"kind": "table_asset", "table_asset_id": "apm_valuation"},
        columns=[
            {
                "column": "entity_id",
                "type": "string",
                "nullable": False,
                "label": "主体",
                "localizations": {"en": {"label": "Entity"}},
            },
            {"column": "amount", "type": "string", "label": "金额", "description": "万元"},
        ],
        grain=["entity_id"],
    )
    executed = [
        DatasetColumn(column="entity_id", type="string"),
        DatasetColumn(column="amount", type="decimal", precision=38, scale=6),
    ]
    merged = {c.column: c for c in _merge_published_entry(entry, executed, "").columns}
    assert merged["entity_id"].label == "主体" and merged["entity_id"].nullable is False
    assert merged["amount"].label == "金额" and merged["amount"].description == "万元"
    assert merged["amount"].type == "decimal", "类型仍以执行结果为准"

    assert merged["entity_id"].localizations["en"].label == "Entity"
