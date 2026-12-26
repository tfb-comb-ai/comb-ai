from __future__ import annotations

import uuid

import pytest

pytestmark = pytest.mark.integration
SECRET = "warehouse-datasource-secret-at-least-32-bytes!!"


@pytest.fixture
def conn(monkeypatch):

    from sqlalchemy import create_engine

    from core.settings import get_settings

    monkeypatch.setenv("CUBEJS_API_SECRET", SECRET)
    get_settings.cache_clear()
    engine = create_engine(get_settings().database_url)
    connection = engine.connect()
    transaction = connection.begin()
    yield connection
    transaction.rollback()
    connection.close()
    engine.dispose()
    get_settings.cache_clear()


@pytest.fixture
def db(conn):
    from sqlalchemy.orm import Session

    session = Session(bind=conn, join_transaction_mode="create_savepoint")
    session.info["tenant_id"] = "default"
    yield session
    session.close()


def _insert(db, kind: str, *, direct: bool = True, enabled: bool = True) -> str:
    from sqlalchemy import text

    cid = "wh_" + uuid.uuid4().hex[:10]
    db.execute(
        text(
            "INSERT INTO data_connection (id,tenant_id,name,description,kind,dsn,default_schema,"
            "read_only,enabled,direct_query,last_check_error) VALUES "
            "(:id,'default',:id,'',:kind,'impala://u:p@h:10000/d','',false,:enabled,:direct,'')"
        ),
        {"id": cid, "kind": kind, "enabled": enabled, "direct": direct},
    )
    return cid


def test_table_columns_reads_describe_as_read_only(db, monkeypatch) -> None:
    from contracts.connection import ColumnRef, TableDetail, TableRef
    from modules.data_platform import warehouse

    seen = {}

    def describe(spec, dsn, *, table, schema, sample=True):
        seen.update(
            read_only=spec.read_only,
            timeout=spec.query_timeout,
            table=table,
            schema=schema,
            sample=sample,
        )
        return TableDetail(
            table=TableRef(schema_name=schema, name=table),
            columns=[
                ColumnRef(name="id", type="bigint", nullable=False),
                ColumnRef(name="tags", type="array<string>"),
            ],
            sample=[],
        )

    monkeypatch.setattr(warehouse.engine, "describe", describe)
    columns, skipped = warehouse.table_columns(db, _insert(db, "hive"), "dw", "orders")
    assert [c.column for c in columns] == ["id"] and skipped == ["tags"]
    assert seen == {
        "read_only": True,
        "timeout": 30,
        "table": "orders",
        "schema": "dw",
        "sample": False,
    }


def test_table_columns_refuses_without_direct_query(db) -> None:
    from contracts.errors import ForbiddenError
    from modules.data_platform import warehouse

    for cid in (
        _insert(db, "hive", direct=False),
        _insert(db, "hive", enabled=False),
        _insert(db, "tidb"),
        "wh_missing",
    ):
        with pytest.raises(ForbiddenError):
            warehouse.table_columns(db, cid, "dw", "orders")
