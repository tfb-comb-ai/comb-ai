from __future__ import annotations

import hashlib
import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import datetime, timezone
from threading import Barrier, Event

import pytest
from sqlalchemy import create_engine, delete, text
from sqlalchemy.orm import Session

from contracts.errors import InvalidRequestError
from core.settings import get_settings
from db.models import AuditLog, JdbcDriver, JdbcDriverBootstrap
from modules.data_platform import jdbc_bundled, jdbc_drivers
from tests.test_jdbc_drivers import hive_jar, jar

NOW = datetime(2026, 10, 13, tzinfo=timezone.utc)


def _impala(version: str, driver_class: str = "com.cloudera.impala.jdbc.Driver") -> bytes:
    return jar(
        {
            driver_class.replace(".", "/") + ".class": b"\xca\xfe",
            "META-INF/MANIFEST.MF": f"Implementation-Version: {version}\n".encode(),
        }
    )


@pytest.fixture
def bundle(tmp_path, monkeypatch):
    content = _impala("2.6.42.1076")
    (tmp_path / "ImpalaJDBC42-2.6.42.1076.jar").write_bytes(content)
    monkeypatch.setattr(jdbc_bundled, "RESOURCE_DIR", tmp_path)
    monkeypatch.setattr(
        jdbc_bundled,
        "BUNDLED_SHA256",
        {"impala-jdbc": hashlib.sha256(content).hexdigest()},
        raising=False,
    )
    return tmp_path, content


@pytest.fixture
def session():
    engine = create_engine(get_settings().database_url)
    with engine.connect() as connection, connection.begin() as transaction:
        with Session(connection) as db:
            db.execute(delete(JdbcDriverBootstrap))
            db.execute(delete(JdbcDriver))
            yield db
        transaction.rollback()
    engine.dispose()


def test_default_metadata_uses_the_current_resource_directory(bundle):
    assert callable(getattr(jdbc_bundled, "defaults", None)), "缺少默认包元数据接口"
    directory, content = bundle
    default = jdbc_bundled.defaults()["impala-jdbc"]
    assert default.filename == "ImpalaJDBC42-2.6.42.1076.jar"
    assert (default.info.version, default.info.sha256, default.info.size) == (
        "2.6.42.1076",
        hashlib.sha256(content).hexdigest(),
        len(content),
    )
    assert jdbc_bundled.defaults(directory=directory)["impala-jdbc"] == default


@pytest.mark.integration
def test_default_custom_default_and_back_to_retained_custom(session, bundle):
    _, content = bundle
    default = jdbc_bundled.restore(session, "impala-jdbc", actor="admin", now=NOW)
    custom_content = _impala("2.6.37.1071", "com.cloudera.impala.jdbc41.Driver")
    custom = jdbc_drivers.upload(session, custom_content, "custom.jar", actor="admin", now=NOW)
    assert not default.active and custom.active
    assert (
        jdbc_drivers.driver_class(session, custom.sha256 or "")
        == "com.cloudera.impala.jdbc41.Driver"
    )
    assert jdbc_bundled.restore(session, "impala-jdbc", actor="admin", now=NOW).id == default.id
    assert (
        jdbc_drivers.driver_class(session, custom.sha256 or "")
        == "com.cloudera.impala.jdbc41.Driver"
    )
    assert jdbc_drivers.activate(session, custom.id, actor="admin", now=NOW).id == custom.id
    assert not default.active and custom.active
    assert len(jdbc_drivers.rows(session)) == 2
    assert jdbc_drivers.content(session, custom.sha256 or "") == custom_content
    assert default.content == content


@pytest.mark.integration
def test_same_sha_reupload_and_restore_are_idempotent(session, bundle):
    _, content = bundle
    uploaded = jdbc_drivers.upload(session, content, "user-default.jar", actor="admin", now=NOW)
    assert jdbc_bundled.restore(session, "impala-jdbc", actor="admin", now=NOW).id == uploaded.id
    assert uploaded.created_by == "admin" and uploaded.filename == "user-default.jar"
    assert jdbc_drivers.activate(session, uploaded.id, actor="admin", now=NOW).id == uploaded.id
    assert len(jdbc_drivers.rows(session)) == 1


