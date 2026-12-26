from importlib import import_module
from uuid import uuid4

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import create_engine, text
from sqlalchemy.exc import IntegrityError

from core.settings import get_settings

pytestmark = pytest.mark.integration

_TABLES = [
    """CREATE TABLE workspace_file (
        id varchar(36) PRIMARY KEY,
        kind varchar(24) NOT NULL,
        parent_id varchar(36) REFERENCES workspace_file(id),
        deleted_at timestamptz,
        CONSTRAINT workspace_file_kind_check
            CHECK (kind IN ('folder','graphic','perspective','dashboard','explore')))""",
    """CREATE TABLE workspace_report_version (
        file_id varchar(36) REFERENCES workspace_file(id) ON DELETE CASCADE,
        version integer,
        PRIMARY KEY (file_id, version))""",
    """CREATE TABLE workspace_report_share (
        file_id varchar(36) REFERENCES workspace_file(id) ON DELETE CASCADE,
        target_space_id varchar(36),
        PRIMARY KEY (file_id, target_space_id))""",
    """CREATE TABLE version_reference (
        source_id varchar(64), version_id varchar(32), kind varchar(32), owner_id varchar(200),
        PRIMARY KEY (source_id, version_id, kind, owner_id))""",
]


def _count(connection, table: str, where: str = "true") -> int:
    return connection.execute(text(f"SELECT count(*) FROM {table} WHERE {where}")).scalar_one()


def test_清空报表目录并释放版本引用锁_且可反复执行():
    migration = import_module("db.migrations.versions.0080_reset_report_library")
    engine = create_engine(get_settings().database_url)
    schema = "report_reset_" + uuid4().hex[:12]
    with engine.connect() as connection, connection.begin():
        connection.execute(text(f'CREATE SCHEMA "{schema}"'))
        connection.execute(text(f'SET LOCAL search_path TO "{schema}"'))
        for ddl in _TABLES:
            connection.execute(text(ddl))
        connection.execute(
            text(
                "INSERT INTO workspace_file(id,kind,parent_id,deleted_at) VALUES"
                " ('folder','folder',NULL,NULL),"
                " ('chart','graphic','folder',NULL),"
                " ('board','dashboard','folder',NULL),"
                " ('explore','explore',NULL,NULL),"
                " ('trashed','perspective',NULL,now())"
            )
        )
        connection.execute(
            text(
                "INSERT INTO workspace_report_version VALUES ('chart',1),('board',1),('trashed',1)"
            )
        )
        connection.execute(text("INSERT INTO workspace_report_share VALUES ('chart','other')"))
        connection.execute(
            text(
                "INSERT INTO version_reference VALUES"
                " ('ds','v1','report','chart'),"
                " ('ds','v1','report','trashed'),"
                " ('ds','v1','export','job-1')"
            )
        )
        with Operations.context(MigrationContext.configure(connection)):
            migration.upgrade()
            assert _count(connection, "workspace_file") == 0
            assert _count(connection, "workspace_report_version") == 0
            assert _count(connection, "workspace_report_share") == 0

            assert _count(connection, "version_reference", "kind = 'report'") == 0
            assert _count(connection, "version_reference", "kind = 'export'") == 1
            with pytest.raises(IntegrityError), connection.begin_nested():
                connection.execute(
                    text("INSERT INTO workspace_file(id,kind) VALUES ('x','dashboard')")
                )
            connection.execute(text("INSERT INTO workspace_file(id,kind) VALUES ('ok','graphic')"))

            migration.downgrade()
            connection.execute(text("INSERT INTO workspace_file(id,kind) VALUES ('old','explore')"))
            migration.upgrade()
            assert _count(connection, "workspace_file") == 0
            migration.upgrade()
        connection.rollback()
    engine.dispose()
