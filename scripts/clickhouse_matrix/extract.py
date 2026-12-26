







import json
import sys

import clickhouse_connect
import pyarrow as pa
from sqlalchemy import create_engine

from contracts.connection import ConnectionSpec
from modules.data_platform import connection

FIXTURE = [
    "DROP TABLE IF EXISTS d64",
    "CREATE TABLE d64 (id UInt32, a DateTime64(3), b DateTime64(6, 'Asia/Shanghai'), n Nullable(DateTime64(3)),"
    " z DateTime64(0), u DateTime64(6, 'UTC'), s1 DateTime64(1), s4 DateTime64(4, 'Asia/Shanghai'),"
    " s9 Nullable(DateTime64(9)), dt DateTime, d Date) ENGINE = MergeTree ORDER BY id",
    "INSERT INTO d64 SELECT number, toDateTime64(-152420032.877 + number * 86400.001, 3),"
    " toDateTime64(1772571967.123456 + number * 0.000001, 6, 'Asia/Shanghai'),"
    " if(number % 3 = 0, NULL, toDateTime64(-1.5 + number, 3)), toDateTime64(1772571967 + number, 0),"
    " toDateTime64(1772571967.654321, 6, 'UTC'), toDateTime64(-152420032.8 + number, 1),"
    " toDateTime64('2026-03-04 05:06:07.1234', 4, 'Asia/Shanghai'),"
    " if(number = 2, NULL, toDateTime64('2026-03-04 05:06:07.123456789', 9)),"
    " toDateTime(1772571967), toDate('2026-03-04') FROM numbers(5)",
]
NUMS = [
    "DROP TABLE IF EXISTS nums",
    "CREATE TABLE nums (id UInt32, a Decimal32(2), b Decimal(9, 9), c Decimal(18, 2), d Decimal(18, 0),"
    " e Decimal(38, 2), n Nullable(Decimal(18, 6)), ip4 IPv4, ip6 IPv6, nip Nullable(IPv4))"
    " ENGINE = MergeTree ORDER BY id",

    "INSERT INTO nums SELECT number, (toDecimal64(toInt64(number * 7919 % 1999999999) - 999999999, 0)"
    " * toDecimal64('0.01', 2)), toDecimal64(toInt64(number * 7919 % 1999999999) - 999999999, 0)"
    " * toDecimal64('0.000000001', 9), toDecimal64(toInt64(number * 104729) - 3000000000, 0)"
    " * toDecimal64('0.01', 2), toDecimal64(toInt64(number) - 35000, 0), toDecimal128(toInt64(number) - 35000, 2),"
    " if(number % 3 = 0, NULL, toDecimal64(toInt64(number) - 35000, 0) * toDecimal64('0.000001', 6)),"
    " toIPv4(IPv4NumToString(toUInt32(167772160 + number))), toIPv6('2001:db8::1'), if(number % 2 = 0, NULL, toIPv4('10.0.0.1'))"
    " FROM numbers(70000)",
    "INSERT INTO nums VALUES (70000, toDecimal32('9999999.99', 2), toDecimal32('-0.999999999', 9),"
    " toDecimal64('-9999999999999999.99', 2), toDecimal64('999999999999999999', 0),"
    " toDecimal128('-999999999999999999999999999999999999.99', 2), NULL, toIPv4('0.0.0.0'), toIPv6('::'), NULL),"
    " (70001, 0, 0, 0, 0, 0, 0, toIPv4('255.255.255.255'), toIPv6('ffff::1'), toIPv4('198.51.100.1'))",
]


AGG = [
    "DROP TABLE IF EXISTS agg",
    "CREATE TABLE agg (id UInt32, s SimpleAggregateFunction(max, Decimal(18, 2)),"
    " t SimpleAggregateFunction(max, DateTime), ip SimpleAggregateFunction(anyLast, IPv4))"
    " ENGINE = AggregatingMergeTree ORDER BY id",
    "INSERT INTO agg SELECT number % 3, toDecimal64(toInt64(number) - 5000, 0) * toDecimal64('0.01', 2),"
    " toDateTime(1772571967 + number), toIPv4(IPv4NumToString(toUInt32(167772160 + number))) FROM numbers(9)",
]


