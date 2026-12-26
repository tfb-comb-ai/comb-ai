from __future__ import annotations

import pytest
from sqlalchemy import create_mock_engine

from contracts.common import ColumnCondition
from contracts.errors import InvalidRequestError
from contracts.flow import SortColumn
from modules.data_platform.table_query import build_select


def _engine(url: str) -> object:
    return create_mock_engine(url, lambda *a, **k: None)


def _sql(url: str, **kwargs: object) -> str:
    return " ".join(build_select(_engine(url), **kwargs).split())  # type: ignore[arg-type]


def test_columns_are_not_qualified_with_the_schema() -> None:

    sql = _sql(
        "impala://",
        schema="default",
        table="t",
        column_mode="include",
        columns=["a"],
        filters=[ColumnCondition(column="b", operator="eq", values=["1"])],
        order_by=[SortColumn(column="c", direction="desc")],
    )
    assert "default.t." not in sql, sql
    assert "FROM default.t" in sql


def test_identifier_quoting_follows_the_target_dialect() -> None:

    plan = dict(schema="", table="t", column_mode="include", columns=["合同号", "order"])

    assert '"合同号", "order"' in _sql("postgresql://", **plan)
    assert "`合同号`, `order`" in _sql("mysql+pymysql://", **plan)
    assert "[合同号], [order]" in _sql("mssql+pymssql://", **plan)


def test_row_limit_uses_each_dialects_own_syntax() -> None:

    plan = dict(schema="", table="t", limit=100)

    assert _sql("postgresql://", **plan).endswith("LIMIT 100")
    assert _sql("oracle+oracledb://", **plan).endswith("FETCH FIRST 100 ROWS ONLY")
    assert "TOP 100" in _sql("mssql+pymssql://", **plan)


def test_all_columns_compiles_to_star_not_the_referenced_ones() -> None:

    sql = _sql(
        "postgresql://",
        schema="",
        table="t",
        filters=[ColumnCondition(column="status", operator="eq", values=["x"])],
    )
    assert sql.startswith("SELECT * FROM t")
    assert "status = 'x'" in sql


def test_conditions_and_sorting_may_use_columns_that_are_not_selected() -> None:

    sql = _sql(
        "postgresql://",
        schema="",
        table="t",
        column_mode="include",
        columns=["a"],
        filters=[ColumnCondition(column="b", operator="eq", values=["1"])],
        order_by=[SortColumn(column="c", direction="desc")],
    )
    assert sql == "SELECT a FROM t WHERE b = '1' ORDER BY c DESC"


def test_excluding_columns_needs_the_full_list() -> None:

    assert (
        _sql(
            "postgresql://",
            schema="",
            table="t",
            column_mode="exclude",
            columns=["secret"],
            known_columns=["a", "secret", "b"],
        )
        == "SELECT a, b FROM t"
    )

    assert _sql(
        "postgresql://", schema="", table="t", column_mode="exclude", columns=["secret"]
    ).startswith("SELECT *")


def test_skipping_rows_without_sorting_is_refused() -> None:

    with pytest.raises(InvalidRequestError) as caught:
        _sql("postgresql://", schema="", table="t", offset=100, limit=10)
    assert "排序" in caught.value.message


def test_values_are_escaped_by_the_dialect() -> None:

    sql = _sql(
        "postgresql://",
        schema="",
        table="t",
        filters=[ColumnCondition(column="a", operator="eq", values=["x'; DROP TABLE t; --"])],
    )
    assert sql == "SELECT * FROM t WHERE a = 'x''; DROP TABLE t; --'"


def test_like_wraps_the_value_in_percent_signs() -> None:

    sql = _sql(
        "postgresql://",
        schema="",
        table="t",
        filters=[ColumnCondition(column="name", operator="like", values=["示例物流"])],
    )
    assert "LIKE '%%示例物流%%'" in sql

    assert "LIKE '%示例物流%'" in _sql(
        "oracle+oracledb://",
        schema="",
        table="t",
        filters=[ColumnCondition(column="name", operator="like", values=["示例物流"])],
    )


