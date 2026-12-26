from __future__ import annotations

from collections.abc import Iterator
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session

from apps.api.routers import drivers as drivers_router
from contracts.license import LicenseStatus
from core import edition
from db.models import AuditLog, CubeInstance, CubeNode, JdbcDriver, JdbcDriverBootstrap
from modules.cube_gateway import drivers
from modules.data_platform import jdbc_bundled, jdbc_drivers
from tests.editions import BUNDLED_JDBC
from tests.test_cube_cluster_api import ADMIN, VIEWER, client_for
from tests.test_cube_cluster_api import engine as engine  # noqa: F401
from tests.test_jdbc_drivers import hive_jar, jar

pytestmark = pytest.mark.integration
needs_bundled_jdbc = pytest.mark.skipif(not BUNDLED_JDBC, reason="社区版不带 Impala 的官方驱动包")
NOW = datetime.now(timezone.utc)
API = "/api/v1/admin/drivers"
DEFAULT_SHA = "ca492b4ad303ea6f94a08214717e20b0b874bb3612c96d8274f8f4a145cbbe2b"


def _impala(version: str = "2.6.37.1071") -> bytes:
    return jar(
        {
            "com/cloudera/impala/jdbc41/Driver.class": b"\xca\xfe",
            "META-INF/MANIFEST.MF": f"Implementation-Version: {version}\n",
        }
    )


def _impala_entry(admin):
    response = admin.get(API)
    assert response.status_code == 200, response.text
    return next(entry for entry in response.json()["jdbc"] if entry["id"] == "impala-jdbc")


@pytest.fixture
def clean(engine: Engine) -> Iterator[Engine]:  # noqa: F811
    def wipe() -> None:
        with Session(engine) as s:
            s.execute(delete(JdbcDriver))
            s.execute(delete(JdbcDriverBootstrap))
            s.execute(delete(AuditLog).where(AuditLog.action.like("driver.%")))
            s.commit()

    wipe()
    yield engine
    wipe()


@needs_bundled_jdbc
def test_default_impala_is_available_without_installed_rows_and_get_is_read_only(clean):
    admin = client_for(clean, ADMIN)
    entry = _impala_entry(admin)
    assert entry.get("default_driver") is not None
    assert entry["default_driver"]["sha256"] == DEFAULT_SHA
    assert entry["default_driver"]["version"] == "2.6.42.1076"
    assert entry["current"] is None
    assert entry["available_versions"] == []
    assert entry["default_error"] == "" and entry["builtin"] is False
    with Session(clean) as session:
        assert list(session.scalars(select(JdbcDriver))) == []


@needs_bundled_jdbc
def test_default_custom_default_and_back_to_custom_keep_one_active_and_audit(clean):
    admin = client_for(clean, ADMIN)
    restored = admin.post(f"{API}/jdbc/impala-jdbc/default")
    assert restored.status_code == 200, restored.text
    default = restored.json()
    assert default["sha256"] == DEFAULT_SHA and default["active"]
    assert default["driver_class"] == "com.cloudera.impala.jdbc.Driver"
    custom_response = admin.post(
        f"{API}/jdbc", files={"file": ("custom.jar", _impala(), "application/java-archive")}
    )
    assert custom_response.status_code == 201, custom_response.text
    custom = custom_response.json()
    entry = _impala_entry(admin)
    assert entry["current"]["id"] == custom["id"]
    assert len(entry["available_versions"]) == 2
    assert entry["default_driver"]["sha256"] == DEFAULT_SHA
    assert admin.post(f"{API}/jdbc/impala-jdbc/default").json()["id"] == default["id"]
    reactivated = admin.post(f"{API}/jdbc/{custom['id']}/activate")
    assert reactivated.status_code == 200, reactivated.text
    assert reactivated.json()["id"] == custom["id"] and reactivated.json()["active"]
    entry = _impala_entry(admin)
    assert sum(version["active"] for version in entry["available_versions"]) == 1
    assert entry["current"]["id"] == custom["id"]
    exported = admin.get(f"{API}/jdbc/{custom['id']}/file")
    assert exported.status_code == 200 and exported.content == _impala()
    with Session(clean) as session:
        audits = list(session.scalars(select(AuditLog).where(AuditLog.action == "driver.default")))
        assert len(audits) == 2
        assert all(row.detail["sha256"] == DEFAULT_SHA for row in audits)
        assert (
            session.scalar(select(AuditLog).where(AuditLog.action == "driver.activate")) is not None
        )


