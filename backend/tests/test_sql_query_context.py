import pytest
from pydantic import ValidationError
from sqlglot import exp

from contracts.dataset_collection import SqlQueryContext, SqlSource
from contracts.errors import InvalidRequestError
from core.sql_gate import parse_single_select, qualify_select
from modules.data_platform.preparation_sql import direct_source


def test_legacy_sql_keeps_automatic_context():
    assert SqlSource(sql="SELECT * FROM orders").query_context is None


def test_context_round_trip_keeps_nondefault_schema_and_original_sql():
    sql = 'SELECT sum(amount) FROM orders WHERE version="Working" -- 原文'
    source = SqlSource(
        sql=sql,
        query_context=SqlQueryContext(connection_id="warehouse", schema_name="archive"),
        externals=[
            {"alias": "orders", "connection_id": "warehouse", "sql": "SELECT * FROM orders"}
        ],
    )
    restored = SqlSource.model_validate_json(source.model_dump_json())
    assert restored.sql == sql
    assert restored.query_context == source.query_context


@pytest.mark.parametrize(
    "bindings",
    [
        {"inputs": [{"alias": "orders", "table_id": "prepared"}]},
        {"externals": [{"alias": "orders", "connection_id": "other", "sql": "SELECT 1"}]},
    ],
)
def test_explicit_source_rejects_mixed_bindings(bindings):
    with pytest.raises(ValidationError, match="显式来源查询"):
        SqlSource(
            sql="SELECT * FROM orders",
            query_context={"connection_id": "warehouse", "schema_name": "archive"},
            **bindings,
        )


@pytest.mark.parametrize("schema", ["bad\nname", "bad\x00name", "bad\x7fname", "x" * 129])
def test_context_rejects_invalid_schema_names(schema):
    with pytest.raises(ValidationError):
        SqlQueryContext(connection_id="warehouse", schema_name=schema)


def test_empty_schema_and_pending_binding_are_valid_selection_states():
    source = SqlSource(sql="SELECT * FROM orders", query_context={"connection_id": "warehouse"})
    assert source.query_context.schema_name == ""
    assert source.externals == []


@pytest.mark.parametrize(
    ("kind", "sql", "expected"),
    [
        (
            "impala",
            '  SELECT * FROM orders WHERE day="20261011" -- orders\n',
            '  SELECT * FROM `archive`.orders WHERE day="20261011" -- orders\n',
        ),
        (
            "impala",
            "SELECT * FROM orders JOIN [SHUFFLE] sales ON 1=1",
            "SELECT * FROM `archive`.orders JOIN [SHUFFLE] `archive`.sales ON 1=1",
        ),
        ("mysql", "SELECT 1--x FROM orders", "SELECT 1--x FROM `archive`.orders"),
        (
            "postgresql",
            'SELECT * FROM "Orders" JOIN public.sales ON true',
            'SELECT * FROM "archive"."Orders" JOIN public.sales ON true',
        ),
        (
            "duckdb",
            "WITH c AS (SELECT * FROM orders) SELECT * FROM c",
            'WITH c AS (SELECT * FROM "archive".orders) SELECT * FROM c',
        ),
    ],
)
def test_only_physical_bare_refs_are_qualified_without_changing_original_text(kind, sql, expected):
    assert qualify_select(sql, kind, "archive") == expected


def test_namespace_is_an_escaped_identifier_not_sql():
    from sqlglot import exp

    schema = 'archive"; DROP TABLE orders; --'
    qualified = qualify_select("SELECT * FROM orders", "postgresql", schema)
    assert parse_single_select(qualified, "postgresql").find(exp.Table).db == schema


def test_nondefault_schema_executes_the_selected_table_and_preserves_definition():
    import duckdb

    source = SqlSource(
        sql="SELECT sum(amount) FROM orders",
        query_context={"connection_id": "warehouse", "schema_name": "archive"},
        externals=[
            {"alias": "orders", "connection_id": "warehouse", "sql": "SELECT * FROM orders"}
        ],
    )
    direct = direct_source(source)
    with duckdb.connect() as conn:
        conn.execute("CREATE TABLE orders AS SELECT 1 AS amount")
        conn.execute("CREATE SCHEMA archive")
        conn.execute("CREATE TABLE archive.orders AS SELECT 9 AS amount")
        assert conn.execute(direct.sql).fetchone() == (9,)
    assert source.sql == "SELECT sum(amount) FROM orders"
    assert source.externals[0].sql == "SELECT * FROM orders"


@pytest.mark.parametrize(
    "sql",
    [
        "SELECT * FROM orders CROSS JOIN LATERAL read_text('/unbound')",
        "SELECT * FROM orders; DELETE FROM orders",
    ],
)
def test_explicit_source_cannot_fall_back_or_bypass_readonly(sql):
    source = SqlSource(
        sql=sql,
        query_context={"connection_id": "warehouse"},
        externals=[
            {"alias": "orders", "connection_id": "warehouse", "sql": "SELECT * FROM orders"}
        ],
    )
    with pytest.raises(InvalidRequestError):
        direct_source(source)


def test_explicit_source_revalidates_persisted_context_at_execution():
    source = SqlSource(
        sql="SELECT * FROM orders",
        externals=[
            {"alias": "orders", "connection_id": "warehouse", "sql": "SELECT * FROM orders"}
        ],
    )
    source = source.model_copy(update={"query_context": SqlQueryContext(connection_id="other")})
    with pytest.raises(InvalidRequestError, match="所选连接"):
        direct_source(source)


