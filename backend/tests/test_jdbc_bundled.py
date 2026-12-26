from __future__ import annotations

import hashlib
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from threading import Barrier

import pytest
from sqlalchemy import create_engine, delete, select, text
from sqlalchemy.orm import Session

from contracts.errors import InvalidRequestError
from core.settings import get_settings
from db.models import AuditLog, JdbcDriver
from modules.data_platform import jdbc_drivers
from tests.test_jdbc_drivers import hive_jar, jar

pytestmark = pytest.mark.integration
NOW = datetime(2026, 10, 13, tzinfo=timezone.utc)


@pytest.fixture(autouse=True)
def test_resource_pins(monkeypatch):
    from modules.data_platform import jdbc_bundled

    monkeypatch.setattr(jdbc_bundled, "BUNDLED_SHA256", {})


def _impala(version: str = "2.6.42.1076") -> bytes:
    return jar(
        {
            "com/cloudera/impala/jdbc/Driver.class": b"\xca\xfe",
            "META-INF/maven/Impala/ImpalaJDBC42/pom.properties": f"version={version}\n".encode(),
        }
    )


@pytest.fixture
def session():
    from db.models import JdbcDriverBootstrap

    engine = create_engine(get_settings().database_url)
    with engine.connect() as connection, connection.begin() as transaction:
        with Session(connection) as db:
            db.execute(delete(JdbcDriverBootstrap))
            db.execute(delete(JdbcDriver))
            db.execute(delete(AuditLog).where(AuditLog.action.like("driver.bootstrap%")))
            yield db
        transaction.rollback()
    engine.dispose()


def _seed(session: Session, directory: Path):
    from modules.data_platform import jdbc_bundled

    return jdbc_bundled.initialize(session, directory=directory, now=NOW)


def _bundle(directory: Path, content: bytes | None = None) -> Path:
    from modules.data_platform import jdbc_bundled

    path = directory / "ImpalaJDBC42-2.6.42.1076.jar"
    body = content if content is not None else _impala()
    path.write_bytes(body)
    jdbc_bundled.BUNDLED_SHA256["impala-jdbc"] = hashlib.sha256(body).hexdigest()
    return path


def test_fresh_deployment_registers_the_actual_jar_for_existing_delivery(session, tmp_path):
    body = _impala()
    _bundle(tmp_path, body)
    result = _seed(session, tmp_path)
    row = session.scalar(select(JdbcDriver))
    assert result.installed == ("impala-jdbc",)
    assert row is not None
    assert (row.driver, row.version, row.status, row.active, row.source, row.created_by) == (
        "impala-jdbc",
        "2.6.42.1076",
        "ready",
        True,
        "upload",
        "system:bundled",
    )
    assert row.sha256 == hashlib.sha256(body).hexdigest()
    assert jdbc_drivers.content(session, row.sha256) == body
    audit = session.scalar(select(AuditLog).where(AuditLog.action == "driver.bootstrap"))
    assert audit is not None and audit.actor_type == "system"


@pytest.mark.parametrize("status", ["ready", "downloading", "failed"])
def test_existing_administrator_choice_is_preserved_and_marked_processed(session, tmp_path, status):
    from db.models import JdbcDriverBootstrap

    _bundle(tmp_path)
    existing = JdbcDriver(
        driver="impala-jdbc",
        status=status,
        source="upload",
        active=status == "ready",
        filename="admin.jar",
        created_by="admin",
        created_at=NOW,
    )
    session.add(existing)
    session.flush()
    result = _seed(session, tmp_path)
    assert result.installed == () and result.skipped == ("impala-jdbc",)
    assert list(session.scalars(select(JdbcDriver))) == [existing]
    assert existing.status == status and existing.created_by == "admin"
    assert session.get(JdbcDriverBootstrap, "impala-jdbc") is not None
    session.delete(existing)
    session.flush()
    assert _seed(session, tmp_path).installed == ()
    assert jdbc_drivers.rows(session) == []


def test_deleted_or_replaced_seed_is_not_reinstalled_on_restart_or_new_bundle(session, tmp_path):
    _bundle(tmp_path)
    _seed(session, tmp_path)
    first = session.scalar(select(JdbcDriver))
    assert first is not None
    assert _seed(session, tmp_path).installed == ()
    custom = jdbc_drivers.upload(session, _impala("2.7.0"), "custom.jar", actor="admin", now=NOW)
    _bundle(tmp_path, _impala("2.8.0"))
    assert _seed(session, tmp_path).installed == ()
    assert {row.id for row in session.scalars(select(JdbcDriver))} == {first.id, custom.id}
    jdbc_drivers.delete(session, custom.id)
    assert _seed(session, tmp_path).installed == ()
    assert jdbc_drivers.active(session) == []