@pytest.mark.parametrize("operation", ["impala-jdbc/default", "not-found/activate"])
def test_only_admin_can_change_default_or_activate_versions(clean, operation):
    viewer = client_for(clean, VIEWER)
    assert viewer.post(f"{API}/jdbc/{operation}").status_code == 403


def test_bad_default_resource_keeps_current_upload_and_reports_error(clean, tmp_path, monkeypatch):
    admin = client_for(clean, ADMIN)
    uploaded = admin.post(f"{API}/jdbc", files={"file": ("custom.jar", _impala(), "x")}).json()
    (tmp_path / "ImpalaJDBC42-2.6.42.1076.jar").write_bytes(b"invalid jar")
    monkeypatch.setattr(jdbc_bundled, "RESOURCE_DIR", tmp_path)
    response = admin.post(f"{API}/jdbc/impala-jdbc/default")
    assert response.status_code == 400, response.text
    entry = _impala_entry(admin)
    assert entry["current"]["id"] == uploaded["id"]
    assert entry["default_driver"] is None and entry["default_error"]


def test_missing_default_resource_shows_its_reason_and_preserves_the_upload(
    clean, tmp_path, monkeypatch
):
    admin = client_for(clean, ADMIN)
    uploaded = admin.post(f"{API}/jdbc", files={"file": ("custom.jar", _impala(), "x")}).json()
    monkeypatch.setattr(jdbc_bundled, "RESOURCE_DIR", tmp_path)
    with monkeypatch.context() as m:
        m.setattr(edition, "_provider", None)
        entry = _impala_entry(admin)
        assert entry["default_driver"] is None and entry["default_error"] == ""
    enterprise = LicenseStatus(edition="enterprise", state="missing")
    monkeypatch.setattr(edition, "_provider", lambda _session: enterprise)
    entry = _impala_entry(admin)
    assert entry["default_driver"] is None and "缺失" in entry["default_error"]
    assert entry["current"]["id"] == uploaded["id"]
    overview = admin.get(API).json()
    hive = next(row for row in overview["jdbc"] if row["id"] == "hive-jdbc")
    assert hive["default_error"] == ""
    assert admin.post(f"{API}/jdbc/impala-jdbc/default").status_code == 400
    assert _impala_entry(admin)["current"]["id"] == uploaded["id"]


@needs_bundled_jdbc
def test_activate_rejects_missing_or_downloading_rows_without_changing_current(clean):
    admin = client_for(clean, ADMIN)
    current = admin.post(f"{API}/jdbc/impala-jdbc/default").json()
    pending = admin.post(f"{API}/jdbc/hive-jdbc/download").json()
    response = admin.post(f"{API}/jdbc/{pending['id']}/activate")
    assert response.status_code == 400, response.text
    assert admin.post(f"{API}/jdbc/not-found/activate").status_code == 404
    assert admin.post(f"{API}/jdbc/doris/default").status_code == 400
    assert _impala_entry(admin)["current"]["id"] == current["id"]
    with Session(clean) as session:
        assert session.scalar(select(AuditLog).where(AuditLog.action == "driver.activate")) is None


@needs_bundled_jdbc
def test_uploading_the_default_jar_under_a_custom_name_is_identified_by_sha(clean):
    admin = client_for(clean, ADMIN)
    default = admin.post(f"{API}/jdbc/impala-jdbc/default").json()
    content = admin.get(f"{API}/jdbc/{default['id']}/file").content
    assert admin.delete(f"{API}/jdbc/{default['id']}").status_code == 200
    uploaded = admin.post(
        f"{API}/jdbc", files={"file": ("custom-99.0.jar", content, "application/java-archive")}
    )
    assert uploaded.status_code == 201, uploaded.text
    entry = _impala_entry(admin)
    assert entry["current"]["filename"] == "custom-99.0.jar"
    assert entry["current"]["created_by"] != "system:bundled"
    assert entry["current"]["sha256"] == entry["default_driver"]["sha256"] == DEFAULT_SHA


@needs_bundled_jdbc
def test_default_selection_waits_for_manifest_and_instance_load_before_active(clean, monkeypatch):

    monkeypatch.setattr(drivers_router, "_now", lambda: NOW)
    admin = client_for(clean, ADMIN)
    assert admin.post(f"{API}/jdbc/impala-jdbc/default").status_code == 200
    name = f"impala-jdbc__{DEFAULT_SHA}.jar"
    with Session(clean) as session:
        _node(session, "n-default", jars=[name], error=drivers.JDBC_SYNC_IN_PROGRESS)
        _instance(session, "n-default", [])
        session.commit()
    entry = _impala_entry(admin)
    instance = next(row for row in entry["instances"] if row["node"] == "n-default")
    assert instance["state"] == "syncing" and not entry["needs_restart"]
    with Session(clean) as session:
        session.get(CubeNode, "n-default").jars_error = ""
        session.commit()
    entry = _impala_entry(admin)
    instance = next(row for row in entry["instances"] if row["node"] == "n-default")
    assert instance["state"] == "pending_restart" and entry["needs_restart"]
    with Session(clean) as session:
        session.get(CubeInstance, "n-default:cube").jars = [name]
        session.commit()
    instance = next(row for row in _impala_entry(admin)["instances"] if row["node"] == "n-default")
    assert instance["state"] == "active"


