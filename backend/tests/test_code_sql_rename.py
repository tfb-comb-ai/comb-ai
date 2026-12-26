from __future__ import annotations

import pytest

from modules.codebase.sql_rename import SqlRenameError, rename_columns, rename_in_cube

R = {"orders": {"amt": "amount", "qty": "数量"}}


@pytest.mark.parametrize(
    ("sql", "expected"),
    [
        ("{CUBE}.amt", "{CUBE}.amount"),
        ('{CUBE}."amt"', '{CUBE}."amount"'),
        ("amt", "amount"),
        ("SUM({CUBE}.amt) / 100", "SUM({CUBE}.amount) / 100"),
        ("CASE WHEN amt > 0 THEN amt ELSE 0 END", "CASE WHEN amount > 0 THEN amount ELSE 0 END"),
        ("{orders}.amt", "{orders}.amount"),
        ("{CUBE}.qty * 2", '{CUBE}."数量" * 2'),
        ("'amt'", "'amt'"),
        ("{amt}", "{amt}"),
        ("{orders.amt}", "{orders.amt}"),
        ("price AS amt", "price AS amt"),
        ("amt(x)", "amt(x)"),
        ("t.amt", "t.amt"),
        ("amt.x", "amt.x"),
        ("{customers}.amt", "{customers}.amt"),
        ("{CUBE}.amount_total", "{CUBE}.amount_total"),
        ("sum(  {CUBE}.amt )::numeric", "sum(  {CUBE}.amount )::numeric"),
    ],
)
def test_only_columns_of_the_renamed_table_change(sql: str, expected: str) -> None:
    assert rename_columns(sql, "orders", R) == expected


def test_a_join_condition_renames_each_side_by_its_own_cube() -> None:
    renames = {"orders": {"cid": "customer_id"}, "customers": {"id": "cust_id"}}
    sql = "{CUBE}.cid = {customers}.id"
    assert rename_columns(sql, "orders", renames) == "{CUBE}.customer_id = {customers}.cust_id"


def test_sql_that_cannot_be_tokenized_is_not_guessed() -> None:
    with pytest.raises(SqlRenameError):
        rename_columns("{CUBE}.amt + 'unterminated", "orders", R)


def test_every_sql_in_a_cube_is_rewritten() -> None:
    cube = {
        "name": "orders",
        "dimensions": [{"name": "amt", "sql": "{CUBE}.amt", "type": "number"}],
        "measures": [{"name": "total", "sql": "amt", "type": "sum", "title": "amt"}],
        "joins": [{"name": "customers", "sql": "{CUBE}.amt = {customers}.x"}],
    }
    out = rename_in_cube(cube, R)
    assert out["dimensions"][0] == {"name": "amt", "sql": "{CUBE}.amount", "type": "number"}
    assert out["measures"][0]["sql"] == "amount" and out["measures"][0]["title"] == "amt"
    assert out["joins"][0]["sql"] == "{CUBE}.amount = {customers}.x"
