from __future__ import annotations

import uuid

import pytest
from sqlalchemy import text

from db.session import get_engine
from modules.cube_gateway.registry import join_columns
from modules.data_platform.analytical_snapshot import ensure_indexes

FACT = 'SELECT "__shuzi_snapshot_id", "report_month" FROM "analytics_a"."t_fact" WHERE 1 = 1'
DIM = 'SELECT "month_key" FROM "analytics_a"."t_month" WHERE 1 = 1'


def test_join_columns_come_from_join_sql_and_cube_tables() -> None:
    model = {
        "cubes": [
            {
                "name": "fact",
                "sql": FACT,
                "joins": [
                    {"sql": '{CUBE}."report_month" = {month}."month_key"'},
                    {"sql": "{CUBE}.park_code = {park}.park_code"},
                    {"sql": "{CUBE.report_month} = {month.month_key}"},
                ],
            },
            {"name": "month", "sql": DIM},
            {"name": "park", "sql": "SELECT 1"},
        ]
    }
    assert join_columns(model) == {
        ("analytics_a", "t_fact", "report_month"),
        ("analytics_a", "t_fact", "park_code"),
        ("analytics_a", "t_month", "month_key"),
    }


@pytest.mark.integration
def test_indexes_land_on_the_parent_and_reach_new_partitions() -> None:
    engine = get_engine()
    schema = f"analytics_test_{uuid.uuid4().hex[:12]}"
    with engine.begin() as connection:
        connection.execute(text(f'CREATE SCHEMA "{schema}"'))
        connection.execute(
            text(
                f'CREATE TABLE "{schema}"."t_fact" (__shuzi_snapshot_id TEXT NOT NULL, '
                "report_month TEXT) PARTITION BY LIST (__shuzi_snapshot_id)"
            )
        )
        connection.execute(
            text(
                f'CREATE TABLE "{schema}"."p_old" PARTITION OF "{schema}"."t_fact" FOR VALUES IN (\'a\')'
            )
        )
    try:
        wanted = {(schema, "t_fact", "report_month"), (schema, "t_fact", "missing")}
        assert ensure_indexes(engine, wanted) == [f"{schema}.t_fact.report_month"]
        assert ensure_indexes(engine, wanted) == []
        with engine.begin() as connection:
            connection.execute(
                text(
                    f'CREATE TABLE "{schema}"."p_new" PARTITION OF "{schema}"."t_fact" FOR VALUES IN (\'b\')'
                )
            )
            indexed = set(
                connection.execute(
                    text("SELECT tablename FROM pg_indexes WHERE schemaname = :s"), {"s": schema}
                ).scalars()
            )
        assert indexed == {"t_fact", "p_old", "p_new"}
    finally:
        with engine.begin() as connection:
            connection.execute(text(f'DROP SCHEMA "{schema}" CASCADE'))