@pytest.mark.parametrize("body", [b"not a jar", jar({"unrelated/Driver.class": b"x"})])
def test_bad_bundled_jar_fails_explicitly_without_a_persistent_marker(session, tmp_path, body):
    from db.models import JdbcDriverBootstrap

    _bundle(tmp_path, body)
    with pytest.raises(InvalidRequestError):
        _seed(session, tmp_path)
    assert list(session.scalars(select(JdbcDriverBootstrap))) == []
    assert jdbc_drivers.rows(session) == []


def test_two_bundled_versions_of_one_driver_are_rejected_before_registration(session, tmp_path):
    _bundle(tmp_path)
    (tmp_path / "second.jar").write_bytes(_impala("2.7.0"))
    with pytest.raises(InvalidRequestError, match="重复"):
        _seed(session, tmp_path)
    assert jdbc_drivers.rows(session) == []


def test_valid_impala_then_broken_hive_does_not_partially_register(session, tmp_path):
    _bundle(tmp_path)
    (tmp_path / "hive.jar").write_bytes(jar({"org/apache/hive/jdbc/HiveDriver.class": b"x"}))
    with pytest.raises(InvalidRequestError, match="standalone"):
        _seed(session, tmp_path)
    assert jdbc_drivers.rows(session) == []


def test_empty_directory_is_optional_and_multiple_driver_types_are_independent(session, tmp_path):
    assert _seed(session, tmp_path).installed == ()
    _bundle(tmp_path)
    (tmp_path / "hive.jar").write_bytes(hive_jar("2.3.9"))
    assert set(_seed(session, tmp_path).installed) == {"impala-jdbc", "hive-jdbc"}


def test_resource_symlink_is_rejected(session, tmp_path):
    target = tmp_path / "outside"
    target.write_bytes(_impala())
    (tmp_path / "impala.jar").symlink_to(target)
    with pytest.raises(InvalidRequestError, match="符号链接"):
        _seed(session, tmp_path)


def test_registration_and_processed_marker_roll_back_together(session, tmp_path):
    from db.models import JdbcDriverBootstrap

    _bundle(tmp_path)
    with pytest.raises(RuntimeError), session.begin_nested():
        _seed(session, tmp_path)
        raise RuntimeError("simulate failed deployment transaction")
    assert session.get(JdbcDriverBootstrap, "impala-jdbc") is None
    assert jdbc_drivers.rows(session) == []
    assert _seed(session, tmp_path).installed == ("impala-jdbc",)


def test_two_initializers_in_separate_transactions_install_and_audit_only_once(tmp_path):
    from db.models import JdbcDriverBootstrap

    _bundle(tmp_path)
    engine = create_engine(get_settings().database_url)
    schema = "jdbc_bootstrap_test_" + uuid.uuid4().hex
    scoped_engine = engine.execution_options(schema_translate_map={None: schema})
    rendezvous = Barrier(2)
    try:
        with engine.begin() as connection:
            connection.execute(text(f'CREATE SCHEMA "{schema}"'))
        with scoped_engine.begin() as connection:
            for table in (JdbcDriverBootstrap.__table__, JdbcDriver.__table__, AuditLog.__table__):
                table.create(connection)

        def seed_once():
            with Session(scoped_engine) as db, db.begin():
                rendezvous.wait(timeout=5)
                return _seed(db, tmp_path)

        with ThreadPoolExecutor(max_workers=2) as workers:
            results = list(workers.map(lambda _: seed_once(), range(2)))
        assert sum(len(result.installed) for result in results) == 1
        with Session(scoped_engine) as db:
            assert len(jdbc_drivers.rows(db)) == 1
            assert len(list(db.scalars(select(JdbcDriverBootstrap)))) == 1
            assert len(list(db.scalars(select(AuditLog)))) == 1
    finally:
        with engine.begin() as connection:
            connection.execute(text(f'DROP SCHEMA IF EXISTS "{schema}" CASCADE'))
        engine.dispose()
