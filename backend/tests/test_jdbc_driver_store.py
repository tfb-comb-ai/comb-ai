from __future__ import annotations

import hashlib
from datetime import datetime, timezone
from urllib.parse import urlsplit

import httpx
import pytest
from sqlalchemy import create_engine, delete, select
from sqlalchemy.orm import Session

from contracts.errors import InvalidRequestError, NotFoundError, OutboundHostDeniedError
from core.settings import get_settings
from db.models import JdbcDriver
from modules.data_platform import jdbc_drivers
from tests.test_jdbc_drivers import hive_jar, jar

pytestmark = pytest.mark.integration

NOW = datetime(2026, 10, 12, 12, 0, tzinfo=timezone.utc)
IMPALA = jar({"com/cloudera/impala/jdbc/Driver.class": b"\xca\xfe"})


@pytest.fixture
def session():
    engine = create_engine(get_settings().database_url)
    with engine.connect() as connection, connection.begin() as transaction:
        with Session(connection) as db:
            db.execute(delete(JdbcDriver))
            yield db
        transaction.rollback()
    engine.dispose()


class Maven:
    def __init__(self, body: bytes) -> None:
        self.body = body
        self.allowed = {"repo.maven.apache.org", "repo1.maven.org"}
        self.requests = 0

    def check(self, url: str, policy: object) -> None:
        host = urlsplit(url).hostname
        if host not in self.allowed:
            raise OutboundHostDeniedError(f"主机 {host} 未命中站点规则")

    def handle(self, request: httpx.Request) -> httpx.Response:
        self.requests += 1
        return httpx.Response(200, content=self.body)


@pytest.fixture
def maven(monkeypatch):
    body = hive_jar("2.3.9")
    stub = Maven(body)
    monkeypatch.setattr(jdbc_drivers, "check_outbound_url", stub.check)
    monkeypatch.setattr(
        jdbc_drivers, "_client", lambda: httpx.Client(transport=httpx.MockTransport(stub.handle))
    )
    entry = jdbc_drivers.CATALOG["hive-jdbc"]
    pinned = type(entry)(**{**entry.__dict__, "download_sha256": hashlib.sha256(body).hexdigest()})
    monkeypatch.setitem(jdbc_drivers.CATALOG, "hive-jdbc", pinned)
    return stub


def _rows(session: Session) -> list[JdbcDriver]:
    return list(session.scalars(select(JdbcDriver).order_by(JdbcDriver.created_at)))


def test_upload_activates_and_replacing_removes_the_previous(session: Session) -> None:
    first = jdbc_drivers.upload(session, hive_jar("2.3.9"), "a.jar", actor="u1", now=NOW)
    assert (first.status, first.active, first.source, first.version) == (
        "ready",
        True,
        "upload",
        "2.3.9",
    )
    second = jdbc_drivers.upload(session, hive_jar("3.1.3"), "b.jar", actor="u1", now=NOW)
    assert [row.id for row in _rows(session)] == [second.id]
    assert second.active and second.created_by == "u1"
    assert [row.sha256 for row in jdbc_drivers.active(session)] == [second.sha256]


def test_drivers_are_replaced_independently(session: Session) -> None:
    hive = jdbc_drivers.upload(session, hive_jar(), "h.jar", actor="u", now=NOW)
    impala = jdbc_drivers.upload(session, IMPALA, "ImpalaJDBC42.jar", actor="u", now=NOW)
    assert {row.driver for row in jdbc_drivers.active(session)} == {"hive-jdbc", "impala-jdbc"}
    assert jdbc_drivers.driver_class(session, impala.sha256 or "") == (
        "com.cloudera.impala.jdbc.Driver"
    )
    assert jdbc_drivers.content(session, hive.sha256 or "") == hive_jar()


def test_uploading_the_same_jar_twice_keeps_one_row(session: Session) -> None:
    first = jdbc_drivers.upload(session, hive_jar(), "a.jar", actor="u", now=NOW)
    again = jdbc_drivers.upload(session, hive_jar(), "a.jar", actor="u", now=NOW)
    assert again.id == first.id and len(_rows(session)) == 1


@pytest.mark.parametrize(
    ("stored_version", "expected_version"),
    [("", "2.6.42.1076"), ("2.6.42.1076-pinned", "2.6.42.1076-pinned")],
)
def test_duplicate_upload_fills_only_missing_driver_version(
    session: Session, stored_version: str, expected_version: str
) -> None:
    content = jar(
        {
            "com/cloudera/impala/jdbc/Driver.class": b"\xca\xfe",
            "META-INF/maven/Impala/ImpalaJDBC42/pom.properties": "version=2.6.42.1076\n",
        }
    )
    first = jdbc_drivers.upload(session, content, "original.jar", actor="u1", now=NOW)
    first_id = first.id

    first.version = stored_version
    session.flush()

    again = jdbc_drivers.upload(session, content, "ImpalaJDBC42.jar", actor="u2", now=NOW)
    session.refresh(again)
    assert again.id == first_id and len(_rows(session)) == 1
    assert again.version == expected_version
    assert (again.filename, again.source, again.created_by) == ("original.jar", "upload", "u1")
    assert jdbc_drivers.content(session, again.sha256 or "") == content


def test_request_download_is_idempotent(session: Session) -> None:
    one = jdbc_drivers.request_download(session, "hive-jdbc", actor="u", now=NOW)
    two = jdbc_drivers.request_download(session, "hive-jdbc", actor="u", now=NOW)
    assert one.id == two.id and one.status == "downloading" and one.sha256 is None


