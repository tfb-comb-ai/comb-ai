from __future__ import annotations

import uuid
from decimal import Decimal
from types import SimpleNamespace

import duckdb
import pyarrow.parquet as pq
import pytest

from contracts.dataset_collection import (
    DatasetCollectionDraft,
    DatasetTableEntry,
    SqlQueryContext,
    SqlSource,
)
from contracts.errors import InvalidRequestError
from contracts.semantic_model import SemanticModelDraft
from core.settings import get_settings
from db.models import DataConnection
from modules.codebase import applying
from modules.codebase.codecs import Resource
from modules.codebase.codecs import dataset as dataset_codec
from modules.data_platform import connection
from modules.data_platform.collection_revisions import calculation
from tests.test_code_codecs import ctx
from tests.test_code_deploy import codes, dataset, env, model  # noqa: F401  env
from tests.test_code_publish import put_resource
from tests.test_code_repository import default_env  # noqa: F401  pytest
from tests.test_connection_streaming import _ORACLE_NUMBER, _Cursor, _Engine, _spec

WIDE = Decimal("0." + "3" * 40)


def _read(tmp_path, description, values, wide):
    cursor = _Cursor([(v,) for v in values], description=[description])
    parts = []

    def consume(table):
        parts.append(tmp_path / f"{len(parts)}.parquet")
        pq.write_table(table, parts[-1])

    connection.for_each_batch_on(
        _Engine(cursor), _spec("oracle"), "SELECT amount FROM t", consume=consume, wide=wide
    )
    files = ", ".join(f"'{p}'" for p in parts)
    rows = duckdb.sql(f"SELECT typeof(amount), amount FROM read_parquet([{files}])").fetchall()
    return rows[0][0], [row[1] for row in rows]


def test_without_a_choice_it_still_stops(tmp_path):
    with pytest.raises(InvalidRequestError, match="列「amount」要 40 位"):
        _read(tmp_path, _ORACLE_NUMBER, [WIDE], None)


def test_keep_n_decimals_rounds_half_away_from_zero(tmp_path):
    got = _read(
        tmp_path,
        _ORACLE_NUMBER,
        [WIDE, Decimal("0.125"), Decimal("-0.125"), None, 7],
        {"amount": 2},
    )
    assert got == (
        "DECIMAL(38,2)",
        [Decimal("0.33"), Decimal("0.13"), Decimal("-0.13"), None, Decimal("7.00")],
    )


def test_keep_n_decimals_never_truncates_the_integer_part(tmp_path):
    with pytest.raises(InvalidRequestError) as caught:
        _read(tmp_path, _ORACLE_NUMBER, [Decimal("1" * 37 + ".5")], {"amount": 2})
    message = str(caught.value)
    assert "保留 2 位小数后仍放不下" in message and "整数部分要 37 位" in message
    assert "still does not fit with 2 decimal places" in message


def test_text_keeps_every_digit_without_scientific_notation(tmp_path):
    got = _read(tmp_path, _ORACLE_NUMBER, [WIDE, Decimal("1E+40"), None], {"amount": "text"})
    assert got == ("VARCHAR", [format(WIDE, "f"), "1" + "0" * 40, None])


def test_declared_too_wide_type_uses_the_same_message_and_honours_the_choice(tmp_path):

    declared = ("amount", 1700, None, None, 50, 10, True)
    cursor = _Cursor([(WIDE,)], description=[declared])
    with pytest.raises(InvalidRequestError, match="列「amount」要 50 位"):
        connection.for_each_batch_on(
            _Engine(cursor), _spec("postgresql"), "SELECT amount FROM t", consume=print
        )
    batches = []
    connection.for_each_batch_on(
        _Engine(_Cursor([(WIDE,)], description=[declared])),
        _spec("postgresql"),
        "SELECT amount FROM t",
        consume=batches.append,
        wide={"amount": 6},
    )
    assert batches[0].column(0).to_pylist() == [Decimal("0.333333")]


def _entry(**source) -> DatasetTableEntry:
    return DatasetTableEntry(
        id="t",
        name="t",
        source=SqlSource(
            sql="select 1", query_context=SqlQueryContext(connection_id="erp"), **source
        ),
    )


def test_unset_choice_leaves_the_calculation_identity_unchanged():

    assert "wide_decimals" not in calculation(_entry())["source"]
    assert calculation(_entry(wide_decimals={"amount": 2})) != calculation(_entry())


def test_only_connection_sql_can_choose():
    with pytest.raises(ValueError, match="只有在连接上执行的 SQL"):
        SqlSource(sql="select 1", wide_decimals={"amount": 2})


