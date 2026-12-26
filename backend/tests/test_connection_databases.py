from __future__ import annotations

import uuid

import pytest
from sqlalchemy.engine.url import make_url
from sqlalchemy.exc import DBAPIError, OperationalError

from contracts.connection import ConnectionSpec
from core.settings import get_settings
from modules.data_platform import connection as engine


class _Canned:
    def __init__(self, rows: list[str]) -> None:
        self.rows = rows
        self.asked = ""

    def exec_driver_sql(self, sql: str) -> list[tuple[str]]:
        self.asked = sql
        return [(name,) for name in self.rows]


class _Refusing:
    def exec_driver_sql(self, sql: str) -> object:
        raise OperationalError(sql, {}, Exception("permission denied"))


def test_kinds_without_a_database_concept_do_not_query() -> None:

    for kind in ("oracle", "duckdb"):
        assert engine._databases(_Refusing(), kind) == []


def test_listing_failure_does_not_become_a_connection_failure() -> None:

    assert engine._databases(_Refusing(), "postgresql") == []


@pytest.mark.integration
def test_check_brings_back_the_database_names() -> None:
    url = make_url(get_settings().database_url)
    spec = ConnectionSpec(id="probe", name="本机开发库", kind="postgresql", dsn=str(url))
    result = engine.check(spec, url.render_as_string(hide_password=False))
    assert result.ok, result.message

    assert url.database in result.databases


def test_postgres_asks_for_databases_not_schemas() -> None:

    conn = _Canned(["shuzi", "postgres"])
    assert engine._databases(conn, "postgresql") == ["postgres", "shuzi"]
    assert "pg_database" in conn.asked


def test_names_come_back_sorted() -> None:

    conn = _Canned(["zeta", "alpha", "mid"])
    assert engine._databases(conn, "mysql") == ["alpha", "mid", "zeta"]


@pytest.mark.integration
def test_postgres_connections_are_read_only_except_write_back() -> None:

    url = make_url(get_settings().database_url)
    dsn = url.render_as_string(hide_password=False)
    spec = ConnectionSpec(id="probe", name="本机开发库", kind="postgresql", dsn=str(url))
    table = f"read_only_{uuid.uuid4().hex[:8]}"
    with engine.connected(spec, dsn, write=True) as writer, writer.begin() as conn:
        conn.exec_driver_sql(f"CREATE TABLE {table} (id int)")
    try:
        with engine.connected(spec, dsn) as reader, reader.connect() as conn:
            assert conn.exec_driver_sql(f"SELECT count(*) FROM {table}").scalar() == 0
            with pytest.raises(DBAPIError, match="read-only"):
                conn.exec_driver_sql(f"INSERT INTO {table} VALUES (1)")
        writable = spec.model_copy(update={"read_only": False})
        assert engine.write_rows(writable, dsn, [{"id": 1}], table=table, schema="public") == 1
    finally:
        with engine.connected(spec, dsn, write=True) as writer, writer.begin() as conn:
            conn.exec_driver_sql(f"DROP TABLE {table}")