@needs_bundled_jdbc
def test_default_choice_and_audit_are_committed_before_success_headers(clean):

    app = client_for(clean, ADMIN).app
    committed_at_response = []

    async def observe_response(scope, receive, send):
        async def observed_send(message):
            if message["type"] == "http.response.start":
                with Session(clean) as session:
                    selected = session.scalar(
                        select(JdbcDriver.sha256).where(
                            JdbcDriver.driver == "impala-jdbc", JdbcDriver.active
                        )
                    )
                    audit = session.scalar(
                        select(AuditLog.id).where(AuditLog.action == "driver.default")
                    )
                    committed_at_response.append((selected, audit is not None))
            await send(message)

        await app(scope, receive, observed_send)

    client = TestClient(observe_response, raise_server_exceptions=False)
    response = client.post(f"{API}/jdbc/impala-jdbc/default")
    assert response.status_code == 200, response.text
    assert committed_at_response == [(DEFAULT_SHA, True)]


@pytest.mark.parametrize("operation", ["upload", "download", "activate", "delete"])
def test_driver_mutation_and_audit_are_visible_when_success_headers_are_sent(clean, operation):
    row_id = ""
    if operation in ("activate", "delete"):
        with Session(clean) as session:
            row = jdbc_drivers.upload(session, _impala(), "custom.jar", actor="admin", now=NOW)
            row_id = row.id
            if operation == "activate":
                jdbc_drivers.upload(
                    session, _impala("2.6.38.1072"), "newer.jar", actor="admin", now=NOW
                )
            session.commit()
    app = client_for(clean, ADMIN).app
    observed = []

    async def observe_response(scope, receive, send):
        async def observed_send(message):
            if message["type"] == "http.response.start":
                with Session(clean) as session:
                    audit = session.scalar(
                        select(AuditLog.id).where(AuditLog.action == f"driver.{operation}")
                    )
                    if operation == "download":
                        state = (
                            session.scalar(
                                select(JdbcDriver.status).where(JdbcDriver.driver == "hive-jdbc")
                            )
                            == "downloading"
                        )
                    elif operation == "delete":
                        state = session.get(JdbcDriver, row_id) is None
                    elif operation == "activate":
                        state = (
                            session.scalar(select(JdbcDriver.id).where(JdbcDriver.active)) == row_id
                        )
                    else:
                        state = (
                            session.scalar(select(JdbcDriver.version).where(JdbcDriver.active))
                            == "2.6.37.1071"
                        )
                    observed.append(state and audit is not None)
            await send(message)

        await app(scope, receive, observed_send)

    client = TestClient(observe_response, raise_server_exceptions=False)
    if operation == "upload":
        response = client.post(f"{API}/jdbc", files={"file": ("custom.jar", _impala(), "x")})
    elif operation == "download":
        response = client.post(f"{API}/jdbc/hive-jdbc/download")
    elif operation == "activate":
        response = client.post(f"{API}/jdbc/{row_id}/activate")
    else:
        response = client.delete(f"{API}/jdbc/{row_id}")
    assert response.status_code in (200, 201, 202), response.text
    assert observed == [True]


@needs_bundled_jdbc
def test_failed_commit_does_not_report_a_successful_driver_selection(clean, monkeypatch):
    admin = client_for(clean, ADMIN)

    def fail_commit(_session):
        raise RuntimeError("simulated driver transaction commit failure")

    with monkeypatch.context() as patch:
        patch.setattr(Session, "commit", fail_commit)
        response = admin.post(f"{API}/jdbc/impala-jdbc/default")
    assert response.status_code == 500
    with Session(clean) as session:
        assert session.scalar(select(JdbcDriver.id).where(JdbcDriver.active)) is None
        assert (
            session.scalar(select(AuditLog.id).where(AuditLog.action == "driver.default")) is None
        )