def test_every_operator_compiles() -> None:

    cases = {
        "eq": "a = '1'",
        "ne": "a != '1'",
        "gt": "a > '1'",
        "gte": "a >= '1'",
        "lt": "a < '1'",
        "lte": "a <= '1'",
        "is_null": "a IS NULL",
        "not_null": "a IS NOT NULL",
    }
    for operator, expected in cases.items():
        sql = _sql(
            "postgresql://",
            schema="",
            table="t",
            filters=[ColumnCondition(column="a", operator=operator, values=["1"])],
        )
        assert expected in sql, operator

    assert "a IN ('1', '2')" in _sql(
        "postgresql://",
        schema="",
        table="t",
        filters=[ColumnCondition(column="a", operator="in", values=["1", "2"])],
    )
    assert "a BETWEEN '1' AND '9'" in _sql(
        "postgresql://",
        schema="",
        table="t",
        filters=[ColumnCondition(column="a", operator="between", values=["1", "9"])],
    )


def test_an_operator_without_a_value_is_refused() -> None:

    with pytest.raises(InvalidRequestError):
        _sql(
            "postgresql://",
            schema="",
            table="t",
            filters=[ColumnCondition(column="a", operator="eq", values=[])],
        )
    with pytest.raises(InvalidRequestError):
        _sql(
            "postgresql://",
            schema="",
            table="t",
            filters=[ColumnCondition(column="a", operator="between", values=["1"])],
        )


def _spec(kind: str, dsn: str):
    from contracts.connection import ConnectionSpec

    return ConnectionSpec(id="c", name="c", kind=kind, dsn=dsn)


def test_filtered_sql_wraps_the_query_and_compiles_conditions_in_the_dialect() -> None:

    from contracts.common import ColumnCondition
    from modules.data_platform.connection import filtered_sql

    sql = filtered_sql(
        _spec("hive", "impala://h:10000/dw"),
        "SELECT region, amount, dt FROM dw.fact;  ",
        [
            ColumnCondition(column="region", operator="in", values=["华东", "华南"]),
            ColumnCondition(column="amount", operator="gte", values=["100.5"]),
            ColumnCondition(column="dt", operator="between", values=["2026-01-01", "2026-03-31"]),
            ColumnCondition(column="note", operator="like", values=["50%"]),
        ],
        {"amount": "decimal", "dt": "date"},
    )
    assert sql.startswith(
        "SELECT * FROM (\nSELECT region, amount, dt FROM dw.fact\n) shuzi_filter WHERE "
    )
    where = sql.split(" WHERE ", 1)[1]
    assert "region IN ('华东', '华南')" in where
    assert "amount >= 100.5" in where
    assert "dt BETWEEN '2026-01-01' AND '2026-03-31'" in where

    assert "note LIKE '%50%%'" in where


def test_filtered_sql_keeps_a_percent_sign_in_a_value_as_is() -> None:

    from modules.data_platform.connection import filtered_sql

    for kind, dsn in (
        ("postgresql", "postgresql+psycopg://h/db"),
        ("mysql", "mysql+pymysql://h/db"),
    ):
        sql = filtered_sql(
            _spec(kind, dsn),
            "SELECT note FROM t",
            [ColumnCondition(column="note", operator="eq", values=["50%"])],
            {},
        )
        assert sql.endswith("WHERE note = '50%'"), sql


def test_filtered_sql_rejects_a_non_number_for_a_number_column() -> None:
    from contracts.common import ColumnCondition
    from contracts.errors import AppError
    from modules.data_platform.connection import filtered_sql

    with pytest.raises(AppError, match="amount"):
        filtered_sql(
            _spec("hive", "impala://h:10000/dw"),
            "SELECT amount FROM t",
            [ColumnCondition(column="amount", operator="gt", values=["abc"])],
            {"amount": "decimal"},
        )


def test_filtered_sql_refuses_quotes_in_hive_values() -> None:

    from contracts.common import ColumnCondition
    from contracts.errors import AppError
    from modules.data_platform.connection import filtered_sql

    with pytest.raises(AppError, match="单引号"):
        filtered_sql(
            _spec("hive", "impala://h:10000/dw"),
            "SELECT region FROM t",
            [ColumnCondition(column="region", operator="eq", values=["O'Hare"])],
            {},
        )


def test_filtered_sql_keeps_empty_rows_when_values_are_excluded() -> None:

    from contracts.common import ColumnCondition
    from modules.data_platform.connection import filtered_sql

    sql = filtered_sql(
        _spec("postgresql", "postgresql+psycopg://h/db"),
        "SELECT region FROM fact",
        [ColumnCondition(column="region", operator="not_in", values=["华东"])],
        {},
    )
    assert sql.endswith("WHERE region IS NULL OR (region NOT IN ('华东'))")


