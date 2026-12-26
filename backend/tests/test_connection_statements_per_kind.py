from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any, get_args

import pytest
from sqlalchemy import create_engine
from sqlalchemy.engine.url import make_url
from sqlalchemy.exc import ProgrammingError

from contracts.connection import DIALECTS, DSN_EXAMPLES, ConnectionKind, ConnectionSpec, TableRef
from core.settings import get_settings
from modules.data_platform import connection as engine

KINDS = get_args(ConnectionKind)
NO_VERSION_FUNCTION = {"oracle": "v$version", "sqlserver": "@@version"}


def _spec(kind: str, dsn: str = "") -> ConnectionSpec:
    return ConnectionSpec(id="p", name="p", kind=kind, dsn=dsn or f"{DIALECTS[kind]}://h/d")  # type: ignore[arg-type]


class _Server:
    def __init__(self, kind: str) -> None:
        self.kind = kind

    def connect(self) -> _Server:
        return self

    def __enter__(self) -> _Server:
        return self

    def __exit__(self, *exc: object) -> None:
        return None

    def exec_driver_sql(self, sql: str) -> Any:
        own = NO_VERSION_FUNCTION.get(self.kind, "version()")
        if "version" in sql.lower() and own not in sql.lower():
            raise ProgrammingError(sql, {}, Exception("'version' is not a recognized function"))
        return _Result()


class _Result(list[Any]):
    def scalar(self) -> str:
        return "1.2.3"


@pytest.mark.parametrize("kind", KINDS)
def test_check_asks_each_kind_in_its_own_words(kind: str, monkeypatch: pytest.MonkeyPatch) -> None:
    @contextmanager
    def fake(*_args: Any, **_kwargs: Any) -> Iterator[_Server]:
        yield _Server(kind)

    monkeypatch.setattr(engine, "connected", fake)
    spec = _spec(kind)
    result = engine.check(spec, spec.dsn)
    assert result.ok, result.message
    assert result.server_version == "1.2.3"


def test_every_kind_declares_its_version_statement() -> None:
    assert set(engine._VERSION_QUERIES) == set(KINDS) == set(DSN_EXAMPLES)


@pytest.mark.integration
def test_kingbase_connects_although_its_version_string_is_not_postgres(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from sqlalchemy.dialects.postgresql.base import PGDialect

    def unknown(self: Any, connection: Any) -> Any:
        raise AssertionError("Could not determine version from string 'KingbaseES V008R006'")

    monkeypatch.setattr(PGDialect, "_get_server_version_info", unknown)
    url = make_url(get_settings().database_url)
    dsn = url.render_as_string(hide_password=False)
    spec = _spec("kingbase", dsn)

    result = engine.check(spec, dsn)
    assert result.ok, result.message
    assert {step.key: step.status for step in result.steps} == {
        "driver": "ok",
        "connect": "ok",
        "databases": "ok",
        "tables": "ok",
    }
    assert "public" in {ref.name for ref in engine.list_schemas(spec, dsn)}
    assert "data_connection" in {ref.name for ref in engine.list_tables(spec, dsn)}
    detail = engine.describe(spec, dsn, table="data_connection", sample=False)
    assert "kind" in {column.name for column in detail.columns}
    assert engine.read_sql(spec, dsn, "SELECT 1 AS n", max_rows=5) == [{"n": 1}]


@pytest.mark.integration
@pytest.mark.parametrize("kind", ["postgresql", "kingbase"])
def test_postgres_read_connection_refuses_multiple_statements(kind: str) -> None:

    dsn = make_url(get_settings().database_url).render_as_string(hide_password=False)
    built = engine.build_engine(_spec(kind, dsn), dsn)
    try:
        with built.connect() as conn:
            assert conn.exec_driver_sql("SELECT 1").scalar() == 1
            with pytest.raises(ProgrammingError, match="multiple commands"):
                conn.exec_driver_sql("SELECT 1; SELECT 2")
    finally:
        built.dispose()


class _OracleCatalog:
    dialect = create_engine("oracle+oracledb://h/d").dialect

    def __init__(self) -> None:
        self.sql = ""

    def connect(self) -> _OracleCatalog:
        return self

    def __enter__(self) -> _OracleCatalog:
        return self

    def __exit__(self, *exc: object) -> None:
        return None

    def execute(self, clause: object, params: Any = None) -> _OracleCatalog:
        self.sql = str(clause)
        return self

    def mappings(self) -> _OracleCatalog:
        return self

    def all(self) -> list[dict[str, Any]]:
        return [{"name": "ORDERS", "size_bytes": 8000, "row_estimate": 100}]


def test_oracle_sizes_reach_the_lowercase_names_the_inspector_reports() -> None:
    catalog = _OracleCatalog()
    ref = TableRef(schema_name="HR", name="orders", kind="table")
    engine._attach_sizes(catalog, _spec("oracle"), "HR", [ref])  # type: ignore[arg-type]
    assert (ref.size_bytes, ref.row_estimate) == (8000, 100)
    assert "all_segments" not in catalog.sql.lower(), "Oracle 没有这个视图"


def test_oracle_value_search_casts_with_a_length() -> None:
    sql = engine.distinct_sql(_spec("oracle"), "SELECT * FROM t", "city", "上海", [], {})
    assert "VARCHAR2(4000" in sql