def _node(
    s: Session, node_id: str, *, jars: list[str] | None, error: str = "", seen: datetime = NOW
) -> None:
    s.add(
        CubeNode(
            id=node_id,
            cluster_id="default",
            role="extension",
            last_seen_at=seen,
            jars=jars,
            jars_error=error,
        )
    )
    s.flush()


def _instance(s: Session, node_id: str, jars: list[str] | None, service: str = "cube") -> None:
    s.add(
        CubeInstance(
            id=f"{node_id}:{service}",
            node_id=node_id,
            service=service,
            url=f"http://{node_id}:4000",
            ready=True,
            ever_ready=True,
            reported_at=NOW,
            jars=jars,
        )
    )
    s.flush()


def test_overview_states_per_instance(clean: Engine) -> None:
    with Session(clean) as s:
        hive = jdbc_drivers.upload(s, hive_jar(), "hive.jar", actor="admin", now=NOW)
        name = jdbc_drivers.jar_name("hive-jdbc", hive.sha256 or "")
        _node(s, "n-active", jars=[name])
        _instance(s, "n-active", [name])
        _instance(s, "n-active", [name], service="cube-refresh-worker")
        _node(s, "n-pending", jars=[name])
        _instance(s, "n-pending", [])
        _node(s, "n-failed", jars=[], error="hive-jdbc: 下载内容的校验和不符")
        _instance(s, "n-failed", [])
        _node(s, "n-syncing", jars=[])
        _instance(s, "n-syncing", [])
        _node(s, "n-offline", jars=[name], seen=NOW - timedelta(minutes=10))
        _instance(s, "n-offline", [name])
        _node(s, "n-old", jars=None)
        _instance(s, "n-old", None)
        s.commit()
        overview = drivers.overview(s, now=NOW)

    entries = {entry.id: entry for entry in overview.jdbc}
    hive_entry = entries["hive-jdbc"]
    assert hive_entry.current is not None and hive_entry.current.path == f"/runtime/jars/{name}"
    states = {item.instance: item.state for item in hive_entry.instances}
    assert states["n-active:cube"] == "active"
    assert states["n-active:cube-refresh-worker"] == "active"
    assert states["n-pending:cube"] == "pending_restart"
    assert states["n-failed:cube"] == "sync_failed"
    assert states["n-syncing:cube"] == "syncing"
    assert states["n-offline:cube"] == "offline"
    assert states["n-old:cube"] == "unknown"
    assert "p-0:cubestore" not in states
    failed = next(item for item in hive_entry.instances if item.instance == "n-failed:cube")
    assert "校验和" in failed.message
    assert hive_entry.needs_restart is True

    impala = entries["impala-jdbc"]
    assert impala.current is None and not impala.downloadable and impala.help_url

    known = {item.state for item in impala.instances if item.node not in ("n-offline", "n-old")}
    assert known == {"missing"}
    assert entries["doris"].builtin and entries["doris"].instances == []
    assert {item.kind for item in overview.platform} >= {"mysql", "impala", "oracle"}
    assert overview.oracle.mode in ("thin", "thick")


def test_jvm_created_before_sync_shows_pending_restart(clean: Engine) -> None:

    with Session(clean) as s:
        hive = jdbc_drivers.upload(s, hive_jar(), "hive.jar", actor="admin", now=NOW)
        name = jdbc_drivers.jar_name("hive-jdbc", hive.sha256 or "")
        _node(s, "n-new", jars=[name])
        _instance(s, "n-new", [])
        s.commit()
        entry = next(e for e in drivers.overview(s, now=NOW).jdbc if e.id == "hive-jdbc")
    assert {i.instance: i.state for i in entry.instances}["n-new:cube"] == "pending_restart"


def test_deleted_driver_still_loaded_needs_restart(clean: Engine) -> None:
    sha = "e" * 64
    name = jdbc_drivers.jar_name("impala-jdbc", sha)
    with Session(clean) as s:
        _node(s, "n-x", jars=[])
        _instance(s, "n-x", [name])
        s.commit()
        entry = next(e for e in drivers.overview(s, now=NOW).jdbc if e.id == "impala-jdbc")
    assert {i.instance: i.state for i in entry.instances}["n-x:cube"] == "pending_restart"
    assert entry.needs_restart


