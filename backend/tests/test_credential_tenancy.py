from contextlib import contextmanager
from uuid import uuid4

import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from contracts.errors import AppError, ForbiddenError
from core.settings import get_settings
from db.models import FlowCredential
from modules.data_platform import credentials as store
from modules.governance.execution import bind_credential_use

pytestmark = pytest.mark.integration


def put(session, code, secret):

    existing = store.find_by_code(session, code, None)
    row, _ = store.save(
        session, code=code, credential_id=existing.id if existing else None, secret=secret
    )
    return row


@pytest.fixture
def tenants():
    engine = create_engine(get_settings().database_url)
    with engine.connect() as connection, connection.begin():

        @contextmanager
        def scoped(tenant):
            with Session(bind=connection, join_transaction_mode="create_savepoint") as session:
                session.info["tenant_id"] = tenant
                bind_credential_use(session)
                with session.begin():
                    yield session

        yield scoped, "cred_a_" + uuid4().hex[:12], "cred_b_" + uuid4().hex[:12]
        connection.rollback()
    engine.dispose()


def test_unknown_tenant_cannot_list_resolve_or_reveal_other_credentials(tenants):
    scoped, a, b = tenants
    with scoped(a) as session:
        credential_id = put(session, "tenant_key", "tenant-a-value").id
    with scoped(b) as session:
        assert store.list_all(session) == []
        assert store.resolve(session, ["tenant_key"]) == {}
        with pytest.raises(AppError):
            store.versions(session, credential_id)
        with pytest.raises(AppError):
            store.reveal(session, credential_id, 1)


def test_same_name_rotation_and_removal_are_tenant_local(tenants):
    scoped, a, b = tenants
    ids = {}
    for tenant, value in [(a, "a"), (b, "b")]:
        with scoped(tenant) as session:
            put(session, "shared_name", value + "-first")
            ids[tenant] = put(session, "shared_name", value + "-second").id
            assert store.reveal(session, ids[tenant], 1) == value + "-first"
    with scoped(a) as session:
        assert store.purge_expired_versions(session, keep_versions=1, keep_days=180) == 1
        store.remove(session, ids[a])
    with scoped(b) as session:
        assert store.reveal(session, ids[b], 1) == "b-first"
        assert store.resolve(session, ["shared_name"]) == {"shared_name": "b-second"}
        assert len(store.versions(session, ids[b])) == 2


def test_default_compatibility_does_not_grant_other_tenant_access(tenants):
    scoped, _, b = tenants
    name = "legacy_" + uuid4().hex[:12]
    with scoped("default") as session:
        put(session, name, "legacy-value")
    with scoped(b) as session:
        assert store.resolve(session, [name]) == {}
    with scoped("default") as session:
        assert store.resolve(session, [name]) == {name: "legacy-value"}


def test_cross_tenant_orm_mutation_is_rejected(tenants):
    scoped, a, b = tenants
    with scoped(a) as session:
        put(session, "owned_key", "private")
        row = session.scalar(select(FlowCredential).where(FlowCredential.code == "owned_key"))
        session.expunge(row)
    with pytest.raises(ForbiddenError), scoped(b) as session:
        row.description = "unauthorized"
        session.add(row)
        session.flush()


def test_scheduler_purges_each_tenant_without_removing_current(tenants):
    from types import SimpleNamespace

    from apps.scheduler.main import SchedulerApp

    scoped, a, b = tenants
    ids = {}
    for tenant in (a, b):
        with scoped(tenant) as session:
            put(session, "cleanup_key", "previous")
            ids[tenant] = put(session, "cleanup_key", "current").id
    scheduler = object.__new__(SchedulerApp)
    scheduler.settings = SimpleNamespace(credential_keep_versions=1, credential_keep_days=180)
    scheduler.session_factory = lambda: scoped("default")
    scheduler.purge_credential_versions()
    for tenant in (a, b):
        with scoped(tenant) as session:
            history = store.versions(session, ids[tenant])
            assert history[1].secret_enc is None
            assert store.reveal(session, ids[tenant], 2) == "current"


def test_migration_preserves_ciphertext_and_rejects_lossy_downgrade():
    from importlib import import_module

    from alembic.migration import MigrationContext
    from alembic.operations import Operations
    from sqlalchemy import text
    from sqlalchemy.exc import DBAPIError

    migration = import_module("db.migrations.versions.0043_credential_tenants")
    engine = create_engine(get_settings().database_url)
    schema = "credential_migration_" + uuid4().hex[:12]
    with engine.connect() as connection, connection.begin():
        connection.execute(text(f'CREATE SCHEMA "{schema}"'))
        connection.execute(text(f'SET LOCAL search_path TO "{schema}"'))
        connection.execute(
            text(
                "CREATE TABLE flow_credential (name varchar(64) PRIMARY KEY, secret_enc text NOT NULL)"
            )
        )
        connection.execute(
            text(
                "CREATE TABLE credential_version (id varchar(36) PRIMARY KEY, name varchar(64) REFERENCES flow_credential(name) ON DELETE CASCADE, version integer NOT NULL, secret_enc text, created_at timestamptz, CONSTRAINT uq_credential_version UNIQUE(name,version))"
            )
        )
        connection.execute(
            text(
                "CREATE INDEX ix_credential_version_name_at ON credential_version(name,created_at)"
            )
        )
        connection.execute(
            text("INSERT INTO flow_credential VALUES ('key','unchanged-ciphertext')")
        )
        connection.execute(
            text(
                "INSERT INTO credential_version VALUES ('original-id','key',7,'historical-ciphertext',now())"
            )
        )
        with Operations.context(MigrationContext.configure(connection)):
            migration.upgrade()
            assert connection.execute(
                text("SELECT tenant_id,name,secret_enc FROM flow_credential")
            ).one() == ("default", "key", "unchanged-ciphertext")
            assert connection.execute(
                text("SELECT tenant_id,id,version,secret_enc FROM credential_version")
            ).one() == ("default", "original-id", 7, "historical-ciphertext")
            connection.execute(
                text(
                    "INSERT INTO flow_credential(tenant_id,name,secret_enc) VALUES ('other','key','other-ciphertext')"
                )
            )
            with pytest.raises(DBAPIError, match="Cannot downgrade"), connection.begin_nested():
                migration.downgrade()
            assert (
                connection.execute(text("SELECT count(*) FROM flow_credential")).scalar_one() == 2
            )
            connection.execute(text("DELETE FROM flow_credential WHERE tenant_id='other'"))
            migration.downgrade()
            assert connection.execute(
                text("SELECT name,secret_enc FROM flow_credential")
            ).one() == ("key", "unchanged-ciphertext")
            migration.upgrade()
        connection.rollback()
    engine.dispose()