@pytest.mark.parametrize(
    ("selected_schema", "configured_schema", "expected"),
    [("", "archive", "archive"), ("operations", "archive", "operations"), ("", "", "")],
)
def test_fetch_uses_selected_or_configured_database_without_changing_definition(
    monkeypatch, tmp_path, selected_schema, configured_schema, expected
):
    from types import SimpleNamespace
    from unittest.mock import Mock

    from contracts.dataset_collection import DatasetTableEntry
    from modules.data_platform import preparation_sql

    source = SqlSource(
        sql="SELECT sum(amount) FROM orders",
        query_context={"connection_id": "warehouse", "schema_name": selected_schema},
        externals=[
            {"alias": "orders", "connection_id": "warehouse", "sql": "SELECT * FROM orders"}
        ],
    )
    entry = DatasetTableEntry(id="calculated", name="计算", source=source)
    monkeypatch.setattr(
        preparation_sql.repository,
        "get_connection",
        lambda session, connection_id: SimpleNamespace(
            kind="duckdb", default_schema=configured_schema
        ),
    )
    resolver = Mock(return_value=[])
    monkeypatch.setattr(preparation_sql.external_sql, "resolve", resolver)
    preparation_sql.fetch_externals(Mock(), [entry], data_root=tmp_path)
    [direct] = resolver.call_args.args[1]
    assert direct.sql == (
        f'SELECT sum(amount) FROM "{expected}".orders'
        if expected
        else "SELECT sum(amount) FROM orders"
    )
    assert source.sql == "SELECT sum(amount) FROM orders"
    assert source.query_context.schema_name == selected_schema


def test_connection_source_runs_whole_sql_without_per_table_bindings():

    source = SqlSource(
        sql="SELECT building, sum(amount) FROM orders o JOIN dw.buildings b ON o.b = b.id GROUP BY 1",
        query_context={"connection_id": "warehouse", "schema_name": "archive"},
    )
    direct = direct_source(source)
    assert direct is not None
    assert direct.connection_id == "warehouse"
    tables = {(t.db, t.name) for t in parse_single_select(direct.sql, "duckdb").find_all(exp.Table)}
    assert tables == {("archive", "orders"), ("dw", "buildings")}


def test_connection_source_still_goes_through_the_readonly_gate():
    source = SqlSource(
        sql="SELECT * FROM orders; DELETE FROM orders", query_context={"connection_id": "warehouse"}
    )
    with pytest.raises(InvalidRequestError):
        direct_source(source)


def test_fetch_runs_a_connection_source_that_has_no_bindings(monkeypatch, tmp_path):
    from types import SimpleNamespace
    from unittest.mock import Mock

    from contracts.dataset_collection import DatasetTableEntry
    from modules.data_platform import preparation_sql

    entry = DatasetTableEntry(
        id="leases",
        name="租约",
        source=SqlSource(
            sql="SELECT sum(amount) FROM orders", query_context={"connection_id": "warehouse"}
        ),
    )
    monkeypatch.setattr(
        preparation_sql.repository,
        "get_connection",
        lambda session, connection_id: SimpleNamespace(kind="duckdb", default_schema="archive"),
    )
    resolver = Mock(return_value=[])
    monkeypatch.setattr(preparation_sql.external_sql, "resolve", resolver)
    preparation_sql.fetch_externals(Mock(), [entry], data_root=tmp_path)
    [direct] = resolver.call_args.args[1]
    assert direct.connection_id == "warehouse"
    assert direct.sql == 'SELECT sum(amount) FROM "archive".orders'


def test_connection_ids_include_the_selected_source():

    assert SqlSource(
        sql="SELECT 1", query_context={"connection_id": "warehouse"}
    ).connection_ids == {"warehouse"}
    legacy = SqlSource(
        sql="SELECT * FROM a JOIN b USING (id)",
        externals=[
            {"alias": "a", "connection_id": "hive", "sql": "SELECT * FROM a"},
            {"alias": "b", "connection_id": "doris", "sql": "SELECT * FROM b"},
        ],
    )
    assert legacy.connection_ids == {"hive", "doris"}
    assert SqlSource(sql="SELECT 1").connection_ids == set()


def test_authorize_sources_checks_the_selected_connection(monkeypatch):
    from types import SimpleNamespace
    from unittest.mock import Mock

    from contracts.dataset_collection import DatasetCollectionDraft
    from modules.governance import collection_execution

    asked: list[tuple[str, str, str]] = []

    def require(session, principal, kind, resource_id, action):
        asked.append((kind, resource_id, action))
        return SimpleNamespace(space_id=None)

    monkeypatch.setattr(collection_execution, "require_resource", require)
    draft = DatasetCollectionDraft.model_validate(
        {
            "id": "c1",
            "name": "租约",
            "tables": [
                {
                    "id": "leases",
                    "name": "租约",
                    "source": {
                        "kind": "sql",
                        "sql": "SELECT * FROM leases",
                        "query_context": {"connection_id": "warehouse"},
                    },
                }
            ],
        }
    )
    session = Mock()
    session.get.return_value = None
    collection_execution.authorize_sources(session, Mock(), draft)
    assert ("connection", "warehouse", "use") in asked
