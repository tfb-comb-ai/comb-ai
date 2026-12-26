from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path

import pyarrow as pa
import pyarrow.parquet as pq
import pytest
from sqlglot import exp

from contracts.schema import ColumnSpec, DatasetSchema
from contracts.sql import SqlRequest
from contracts.version import VersionRef
from core.sql_gate import count_select, parse_single_select
from modules.sql_console.service import SqlConsoleService, VisibleDataset


def _console(tmp_path: Path, rows: int) -> SqlConsoleService:
    root = tmp_path / "data"
    parquet = root / "orders" / "v1" / "orders.parquet"
    parquet.parent.mkdir(parents=True)
    pq.write_table(pa.table({"id": list(range(rows))}), parquet)
    visible = VisibleDataset(
        schema=DatasetSchema(
            table="orders",
            source_id="orders",
            columns=[ColumnSpec(name="id", type="integer")],
            primary_key=["id"],
        ),
        version=VersionRef(
            source_id="orders",
            version_id="v1",
            path=str(parquet.parent),
            created_at=datetime(2026, 10, 15, tzinfo=timezone.utc),
        ),
        parquet=parquet,
    )
    return SqlConsoleService(data_root=root, datasets=[visible])


def test_platform_count_is_the_whole_query_not_the_returned_page(tmp_path: Path) -> None:
    console = _console(tmp_path, 1234)
    request = SqlRequest(sql="SELECT * FROM orders WHERE id >= 4", limit=500)
    result = console.execute(request)
    assert result.truncated and result.row_count == 500
    assert console.count(request) == 1230


def test_platform_count_keeps_the_query_semantics(tmp_path: Path) -> None:
    console = _console(tmp_path, 10)
    sql = "WITH t AS (SELECT * FROM orders) SELECT * FROM t ORDER BY id LIMIT 3"
    assert console.count(SqlRequest(sql=sql)) == 3


@pytest.mark.parametrize("kind", ["hive", "impala", "spark", "doris", "mysql", "postgresql"])
def test_count_select_wraps_the_query_and_hoists_ctes(kind: str) -> None:

    sql = "WITH t AS (SELECT id FROM dw.orders WHERE id > 1) SELECT id FROM t ORDER BY id"
    counted = parse_single_select(count_select(sql, kind), kind)
    assert isinstance(counted, exp.Select)
    assert counted.args.get("with_") is not None, "CTE 应该在最外层"
    [subquery] = list(counted.find_all(exp.Subquery))
    assert subquery.this.args.get("with_") is None
    assert subquery.this.args.get("order") is None
    assert isinstance(counted.expressions[0], exp.Count)


def test_count_select_drops_order_by_for_sql_server() -> None:

    counted = count_select("SELECT id FROM dbo.orders ORDER BY id", "sqlserver")
    assert "ORDER BY" not in counted.upper()
    assert "COUNT(*)" in counted.upper()


def test_count_select_counts_like_the_query_on_duckdb() -> None:
    import duckdb

    sql = "WITH t AS (SELECT * FROM range(10) r(id)) SELECT id FROM t WHERE id % 2 = 0 ORDER BY id"
    with duckdb.connect() as conn:
        assert conn.execute(count_select(sql, "postgresql")).fetchone() == (5,)


def test_count_alias_is_a_plain_identifier_for_hive() -> None:

    counted = count_select("SELECT id FROM orders", "hive")
    alias = counted.rsplit(" AS ", 1)[1]
    assert alias[0].isalpha(), counted
