from __future__ import annotations

from pathlib import Path

import pytest

from contracts.connection import DSN_EXAMPLES
from modules.data_platform import connection


def test_every_kind_reports_its_python_driver() -> None:
    drivers = {item.kind: item for item in connection.platform_drivers()}
    assert set(drivers) == set(DSN_EXAMPLES)
    mysql = drivers["mysql"]
    assert mysql.installed and mysql.package == "PyMySQL" and mysql.version
    assert mysql.module == "pymysql" and Path(mysql.path).is_dir()

    assert drivers["impala"].package == "impyla" and drivers["impala"].version
    assert drivers["duckdb"].installed and drivers["duckdb"].version


def test_missing_driver_is_reported_with_the_reason(monkeypatch: pytest.MonkeyPatch) -> None:
    from sqlalchemy.dialects.mysql.pymysql import MySQLDialect_pymysql

    def broken(cls):  # noqa: ANN001, ANN202
        raise ImportError("No module named 'pymysql'")

    monkeypatch.setattr(MySQLDialect_pymysql, "import_dbapi", classmethod(broken))
    mysql = next(item for item in connection.platform_drivers() if item.kind == "mysql")
    assert not mysql.installed and "pymysql" in mysql.error
    assert mysql.version == "" and mysql.path == ""


def test_oracle_thin_mode_without_client_dir(monkeypatch: pytest.MonkeyPatch) -> None:
    called: list[str] = []
    monkeypatch.setattr(connection, "_ORACLE_CLIENT", {"dir": "", "error": ""})
    monkeypatch.setattr(
        "oracledb.init_oracle_client", lambda **kwargs: called.append(kwargs["lib_dir"])
    )
    connection.init_oracle_client("")
    assert called == []
    client = connection.oracle_client()
    assert client.mode == "thin" and client.lib_dir == "" and client.error == ""


def test_oracle_client_dir_that_does_not_load_keeps_thin_and_says_why(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setattr(connection, "_ORACLE_CLIENT", {"dir": "", "error": ""})

    def fail(**kwargs: str) -> None:
        raise RuntimeError("DPI-1047: Cannot locate a 64-bit Oracle Client library")

    monkeypatch.setattr("oracledb.init_oracle_client", fail)
    connection.init_oracle_client(str(tmp_path))
    client = connection.oracle_client()
    assert client.mode == "thin" and client.lib_dir == str(tmp_path)
    assert "DPI-1047" in client.error
