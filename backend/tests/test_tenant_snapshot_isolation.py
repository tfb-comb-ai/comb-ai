from __future__ import annotations

import uuid
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, delete, text
from sqlalchemy.engine import make_url
from sqlalchemy.exc import ProgrammingError
from sqlalchemy.orm import Session

from apps.api.main import create_app
from core.settings import get_settings
from db.models import TenantSnapshotReader
from modules.data_platform import analytical_snapshot, snapshot_readers
from tests.test_analytical_snapshot import write_table

pytestmark = pytest.mark.integration
SECRET = "tenant-snapshot-secret-at-least-32-bytes-long"


@pytest.fixture
def tenants(tmp_path):
    engine = create_engine(get_settings().database_url)
    names = [f"t_snap_{uuid.uuid4().hex[:8]}" for _ in range(2)]
    sources = {tenant: f"src_{uuid.uuid4().hex[:10]}" for tenant in names}
    with Session(engine) as session:
        roles = {tenant: snapshot_readers.provision(engine, session, tenant) for tenant in names}
        session.commit()
        for tenant, source in sources.items():
            directory = tmp_path / source
            write_table(directory)
            reader = snapshot_readers.reader_role(session, tenant, "unused")
            assert reader == roles[tenant]
            analytical_snapshot.publish(engine, source, "v1", Path(directory), reader_role=reader)
    yield engine, names, sources, roles
    with engine.begin() as connection:
        for source in sources.values():
            schema = analytical_snapshot.namespace(source)
            connection.execute(text(f'DROP SCHEMA IF EXISTS "{schema}" CASCADE'))
        for role in roles.values():
            connection.execute(text(f'DROP OWNED BY "{role}"'))
            connection.execute(text(f'DROP ROLE IF EXISTS "{role}"'))
        connection.execute(
            delete(TenantSnapshotReader).where(TenantSnapshotReader.tenant_id.in_(names))
        )
    engine.dispose()


def _as(engine, data_source: str):
    with Session(engine) as session:
        role, password = snapshot_readers.credentials(session, data_source)
    url = make_url(get_settings().database_url).set(username=role, password=password)
    return create_engine(url)


def test_a_tenant_role_cannot_read_another_tenants_snapshots(tenants) -> None:
    engine, (a, b), sources, _roles = tenants
    reader = _as(engine, snapshot_readers.data_source(b))
    try:
        with reader.connect() as connection:
            for tenant, allowed in ((b, True), (a, False)):
                tables = analytical_snapshot.published_tables(engine, sources[tenant], "v1")
                location = tables["fact"]
                sql = text(f'SELECT count(*) FROM "{location["schema"]}"."{location["table"]}"')
                if allowed:
                    assert connection.execute(sql).scalar() == 1
                else:
                    with pytest.raises(ProgrammingError, match="permission denied"):
                        connection.execute(sql)
                    connection.rollback()

            with pytest.raises(Exception, match="read-only|permission denied"):
                connection.execute(text("CREATE TABLE public.x (i int)"))
    finally:
        reader.dispose()


def test_unprovisioned_tenants_do_not_publish(tenants) -> None:
    engine, _names, _sources, _roles = tenants
    with Session(engine) as session:
        assert snapshot_readers.reader_role(session, "default", "cube_reader") == "cube_reader"
        assert snapshot_readers.reader_role(session, f"t_none_{uuid.uuid4().hex[:6]}", "x") is None


def test_cube_gets_the_tenant_account_through_the_datasource_callback(tenants, monkeypatch) -> None:
    engine, (_a, b), _sources, roles = tenants
    monkeypatch.setenv("CUBEJS_API_SECRET", SECRET)
    get_settings.cache_clear()
    try:
        with TestClient(create_app()) as client:
            url = f"/api/v1/internal/cube/datasource/{snapshot_readers.data_source(b)}"
            assert client.get(url).status_code == 401
            ok = client.get(url, headers={"X-Cube-Model-Secret": SECRET})
            assert ok.status_code == 200, ok.text
            driver = ok.json()["driver"]
            assert (
                driver["type"] == "postgres" and driver["user"] == roles[b] and driver["password"]
            )
            missing = client.get(
                "/api/v1/internal/cube/datasource/tenant_" + "0" * 16,
                headers={"X-Cube-Model-Secret": SECRET},
            )
            assert missing.status_code == 404
    finally:
        get_settings.cache_clear()
