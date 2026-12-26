from __future__ import annotations

import tempfile
import uuid
from collections.abc import Iterator
from pathlib import Path

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker

pytestmark = pytest.mark.integration


@pytest.fixture
def table() -> Iterator[tuple[str, str]]:

    from core.settings import get_settings

    url = get_settings().database_url
    name = "rowcap_" + uuid.uuid4().hex[:10]
    engine = create_engine(url, isolation_level="AUTOCOMMIT")
    with engine.connect() as conn:
        conn.execute(text(f'CREATE TABLE "{name}" (id int)'))
        conn.execute(text(f'INSERT INTO "{name}" VALUES (1),(2),(3),(4),(5)'))
    yield url, name
    with engine.connect() as conn:
        conn.execute(text(f'DROP TABLE "{name}"'))
    engine.dispose()


def _run(url: str, table_name: str, *, mode: str, max_rows: int):
    from contracts.connection import ConnectionSpec
    from contracts.errors import InvalidRequestError
    from contracts.flow import FlowNode
    from contracts.outbound_policy import OutboundPolicyRules
    from db.session import session_scope
    from modules.data_platform import repository
    from modules.flow.nodes import RUNNERS, NodeContext
    from modules.flow.variables import VariablePool

    connection_id = "rowcap_conn_" + uuid.uuid4().hex[:8]
    with session_scope() as session:
        repository.save_connection(
            session,
            ConnectionSpec(id=connection_id, name="行数上限探针", kind="postgresql", dsn=url),
        )
    try:
        with session_scope() as session:
            node = FlowNode(
                id="db",
                kind="database",
                label="数据库直连",
                config={
                    "connection_id": connection_id,
                    "mode": mode,
                    "sql": f'SELECT id FROM "{table_name}"' if mode == "sql" else "",
                    "table": table_name if mode == "ui" else "",
                    "max_rows": 200_000,
                },
            )
            ctx = NodeContext(
                pool=VariablePool({}),
                session=session,
                session_factory=sessionmaker(bind=session.get_bind()),
                data_root=Path(tempfile.mkdtemp(prefix="rowcap-")),
                outbound_policy=OutboundPolicyRules(),
                client=None,  # type: ignore[arg-type]
                max_rows=max_rows,
                inputs=[],
            )
            try:
                return RUNNERS["database"](node, ctx), None
            except InvalidRequestError as exc:
                return None, exc
    finally:
        with session_scope() as session:
            repository.delete_connection(session, connection_id)


def _materialize(output, max_rows: int):

    from contracts.errors import InvalidRequestError
    from modules.flow.variables import VariablePool

    pool = VariablePool()
    pool.max_rows = max_rows
    pool.publish("db", label="数据库直连", frame=output.frame)
    try:
        return pool.rows_of("db"), None
    except InvalidRequestError as exc:
        return None, exc


def test_ui_mode_never_truncates(table) -> None:

    url, name = table
    output, error = _run(url, name, mode="ui", max_rows=3)
    assert error is None, error
    assert output.frame is not None and output.frame.rows == 5


def test_sql_mode_behaves_the_same(table) -> None:

    url, name = table
    output, error = _run(url, name, mode="sql", max_rows=3)
    assert error is None, error
    assert output.frame.rows == 5


def test_materializing_beyond_the_cap_refuses_instead_of_truncating(table) -> None:

    url, name = table
    output, _ = _run(url, name, mode="ui", max_rows=3)
    rows, error = _materialize(output, max_rows=3)
    assert rows is None and error is not None
    assert "没有截断" in str(error)


def test_within_the_cap_everything_comes_back(table) -> None:

    url, name = table
    output, error = _run(url, name, mode="ui", max_rows=5)
    assert error is None, error
    rows, error = _materialize(output, max_rows=5)
    assert error is None, error
    assert len(rows) == 5


def test_the_deprecated_node_field_no_longer_decides_anything(table) -> None:

    url, name = table

    output, _ = _run(url, name, mode="ui", max_rows=3)
    _, error = _materialize(output, max_rows=3)
    assert error is not None and "上限 3" in str(error)
