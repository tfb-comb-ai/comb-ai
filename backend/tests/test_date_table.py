from __future__ import annotations

from datetime import date

import duckdb
import pytest

from contracts.dataset_collection import DATE_TABLE_COLUMNS, DateTableSource
from modules.data_platform.entry_sources import load_source

LEGACY = ["date_key", "year", "quarter", "month", "day"]
TYPES = {"DATE": "date", "INTEGER": "integer", "VARCHAR": "string", "BOOLEAN": "boolean"}


def _calendar(start: date, end: date, grain: str):
    conn = duckdb.connect()
    load_source(conn, None, source=DateTableSource(start=start, end=end, grain=grain), view="cal")
    return conn


@pytest.mark.parametrize("grain", ["day", "month", "quarter", "year"])
def test_the_declared_columns_are_exactly_what_the_calendar_produces(grain: str) -> None:
    conn = _calendar(date(2026, 1, 1), date(2026, 12, 31), grain)
    described = conn.execute("DESCRIBE SELECT * FROM cal").fetchall()
    produced = [(row[0], TYPES[row[1]]) for row in described]
    declared = [(name, kind) for name, kind, _label, _description in DATE_TABLE_COLUMNS[grain]]
    assert produced == declared, (
        "声明的列名、顺序、类型必须和实际输出一致（类型靠显式转换，不靠推断）"
    )
    assert [name for name, _ in produced][:5] == LEGACY


def test_every_column_has_a_label_and_a_description() -> None:
    for grain, columns in DATE_TABLE_COLUMNS.items():
        for name, _kind, label, description in columns:
            assert label and description, f"{grain}.{name} 缺显示名或说明"


def test_a_day_row_carries_the_labels_and_the_range_dates() -> None:
    conn = _calendar(date(2026, 7, 15), date(2026, 7, 15), "day")
    row = dict(
        zip(
            [c[0] for c in conn.execute("DESCRIBE SELECT * FROM cal").fetchall()],
            conn.execute("SELECT * FROM cal").fetchone(),
            strict=True,
        )
    )
    assert row["year_quarter"] == "2026Q3"
    assert row["year_month"] == "2026-07"
    assert (row["week_of_year"], row["year_week"]) == (29, "2026-W29")
    assert (row["weekday"], row["is_weekend"]) == (3, False)
    assert (row["week_start"], row["week_end"]) == (date(2026, 7, 13), date(2026, 7, 19))
    assert (row["month_start"], row["month_end"]) == (date(2026, 7, 1), date(2026, 7, 31))
    assert (row["quarter_start"], row["quarter_end"]) == (date(2026, 7, 1), date(2026, 9, 30))
    assert (row["year_start"], row["year_end"]) == (date(2026, 1, 1), date(2026, 12, 31))

    assert (row["year"], row["quarter"], row["month"], row["day"]) == (2026, 3, 7, 15)


def test_iso_year_week_uses_the_iso_year_at_the_new_year_boundary() -> None:

    conn = _calendar(date(2025, 12, 29), date(2026, 1, 1), "day")
    weeks = {r[0] for r in conn.execute("SELECT year_week FROM cal").fetchall()}
    assert weeks == {"2026-W01"}


def test_month_grain_has_month_level_dates_and_no_week_columns() -> None:
    conn = _calendar(date(2028, 1, 15), date(2028, 3, 2), "month")
    names = [c[0] for c in conn.execute("DESCRIBE SELECT * FROM cal").fetchall()]
    assert "week_start" not in names and "weekday" not in names
    rows = conn.execute(
        "SELECT year_month, year_quarter, month_start, month_end FROM cal ORDER BY 3"
    ).fetchall()
    assert [r[0] for r in rows] == ["2028-01", "2028-02", "2028-03"]
    assert rows[1][1] == "2028Q1"
    assert rows[1][3] == date(2028, 2, 29), "闰年二月的月末"


def test_quarter_and_year_grains_keep_one_row_per_period() -> None:
    quarters = _calendar(date(2026, 2, 10), date(2026, 8, 1), "quarter")
    assert quarters.execute("SELECT year_quarter FROM cal ORDER BY date_key").fetchall() == [
        ("2026Q1",),
        ("2026Q2",),
        ("2026Q3",),
    ]
    years = _calendar(date(2025, 6, 1), date(2026, 6, 1), "year")
    assert years.execute("SELECT year_start, year_end FROM cal ORDER BY date_key").fetchall() == [
        (date(2025, 1, 1), date(2025, 12, 31)),
        (date(2026, 1, 1), date(2026, 12, 31)),
    ]