def test_the_choice_round_trips_through_the_table_yaml():
    files = {
        "dataset.yaml": "name: 销售\n",
        "remote.sql": "select amount from orders\n",
        "remote.yaml": "connection: erp\nwide_decimals:\n  amount: 2\n  note: text\n",
    }
    resource = Resource("dataset", "sales", "sales")
    draft, issues = dataset_codec.decode(resource, files, ctx())
    assert draft is not None, issues
    assert draft.tables[0].source.wide_decimals == {"amount": 2, "note": "text"}
    written = dataset_codec.encode(draft, files, ctx())
    again, _ = dataset_codec.decode(
        resource, {k: v for k, v in written.items() if v is not None}, ctx()
    )
    assert again == draft
    bad, issues = dataset_codec.decode(
        resource, files | {"remote.yaml": "connection: erp\nwide_decimals:\n  amount: 99\n"}, ctx()
    )
    assert any("remote.yaml" in i.path for i in issues)


def _trees(monkeypatch, trees):

    def decoded(_session, _repo, tree):
        tables, cubes = trees[next(iter(tree))]
        dataset = DatasetCollectionDraft.model_construct(tables=list(tables.values()))
        model = SemanticModelDraft.model_construct(
            native={"cubes": cubes},
            bindings={"orders": SimpleNamespace(collection_id="sales", table_id="t")},
        )
        return (
            [
                SimpleNamespace(resource=SimpleNamespace(code="sales"), definition=dataset),
                SimpleNamespace(resource=SimpleNamespace(code="finance"), definition=model),
            ],
            [],
        )

    monkeypatch.setattr(applying, "_decode_tree", decoded)
    monkeypatch.setattr("modules.codebase.instances.resolve", lambda *a: "sales")
    return SimpleNamespace(tenant_id="t", space_id="s")


BEFORE = {"before": "wide_decimals"}
AFTER = {"after": "wide_decimals"}

ORDERS = [
    {
        "name": "orders",
        "dimensions": [
            {"name": "amount", "type": "number", "sql": '{CUBE}."amount"'},
            {"name": "amount_text", "type": "string", "sql": '"amount"'},
        ],
        "measures": [
            {"name": "total", "type": "sum", "sql": '{CUBE}."amount"'},
            {"name": "top", "type": "max", "sql": '"amount"'},
            {"name": "top_via_dim", "type": "min", "sql": "{amount}"},
            {"name": "avg_rate", "type": "avg", "sql": '"rate"'},
            {"name": "n", "type": "count_distinct", "sql": '"amount"'},
        ],
    }
]


def test_text_column_blocks_min_max_and_warns_the_rest(monkeypatch):

    plain = {"t": _entry()}
    text = {"t": _entry(wide_decimals={"amount": "text", "rate": 2})}
    repo = _trees(monkeypatch, {"before": (plain, ORDERS), "after": (text, ORDERS)})
    blockers, warnings = applying._text_checks(None, repo, BEFORE, AFTER)
    assert len(blockers) == 1 and blockers[0].kind == "invalid"
    blocked = {(i.path[-1], i.resource_code) for i in blockers[0].issues}
    assert blocked == {("top", "finance"), ("top_via_dim", "finance")}
    assert "'9.5' 比 '10.25' 大" in blockers[0].message
    assert sorted(w.split(" 用到了")[0] for w in warnings) == [
        "模型 finance 的度量 total",
        "模型 finance 的维度 amount",
    ]

    repo = _trees(monkeypatch, {"before": (text, ORDERS), "after": (text, ORDERS)})
    assert applying._text_checks(None, repo, BEFORE, AFTER) == ([], [])


def test_max_added_later_on_a_text_column_is_blocked_too(monkeypatch):

    text = {"t": _entry(wide_decimals={"amount": "text"})}
    before = [{**ORDERS[0], "measures": [ORDERS[0]["measures"][0]], "dimensions": []}]
    repo = _trees(monkeypatch, {"before": (text, before), "after": (text, ORDERS)})
    blockers, _warnings = applying._text_checks(None, repo, BEFORE, AFTER)
    assert blockers and {i.path[-1] for i in blockers[0].issues} == {"top", "top_via_dim"}


def _orders(*measures, dimensions=()):
    return [{"name": "orders", "dimensions": list(dimensions), "measures": list(measures)}]


