from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path

import pyarrow as pa
import pyarrow.parquet as pq
import pytest

from contracts.errors import AppError
from contracts.schema import ColumnSpec, DatasetSchema
from contracts.sql import SqlRequest
from contracts.version import VersionRef
from modules.sql_console.service import SqlConsoleService, VisibleDataset


def _dataset(
    root: Path,
    source_id: str,
    table: str,
    value: str,
    name: str = "",
    version: str = "v1",
) -> VisibleDataset:
    parquet = root / source_id / version / f"{table}.parquet"
    parquet.parent.mkdir(parents=True, exist_ok=True)
    pq.write_table(pa.Table.from_pylist([{"v": value}]), parquet)
    return VisibleDataset(
        schema=DatasetSchema(
            table=table,
            source_id=source_id,
            name=name,
            columns=[ColumnSpec(name="v", type="string")],
            primary_key=["v"],
        ),
        version=VersionRef(
            source_id=source_id,
            version_id=version,
            path=str(parquet.parent),
            created_at=datetime(2026, 9, 1, tzinfo=timezone.utc),
        ),
        parquet=parquet,
    )


def _console(tmp_path: Path, *datasets: VisibleDataset) -> SqlConsoleService:
    return SqlConsoleService(data_root=tmp_path / "data", datasets=list(datasets))


def _query(console: SqlConsoleService, sql: str) -> list[list[object]]:
    return console.execute(SqlRequest(sql=sql)).rows


def test_裸表名可查_旧写法valuation点表名也认(tmp_path: Path) -> None:
    root = tmp_path / "data"
    console = _console(
        tmp_path, _dataset(root, "ds_a", "orders", "A"), _dataset(root, "ds_b", "trades", "B")
    )
    assert _query(console, "SELECT v FROM orders") == [["A"]]
    assert _query(console, "SELECT v FROM main.trades") == [["B"]]
    assert _query(console, "SELECT v FROM valuation.orders") == [["A"]]
    assert console.validate(SqlRequest(sql="SELECT v FROM valuation.trades")).ok

    with pytest.raises(AppError):
        _query(console, "SELECT v FROM fund.orders")


def test_同名表报错并点名数据集_其余表不受影响(tmp_path: Path) -> None:
    root = tmp_path / "data"
    console = _console(
        tmp_path,
        _dataset(root, "ds_a", "orders", "A", name="甲表"),
        _dataset(root, "ds_b", "orders", "B", name="乙表"),
        _dataset(root, "ds_c", "other", "C", name="丙表"),
    )
    for sql in ("SELECT v FROM orders", "SELECT v FROM valuation.orders"):
        with pytest.raises(AppError, match="甲表、乙表"):
            _query(console, sql)
    assert _query(console, "SELECT v FROM other") == [["C"]]

    by_source = {d.source_id: d.conflict_with for d in console.describe().datasets}
    assert by_source == {"ds_a": ["甲表", "乙表"], "ds_b": ["甲表", "乙表"], "ds_c": []}


def test_冲突的表无论怎么查都报错_聚合和空表也不例外(tmp_path: Path) -> None:

    root = tmp_path / "data"
    first = _dataset(root, "ds_a", "orders", "A", name="甲表")
    second = _dataset(root, "ds_b", "orders", "B", name="乙表")
    pq.write_table(pa.table({"v": pa.array([], pa.string())}), second.parquet)
    console = _console(tmp_path, first, second)
    for sql in ("SELECT * FROM orders", "SELECT v FROM orders", "SELECT count(*) FROM orders"):
        with pytest.raises(AppError, match="甲表、乙表"):
            _query(console, sql)

    assert console.validate(SqlRequest(sql="SELECT v FROM orders")).ok


def test_表名不区分大小写_大小写不同也算同名(tmp_path: Path) -> None:
    root = tmp_path / "data"
    console = _console(tmp_path, _dataset(root, "ds_a", "Orders", "A"))
    assert _query(console, 'SELECT v FROM "ORDERS"') == [["A"]]
    clash = _console(
        tmp_path,
        _dataset(root, "ds_a", "Orders", "A", name="甲表"),
        _dataset(root, "ds_b", "orders", "B", name="乙表"),
    )
    with pytest.raises(AppError, match="甲表、乙表"):
        _query(clash, "SELECT v FROM orders")


def test_versions按表名记录(tmp_path: Path) -> None:
    root = tmp_path / "data"
    console = _console(
        tmp_path,
        _dataset(root, "ds_a", "orders", "A", version="v20260901T000000000"),
        _dataset(root, "ds_b", "trades", "B", version="v20260902T000000000"),
    )
    result = console.execute(SqlRequest(sql="SELECT v FROM orders"))
    assert result.versions == {"orders": "v20260901T000000000", "trades": "v20260902T000000000"}


def test_describe的库都是main(tmp_path: Path) -> None:
    root = tmp_path / "data"
    console = _console(
        tmp_path, _dataset(root, "ds_a", "orders", "A"), _dataset(root, "ds_b", "trades", "B")
    )
    assert {d.source_id: d.database for d in console.describe().datasets} == {
        "ds_a": "main",
        "ds_b": "main",
    }


def test_sample按表名取_老客户端带别的库就找不到(tmp_path: Path) -> None:
    root = tmp_path / "data"
    console = _console(tmp_path, _dataset(root, "ds_a", "orders", "A"))
    assert console.sample("orders").rows == [["A"]]
    assert console.sample("orders", database="main").rows == [["A"]]
    with pytest.raises(AppError):
        console.sample("orders", database="fund")
    with pytest.raises(AppError):
        console.sample("nope")


def test_sample同名_报的是冲突(tmp_path: Path) -> None:
    root = tmp_path / "data"
    console = _console(
        tmp_path,
        _dataset(root, "ds_a", "orders", "A", name="甲表"),
        _dataset(root, "ds_b", "orders", "B", name="乙表"),
    )
    with pytest.raises(AppError, match="甲表、乙表"):
        console.sample("orders")
