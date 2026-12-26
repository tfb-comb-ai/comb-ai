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
    """CREATE TABLE semantic_model (
        id varchar(128) PRIMARY KEY, space_id varchar(36), environment_id varchar(36),
        deleted_at timestamptz, published_release_id varchar(64))""",
    """CREATE TABLE metric_domain (
        id varchar(36) PRIMARY KEY, tenant_id varchar(64) NOT NULL,
        parent_id varchar(36) REFERENCES metric_domain(id) ON DELETE CASCADE,
        name varchar(100) NOT NULL, position integer NOT NULL DEFAULT 0)""",
    """CREATE TABLE metric_certifier (
        domain_id varchar(36) REFERENCES metric_domain(id) ON DELETE CASCADE,
        user_id varchar(64), tenant_id varchar(64) NOT NULL, PRIMARY KEY (domain_id, user_id))""",
    """CREATE TABLE metric (
        id varchar(64) PRIMARY KEY, tenant_id varchar(64) NOT NULL,
        space_id varchar(36) REFERENCES workspace(id),
        domain_id varchar(36) REFERENCES metric_domain(id) ON DELETE SET NULL)""",
]


def _rows(connection, sql: str) -> list[tuple]:
    return [tuple(r) for r in connection.execute(text(sql))]


def test_主题树复制进有指标的空间并改挂_降级还原():
    migration = import_module("db.migrations.versions.0218_metric_domain_space")
    engine = create_engine(get_settings().database_url)
    schema = "metric_domain_space_" + uuid4().hex[:12]
    with engine.connect() as connection, connection.begin():
        connection.execute(text(f'CREATE SCHEMA "{schema}"'))
        connection.execute(text(f'SET LOCAL search_path TO "{schema}"'))
        for ddl in _TABLES:
            connection.execute(text(ddl))
        connection.execute(
            text(
                "INSERT INTO workspace VALUES ('sa'), ('sb'), ('empty');"
                "INSERT INTO metric_domain VALUES ('ops', 't', NULL, '运营', 0),"
                " ('lease', 't', 'ops', '出租', 1), ('other', 'u', NULL, '别的租户', 0);"
                "INSERT INTO metric_certifier VALUES ('ops', 'alice', 't'), ('lease', 'bob', 't');"
                "INSERT INTO metric VALUES ('m1', 't', 'sa', 'lease'), ('m2', 't', 'sb', 'ops'),"
                " ('m3', 't', NULL, 'ops'), ('m4', 't', 'sa', NULL),"
                " ('m5', 't', NULL, 'lease'), ('m6', 't', NULL, NULL), ('m7', 't', NULL, NULL),"
                " ('m8', 't', NULL, NULL), ('m9', 't', NULL, NULL);"
                "INSERT INTO semantic_model VALUES ('mod_b', 'sb', NULL, NULL, 'r'),"
                " ('mod_plat', NULL, NULL, NULL, 'r'), ('mod_unpub', 'sa', NULL, NULL, NULL),"
                " ('mod_gone', 'sa', NULL, now(), 'r'), ('mod_env', 'sa', 'env', NULL, 'r')"
            )
        )
        connection.execute(
            text(
                "ALTER TABLE metric ADD model_id varchar(128);"
                "UPDATE metric SET model_id = CASE id WHEN 'm5' THEN 'mod_b' WHEN 'm6' THEN"
                " 'mod_plat' WHEN 'm7' THEN 'mod_unpub' WHEN 'm8' THEN 'mod_gone'"
                " WHEN 'm9' THEN 'mod_env' ELSE 'x' END"
            )
        )
        with Operations.context(MigrationContext.configure(connection)):
            migration.upgrade()

        copies = _rows(
            connection,
            "SELECT d.space_id, d.name, p.name FROM metric_domain d "
            "LEFT JOIN metric_domain p ON p.id = d.parent_id "
            "WHERE d.space_id IS NOT NULL ORDER BY 1, 2",
        )
        assert copies == [
            ("sa", "出租", "运营"),
            ("sa", "运营", None),
            ("sb", "出租", "运营"),
            ("sb", "运营", None),
        ]
        assert _rows(connection, "SELECT count(*) FROM metric_domain WHERE space_id IS NULL") == [
            (3,)
        ]

        hung = _rows(
            connection,
            "SELECT m.id, d.space_id, d.name FROM metric m "
            "LEFT JOIN metric_domain d ON d.id = m.domain_id ORDER BY m.id",
        )
        assert hung == [
            ("m1", "sa", "出租"),
            ("m2", "sb", "运营"),
            ("m3", None, "运营"),
            ("m4", None, None),
            ("m5", "sb", "出租"),
            ("m6", None, None),
            ("m7", None, None),
            ("m8", None, None),
            ("m9", None, None),
        ]
        assert _rows(
            connection, "SELECT id, space_id FROM metric WHERE id >= 'm5' ORDER BY id"
        ) == [
            ("m5", "sb"),
            ("m6", None),
            ("m7", None),
            ("m8", None),
            ("m9", None),
        ]
        certifiers = _rows(
            connection,
            "SELECT d.space_id, d.name, c.user_id FROM metric_certifier c "
            "JOIN metric_domain d ON d.id = c.domain_id WHERE d.space_id = 'sa' ORDER BY 2",
        )
        assert certifiers == [("sa", "出租", "bob"), ("sa", "运营", "alice")]

        connection.execute(
            text("INSERT INTO metric_domain VALUES ('new', 't', NULL, '新建', 0, 'sa')")
        )
        with (
            Operations.context(MigrationContext.configure(connection)),
            pytest.raises(RuntimeError, match="新建"),
        ):
            migration.downgrade()
        connection.execute(text("DELETE FROM metric_domain WHERE id = 'new'"))
        with Operations.context(MigrationContext.configure(connection)):
            migration.downgrade()
        assert _rows(connection, "SELECT id, domain_id FROM metric ORDER BY id")[:5] == [
            ("m1", "lease"),
            ("m2", "ops"),
            ("m3", "ops"),
            ("m4", None),
            ("m5", "lease"),
        ]
        assert _rows(connection, "SELECT count(*) FROM metric_certifier") == [(2,)]
        connection.rollback()
    engine.dispose()