def test_converted_to_a_number_is_not_a_text_use(monkeypatch):

    text = {"t": _entry(wide_decimals={"amount": "text"})}
    after = _orders(
        {"name": "top_cast", "type": "max", "sql": 'CAST({CUBE}."amount" AS DECIMAL(38, 2))'},
        {"name": "total_cast", "type": "sum", "sql": '{CUBE}."amount"::DOUBLE'},
        {"name": "top_text", "type": "max", "sql": 'CAST({CUBE}."amount" AS VARCHAR)'},
        {"name": "top_sql", "type": "number", "sql": 'MAX({CUBE}."amount") / 2'},
        {"name": "top_sql_cast", "type": "number", "sql": "MAX(CAST({amount} AS DOUBLE))"},
        {"name": "top_dim_cast", "type": "max", "sql": "{amount}::numeric"},
        {"name": "top_bare", "type": "number", "sql": 'MAX("amount")'},
        {"name": "top_div", "type": "max", "sql": 'CAST({CUBE}."amount" AS DECIMAL(38, 2)) // 1'},
        {
            "name": "big",
            "type": "sum",
            "sql": '{CUBE}."qty"',
            "filters": [{"sql": "{amount} > '100'"}],
        },
        dimensions=[{"name": "amount", "type": "string", "sql": '{CUBE}."amount"'}],
    )
    repo = _trees(monkeypatch, {"before": (text, _orders()), "after": (text, after)})
    blockers, warnings = applying._text_checks(None, repo, BEFORE, AFTER)
    assert {i.path[-1] for i in blockers[0].issues} == {"top_text", "top_sql", "top_bare"}
    assert 'CAST({CUBE}."amount" AS DECIMAL(38, 2))' in blockers[0].issues[0].message
    assert [w.split(" 用到了")[0] for w in warnings] == ["模型 finance 的度量 big"]


@pytest.mark.parametrize(
    ("value", "places", "expected"),
    [
        (Decimal("1E+30"), 2, Decimal("1" + "0" * 30 + ".00")),
        (Decimal("1E+5"), 0, Decimal("100000")),
        (Decimal("0E+3"), 2, Decimal("0.00")),
        (Decimal("9.995"), 2, Decimal("10.00")),
        (Decimal("9" * 37 + ".5"), 0, Decimal("1" + "0" * 37)),
        (Decimal("1E-50"), 2, Decimal("0.00")),
    ],
)
def test_keep_n_decimals_with_exponents(value, places, expected):

    assert connection._wide_values("amount", [value], places) == [expected]


@pytest.mark.parametrize("value", ["abc", float("nan"), float("inf"), Decimal("-Infinity")])
def test_keep_n_decimals_rejects_values_that_are_not_numbers(value):
    with pytest.raises(InvalidRequestError) as caught:
        connection._wide_values("amount", [value], 2)
    assert "列「amount」里有不是数字的值" in str(caught.value)


@pytest.mark.integration
def test_a_draft_adding_max_on_a_text_column_is_blocked_until_it_converts(env) -> None:  # noqa: F811

    sales, finance = codes(env)
    connection = f"c_text_{uuid.uuid4().hex[:8]}"
    with env.factory.begin() as session:
        session.add(
            DataConnection(
                id=connection,
                tenant_id=env.tenant,
                space_id=env.sid,
                name=connection,
                kind="postgresql",
                dsn=get_settings().database_url,
            )
        )
    built = dataset(env)
    built["tables"][0]["source"] |= {
        "query_context": {"connection_id": connection},
        "wide_decimals": {"name": "text"},
    }
    cubes = model(env)["native"]["cubes"]
    top = {"name": "top", "type": "max", "sql": '{CUBE}."name"'}
    defined = model(env) | {
        "native": model(env)["native"]
        | {"cubes": [cubes[0] | {"measures": [*cubes[0]["measures"], top]}]}
    }
    change = env.ok("POST", "/draft", "owner")["id"]
    put_resource(env, change, "dataset", sales, built, "owner")
    put_resource(env, change, "model", finance, defined, "owner")

    def go() -> dict:
        response = env.call("POST", f"/changes/{change}/publish", "owner", admin=True, json={})
        assert response.status_code == 200, response.text
        return response.json()

    result = go()
    assert result["state"] == "blocked", result
    [blocker] = result["blockers"]
    assert blocker["kind"] == "error" and "按文本保存的列 name" in blocker["message"]
    assert "AS DECIMAL(38, 2)" in blocker["message"]

    current = env.ok("GET", f"/changes/{change}/resources/model/{finance}", "owner")
    top["sql"] = 'CAST({CUBE}."name" AS DECIMAL(38, 2))'
    response = env.call(
        "PUT",
        f"/changes/{change}/resources/model/{finance}",
        "owner",
        json={"definition": defined, "base": current["files"]},
    )
    assert response.status_code == 200, response.text
    assert go()["state"] == "published"