def test_distinct_sql_lists_one_column_from_the_whole_source() -> None:

    from contracts.common import ColumnCondition
    from modules.data_platform.connection import distinct_sql

    sql = distinct_sql(
        _spec("postgresql", "postgresql+psycopg://h/db"),
        "SELECT region, amount FROM fact;",
        "region",
        "Dong",
        [ColumnCondition(column="amount", operator="gt", values=["10"])],
        {"amount": "decimal"},
    )
    assert sql.startswith(
        "SELECT DISTINCT region FROM (\nSELECT region, amount FROM fact\n) shuzi_filter WHERE "
    )
    assert "region IS NOT NULL" in sql
    assert "amount > 10" in sql
    assert "lower(CAST(region AS VARCHAR)) LIKE '%dong%'" in sql
    assert sql.endswith(" ORDER BY region")


def test_distinct_sql_refuses_quotes_in_a_hive_search() -> None:
    from contracts.errors import AppError
    from modules.data_platform.connection import distinct_sql

    with pytest.raises(AppError, match="单引号"):
        distinct_sql(
            _spec("hive", "impala://h:10000/dw"), "SELECT region FROM t", "region", "O'H", [], {}
        )


def test_mssql_filtered_and_distinct_sql_hoist_single_and_multi_cte() -> None:

    from core.sql_gate import assert_single_select, qualify_select
    from modules.data_platform.connection import distinct_sql, filtered_sql

    spec = _spec("sqlserver", "mssql+pymssql://u:p@h:1433/erp")
    filters = [ColumnCondition(column="region", operator="in", values=["华东"])]

    single = "WITH t AS (SELECT region, amount FROM dbo.orders) SELECT region, amount FROM t"
    f_single = filtered_sql(spec, single, filters, {})
    assert f_single == (
        "WITH t AS (SELECT region, amount FROM dbo.orders)\n"
        "SELECT * FROM (\n"
        "SELECT region, amount FROM t\n"
        ") shuzi_filter WHERE region IN (N'华东')"
    )
    d_single = distinct_sql(spec, single, "region", "", [], {})
    assert d_single == (
        "WITH t AS (SELECT region, amount FROM dbo.orders)\n"
        "SELECT DISTINCT region FROM (\n"
        "SELECT region, amount FROM t\n"
        ") shuzi_filter WHERE region IS NOT NULL ORDER BY region"
    )
    assert_single_select(f_single, "sqlserver")
    assert_single_select(d_single, "sqlserver")

    multi = (
        ";WITH a AS (SELECT region, amount FROM (SELECT * FROM orders WHERE id IN (1, 2)) s),\n"
        "b (region, total) AS (SELECT region, SUM(amount) FROM a GROUP BY region)\n"
        "SELECT region, total FROM b ORDER BY total DESC;  "
    )
    f_multi = filtered_sql(spec, multi, filters, {})
    assert f_multi.startswith(
        "WITH a AS (SELECT region, amount FROM (SELECT * FROM orders WHERE id IN (1, 2)) s),\n"
        "b (region, total) AS (SELECT region, SUM(amount) FROM a GROUP BY region)\n"
        "SELECT * FROM (\n"
        "SELECT region, total FROM b\n"
        ") shuzi_filter WHERE "
    )
    d_multi = distinct_sql(spec, multi, "region", "东", [], {})
    assert d_multi.startswith(
        "WITH a AS (SELECT region, amount FROM (SELECT * FROM orders WHERE id IN (1, 2)) s),\n"
        "b (region, total) AS (SELECT region, SUM(amount) FROM a GROUP BY region)\n"
        "SELECT DISTINCT region FROM (\n"
        "SELECT region, total FROM b\n"
        ") shuzi_filter WHERE "
    )
    assert d_multi.endswith(" ORDER BY region")
    assert_single_select(f_multi, "sqlserver")
    assert_single_select(d_multi, "sqlserver")
    assert "[dbo].orders" in qualify_select(f_multi, "sqlserver", "dbo")