@pytest.mark.integration
@pytest.mark.parametrize(
    "status,content", [("failed", b"x"), ("downloading", b"x"), ("ready", None)]
)
def test_activate_rejects_unavailable_versions_without_changing_current(
    session, bundle, status, content
):
    current = jdbc_bundled.restore(session, "impala-jdbc", actor="admin", now=NOW)
    candidate = JdbcDriver(
        driver="impala-jdbc", source="upload", status=status, content=content, created_at=NOW
    )
    session.add(candidate)
    session.flush()
    with pytest.raises(InvalidRequestError):
        jdbc_drivers.activate(session, candidate.id, actor="admin", now=NOW)
    assert current.active and not candidate.active


@pytest.mark.integration
@pytest.mark.parametrize("failure", ["bad", "duplicate", "symlink", "checksum"])
def test_bad_default_resource_never_changes_the_current_version(session, bundle, failure):
    directory, _ = bundle
    custom = jdbc_drivers.upload(session, _impala("2.7.0"), "custom.jar", actor="admin", now=NOW)
    path = directory / "ImpalaJDBC42-2.6.42.1076.jar"

    jdbc_bundled.defaults()
    if failure == "bad":
        path.write_bytes(b"broken archive")
    elif failure == "duplicate":
        (directory / "second.jar").write_bytes(path.read_bytes())
    elif failure == "symlink":
        content = path.read_bytes()
        path.unlink()
        (directory / "outside").write_bytes(content)
        path.symlink_to(directory / "outside")
    else:
        path.write_bytes(_impala("2.7.0"))
    with pytest.raises(InvalidRequestError):
        jdbc_bundled.restore(session, "impala-jdbc", actor="admin", now=NOW)
    assert [row.id for row in jdbc_drivers.active(session)] == [custom.id]


@pytest.mark.integration
def test_missing_default_fails_without_changing_current(session, bundle):
    custom = jdbc_drivers.upload(session, _impala("2.7.0"), "custom.jar", actor="admin", now=NOW)
    with pytest.raises(InvalidRequestError):
        jdbc_bundled.restore(session, "hive-jdbc", actor="admin", now=NOW)
    assert custom.active


@pytest.mark.integration
@pytest.mark.parametrize("source", ["restore", "upload", "pending"])
def test_delete_before_first_bootstrap_keeps_the_administrators_uninstalled_choice(
    session, bundle, source
):
    if source == "restore":
        current = jdbc_bundled.restore(session, "impala-jdbc", actor="admin", now=NOW)
    elif source == "upload":
        current = jdbc_drivers.upload(
            session, _impala("2.7.0"), "custom.jar", actor="admin", now=NOW
        )
    else:
        current = JdbcDriver(
            driver="impala-jdbc", source="download", status="downloading", created_at=NOW
        )
        session.add(current)
        session.flush()
    assert session.get(JdbcDriverBootstrap, "impala-jdbc") is None
    jdbc_drivers.delete(session, current.id)
    marker = session.get(JdbcDriverBootstrap, "impala-jdbc")
    assert marker is not None and marker.sha256 == (current.sha256 or "")
    assert jdbc_bundled.initialize(session, now=NOW).installed == ()
    assert jdbc_drivers.active(session) == []


@pytest.fixture
def isolated_engine():
    engine = create_engine(get_settings().database_url)
    schema = "jdbc_switch_test_" + uuid.uuid4().hex
    scoped = engine.execution_options(schema_translate_map={None: schema})
    try:
        with engine.begin() as connection:
            connection.execute(text(f'CREATE SCHEMA "{schema}"'))
        with scoped.begin() as connection:
            for table in (JdbcDriverBootstrap.__table__, JdbcDriver.__table__, AuditLog.__table__):
                table.create(connection)
        yield scoped
    finally:
        with engine.begin() as connection:
            connection.execute(text(f'DROP SCHEMA IF EXISTS "{schema}" CASCADE'))
        engine.dispose()


