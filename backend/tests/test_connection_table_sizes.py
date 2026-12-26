from __future__ import annotations

from pathlib import Path
from typing import Any, get_args

import pytest

from contracts.connection import DSN_EXAMPLES, ConnectionKind, ConnectionSpec
from modules.data_platform import connection as engine


class _Recording:
    def __init__(self) -> None:
        self.sql = ""
        self.params: Any = None

    def connect(self) -> _Recording:
        return self

    def __enter__(self) -> _Recording:
        return self

    def __exit__(self, *exc: object) -> bool:
        return False

    def execute(self, clause: object, params: Any = None) -> _Recording:
        self.sql = str(clause)
        self.params = params
        return self

    def mappings(self) -> _Recording:
        return self

    def all(self) -> list[dict[str, Any]]:
        return []


def _record(kind: str, dsn: str) -> _Recording:
    spec = ConnectionSpec(id="probe", name="探针", kind=kind, dsn=dsn)  # type: ignore[arg-type]
    rec = _Recording()
    engine._attach_sizes(rec, spec, None, [])  # type: ignore[arg-type]
    return rec


def test_clickhouse_asks_the_session_which_database_it_is_on() -> None:

    rec = _record("clickhouse", "clickhouse+http://u@h:8123/dw")
    assert "currentDatabase()" in rec.sql
    assert rec.params is None, "库名不该再作为参数绑进去"


def test_clickhouse_reads_system_tables_so_empty_tables_are_zero_not_blank() -> None:

    assert "system.tables" in _record("clickhouse", "clickhouse+http://u@h:8123/dw").sql


def test_postgres_still_defaults_to_public() -> None:

    assert _record("postgresql", "postgresql+psycopg://u@h:5432/dw").params == {"schema": "public"}


def test_mysql_still_asks_the_session() -> None:
    rec = _record("mysql", "mysql+pymysql://u@h:3306/dw")
    assert "DATABASE()" in rec.sql
    assert rec.params is None


def test_every_kind_can_report_sizes() -> None:

    missing = [
        k
        for k in get_args(ConnectionKind)
        if k not in engine._SIZE_FAMILY and k not in engine._SIZE_UNAVAILABLE
    ]
    assert missing == [], f"这些库列得出表，却没地方问大小：{missing}"
    unmapped = {f for f in engine._SIZE_FAMILY.values() if f not in engine._SIZE_SOURCES}
    assert unmapped == set(), f"这些族没有对应的查询：{unmapped}"


def test_a_source_without_a_scope_is_refused_at_import_time() -> None:

    with pytest.raises(ValueError):
        engine._SizeSource(query="SELECT 1 WHERE x = :schema")
    with pytest.raises(ValueError):
        engine._SizeSource(query="x", ask_session="USER", default_schema="public")


def test_sqlserver_counts_rows_once_not_once_per_index() -> None:

    rec = _record("sqlserver", "mssql+pymssql://u@h:1433/dw")
    assert rec.params == {"schema": "dbo"}
    assert "index_id IN (0, 1)" in rec.sql


def test_oracle_asks_the_session_who_it_is() -> None:

    rec = _record("oracle", "oracle+oracledb://u@h:1521/?service_name=ORCL")
    assert "USER" in rec.sql
    assert rec.params is None


def test_duckdb_reads_rows_from_the_catalog(tmp_path: Path) -> None:

    import duckdb

    probe = tmp_path / "probe.duckdb"
    con = duckdb.connect(str(probe))
    con.execute("CREATE TABLE sales (id INTEGER)")
    con.execute("INSERT INTO sales SELECT i FROM range(1000) t(i)")
    con.execute("CREATE TABLE empty_t (id INTEGER)")
    con.close()

    spec = ConnectionSpec(id="dd", name="鸭子", kind="duckdb", dsn="duckdb:///probe.duckdb")
    sizes = {
        r.name: (r.size_bytes, r.row_estimate)
        for r in engine.list_tables(spec, spec.dsn, data_root=tmp_path)
    }
    assert sizes["sales"] == (None, 1000)

    assert sizes["empty_t"] == (None, 0)


def test_dsn_examples_and_size_families_cover_the_same_kinds() -> None:

    assert not set(engine._SIZE_FAMILY) & engine._SIZE_UNAVAILABLE, "一种库不能既有来源又声明没有"
    assert set(engine._SIZE_FAMILY) | engine._SIZE_UNAVAILABLE == set(DSN_EXAMPLES)
