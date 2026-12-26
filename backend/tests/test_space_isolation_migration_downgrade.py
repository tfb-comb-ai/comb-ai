from importlib import import_module
from uuid import uuid4

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import create_engine, text

from core.settings import get_settings

pytestmark = pytest.mark.integration

_TABLES = [
    "CREATE TABLE workspace (id varchar(36) PRIMARY KEY)",
    "CREATE TABLE semantic_model (id varchar(128) PRIMARY KEY, space_id varchar(36))",
    """CREATE TABLE metric (
        id varchar(64) PRIMARY KEY, tenant_id varchar(64) NOT NULL,
        model_id varchar(128) NOT NULL, name_key varchar(200) NOT NULL,
        status varchar(16) NOT NULL)""",
    """CREATE UNIQUE INDEX uq_metric_standard_name ON metric (tenant_id, name_key)
        WHERE status IN ('certified', 'review')""",
    """CREATE TABLE data_connection (
        id varchar(64) PRIMARY KEY, tenant_id varchar(64) NOT NULL, space_id varchar(36))""",
]


def test_downgrade_refuses_when_spaces_share_codes():
    m0211 = import_module("db.migrations.versions.0211_metric_space")
    m0212 = import_module("db.migrations.versions.0212_connection_code")
    engine = create_engine(get_settings().database_url)
    schema = "iso_downgrade_" + uuid4().hex[:12]
    with engine.connect() as connection, connection.begin():
        connection.execute(text(f'CREATE SCHEMA "{schema}"'))
        connection.execute(text(f'SET LOCAL search_path TO "{schema}"'))
        for ddl in _TABLES:
            connection.execute(text(ddl))
        connection.execute(text("INSERT INTO workspace VALUES ('a'), ('b')"))
        connection.execute(text("INSERT INTO semantic_model VALUES ('ma', 'a'), ('mb', 'b')"))
        with Operations.context(MigrationContext.configure(connection)):
            m0211.upgrade()
            m0212.upgrade()

            connection.execute(
                text(
                    "INSERT INTO data_connection (id, tenant_id, space_id, code) VALUES "
                    "('pg_main', 'default', 'a', 'pg_main'), "
                    "('pg_main__0123abcd', 'default', 'b', 'pg_main')"
                )
            )
            connection.execute(
                text(
                    "INSERT INTO metric VALUES "
                    "('m1', 'default', 'ma', '收入', 'certified', 'a'), "
                    "('m2', 'default', 'mb', '收入', 'certified', 'b')"
                )
            )
            with pytest.raises(RuntimeError, match="pg_main__0123abcd"):
                m0212.downgrade()
            connection.execute(text("DELETE FROM data_connection WHERE id <> code"))
            m0212.downgrade()
            with pytest.raises(RuntimeError, match="收入"):
                m0211.downgrade()
            connection.execute(text("UPDATE metric SET status = 'draft' WHERE id = 'm2'"))
            m0211.downgrade()
        connection.rollback()
    engine.dispose()