@pytest.mark.integration
def test_concurrent_restore_and_upload_preserve_both_versions_and_one_active(
    isolated_engine, bundle
):
    rendezvous = Barrier(2)

    def change(default: bool):
        with Session(isolated_engine) as db, db.begin():
            rendezvous.wait(timeout=5)
            if default:
                return jdbc_bundled.restore(db, "impala-jdbc", actor="admin", now=NOW).id
            return jdbc_drivers.upload(
                db, _impala("2.7.0"), "custom.jar", actor="admin", now=NOW
            ).id

    with ThreadPoolExecutor(max_workers=2) as workers:
        identities = list(workers.map(change, (True, False)))
    with Session(isolated_engine) as db:
        assert len(set(identities)) == 2
        assert len(jdbc_drivers.rows(db)) == 2
        assert len(jdbc_drivers.active(db)) == 1
        assert all(row.content for row in jdbc_drivers.rows(db))


@pytest.mark.integration
def test_delete_committed_while_initializer_is_starting_is_not_revived(isolated_engine, bundle):
    with Session(isolated_engine) as db, db.begin():
        identity = jdbc_bundled.restore(db, "impala-jdbc", actor="admin", now=NOW).id
    deleted = Event()

    def remove():
        with Session(isolated_engine) as db, db.begin():
            jdbc_drivers.delete(db, identity)
        deleted.set()

    def initialize():
        assert deleted.wait(timeout=5)
        with Session(isolated_engine) as db, db.begin():
            return jdbc_bundled.initialize(db, now=NOW)

    with ThreadPoolExecutor(max_workers=2) as workers:
        removal = workers.submit(remove)
        initial = workers.submit(initialize)
        removal.result(timeout=5)
        assert initial.result(timeout=5).installed == ()
    with Session(isolated_engine) as db:
        assert jdbc_drivers.active(db) == []


@pytest.mark.integration
def test_download_network_does_not_hold_driver_lock_and_later_upload_wins(
    isolated_engine, monkeypatch
):
    downloaded, uploaded = hive_jar("2.3.9"), hive_jar("3.1.3")
    entry = replace(
        jdbc_drivers.CATALOG["hive-jdbc"], download_sha256=hashlib.sha256(downloaded).hexdigest()
    )
    monkeypatch.setitem(jdbc_drivers.CATALOG, "hive-jdbc", entry)
    with Session(isolated_engine) as db, db.begin():
        jdbc_drivers.request_download(db, "hive-jdbc", actor="admin", now=NOW)
    fetching, release = Event(), Event()

    def fetch(_db, _url):
        fetching.set()
        assert release.wait(timeout=10)
        return downloaded

    monkeypatch.setattr(jdbc_drivers, "_fetch", fetch)

    def drain():
        with Session(isolated_engine) as db, db.begin():
            jdbc_drivers.run_downloads(db, now=NOW)

    def upload():
        with Session(isolated_engine) as db, db.begin():
            return jdbc_drivers.upload(db, uploaded, "user.jar", actor="admin", now=NOW).id

    workers = ThreadPoolExecutor(max_workers=2)
    try:
        download = workers.submit(drain)
        assert fetching.wait(timeout=5)
        upload_id = workers.submit(upload).result(timeout=3)
        release.set()
        download.result(timeout=5)
        with Session(isolated_engine) as db:
            assert [row.id for row in jdbc_drivers.active(db)] == [upload_id]
            assert jdbc_drivers.content(db, hashlib.sha256(uploaded).hexdigest()) == uploaded
    finally:
        release.set()
        workers.shutdown(wait=True)
