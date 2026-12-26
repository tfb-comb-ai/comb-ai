from __future__ import annotations

from contracts.flow import TransformConfig
from modules.flow.pushdown import DIALECTS, compile_chain, transpile


def test_三家方言各自的标识符引号都对() -> None:

    src = 'SELECT "symbol" FROM "bars_1d" WHERE "market" = \'cn\''
    assert "`symbol`" in (transpile(src, kind="mysql") or "")
    assert '"symbol"' in (transpile(src, kind="postgresql") or "")
    assert '"symbol"' in (transpile(src, kind="clickhouse") or "")


def test_类型名也要翻() -> None:

    out = transpile('SELECT CAST("x" AS DECIMAL(38,10)) FROM "t"', kind="clickhouse")
    assert out is not None and "Decimal(38, 10)" in out


def test_没验过的库不下推() -> None:

    assert transpile('SELECT 1 FROM "t"', kind="oracle") is None
    assert transpile('SELECT 1 FROM "t"', kind="duckdb") is None
    assert set(DIALECTS) == {"postgresql", "kingbase", "mysql", "tidb", "clickhouse"}


def test_翻不动要返回_None_而不是原样透传() -> None:

    assert transpile("这不是 SQL", kind="mysql") is None


def test_转换节点引用上游的两种写法都接得上() -> None:

    for body in ('SELECT * FROM "input"', 'SELECT * FROM "取数"'):
        out = compile_chain(
            kind="clickhouse",
            source_sql='SELECT * FROM "bars_1d"',
            source_label="取数",
            transforms=[("t", TransformConfig(mode="sql", sql=body))],
        )
        assert out is not None and "bars_1d" in out


def test_多个转换节点串成一条() -> None:
    chain = compile_chain(
        kind="postgresql",
        source_sql='SELECT * FROM "t"',
        source_label="取数",
        transforms=[
            ("a", TransformConfig(mode="sql", sql='SELECT * FROM "input" WHERE "x" > 1')),
            ("b", TransformConfig(mode="sql", sql='SELECT count(*) AS n FROM "input"')),
        ],
    )
    assert chain is not None
    assert chain.count("WITH") >= 1 and "count(*)" in chain.lower()


def test_空的转换不下推() -> None:

    assert (
        compile_chain(
            kind="mysql",
            source_sql="SELECT 1",
            source_label="取数",
            transforms=[("t", TransformConfig(mode="sql", sql="   "))],
        )
        is None
    )


def test_不认识的函数不下推() -> None:

    assert transpile('SELECT toYYYYMM("d") FROM "t"', kind="mysql") is None
    assert transpile('SELECT from_unixtime_weird("x") FROM "t"', kind="postgresql") is None

    assert transpile('SELECT count(*), sum("a") FROM "t"', kind="mysql") is not None


def test_不是一条查询就不下推() -> None:

    assert transpile("这不是 SQL", kind="mysql") is None
    assert transpile("DELETE FROM t", kind="mysql") is None
