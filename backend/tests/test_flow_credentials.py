from __future__ import annotations

import contextlib
from collections.abc import Iterator
from pathlib import Path

import pytest
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import NullPool

from contracts.flow import FlowNode, FlowSpec
from contracts.outbound_policy import OutboundPolicyRules
from core.settings import get_settings
from modules.data_platform import credentials as credential_store
from modules.flow import graph as flow_graph
from modules.flow.engine import GraphEngine
from modules.flow.nodes import RUNNERS, NodeOutput
from modules.governance.execution import bind_controlled_sessions

pytestmark = pytest.mark.integration


@pytest.fixture(scope="module")
def engine() -> Iterator[Engine]:
    eng = create_engine(get_settings().database_url, poolclass=NullPool)
    try:
        with eng.connect() as conn:
            conn.execute(text("SELECT name FROM flow_credential LIMIT 0"))
    except Exception as exc:
        pytest.skip(f"无可用 PostgreSQL（make db-up && make migrate）：{exc}")
    yield eng
    eng.dispose()


@pytest.fixture
def session(engine: Engine) -> Iterator[Session]:
    factory = sessionmaker(bind=engine, expire_on_commit=False)
    bind_controlled_sessions(factory)
    with factory() as s:
        yield s
        s.rollback()


@pytest.fixture
def stub_http(monkeypatch: pytest.MonkeyPatch) -> None:

    monkeypatch.setitem(
        RUNNERS,
        "http",
        lambda node, ctx: NodeOutput(value="ok", note="stub"),  # noqa: ARG005
    )


def _run(session: Session, tmp_path: Path, url: str) -> list[str]:

    spec = flow_graph.normalize(
        FlowSpec.model_validate(
            {
                "nodes": [
                    FlowNode(id="a", kind="http", label="取数", config={"url": url}).model_dump()
                ],
                "edges": [],
            }
        )
    )
    runner = GraphEngine(
        session=session,
        session_factory=sessionmaker(bind=session.get_bind(), expire_on_commit=False),
        data_root=tmp_path,
        outbound_policy=OutboundPolicyRules(site_rules=["example.com"]),
    )
    runner.run(spec)
    return runner.last_pool.secret_values


def test_run_unlocks_only_the_credentials_the_graph_mentions(
    session: Session, tmp_path: Path, stub_http: None
) -> None:
    credential_store.save(session, code="used_key", secret="used-value")
    credential_store.save(session, code="other_key", secret="unused-value")
    session.flush()

    values = _run(session, tmp_path, "https://example.com/x?k={{secret.used_key}}")

    assert values == ["used-value"]

    assert "unused-value" not in values


def test_spaces_around_the_dot_still_count_as_a_reference(
    session: Session, tmp_path: Path, stub_http: None
) -> None:

    credential_store.save(session, code="spaced_key", secret="spaced-value")
    session.flush()

    values = _run(session, tmp_path, "https://example.com/x?k={{ secret . spaced_key }}")

    assert values == ["spaced-value"]


def test_cross_source_sql_can_expand_a_secret_in_the_dsn() -> None:

    from modules.sql_console.external import _render

    assert _render("postgresql://u:{{secret.k}}@h/db", {"k": "pw"}) == "postgresql://u:pw@h/db"


def test_a_missing_secret_in_a_dsn_says_where_to_go() -> None:
    from contracts.errors import InvalidRequestError
    from modules.sql_console.external import _render

    with pytest.raises(InvalidRequestError, match="没有名为"):
        _render("postgresql://u:{{secret.nope}}@h/db", {})


def test_a_secret_hiding_in_the_connection_string_still_gets_unlocked(
    session: Session, tmp_path: Path
) -> None:

    from contracts.connection import ConnectionSpec
    from modules.data_platform import repository

    name = "dsn_only_key"
    credential_store.save(session, code=name, secret="in-the-dsn")
    repository.save_connection(
        session,
        ConnectionSpec(
            id="probe_dsn_conn",
            name="连接串里藏着口令",
            kind="postgresql",
            dsn=f"postgresql+psycopg://u:{{{{secret.{name}}}}}@h:5432/db",
        ),
    )
    session.flush()

    spec = flow_graph.normalize(
        FlowSpec.model_validate(
            {
                "nodes": [
                    FlowNode(
                        id="a",
                        kind="database",
                        label="数据库直连",
                        config={
                            "connection_id": "probe_dsn_conn",
                            "mode": "sql",
                            "sql": "SELECT 1",
                        },
                    ).model_dump()
                ],
                "edges": [],
            }
        )
    )
    runner = GraphEngine(
        session=session,
        session_factory=sessionmaker(bind=session.get_bind(), expire_on_commit=False),
        data_root=tmp_path,
        outbound_policy=OutboundPolicyRules(site_rules=["example.com"]),
    )

    with contextlib.suppress(Exception):
        runner.run(spec)
    assert "in-the-dsn" in runner.last_pool.secret_values, (
        "连接串里的凭证没进清单，执行时会报「没有名为…的凭证」"
    )


def test_connection_ids_are_found_by_field_name_not_by_node_kind() -> None:

    from modules.flow.engine import _connection_ids

    spec = FlowSpec.model_validate(
        {
            "nodes": [
                {"id": "a", "kind": "database", "label": "读", "config": {"connection_id": "one"}},
                {"id": "b", "kind": "write", "label": "写", "config": {"connection_id": "two"}},
                {"id": "c", "kind": "http", "label": "无关", "config": {"url": "https://x"}},
            ],
            "edges": [],
        }
    )
    assert _connection_ids(spec) == {"one", "two"}