def fetch(host: str, fixture: list[str], table: str) -> pa.Table:
    client = clickhouse_connect.get_client(host=host)
    for statement in fixture:
        client.command(statement)
    dsn = f"clickhouse+http://default@{host}:8123/default"
    spec = ConnectionSpec(id="ck", name="ck", kind="clickhouse", dsn=dsn)
    seen: list[pa.Table] = []
    connection._clickhouse_batches(create_engine(dsn), spec, f"SELECT * FROM {table} ORDER BY id", seen.append)
    return pa.concat_tables(seen)


def main(old: str, ref: str) -> None:
    compare(old, ref, FIXTURE, "d64")
    compare(old, ref, NUMS, "nums")
    compare(old, ref, AGG, "agg FINAL")
    for host, label in ((old, "老库"), (ref, "对照库")):
        for name, sql in STRUCTURE.items():
            structure(host, f"{label} {name}", sql)



STRUCTURE = {
    "GROUP BY 数值": "SELECT id % 7 AS k, sum(c) AS s, max(e) AS e, any(n) AS n, count() AS rows, any(ip4) AS ip4,"
    " any(ip6) AS ip6 FROM nums GROUP BY k ORDER BY k",
    "GROUP BY 时间": "SELECT d, max(a) AS a, max(b) AS b, any(n) AS n, max(z) AS z, max(dt) AS dt, any(s9) AS s9"
    " FROM d64 GROUP BY d ORDER BY d LIMIT 3",
    "聚合表": "SELECT * FROM agg FINAL",
    "全部类型": "SELECT * FROM d64 JOIN nums USING id",
    "IN 子查询": "SELECT id % 7 AS k, sum(c) AS s FROM nums WHERE id IN (SELECT id FROM nums WHERE c > 0) GROUP BY k",
    "标量子查询": "SELECT id, (SELECT max(e) FROM nums) AS top FROM nums",
}


def structure(host: str, name: str, sql: str) -> None:
    dsn = f"clickhouse+http://default@{host}:8123/default"
    spec = ConnectionSpec(id="ck", name="ck", kind="clickhouse", dsn=dsn)
    row = {"name": f"只要结构 {name}"}
    try:
        full: list[pa.Table] = []
        connection._clickhouse_batches(create_engine(dsn), spec, sql, full.append)
        bare: list[pa.Table] = []
        connection._clickhouse_batches(create_engine(dsn), spec, sql, bare.append, schema_only=True)
        got, want = pa.concat_tables(bare), pa.concat_tables(full)
        row["pass"] = got.num_rows == 0 and want.num_rows > 0 and got.schema.equals(want.schema)
        if not row["pass"]:
            row.update(got=[got.num_rows, str(got.schema)], want=[want.num_rows, str(want.schema)])
    except Exception as exc:  # noqa: BLE001
        row.update({"pass": False, "error": str(exc)[:300]})
    print(json.dumps(row, ensure_ascii=False))


def compare(old: str, ref: str, fixture: list[str], table: str) -> None:
    try:
        got, want = fetch(old, fixture, table), fetch(ref, fixture, table)
    except Exception as exc:  # noqa: BLE001
        print(json.dumps({"name": f"取数 {table} 整张表", "pass": False, "error": str(exc)[:300]}, ensure_ascii=False))
        return
    for field in want.schema:
        name = field.name

        types = str(got.schema.field(name).type) == str(field.type)

        text = lambda t: t.column(name).combine_chunks().to_string()  # noqa: E731

        row = {"name": f"取数 {table.split()[0]}.{name}（{field.type}）"}
        try:
            values = text(got) == text(want) if table == "d64" else got[name].to_pylist() == want[name].to_pylist()
            row["pass"] = types and values
            if not row["pass"]:
                row.update(got=[str(got.schema.field(name).type), text(got)], want=[str(field.type), text(want)])
        except UnicodeDecodeError as exc:
            row.update({"pass": False, "error": str(exc)})
        print(json.dumps(row, ensure_ascii=False))


if __name__ == "__main__":
    main(*sys.argv[1:3])
