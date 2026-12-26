from __future__ import annotations

from pathlib import Path

import duckdb
import pytest
from sqlalchemy.engine.url import make_url

from contracts.connection import ConnectionSpec
from core.settings import get_settings
from modules.data_platform import connection as engine


def _steps(result) -> dict[str, str]:  # noqa: ANN001
    return {step.key: step.status for step in result.steps}


def test_duckdb_passes_every_step(tmp_path: Path) -> None:
    db = tmp_path / "shop.duckdb"
    with duckdb.connect(str(db)) as con:
        con.execute("CREATE TABLE orders (id INTEGER)")
    spec = ConnectionSpec(id="d", name="d", kind="duckdb", dsn="duckdb:///shop.duckdb")
    result = engine.check(spec, spec.dsn, data_root=tmp_path)
    assert result.ok, result.message
    assert _steps(result) == {
        "driver": "ok",
        "connect": "ok",
        "databases": "skipped",
        "tables": "ok",
    }
    tables = next(step for step in result.steps if step.key == "tables")
    assert "1" in tables.message
    assert [step.mandatory for step in result.steps] == [True, True, False, False]


def test_missing_platform_driver_stops_everything(monkeypatch: pytest.MonkeyPatch) -> None:
    from sqlalchemy.dialects.mysql.pymysql import MySQLDialect_pymysql

    def broken(cls):  # noqa: ANN001, ANN202
        raise ImportError("No module named 'pymysql'")

    monkeypatch.setattr(MySQLDialect_pymysql, "import_dbapi", classmethod(broken))
    spec = ConnectionSpec(id="m", name="m", kind="mysql", dsn="mysql+pymysql://u:p@db:3306/x")
    result = engine.check(spec, spec.dsn)
    assert not result.ok
    assert _steps(result) == {
        "driver": "failed",
        "connect": "skipped",
        "databases": "skipped",
        "tables": "skipped",
    }
    assert "pymysql" in result.message and result.message == result.steps[0].message


def test_unreachable_host_fails_connect_with_a_hint() -> None:
    spec = ConnectionSpec(
        id="p", name="p", kind="postgresql", dsn="postgresql+psycopg://u:p@127.0.0.1:1/x"
    )
    result = engine.check(spec, spec.dsn)
    assert not result.ok
    assert _steps(result)["driver"] == "ok" and _steps(result)["connect"] == "failed"
    assert _steps(result)["tables"] == "skipped"
    assert "连不上" in result.message


@pytest.mark.parametrize(
    ("raw", "hint"),
    [
        ('FATAL:  password authentication failed for user "u"', "认证失败"),
        ("(1045, \"Access denied for user 'u'@'h'\")", "认证失败"),
        ("ORA-01017: invalid username/password; logon denied", "认证失败"),
        ("connection timeout expired", "超时"),
        ("TTransportException: Could not connect to impalad:21050", "连不上"),
        ("[Errno -2] Name or service not known", "连不上"),
        ("something else entirely", ""),
    ],
)
def test_connect_failure_hints(raw: str, hint: str) -> None:
    message = engine._connect_hint(raw)
    if hint:
        assert hint in message.split("（", 1)[0] and raw in message
    else:
        assert message == raw


@pytest.mark.integration
def test_wrong_password_is_an_auth_failure() -> None:
    url = make_url(get_settings().database_url).set(password="definitely-wrong")
    dsn = url.render_as_string(hide_password=False)
    spec = ConnectionSpec(id="p", name="p", kind="postgresql", dsn=dsn)
    result = engine.check(spec, dsn)
    assert not result.ok and result.message.startswith("认证失败")


@pytest.mark.integration
def test_listing_failure_is_only_a_warning(monkeypatch: pytest.MonkeyPatch) -> None:
    url = make_url(get_settings().database_url)
    dsn = url.render_as_string(hide_password=False)
    spec = ConnectionSpec(id="p", name="p", kind="postgresql", dsn=dsn)

    def refuse(conn, kind):  # noqa: ANN001, ANN202
        return [], "permission denied for table pg_database"

    monkeypatch.setattr(engine, "_list_databases", refuse)
    result = engine.check(spec, dsn)
    assert result.ok and _steps(result)["databases"] == "warning"
    assert _steps(result)["tables"] == "ok"


@pytest.mark.integration
def test_direct_query_connection_gets_a_direct_driver_step(connection_api) -> None:  # noqa: ANN001

    client, auth, *_ = connection_api
    headers = auth("admin", admin=True)
    url = make_url(get_settings().database_url)
    plain = {
        "id": "probe",
        "name": "probe",
        "kind": "postgresql",
        "dsn": url.render_as_string(hide_password=False),
    }
    result = client.post("/api/v1/connections/check", json=plain, headers=headers)
    assert result.status_code == 200, result.text
    assert "direct_driver" not in {step["key"] for step in result.json()["steps"]}

    hive = {
        "id": "probe-hive",
        "name": "probe-hive",
        "kind": "hive",
        "dsn": "impala://u:p@127.0.0.1:1/dw?auth_mechanism=PLAIN",
        "direct_query": True,
    }
    result = client.post("/api/v1/connections/check", json=hive, headers=headers)
    assert result.status_code == 200, result.text
    steps = {step["key"]: step for step in result.json()["steps"]}
    assert steps["direct_driver"]["status"] == "warning"
    assert steps["direct_driver"]["link"] == "/settings?scope=platform&section=drivers"
    assert not steps["direct_driver"]["mandatory"]


@pytest.mark.integration
def test_errors_after_connecting_never_become_a_500(monkeypatch: pytest.MonkeyPatch) -> None:

    from contextlib import contextmanager

    url = make_url(get_settings().database_url)
    dsn = url.render_as_string(hide_password=False)
    spec = ConnectionSpec(id="p", name="p", kind="postgresql", dsn=dsn)

    def thrift(conn, kind):  # noqa: ANN001, ANN202
        raise RuntimeError("TTransportException: TSocket read 0 bytes")

    monkeypatch.setattr(engine, "_list_databases", thrift)
    result = engine.check(spec, dsn)
    assert result.ok and _steps(result)["databases"] == "warning"
    assert _steps(result)["tables"] == "ok"

    real = engine.connected

    @contextmanager
    def closing_fails(*args, **kwargs):  # noqa: ANN002, ANN003, ANN202
        with real(*args, **kwargs) as connected_engine:
            yield connected_engine
        raise RuntimeError("SSH tunnel close failed")

    monkeypatch.setattr(engine, "connected", closing_fails)
    result = engine.check(spec, dsn)
    assert result.ok and _steps(result)["connect"] == "ok"
