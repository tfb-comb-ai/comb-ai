import importlib
from datetime import date

import pytest
from sqlalchemy.orm import Session

from modules.data_platform.collection_jobs import run_entry
from modules.demo.scenarios import SCENARIOS

TODAY = date(2026, 10, 8)


def definitions():
    name = "modules.demo.collections"
    assert importlib.util.find_spec(name), "演示缺少真正的多表准备集合"
    return importlib.import_module(name)


@pytest.mark.parametrize("scene", SCENARIOS, ids=lambda scene: scene.key)
def test_collections_reference_business_assets_without_copying_restricted_data(scene):
    assert getattr(scene, "collection_id", None), "每个场景必须有数据集集合"
    draft = definitions().draft(scene, TODAY, "test-space")
    references = [table for table in draft.tables if table.source.kind == "table_asset"]
    assert {table.source.table_asset_id for table in references} == {
        item.spec.id for item in scene.datasets if item.spec.id != f"demo_{scene.key}_permissions"
    }
    assert all(table.storage_mode == "query_ref" and not table.prep_steps for table in references)

    assert not any(table.prep_steps for table in draft.tables)
    tables = {table.id: table for table in draft.tables}
    days, calendar, periods = tables["calendar_days"], tables["calendar"], tables["periods"]
    assert days.source.kind == "date_table" and days.storage_mode == "query_ref"
    assert calendar.source.kind == "sql" and calendar.storage_mode == "materialized"
    assert [i.table_id for i in calendar.source.inputs] == ["calendar_days"]
    assert {c.column for c in calendar.columns} >= {"month_key", "is_weekend"}
    assert all(
        item.table_id == calendar.id and not item.table_asset_id for item in periods.source.inputs
    )
    assert not periods.source.externals
    assert draft.space_id == "test-space" and draft.id == scene.collection_id


@pytest.mark.parametrize("scene", SCENARIOS, ids=lambda scene: scene.key)
def test_calendar_preparation_replays_through_the_production_entry_runner(scene):
    draft = definitions().draft(scene, TODAY, "test-space")
    periods = next(table for table in draft.tables if table.id == "periods")
    with Session() as session:
        session.info["collection_definition"] = draft
        columns, rows, reason = run_entry(session, periods, limit=30, collection_id=draft.id)
    assert not reason, reason
    assert len(rows) == 24
    assert len({row["period_start"] for row in rows}) == 24
    october = next(row for row in rows if row["period_start"] == date(2026, 10, 1))
    assert october == {
        "period_start": date(2026, 10, 1),
        "period_end": date(2026, 10, 31),
        "period_key": "2026-10",
        "days_in_period": 31,
        "weekday_days": 22,
    }
    assert {column.column for column in columns} == set(october)