@pytest.mark.parametrize(
    ("source_sql", "expected_inner"),
    [
        (
            "SELECT region, amount FROM dbo.orders ORDER BY amount DESC",
            "SELECT region, amount FROM dbo.orders",
        ),
        (
            "SELECT region, amount FROM dbo.orders WITH (NOLOCK) ORDER BY amount DESC;",
            "SELECT region, amount FROM dbo.orders WITH (NOLOCK)",
        ),
        (
            "SELECT region, ROW_NUMBER() OVER (PARTITION BY region ORDER BY amount DESC) AS rn "
            "FROM dbo.orders ORDER BY region",
            "SELECT region, ROW_NUMBER() OVER (PARTITION BY region ORDER BY amount DESC) AS rn "
            "FROM dbo.orders",
        ),
        (
            "SELECT region, amount FROM (SELECT TOP 5 region, amount FROM dbo.orders "
            "ORDER BY amount DESC) sub ORDER BY region",
            "SELECT region, amount FROM (SELECT TOP 5 region, amount FROM dbo.orders "
            "ORDER BY amount DESC) sub",
        ),
        (
            "SELECT region, amount FROM dbo.orders UNION ALL "
            "SELECT region, amount FROM dbo.orders2 ORDER BY amount DESC",
            "SELECT region, amount FROM dbo.orders UNION ALL "
            "SELECT region, amount FROM dbo.orders2",
        ),
        (
            "SELECT TOP 5 region, amount FROM dbo.orders UNION ALL "
            "SELECT region, amount FROM dbo.orders2 ORDER BY amount DESC",
            "SELECT TOP 5 region, amount FROM dbo.orders UNION ALL "
            "SELECT region, amount FROM dbo.orders2",
        ),
        (
            "(SELECT region, amount FROM dbo.orders ORDER BY amount DESC)",
            "SELECT region, amount FROM dbo.orders",
        ),
        (
            "SELECT region, DATEDIFF(day, created_at, updated_at) AS d FROM dbo.orders ORDER BY d",
            "SELECT region, DATEDIFF(day, created_at, updated_at) AS d FROM dbo.orders",
        ),
    ],
)
def test_mssql_strips_disallowed_top_level_order_by(source_sql: str, expected_inner: str) -> None:

    from core.sql_gate import assert_single_select
    from modules.data_platform.connection import distinct_sql, filtered_sql

    spec = _spec("sqlserver", "mssql+pymssql://u:p@h:1433/erp")
    filters = [ColumnCondition(column="region", operator="eq", values=["华东"])]

    f_sql = filtered_sql(spec, source_sql, filters, {})
    assert f_sql.startswith(f"SELECT * FROM (\n{expected_inner}\n) shuzi_filter WHERE ")
    assert_single_select(f_sql, "sqlserver")

    d_sql = distinct_sql(spec, source_sql, "region", "", [], {})
    assert d_sql.startswith(
        f"SELECT DISTINCT region FROM (\n{expected_inner}\n) shuzi_filter WHERE "
    )
    assert d_sql.endswith(" ORDER BY region")
    assert_single_select(d_sql, "sqlserver")


@pytest.mark.parametrize(
    "source_sql",
    [
        "SELECT TOP 10 region, amount FROM dbo.orders ORDER BY amount DESC",
        "SELECT TOP (10) PERCENT WITH TIES region, amount FROM dbo.orders ORDER BY amount DESC",
        "SELECT DISTINCT TOP 5 region, amount FROM dbo.orders ORDER BY amount DESC",
        "SELECT region, amount FROM dbo.orders ORDER BY amount DESC OFFSET 0 ROWS",
        "SELECT region, amount FROM dbo.orders ORDER BY amount DESC OFFSET 10 ROWS FETCH NEXT 20 ROWS ONLY",
        "SELECT region, amount FROM dbo.orders ORDER BY amount DESC FOR XML PATH('')",
        "SELECT region, ROW_NUMBER() OVER (ORDER BY amount DESC) AS rn FROM dbo.orders",
        "SELECT 'WITH t AS (SELECT 1) ORDER BY x' AS region, amount FROM dbo.orders -- ORDER BY fake\n/* WITH fake ORDER BY fake */",
    ],
)
def test_mssql_preserves_valid_order_by_and_literals_or_comments(source_sql: str) -> None:

    from core.sql_gate import assert_single_select
    from modules.data_platform.connection import distinct_sql, filtered_sql

    spec = _spec("sqlserver", "mssql+pymssql://u:p@h:1433/erp")
    filters = [ColumnCondition(column="region", operator="eq", values=["华东"])]

    f_sql = filtered_sql(spec, source_sql, filters, {})
    assert f_sql.startswith(f"SELECT * FROM (\n{source_sql}\n) shuzi_filter WHERE ")
    assert_single_select(f_sql, "sqlserver")

    d_sql = distinct_sql(spec, source_sql, "region", "", [], {})
    assert d_sql.startswith(f"SELECT DISTINCT region FROM (\n{source_sql}\n) shuzi_filter WHERE ")
    assert_single_select(d_sql, "sqlserver")