def test_direct_status_for_connection_check(clean: Engine) -> None:
    with Session(clean) as s:
        assert drivers.direct_status(s, "doris", now=NOW)[0] == "ok"
        status, message = drivers.direct_status(s, "hive", now=NOW)
        assert status == "warning" and "Hive JDBC" in message
        hive = jdbc_drivers.upload(s, hive_jar(), "hive.jar", actor="admin", now=NOW)
        name = jdbc_drivers.jar_name("hive-jdbc", hive.sha256 or "")
        _node(s, "n-a", jars=[name])
        _instance(s, "n-a", [name])
        s.commit()
        assert drivers.direct_status(s, "impala", now=NOW)[0] == "ok"
        _node(s, "n-b", jars=[name])
        _instance(s, "n-b", [])
        s.commit()
        status, message = drivers.direct_status(s, "spark", now=NOW)
        assert status == "warning" and "n-b:cube" in message and "重启" in message


def test_admin_only(clean: Engine) -> None:
    viewer = client_for(clean, VIEWER)
    assert viewer.get(API).status_code == 403
    files = {"file": ("hive.jar", hive_jar(), "application/java-archive")}
    assert viewer.post(f"{API}/jdbc", files=files).status_code == 403
    assert viewer.post(f"{API}/jdbc/hive-jdbc/download").status_code == 403


def test_upload_download_file_and_delete(clean: Engine) -> None:
    admin = client_for(clean, ADMIN)
    bad = admin.post(f"{API}/jdbc", files={"file": ("x.jar", b"nope", "application/octet-stream")})
    assert bad.status_code == 400 and "jar" in bad.text
    pg = jar({"META-INF/services/java.sql.Driver": "org.postgresql.Driver\n"})
    assert admin.post(f"{API}/jdbc", files={"file": ("pg.jar", pg, "x")}).status_code == 400

    uploaded = admin.post(
        f"{API}/jdbc", files={"file": ("hive-jdbc-2.3.9-standalone.jar", hive_jar(), "x")}
    )
    assert uploaded.status_code == 201, uploaded.text
    body = uploaded.json()
    assert body["driver"] == "hive-jdbc" and body["active"] and body["source"] == "upload"

    file = admin.get(f"{API}/jdbc/{body['id']}/file")
    assert file.status_code == 200 and file.content == hive_jar()
    assert "hive-jdbc-2.3.9-standalone.jar" in file.headers["content-disposition"]

    requested = admin.post(f"{API}/jdbc/hive-jdbc/download")
    assert requested.status_code == 202 and requested.json()["status"] == "downloading"
    again = admin.post(f"{API}/jdbc/hive-jdbc/download")
    assert again.json()["id"] == requested.json()["id"]
    assert admin.post(f"{API}/jdbc/impala-jdbc/download").status_code == 400

    overview = admin.get(API).json()
    hive_entry = next(e for e in overview["jdbc"] if e["id"] == "hive-jdbc")
    assert hive_entry["current"]["id"] == body["id"]
    assert hive_entry["pending"]["status"] == "downloading"

    assert admin.delete(f"{API}/jdbc/{body['id']}").status_code == 200
    assert admin.delete(f"{API}/jdbc/{body['id']}").status_code == 404
    hive_entry = next(e for e in admin.get(API).json()["jdbc"] if e["id"] == "hive-jdbc")
    assert hive_entry["current"] is None

    with Session(clean) as s:
        actions = set(s.scalars(select(AuditLog.action).where(AuditLog.action.like("driver.%"))))
    assert actions == {"driver.upload", "driver.download", "driver.export", "driver.delete"}


def test_direct_status_does_not_claim_ok_when_no_instance_can_tell(clean: Engine) -> None:

    with Session(clean) as s:
        jdbc_drivers.upload(s, hive_jar(), "hive.jar", actor="admin", now=NOW)
        _node(s, "n-old", jars=None)
        _instance(s, "n-old", None)
        s.commit()
        status, message = drivers.direct_status(s, "hive", now=NOW)
    assert status == "warning" and "无法确认" in message


@pytest.mark.parametrize(("unknown_offline", "expected_status"), [(False, "warning"), (True, "ok")])
def test_direct_status_requires_reports_from_every_online_instance(
    clean: Engine, unknown_offline: bool, expected_status: str
) -> None:
    with Session(clean) as s:
        jdbc_drivers.upload(s, hive_jar(), "hive.jar", actor="admin", now=NOW)

        loaded = jdbc_drivers.jar_name("hive-jdbc", "a" * 64)
        _node(s, "n-reported", jars=[loaded])
        _instance(s, "n-reported", [loaded])
        seen = NOW - timedelta(minutes=10) if unknown_offline else NOW
        _node(s, "n-unconfirmed", jars=None, seen=seen)
        _instance(s, "n-unconfirmed", None)
        s.commit()
        status, message = drivers.direct_status(s, "impala", now=NOW)

    assert status == expected_status
    if expected_status == "warning":
        assert "n-unconfirmed:cube" in message and "无法确认" in message