def test_upload_only_driver_cannot_be_downloaded(session: Session) -> None:
    with pytest.raises(InvalidRequestError, match="上传"):
        jdbc_drivers.request_download(session, "impala-jdbc", actor="u", now=NOW)
    with pytest.raises(InvalidRequestError):
        jdbc_drivers.request_download(session, "doris", actor="u", now=NOW)


def test_download_verifies_checksum_and_activates(session: Session, maven: Maven) -> None:
    row = jdbc_drivers.request_download(session, "hive-jdbc", actor="u", now=NOW)
    jdbc_drivers.run_downloads(session, now=NOW)
    session.refresh(row)
    assert (row.status, row.active, row.source, row.error) == ("ready", True, "download", "")
    assert row.filename == "hive-jdbc-2.3.9-standalone.jar"
    assert jdbc_drivers.content(session, row.sha256 or "") == maven.body

    assert jdbc_drivers.request_download(session, "hive-jdbc", actor="u", now=NOW).id == row.id
    jdbc_drivers.run_downloads(session, now=NOW)
    assert maven.requests == 1


def test_authorized_fallback_is_saved_and_activated(session: Session, maven: Maven) -> None:
    maven.allowed.remove("repo.maven.apache.org")
    row = jdbc_drivers.request_download(session, "hive-jdbc", actor="u", now=NOW)
    jdbc_drivers.run_downloads(session, now=NOW)
    session.refresh(row)
    assert (row.status, row.active, row.source, row.error) == ("ready", True, "download", "")
    assert jdbc_drivers.content(session, row.sha256 or "") == maven.body
    assert maven.requests == 1


def test_checksum_mismatch_fails_without_activating(session: Session, maven: Maven) -> None:
    maven.body = hive_jar("9.9.9")
    row = jdbc_drivers.request_download(session, "hive-jdbc", actor="u", now=NOW)
    jdbc_drivers.run_downloads(session, now=NOW)
    session.refresh(row)
    assert row.status == "failed" and not row.active and "校验和" in row.error
    assert jdbc_drivers.active(session) == []


def test_bad_download_preserves_the_previously_active_driver(
    session: Session, maven: Maven
) -> None:
    previous = jdbc_drivers.upload(session, hive_jar("3.1.3"), "previous.jar", actor="u", now=NOW)
    maven.body = hive_jar("9.9.9")
    row = jdbc_drivers.request_download(session, "hive-jdbc", actor="u", now=NOW)
    jdbc_drivers.run_downloads(session, now=NOW)
    session.refresh(row)
    assert row.status == "failed" and not row.active and "校验和" in row.error
    assert [active.id for active in jdbc_drivers.active(session)] == [previous.id]
    assert jdbc_drivers.content(session, previous.sha256 or "") == hive_jar("3.1.3")
    assert maven.requests == 1


def test_private_dns_diagnostic_is_saved_without_an_allowlist_shortcut(
    session: Session, maven: Maven, monkeypatch: pytest.MonkeyPatch
) -> None:
    def deny(url: str, policy: object) -> None:
        raise OutboundHostDeniedError(
            "解析到未授权的私网或回环地址",
            params={
                "reason": "private_address",
                "host": urlsplit(url).hostname,
                "address": "198.18.0.42",
            },
        )

    monkeypatch.setattr(jdbc_drivers, "check_outbound_url", deny)
    row = jdbc_drivers.request_download(session, "hive-jdbc", actor="u", now=NOW)
    jdbc_drivers.run_downloads(session, now=NOW)
    session.refresh(row)
    assert row.status == "failed" and not row.active and maven.requests == 0
    assert "198.18.0.42" in row.error and "DNS" in row.error and "代理" in row.error
    assert "*" in row.error and "公网" in row.error and "放行" not in row.error


def test_outbound_denial_is_recorded(session: Session, maven: Maven) -> None:
    maven.allowed.clear()
    row = jdbc_drivers.request_download(session, "hive-jdbc", actor="u", now=NOW)
    jdbc_drivers.run_downloads(session, now=NOW)
    session.refresh(row)
    assert row.status == "failed" and "出站访问" in row.error and "repo1.maven.org" in row.error

    retry = jdbc_drivers.request_download(session, "hive-jdbc", actor="u", now=NOW)
    assert retry.id != row.id and [r.id for r in _rows(session)] == [retry.id]


def test_upload_during_download_wins(session: Session, maven: Maven) -> None:
    jdbc_drivers.request_download(session, "hive-jdbc", actor="u", now=NOW)
    uploaded = jdbc_drivers.upload(session, hive_jar("3.1.3"), "b.jar", actor="u", now=NOW)
    jdbc_drivers.run_downloads(session, now=NOW)
    assert [row.id for row in _rows(session)] == [uploaded.id]
    assert maven.requests == 0


def test_content_only_serves_active_jars(session: Session) -> None:
    row = jdbc_drivers.upload(session, hive_jar(), "a.jar", actor="u", now=NOW)
    sha = row.sha256 or ""
    jdbc_drivers.delete(session, row.id)
    assert jdbc_drivers.content(session, sha) is None
    assert jdbc_drivers.driver_class(session, sha) is None
    with pytest.raises(NotFoundError):
        jdbc_drivers.delete(session, row.id)


def test_unexpected_download_error_fails_instead_of_retrying_forever(
    session: Session, maven: Maven, monkeypatch: pytest.MonkeyPatch
) -> None:

    def boom(*args: object, **kwargs: object) -> bytes:
        raise RuntimeError("Error -3 while decompressing data")

    monkeypatch.setattr(jdbc_drivers, "_fetch", boom)
    row = jdbc_drivers.request_download(session, "hive-jdbc", actor="u", now=NOW)
    jdbc_drivers.run_downloads(session, now=NOW)
    session.refresh(row)
    assert row.status == "failed" and "RuntimeError" in row.error
