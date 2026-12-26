from __future__ import annotations

import duckdb
import pyarrow as pa
import pytest

from contracts.prep_steps import PrepStepList
from modules.data_platform.prep import PrepError, apply_steps, normalize_sql_columns, result_columns


def _conn() -> duckdb.DuckDBPyConnection:
    conn = duckdb.connect()
    table = pa.table(
        {
            "project_id": ["p1", "p2", "p2"],
            "raw_amount": ["  100.50 ", "200.25", ""],
            "note": ["  x ", "y", "z"],
        }
    )
    conn.register("src_raw", table)
    conn.execute("CREATE TEMP VIEW src AS SELECT * FROM src_raw")
    return conn


def _run(steps: list[dict]) -> tuple[duckdb.DuckDBPyConnection, str]:
    conn = _conn()
    try:
        view = apply_steps(conn, source_view="src", steps=PrepStepList.validate_python(steps))
    except BaseException:
        conn.close()
        raise
    return conn, view


def test_steps_apply_in_declared_order() -> None:

    conn, view = _run(
        [
            {"kind": "clean_column", "id": "s1", "column": "raw_amount", "trim": True},
            {
                "kind": "cast_column",
                "id": "s2",
                "column": "raw_amount",
                "type": "decimal",
                "precision": 18,
                "scale": 2,
            },
        ]
    )
    rows = conn.execute(f'SELECT "raw_amount" FROM {view} ORDER BY "project_id"').fetchall()
    assert str(rows[0][0]) == "100.50"
    conn.close()


def test_empty_to_null_is_separate_from_trim() -> None:

    conn, view = _run(
        [
            {
                "kind": "clean_column",
                "id": "s1",
                "column": "raw_amount",
                "trim": True,
                "empty_to_null": True,
            }
        ]
    )
    nulls = conn.execute(f'SELECT count(*) FROM {view} WHERE "raw_amount" IS NULL').fetchone()
    assert nulls[0] == 1
    conn.close()


def test_decimal_cast_keeps_exact_value() -> None:

    from decimal import Decimal

    conn, view = _run(
        [
            {"kind": "clean_column", "id": "s1", "column": "raw_amount", "trim": True},
            {
                "kind": "cast_column",
                "id": "s2",
                "column": "raw_amount",
                "type": "decimal",
                "precision": 18,
                "scale": 2,
            },
        ]
    )
    value = conn.execute(f'SELECT "raw_amount" FROM {view} WHERE "project_id" = \'p1\'').fetchone()[
        0
    ]
    assert isinstance(value, Decimal)
    assert value == Decimal("100.50")
    conn.close()


def test_composite_key_encodes_nulls_stably() -> None:

    conn, view = _run(
        [
            {
                "kind": "clean_column",
                "id": "s1",
                "column": "raw_amount",
                "trim": True,
                "empty_to_null": True,
            },
            {
                "kind": "composite_key",
                "id": "s2",
                "column": "ck",
                "fields": ["project_id", "raw_amount"],
            },
        ]
    )
    keys = [r[0] for r in conn.execute(f'SELECT "ck" FROM {view}').fetchall()]
    assert all(k is not None for k in keys), "NULL 参与拼接时整个键不能变成 NULL"
    assert len(set(keys)) == 3, "三行的键应当各不相同"
    assert any("\\N" in k for k in keys), "NULL 必须显式编码成占位符，不能被 concat_ws 悄悄跳过"
    conn.close()


def test_selecting_a_missing_column_is_a_clean_error() -> None:

    with pytest.raises(PrepError) as caught:
        _run([{"kind": "select_columns", "id": "s1", "columns": ["nope"]}])
    message = str(caught.value)
    assert "第 1 步" in message, "报错要说清楚是哪一步"
    assert "nope" in message, "报错要说清楚是哪个列"
    for leaked in ("Binder Error", "Parser Error", "Catalog Error", "CREATE TEMP VIEW", "LINE 1"):
        assert leaked not in message, f"报错泄漏了引擎内部信息: {leaked}"


def test_composite_key_null_encoding_cannot_break_out_of_the_literal() -> None:

    conn, view = _run(
        [
            {
                "kind": "clean_column",
                "id": "s1",
                "column": "raw_amount",
                "trim": True,
                "empty_to_null": True,
            },
            {
                "kind": "composite_key",
                "id": "s2",
                "column": "ck",
                "fields": ["project_id", "raw_amount"],
                "null_encoding": "x','y",
            },
        ]
    )
    keys = [r[0] for r in conn.execute(f'SELECT "ck" FROM {view}').fetchall()]

    assert any("x','y" in k for k in keys), f"null_encoding 没被当成字面量: {keys}"
    conn.close()


