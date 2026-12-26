from __future__ import annotations

from types import SimpleNamespace
from typing import Any

import pytest

from contracts.connection import ColumnRef, TableDetail, TableRef
from contracts.dataset import DatasetColumn
from contracts.dataset_collection import DatasetTableEntry, SqlSource
from modules.data_platform import preparation_sql

COMMENTS = {
    ("archive", "orders"): {"id": "订单号", "amount": "金额（元）", "region": "下单地区"},
    ("archive", "customers"): {"id": "客户号", "region": "下单地区", "level": "客户等级"},
}


@pytest.fixture
def described(monkeypatch: pytest.MonkeyPatch) -> list[tuple[str, str]]:
    calls: list[tuple[str, str]] = []
    monkeypatch.setattr(
        preparation_sql.repository,
        "get_connection",
        lambda session, connection_id: SimpleNamespace(kind="impala", default_schema=""),
    )
    spec = SimpleNamespace(query_timeout=60, model_copy=lambda update: spec)
    monkeypatch.setattr(
        preparation_sql.external_sql, "_prepare", lambda session, items: [(items[0], spec, "dsn")]
    )

    def describe(_spec: Any, _dsn: str, *, table: str, schema: str, sample: bool) -> TableDetail:
        assert sample is False, "读备注不能顺带取样读数据"
        calls.append((schema, table))
        return TableDetail(
            table=TableRef(schema_name=schema, name=table),
            columns=[
                ColumnRef(name=name, type="string", comment=comment)
                for name, comment in COMMENTS[(schema, table)].items()
            ],
            sample=[],
        )

    monkeypatch.setattr(preparation_sql.db_engine, "describe", describe)
    return calls


def _entry(sql: str, *, connection: bool = True) -> DatasetTableEntry:
    return DatasetTableEntry(
        id="t",
        name="表",
        source=SqlSource(
            sql=sql,
            **(
                {"query_context": {"connection_id": "dw", "schema_name": "archive"}}
                if connection
                else {}
            ),
        ),
    )


def _columns(*names: str, described: dict[str, str] | None = None) -> list[DatasetColumn]:
    return [
        DatasetColumn(column=name, type="string", description=(described or {}).get(name, ""))
        for name in names
    ]


def _descriptions(columns: list[DatasetColumn]) -> dict[str, str]:
    return {c.column: c.description for c in columns}


def test_星号查询按列名带上备注_已有说明不动(described) -> None:
    columns = preparation_sql.with_source_comments(
        object(),
        _entry("SELECT * FROM orders WHERE region = 'east'"),
        _columns("id", "amount", "region", described={"region": "已经写好的说明"}),
    )
    assert _descriptions(columns) == {
        "id": "订单号",
        "amount": "金额（元）",
        "region": "已经写好的说明",
    }
    assert described == [("archive", "orders")]


def test_改名跟着原列走_两张表同名列备注不一致就不带(described) -> None:
    columns = preparation_sql.with_source_comments(
        object(),
        _entry(
            "SELECT o.amount AS amt, o.id, c.level, region "
            "FROM orders o JOIN customers c ON o.id = c.id"
        ),
        _columns("amt", "id", "level", "region"),
    )

    assert _descriptions(columns) == {
        "amt": "金额（元）",
        "id": "",
        "level": "客户等级",
        "region": "下单地区",
    }
    assert sorted(described) == [("archive", "customers"), ("archive", "orders")]


def test_CTE名不当物理表去读(described) -> None:
    preparation_sql.with_source_comments(
        object(),
        _entry("WITH recent AS (SELECT * FROM orders) SELECT * FROM recent"),
        _columns("id"),
    )
    assert described == [("archive", "orders")]


def test_平台来源的SQL表不读源库(described) -> None:
    columns = preparation_sql.with_source_comments(
        object(), _entry("SELECT 1 AS id", connection=False), _columns("id")
    )
    assert _descriptions(columns) == {"id": ""}
    assert described == []


def test_读不到备注时列原样返回_构建不受影响(described, monkeypatch) -> None:
    def broken(*_args: Any, **_kwargs: Any) -> TableDetail:
        raise RuntimeError("源库连不上")

    monkeypatch.setattr(preparation_sql.db_engine, "describe", broken)
    columns = preparation_sql.with_source_comments(
        object(), _entry("SELECT * FROM orders"), _columns("id")
    )
    assert _descriptions(columns) == {"id": ""}