def test_mssql_cte_with_top_order_by_and_nested_comments() -> None:

    from core.sql_gate import assert_single_select
    from modules.data_platform.connection import distinct_sql, filtered_sql

    spec = _spec("sqlserver", "mssql+pymssql://u:p@h:1433/erp")
    sql = (
        "/* outer /* inner */ comment */\n"
        "WITH t AS (SELECT TOP 5 region, ') WITH ORDER BY' AS note, amount "
        "FROM dbo.orders ORDER BY amount DESC)\n"
        "SELECT TOP 3 region, note, amount FROM t ORDER BY amount DESC"
    )
    f_sql = filtered_sql(
        spec, sql, [ColumnCondition(column="region", operator="eq", values=["华东"])], {}
    )
    assert f_sql.startswith(
        "/* outer /* inner */ comment */\n"
        "WITH t AS (SELECT TOP 5 region, ') WITH ORDER BY' AS note, amount "
        "FROM dbo.orders ORDER BY amount DESC)\n"
        "SELECT * FROM (\n"
        "SELECT TOP 3 region, note, amount FROM t ORDER BY amount DESC\n"
        ") shuzi_filter WHERE "
    )
    assert_single_select(f_sql, "sqlserver")

    d_sql = distinct_sql(spec, sql, "region", "", [], {})
    assert "SELECT TOP 3 region, note, amount FROM t ORDER BY amount DESC" in d_sql
    assert_single_select(d_sql, "sqlserver")


def test_mssql_invalid_or_injection_sql_falls_back_without_laundering() -> None:

    from contracts.errors import AppError
    from core.sql_gate import assert_single_select
    from modules.data_platform.connection import filtered_sql

    spec = _spec("sqlserver", "mssql+pymssql://u:p@h:1433/erp")
    filters = [ColumnCondition(column="region", operator="eq", values=["华东"])]

    for bad in (
        "SELECT region FROM dbo.orders ORDER BY region; DROP TABLE dbo.orders",
        "SELECT region FROM dbo.orders ORDER BY region -- \x0c y",
        "SELECT region FROM dbo.orders WHERE region = 'unterminated",
    ):
        wrapped = filtered_sql(spec, bad, filters, {})
        assert wrapped.startswith(
            f"SELECT * FROM (\n{bad.strip().rstrip(';').rstrip()}\n) shuzi_filter"
        )
        with pytest.raises(AppError):
            assert_single_select(wrapped, "sqlserver")


@pytest.mark.parametrize(
    ("kind", "dsn"),
    [
        ("postgresql", "postgresql+psycopg://h/db"),
        ("mysql", "mysql+pymysql://h/db"),
        ("oracle", "oracle+oracledb://h:1521/?service_name=ORCL"),
        ("hive", "impala://h:10000/dw"),
        ("duckdb", "duckdb:///dw.duckdb"),
    ],
)
def test_non_mssql_dialects_keep_with_and_order_by_unchanged(kind: str, dsn: str) -> None:

    from modules.data_platform.connection import distinct_sql, filtered_sql

    spec = _spec(kind, dsn)
    filters = [ColumnCondition(column="region", operator="eq", values=["华东"])]
    for source_sql in (
        "WITH t AS (SELECT region, amount FROM orders) SELECT region, amount FROM t",
        "SELECT region, amount FROM orders ORDER BY amount DESC",
    ):
        f_sql = filtered_sql(spec, source_sql, filters, {})
        assert f_sql.startswith(f"SELECT * FROM (\n{source_sql}\n) shuzi_filter WHERE ")
        d_sql = distinct_sql(spec, source_sql, "region", "", [], {})
        assert d_sql.startswith(
            f"SELECT DISTINCT region FROM (\n{source_sql}\n) shuzi_filter WHERE "
        )
