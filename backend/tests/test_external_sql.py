from __future__ import annotations

from decimal import Decimal
from pathlib import Path

import duckdb as duckdb_module
import pyarrow as pa
import pytest

from contracts.connection import ConnectionSpec
from contracts.errors import InvalidRequestError
from modules.data_platform import connection as engine


def _warehouse(tmp_path: Path, ddl: str, *rows: str) -> ConnectionSpec:
    con = duckdb_module.connect(str(tmp_path / "warehouse.duckdb"))
    con.execute(ddl)
    for row in rows:
        con.execute(row)
    con.close()
    return ConnectionSpec(id="d", name="D", kind="duckdb", dsn="duckdb:///warehouse.duckdb")


def test_外部取回的金额列在DuckDB里仍是DECIMAL而不是字符串(tmp_path: Path) -> None:
    spec = _warehouse(
        tmp_path,
        "CREATE TABLE revenue(project TEXT, amount DECIMAL(18,4))",
        "INSERT INTO revenue VALUES ('A', 1234.5600), ('B', 0.0001)",
    )
    table = engine.read_arrow(
        spec,
        spec.dsn,
        "SELECT project, amount FROM revenue ORDER BY project",
        max_rows=100,
        data_root=tmp_path,
    )

    assert pa.types.is_decimal(table.schema.field("amount").type)
    assert table.column("amount").to_pylist() == [Decimal("1234.5600"), Decimal("0.0001")]

    con = duckdb_module.connect()
    con.register("live", table)
    assert con.execute("SELECT SUM(amount) FROM live").fetchone()[0] == Decimal("1234.5601")
    assert con.execute("SELECT count(*) FROM live WHERE amount > 100").fetchone()[0] == 1
    con.close()


def test_精度超出列式类型时报错而不是悄悄降级(tmp_path: Path) -> None:

    spec = _warehouse(
        tmp_path,
        "CREATE TABLE huge(v HUGEINT)",
        "INSERT INTO huge VALUES (170141183460469231731687303715884105727)",
    )
    with pytest.raises(InvalidRequestError, match="精度"):
        engine.read_arrow(spec, spec.dsn, "SELECT v FROM huge", max_rows=10, data_root=tmp_path)


def test_混了类型的列报错要指名道姓() -> None:

    with pytest.raises(InvalidRequestError) as caught:
        engine._column_array("v", [1, "0.0.1"])
    message = str(caught.value)
    assert "列「v」" in message
    assert "混了" in message and "int" in message and "str" in message
    assert "精度" not in message


def test_精度不够和类型混用给的是不同的建议() -> None:

    with pytest.raises(InvalidRequestError) as caught:
        engine._column_array("amount", [10**40])
    assert "DECIMAL(38)" in str(caught.value)


def test_零行也带齐列名(tmp_path: Path) -> None:

    spec = _warehouse(tmp_path, "CREATE TABLE empty_t(code TEXT, amount DECIMAL(18,2))")
    table = engine.read_arrow(
        spec, spec.dsn, "SELECT * FROM empty_t", max_rows=10, data_root=tmp_path
    )
    assert table.num_rows == 0
    assert table.schema.names == ["code", "amount"]


@pytest.mark.parametrize("streaming", [False, True])
@pytest.mark.parametrize("empty", [False, True])
def test_duplicate_result_names_keep_every_column(
    tmp_path: Path, streaming: bool, empty: bool
) -> None:
    spec = _warehouse(
        tmp_path,
        "CREATE TABLE revenue(amount DECIMAL(38,6))",
        "INSERT INTO revenue VALUES (9007199254740993.123456)",
    )
    sql = "SELECT amount AS metric, amount + 1 AS metric FROM revenue"
    if empty:
        sql += " WHERE false"
    batches = []
    if streaming:
        engine.for_each_batch(spec, spec.dsn, sql, consume=batches.append, data_root=tmp_path)
    else:
        batches.append(engine.read_arrow(spec, spec.dsn, sql, max_rows=10, data_root=tmp_path))
    assert len(batches) == 1
    table = batches[0]
    assert table.schema.names == ["metric", "metric"]
    assert table.num_columns == 2
    if empty:
        assert table.num_rows == 0
    else:
        assert table.column(0).to_pylist() == [Decimal("9007199254740993.123456")]
        assert table.column(1).to_pylist() == [Decimal("9007199254740994.123456")]


def test_超过行数上限直接报错不截断(tmp_path: Path) -> None:
    spec = _warehouse(
        tmp_path,
        "CREATE TABLE many(i INTEGER)",
        "INSERT INTO many SELECT * FROM range(10)",
    )
    with pytest.raises(InvalidRequestError, match="没有截断"):
        engine.read_arrow(spec, spec.dsn, "SELECT i FROM many", max_rows=3, data_root=tmp_path)


def test_只读闸门对外部取回同样生效(tmp_path: Path) -> None:
    spec = _warehouse(tmp_path, "CREATE TABLE t(i INTEGER)")

    with pytest.raises(InvalidRequestError):
        engine.read_arrow(spec, spec.dsn, "DROP TABLE t", max_rows=10, data_root=tmp_path)
    with pytest.raises(InvalidRequestError):
        engine.read_arrow(spec, spec.dsn, "SELECT 1; SELECT 2", max_rows=10, data_root=tmp_path)


def test_中文表名可以当SQL别名但引号和空格不行() -> None:

    from contracts.dataset_collection import SqlInput

    assert SqlInput(alias="源数据", table_id="t1").alias == "源数据"
    assert SqlInput(alias="revenue", table_id="t1").alias == "revenue"
    for bad in ['a"b', "a b", "a-b", "1a", "a;b", "a\\b", ""]:
        with pytest.raises(ValueError):
            SqlInput(alias=bad, table_id="t1")


def test_Oracle的语句超时挂在连接对象上() -> None:

    from types import SimpleNamespace

    spec = ConnectionSpec(
        id="o",
        name="O",
        kind="oracle",
        dsn="oracle+oracledb://u:p@127.0.0.1:1521/?service_name=ORCL",
        query_timeout=7,
    )
    built = engine.build_engine(spec, spec.dsn)
    raw = SimpleNamespace(call_timeout=0, outputtypehandler=None)

    _by_dialect, _initialize, *ours = built.pool.dispatch.connect
    for listener in ours:
        listener(raw, None)
    assert raw.call_timeout == 7000
    built.dispose()