def test_a_separator_with_a_quote_is_escaped_too() -> None:

    conn, view = _run(
        [
            {
                "kind": "composite_key",
                "id": "s1",
                "column": "ck",
                "fields": ["project_id", "note"],
                "separator": "'",
            },
        ]
    )
    keys = [r[0] for r in conn.execute(f'SELECT "ck" FROM {view}').fetchall()]
    assert all("'" in k for k in keys), f"separator 没被当成字面量: {keys}"
    conn.close()


def test_computed_column_rejects_a_subquery() -> None:

    with pytest.raises(PrepError, match="子查询"):
        _run(
            [
                {
                    "kind": "computed_column",
                    "id": "s1",
                    "column": "x",
                    "type": "integer",
                    "expression": "(SELECT count(*) FROM src)",
                }
            ]
        )


def test_computed_column_rejects_table_functions() -> None:

    with pytest.raises(PrepError, match="不允许"):
        _run(
            [
                {
                    "kind": "computed_column",
                    "id": "s1",
                    "column": "x",
                    "type": "string",
                    "expression": "read_csv_auto('/etc/passwd')",
                }
            ]
        )


def test_result_columns_reports_the_final_shape() -> None:
    conn, view = _run(
        [
            {"kind": "rename_column", "id": "s1", "column": "raw_amount", "to": "amount"},
            {"kind": "select_columns", "id": "s2", "columns": ["project_id", "amount"]},
        ]
    )
    columns = result_columns(conn, view)
    assert [c.column for c in columns] == ["project_id", "amount"]
    assert all(c.type == "string" for c in columns)
    conn.close()


@pytest.mark.parametrize("renamed", [False, True])
@pytest.mark.parametrize("recreated", [False, True])
def test_select_columns_removes_labels_before_a_column_is_recreated(renamed, recreated) -> None:
    target = "total" if renamed else "col_2"
    steps = []
    if renamed:
        steps.append({"kind": "rename_column", "id": "rename", "column": "col_2", "to": target})
    steps.append({"kind": "select_columns", "id": "select", "columns": ["id"]})
    if recreated:
        steps.append(
            {
                "kind": "computed_column",
                "id": "computed",
                "column": target,
                "expression": "id * 10",
                "type": "integer",
            }
        )
    with duckdb.connect() as conn:
        conn.execute("CREATE TEMP TABLE raw AS SELECT 1 AS id, 2 + 3")
        view, labels = normalize_sql_columns(conn, "raw")
        assert labels == {"col_2": "(2 + 3)"}
        view = apply_steps(
            conn, source_view=view, steps=PrepStepList.validate_python(steps), column_labels=labels
        )
        assert labels == {}
        columns = result_columns(conn, view, column_labels=labels)
        assert all(column.label == "" for column in columns)
        assert conn.execute(f"SELECT * FROM {view}").fetchall() == (
            [(1, 10)] if recreated else [(1,)]
        )


def test_select_columns_keeps_the_label_of_a_retained_renamed_column() -> None:
    steps = [
        {"kind": "rename_column", "id": "rename", "column": "col_2", "to": "total"},
        {"kind": "select_columns", "id": "select", "columns": ["total"]},
    ]
    with duckdb.connect() as conn:
        conn.execute("CREATE TEMP TABLE raw AS SELECT 1 AS id, 2 + 3")
        view, labels = normalize_sql_columns(conn, "raw")
        view = apply_steps(
            conn, source_view=view, steps=PrepStepList.validate_python(steps), column_labels=labels
        )
        assert labels == {"total": "(2 + 3)"}
        assert result_columns(conn, view, column_labels=labels)[0].label == "(2 + 3)"
        assert conn.execute(f"SELECT * FROM {view}").fetchall() == [(5,)]


def test_date_table_generates_a_calendar_without_storing_anything(tmp_path) -> None:

    from datetime import date

    from contracts.dataset_collection import DateTableSource
    from modules.data_platform.entry_sources import load_source

    conn = duckdb.connect()
    load_source(
        conn,
        None,
        source=DateTableSource(start=date(2026, 1, 1), end=date(2026, 1, 5)),
        view="cal",
    )
    rows = conn.execute('SELECT count(*), min("date_key"), max("date_key") FROM cal').fetchone()
    assert rows[0] == 5
    assert str(rows[1]) == "2026-01-01"
    assert str(rows[2]) == "2026-01-05"
    conn.close()


def test_date_table_month_grain_is_one_row_per_month() -> None:
    from datetime import date

    from contracts.dataset_collection import DateTableSource
    from modules.data_platform.entry_sources import load_source

    conn = duckdb.connect()
    load_source(
        conn,
        None,
        source=DateTableSource(start=date(2026, 1, 15), end=date(2026, 3, 2), grain="month"),
        view="cal",
    )
    assert conn.execute("SELECT count(*) FROM cal").fetchone()[0] == 3
    conn.close()
