from __future__ import annotations

import pytest
from pydantic import ValidationError

from contracts.connection import WAREHOUSE_KINDS, ColumnRef, ConnectionSpec
from modules.data_platform import jdbc_drivers, warehouse


def test_clickhouse_allows_direct_query() -> None:
    assert "clickhouse" in WAREHOUSE_KINDS
    spec = ConnectionSpec(
        id="ck",
        name="ck",
        kind="clickhouse",
        dsn="clickhouse+http://u:{{secret.pw}}@ck:8123/market",
        direct_query=True,
    )
    assert spec.direct_query
    with pytest.raises(ValidationError, match="SSH"):
        ConnectionSpec(
            id="ck",
            name="ck",
            kind="clickhouse",
            dsn="clickhouse+http://u@ck:8123/market",
            direct_query=True,
            ssh={"enabled": True, "host": "jump", "username": "u"},
        )


def test_clickhouse_datasource_name_round_trips() -> None:
    name = warehouse.datasource_name("ds_eb2vuyod", "clickhouse")
    match = warehouse.DATASOURCE.fullmatch(name)
    assert match is not None and match.group(1) == "clickhouse"


@pytest.mark.parametrize(
    ("raw", "kind"),
    [
        ("LowCardinality(String)", "string"),
        ("LowCardinality(Nullable(String))", "string"),
        ("Nullable(Float64)", "decimal"),
        ("Float32", "decimal"),
        ("UInt32", "integer"),
        ("Int64", "integer"),
        ("UInt8", "integer"),
        ("Date", "date"),
        ("Date32", "date"),
        ("Nullable(Date)", "date"),
        ("DateTime", "timestamp"),
        ("DateTime('Asia/Shanghai')", "timestamp"),
        ("DateTime64(3)", "timestamp"),
        ("Decimal(18, 4)", "decimal"),
        ("Decimal64(4)", "decimal"),
        ("Bool", "boolean"),
        ("FixedString(3)", "string"),
        ("UUID", "string"),
        ("Enum8('a' = 1, 'b' = 2)", "string"),
        ("Array(String)", None),
        ("Map(String, UInt64)", None),
    ],
)
def test_clickhouse_column_types(raw: str, kind: str | None) -> None:
    assert warehouse.column_type(raw) == kind


def test_clickhouse_columns_keep_decimal_precision() -> None:
    columns, skipped = warehouse.dataset_columns(
        [
            ColumnRef(name="amount", type="Nullable(Decimal(18, 4))"),
            ColumnRef(name="tags", type="Array(String)"),
        ]
    )
    assert [(c.column, c.type, c.precision, c.scale) for c in columns] == [
        ("amount", "decimal", 18, 4)
    ]
    assert skipped == ["tags"]


def test_existing_warehouse_types_unchanged() -> None:
    for raw, kind in [
        ("bigint", "integer"),
        ("decimal(10,2)", "decimal"),
        ("datetimev2(3)", "timestamp"),
        ("datev2", "date"),
        ("varchar(20)", "string"),
        ("double", "decimal"),
    ]:
        assert warehouse.column_type(raw) == kind


def test_clickhouse_uses_builtin_driver_without_jars() -> None:
    assert jdbc_drivers.pick("clickhouse", []) == ("clickhouse", None)
    assert jdbc_drivers.pick("clickhouse", None) == ("clickhouse", None)


def test_postgresql_allows_direct_query() -> None:
    assert "postgresql" in WAREHOUSE_KINDS
    spec = ConnectionSpec(
        id="pg",
        name="pg",
        kind="postgresql",
        dsn="postgresql+psycopg://u:{{secret.pw}}@pg:5432/biz",
        direct_query=True,
    )
    assert spec.direct_query
    name = warehouse.datasource_name("pg", "postgresql")
    assert warehouse.DATASOURCE.fullmatch(name) is not None


def test_quoting_follows_the_database() -> None:
    assert warehouse.table_sql(["a", 'b"c'], "public", "t", "postgresql") == (
        'SELECT "a", "b""c" FROM "public"."t"'
    )
    assert warehouse.table_sql(["a"], "db", "t", "clickhouse") == "SELECT `a` FROM `db`.`t`"
    assert warehouse.table_sql(["a"], "", "t") == "SELECT `a` FROM `t`"
    assert not warehouse.uses_backticks("postgresql")
    assert warehouse.uses_backticks("clickhouse") and warehouse.uses_backticks("hive")
    assert warehouse.double_type("postgresql") == "DOUBLE PRECISION"
    assert warehouse.double_type("clickhouse") == "DOUBLE"


def test_postgresql_result_columns_use_type_oids() -> None:
    description = [
        ("n", 1700),
        ("d", 1082),
        ("s", 25),
        ("i", 20),
        ("f", 701),
        ("b", 16),
        ("j", 3802),
    ]
    columns, skipped = warehouse.result_columns(description, "postgresql")
    assert [(c.column, c.type) for c in columns] == [
        ("n", "decimal"),
        ("d", "date"),
        ("s", "string"),
        ("i", "integer"),
        ("f", "decimal"),
        ("b", "boolean"),
    ]
    assert skipped == ["j"]

    mysql_cols, _ = warehouse.result_columns([("d", 10)], "doris")
    assert mysql_cols[0].type == "date"


def test_postgresql_uses_builtin_driver() -> None:
    assert jdbc_drivers.pick("postgresql", []) == ("postgresql", None)


@pytest.mark.parametrize("kind", ["mysql", "oracle", "sqlserver"])
def test_rdbms_kinds_use_builtin_drivers(kind: str) -> None:
    match = warehouse.DATASOURCE.fullmatch(warehouse.datasource_name("c", kind))
    assert match is not None and match.group(1) == kind
    assert jdbc_drivers.pick(kind, []) == (kind, None)


@pytest.mark.parametrize(
    ("db_kind", "raw", "kind"),
    [
        ("mysql", "MEDIUMINT", "integer"),
        ("mysql", "YEAR", "integer"),
        ("mysql", "LONGTEXT", "string"),
        ("mysql", "DATETIME(6)", "timestamp"),
        ("mysql", "BLOB", None),
        ("oracle", "NUMBER(18, 2)", "decimal"),
        ("oracle", "VARCHAR2(20 CHAR)", "string"),
        ("oracle", "NVARCHAR2(20)", "string"),
        ("oracle", "BINARY_DOUBLE", "decimal"),
        ("oracle", "TIMESTAMP(6)", "timestamp"),
        ("oracle", "DATE", "timestamp"),
        ("oracle", "DB_TYPE_NUMBER", "decimal"),
        ("oracle", "DB_TYPE_TIMESTAMP_TZ", "timestamp"),
        ("oracle", "CLOB", None),
        ("sqlserver", "BIT", "boolean"),
        ("sqlserver", "MONEY", "decimal"),
        ("sqlserver", "NVARCHAR(50)", "string"),
        ("sqlserver", "UNIQUEIDENTIFIER", "string"),
        ("sqlserver", "datetime2(7)", "timestamp"),
        ("sqlserver", "DATETIMEOFFSET", "timestamp"),
        ("sqlserver", "smalldatetime", "timestamp"),
        ("sqlserver", "DATE", "date"),
        ("sqlserver", "TIMESTAMP", None),
        ("sqlserver", "TEXT", None),
        ("sqlserver", "VARBINARY(10)", None),
    ],
)
def test_rdbms_column_types(db_kind: str, raw: str, kind: str | None) -> None:
    assert warehouse.column_type(raw, db_kind) == kind


def test_mysql_text_results_are_strings_but_doris_stays() -> None:
    assert warehouse.result_columns([("t", 252)], "mysql")[0][0].type == "string"
    assert warehouse.result_columns([("t", 252)], "doris") == ([], ["t"])


def test_rdbms_quoting_and_double() -> None:
    assert warehouse.table_sql(["a`b"], "biz", "t", "mysql") == "SELECT `a``b` FROM `biz`.`t`"
    assert warehouse.table_sql(["Id"], "dbo", "T", "sqlserver") == 'SELECT "Id" FROM "dbo"."T"'

    assert warehouse.table_sql(["id", "MixedCase"], "dw", "fact", "oracle") == (
        'SELECT "ID" AS "id", "MixedCase" AS "MixedCase" FROM "DW"."FACT"'
    )
    assert warehouse.uses_backticks("mysql")
    assert not warehouse.uses_backticks("oracle") and not warehouse.uses_backticks("sqlserver")
    assert warehouse.double_type("mysql") == "DOUBLE"
    assert warehouse.double_type("oracle") == "DOUBLE PRECISION"
    assert warehouse.double_type("sqlserver") == "DOUBLE PRECISION"


def test_preview_limit_uses_each_dialect() -> None:
    sql = "SELECT 1 AS a -- 尾注释"
    body = f"FROM (\n{sql}\n) {warehouse.SQL_ALIAS}"
    assert warehouse.limited_sql(sql, "mysql", 11) == f"SELECT * {body} LIMIT 11"
    assert warehouse.limited_sql(sql, "oracle", 11) == f"SELECT * {body} WHERE ROWNUM <= 11"
    assert warehouse.limited_sql(sql, "sqlserver", 0) == f"SELECT TOP 0 * {body}"


def test_mysql_numeric_row_policy_drops_values_that_compare_as_zero() -> None:

    columns = [{"column": "id", "type": "integer"}, {"column": "code", "type": "string"}]
    cube = {
        "name": "fact",
        "data_source": warehouse.datasource_name("c", "mysql"),
        "dimensions": [
            {"name": "id", "sql": "{CUBE}.`id`", "type": "string"},
            {"name": "code", "sql": "{CUBE}.`code`", "type": "string"},
            {"name": "calc", "sql": "{CUBE}.`a` + 1", "type": "number"},
        ],
    }
    values = ["1", " 2.50 ", "-3", "abc", "1x", "", "１２"]
    kept = {d: warehouse.comparable_values(cube, columns, d, values) for d in ("id", "calc")}
    assert kept == {"id": ["1", "-3"], "calc": ["1", " 2.50 ", "-3"]}
    assert warehouse.comparable_values(cube, columns, "code", values) == values
    other = {**cube, "data_source": warehouse.datasource_name("c", "postgresql")}
    assert warehouse.comparable_values(other, columns, "id", values) == values


def _mysql_cube(sql: str, kind: str) -> dict:
    return {
        "name": "fact",
        "data_source": warehouse.datasource_name("c", "mysql"),
        "dimensions": [{"name": "d", "sql": sql, "type": kind}],
    }


@pytest.mark.parametrize(
    ("sql", "kind", "undecidable"),
    [
        ("IFNULL({CUBE}.`id`, 0)", "string", True),
        ("{other}.`id`", "string", True),
        ("{CUBE}.`missing`", "string", True),
        ("IFNULL({CUBE}.`id`, 0)", "number", False),
        ("{CUBE}.`id`", "string", False),
        ("{CUBE}.`code`", "string", False),
    ],
)
def test_mysql_row_policy_on_an_untyped_expression(sql: str, kind: str, undecidable: bool) -> None:

    columns = [{"column": "id", "type": "integer"}, {"column": "code", "type": "string"}]
    cube = _mysql_cube(sql, kind)
    assert warehouse.policy_dimension_undecidable(cube, columns, "d") is undecidable
    kept = warehouse.comparable_values(cube, columns, "d", ["abc", "7"])
    assert kept == (["abc", "7"] if "code" in sql else ["7"])
    elsewhere = {**cube, "data_source": warehouse.datasource_name("c", "oracle")}
    assert not warehouse.policy_dimension_undecidable(elsewhere, columns, "d")


def test_mysql_long_numbers_never_match_a_neighbour() -> None:

    columns = [{"column": "big", "type": "integer"}, {"column": "dec", "type": "decimal"}]
    long = "12345678901234567"

    def kept(sql: str, kind: str, values: list[str]) -> list[str]:
        return warehouse.comparable_values(_mysql_cube(sql, kind), columns, "d", values)

    mixed = [long, "2.5", "3.0", "1e3", "9" * 25, "1e999999999"]
    assert kept("{CUBE}.`big`", "string", mixed) == [long, "3", "1000"]
    for sql, kind in (("{CUBE}.`dec`", "string"), ("{CUBE}.`big` + 0", "number")):
        assert kept(sql, kind, [long, "123456789012345"]) == ["123456789012345"]


def test_mysql_decimals_are_limited_by_significant_digits_and_size() -> None:

    columns = [{"column": "dec", "type": "decimal"}]
    cube = _mysql_cube("{CUBE}.`dec`", "number")
    unsafe = [
        "0.12345678901234567",
        "-1.2345678901234567",
        "1234567890.123456",
        "1e-400",
        "-1e-400",
        "0." + "0" * 400 + "1",
        "1e-310",
        "1e-99999999999999999999",
        "1e99999999999999999999",
    ]
    assert warehouse.comparable_values(cube, columns, "d", unsafe) == []
    usual = ["0", "0.000000", "-0.00", "1234.50", "0.15", "0.000001", "123456789.123456"]
    usual += ["100000.000000000000", "00012.5", "1e3", "0.123456789012345", "1e-300"]
    assert warehouse.comparable_values(cube, columns, "d", usual) == usual


def test_sqlserver_integer_measures_are_promoted() -> None:

    expressions = {
        "qty": '{CUBE}."qty"',
        "price": '{CUBE}."price"',
        "calc": '{CUBE}."qty" * 2',
    }
    cube: dict = {
        "name": "fact",
        "measures": [
            {"name": f"{name}_{kind}", "type": kind, "sql": sql}
            for name, sql in expressions.items()
            for kind in ("sum", "avg", "max")
        ]
        + [{"name": "rows", "type": "count"}],
    }
    warehouse.promote_integer_measures(cube, {"qty": "integer", "price": "decimal"})
    found = {m["name"]: m.get("sql") for m in cube["measures"]}
    any_number = "({}) + CAST(0 AS DECIMAL(1, 0))".format
    assert found == {
        "qty_sum": f"({expressions['qty']}) + CAST(0 AS BIGINT)",
        "qty_avg": any_number(expressions["qty"]),
        "qty_max": expressions["qty"],
        **{f"price_{kind}": expressions["price"] for kind in ("sum", "avg", "max")},
        "calc_sum": any_number(expressions["calc"]),
        "calc_avg": any_number(expressions["calc"]),
        "calc_max": expressions["calc"],
        "rows": None,
    }


class _FakeClickHouse:
    def __init__(self, fail: Exception | None = None) -> None:
        self.fail = fail

    def close(self) -> None:
        pass

    def query(self, sql: str, **_kw: object):  # type: ignore[no-untyped-def]
        class _R:
            result_rows = [("a", "Int32")]

        return _R()

    def raw_stream(self, sql: str, **_kw: object):  # type: ignore[no-untyped-def]
        import contextlib
        import io

        import pyarrow as pa

        if self.fail is not None:
            raise self.fail
        sink = io.BytesIO()
        table = pa.table({"a": pa.array([1, 2], pa.int32())})
        with pa.ipc.new_stream(sink, table.schema) as writer:
            writer.write_table(table)
        sink.seek(0)
        return contextlib.nullcontext(sink)


def _run_clickhouse(monkeypatch: pytest.MonkeyPatch, client: _FakeClickHouse, consume) -> None:  # type: ignore[no-untyped-def]
    import clickhouse_connect
    from sqlalchemy import create_engine

    from modules.data_platform import connection as db_engine

    monkeypatch.setattr(clickhouse_connect, "get_client", lambda **_kw: client)
    spec = ConnectionSpec(
        id="ck", name="ck", kind="clickhouse", dsn="clickhouse+http://u@ck:8123/db"
    )
    engine = create_engine("clickhouse+http://u@ck:8123/db")
    db_engine._clickhouse_batches(engine, spec, "SELECT 1 AS a", consume)


def test_clickhouse_batches_pass_control_signals_through(monkeypatch: pytest.MonkeyPatch) -> None:

    from core.duckdb_sandbox import QueryCancelledError, QueryTimeoutError
    from modules.data_platform.connection import FetchLimitReachedError

    for signal in (
        FetchLimitReachedError("只核对结构"),
        QueryCancelledError("x"),
        QueryTimeoutError("x"),
    ):

        def consume(_table, signal=signal):  # type: ignore[no-untyped-def]
            raise signal

        with pytest.raises(type(signal)):
            _run_clickhouse(monkeypatch, _FakeClickHouse(), consume)


def test_clickhouse_batches_still_wrap_driver_errors(monkeypatch: pytest.MonkeyPatch) -> None:
    from contracts.errors import InvalidRequestError

    seen = []
    _run_clickhouse(monkeypatch, _FakeClickHouse(), lambda t: seen.append(t.num_rows))
    assert seen == [2]
    with pytest.raises(InvalidRequestError, match="查询失败"):
        _run_clickhouse(
            monkeypatch, _FakeClickHouse(RuntimeError("Code: 60. Unknown table")), print
        )


class _RecordingClickHouse(_FakeClickHouse):
    def __init__(self, bare: bool = False) -> None:
        super().__init__()
        self.bare = bare
        self.sent: list[str] = []
        self.described: list[tuple[str, dict]] = []

    def query(self, sql: str, **kw: object):  # type: ignore[no-untyped-def]
        self.described.append((sql, dict(kw)))
        return super().query(sql)

    def raw_stream(self, sql: str, **kw: object):  # type: ignore[no-untyped-def]
        import contextlib
        import io

        import pyarrow as pa

        self.sent.append(sql)
        if not sql.endswith("LIMIT 0"):
            return super().raw_stream(sql, **kw)
        sink = io.BytesIO()
        if not self.bare:
            pa.ipc.new_stream(sink, pa.schema([("a", pa.int32())])).close()
        sink.seek(0)
        return contextlib.nullcontext(sink)


def _clickhouse_structure(monkeypatch: pytest.MonkeyPatch, client: _FakeClickHouse, sql: str):  # type: ignore[no-untyped-def]
    import clickhouse_connect
    from sqlalchemy import create_engine

    from modules.data_platform import connection as db_engine

    monkeypatch.setattr(clickhouse_connect, "get_client", lambda **_kw: client)
    dsn = "clickhouse+http://u@ck:8123/db"
    spec = ConnectionSpec(id="ck", name="ck", kind="clickhouse", dsn=dsn)
    seen: list = []
    db_engine.for_each_batch_on(
        create_engine(dsn), spec, sql, consume=seen.append, first_batch_rows=1, schema_only=True
    )
    return seen


def test_clickhouse_structure_check_never_sends_the_sql_to_fetch(
    monkeypatch: pytest.MonkeyPatch,
) -> None:

    import pyarrow as pa

    client = _RecordingClickHouse()

    sql = "SELECT a FROM t WHERE b IN (SELECT b FROM u) GROUP BY a -- 尾注释\n;"
    seen = _clickhouse_structure(monkeypatch, client, sql)
    assert [
        (q.startswith("DESCRIBE TABLE (SELECT a FROM t"), kw.get("settings"))
        for q, kw in client.described
    ] == [(True, {"max_execution_time": 30})], client.described
    assert client.described[0][0].endswith("\n)")
    assert client.sent == [
        "SELECT `a` FROM (SELECT CAST(defaultValueOfTypeName('Int32'), 'Int32') AS `a`) LIMIT 0"
    ]
    assert [(t.num_rows, t.schema) for t in seen] == [(0, pa.schema([("a", pa.int32())]))]


def test_clickhouse_column_names_escape_backslash_before_backtick() -> None:

    from modules.data_platform.connection import _ck_name

    assert _ck_name("a\\b") == "`a\\\\b`"
    assert _ck_name("end\\") == "`end\\\\`"
    assert _ck_name("x`y\\") == "`x``y\\\\`"


def test_clickhouse_read_only_account_sends_no_read_only_settings(
    monkeypatch: pytest.MonkeyPatch,
) -> None:

    class _Def:
        readonly = 1

    client = _RecordingClickHouse()
    client.server_settings = {  # type: ignore[attr-defined]
        "max_execution_time": _Def(),
        "allow_suspicious_low_cardinality_types": _Def(),
    }
    seen: list = []

    def raw_stream(sql: str, **kw: object):  # type: ignore[no-untyped-def]
        seen.append(kw.get("settings"))
        return _RecordingClickHouse.raw_stream(client, sql, **kw)

    client.raw_stream = raw_stream  # type: ignore[method-assign]
    _clickhouse_structure(monkeypatch, client, "SELECT a FROM t")
    assert [kw.get("settings") for _q, kw in client.described] == [{}]
    assert seen == [{}]


def test_clickhouse_structure_check_fails_instead_of_running_the_sql(
    monkeypatch: pytest.MonkeyPatch,
) -> None:

    from contracts.errors import InvalidRequestError

    client = _RecordingClickHouse(bare=True)
    with pytest.raises(InvalidRequestError, match="查询失败"):
        _clickhouse_structure(monkeypatch, client, "SELECT a FROM t")
    assert len(client.sent) == 1 and "FROM t" not in client.sent[0], client.sent


def test_clickhouse_fetch_without_structure_flag_is_unchanged(
    monkeypatch: pytest.MonkeyPatch,
) -> None:

    client = _RecordingClickHouse()
    _run_clickhouse(monkeypatch, client, lambda _t: None)
    assert len(client.sent) == 1 and "LIMIT" not in client.sent[0], client.sent


def test_clickhouse_legacy_server_times_are_converted_here(
    monkeypatch: pytest.MonkeyPatch,
) -> None:

    import contextlib
    import datetime as dt
    import io

    import pyarrow as pa

    class _Old(_FakeClickHouse):
        server_version = "20.8.9.6"
        server_tz = "Asia/Shanghai"
        sent = ""

        def query(self, sql: str, **_kw: object):  # type: ignore[no-untyped-def]
            class _R:
                result_rows = [("t", "Nullable(DateTime)"), ("d", "Date"), ("n", "UInt32")]

            return _R()

        def raw_stream(self, sql: str, **_kw: object):  # type: ignore[no-untyped-def]
            self.sent = sql
            table = pa.table(
                {
                    "t": pa.array([1777029041, None], pa.uint32()),
                    "d": pa.array([20567, 0], pa.uint16()),
                    "n": pa.array([7, 8], pa.uint32()),
                }
            )
            sink = io.BytesIO()
            with pa.ipc.new_stream(sink, table.schema) as writer:
                writer.write_table(table)
            sink.seek(0)
            return contextlib.nullcontext(sink)

    client, seen = _Old(), []
    _run_clickhouse(monkeypatch, client, seen.append)
    assert "toDateTime64" not in client.sent and "toDate32" not in client.sent
    table = seen[0]
    assert table.schema.field("t").type == pa.timestamp("s", tz="Asia/Shanghai")
    assert table.column("t")[0].as_py().isoformat() == "2026-04-24T19:10:41+08:00"
    assert table.column("t")[1].as_py() is None
    assert table.column("d").to_pylist() == [dt.date(2026, 4, 24), dt.date(1970, 1, 1)]

    assert table.schema.field("n").type == pa.uint32()


def test_clickhouse_legacy_datetime64_matches_new_servers(
    monkeypatch: pytest.MonkeyPatch,
) -> None:

    import contextlib
    import datetime as dt
    import io

    import pyarrow as pa

    class _Old(_FakeClickHouse):
        server_version = "20.8.9.6"
        server_tz = "Asia/Shanghai"
        sent = ""

        def query(self, sql: str, **_kw: object):  # type: ignore[no-untyped-def]
            class _R:
                result_rows = [
                    ("ms", "DateTime64(3)"),
                    ("us", "Nullable(DateTime64(6, 'UTC'))"),
                    ("s", "DateTime64(0)"),
                ]

            return _R()

        def raw_stream(self, sql: str, **_kw: object):  # type: ignore[no-untyped-def]
            self.sent = sql

            table = pa.table(
                {
                    "ms": pa.array([-152420032877, 1772571967123], pa.int64()),
                    "us": pa.array([None, 1772571967123456], pa.int64()),
                    "s": pa.array([0, 1772571967000], pa.int64()),
                }
            )
            sink = io.BytesIO()
            with pa.ipc.new_stream(sink, table.schema) as writer:
                writer.write_table(table)
            sink.seek(0)
            return contextlib.nullcontext(sink)

    client, seen = _Old(), []
    _run_clickhouse(monkeypatch, client, seen.append)
    assert "toUnixTimestamp64Milli(`ms`) AS `ms`" in client.sent
    assert "toUnixTimestamp64Micro(`us`) AS `us`" in client.sent
    assert "toUnixTimestamp64Milli(`s`) AS `s`" in client.sent
    table = seen[0]
    shanghai = dt.timezone(dt.timedelta(hours=8))
    assert table.schema.field("ms").type == pa.timestamp("ms", tz="Asia/Shanghai")
    assert table.schema.field("us").type == pa.timestamp("us", tz="UTC")
    assert table.schema.field("s").type == pa.timestamp("s", tz="Asia/Shanghai")
    assert table.column("ms")[0].as_py() == dt.datetime(1965, 3, 4, 5, 6, 7, 123000, shanghai)
    assert table.column("us").to_pylist()[0] is None
    assert table.column("us")[1].as_py() == dt.datetime(2026, 3, 3, 21, 6, 7, 123456, dt.UTC)
    assert table.column("s")[1].as_py() == dt.datetime(2026, 3, 4, 5, 6, 7, tzinfo=shanghai)


def test_clickhouse_new_servers_keep_datetime64_as_is() -> None:
    from modules.data_platform.connection import _clickhouse_column

    assert _clickhouse_column("t", "Nullable(DateTime64(3))") == "`t`"


@pytest.mark.parametrize("kind", ["Array(DateTime64(3))", "Map(String, DateTime64(6, 'UTC'))"])
def test_clickhouse_legacy_nested_datetime64_names_the_column(kind: str) -> None:
    from contracts.errors import InvalidRequestError
    from modules.data_platform.connection import _clickhouse_column

    with pytest.raises(InvalidRequestError) as caught:
        _clickhouse_column("events", kind, legacy=True)
    assert f"events（{kind}）" in str(caught.value) and "数据集 SQL" in str(caught.value)
    assert _clickhouse_column("events", kind) == "`events`"


def test_clickhouse_narrow_decimals_read_back_exactly(monkeypatch: pytest.MonkeyPatch) -> None:

    import contextlib
    import io
    import struct
    from decimal import Decimal

    import pyarrow as pa

    values = [50000000, -12345, 0, None, 99999999999999999]

    class _Old(_FakeClickHouse):
        server_version = "20.8.9.6"
        server_tz = "UTC"
        sent = ""

        def query(self, sql: str, **_kw: object):  # type: ignore[no-untyped-def]
            class _R:
                result_rows = [("a", "Nullable(Decimal(18, 2))"), ("b", "Decimal(9, 4)")]

            return _R()

        def raw_stream(self, sql: str, **_kw: object):  # type: ignore[no-untyped-def]
            self.sent = sql
            valid = pa.array([v is not None for v in values]).buffers()[1]
            if "toDecimal128(`a`, 2)" in sql:
                a = pa.array(
                    [None if v is None else Decimal(v).scaleb(-2) for v in values],
                    pa.decimal128(38, 2),
                )
            else:
                packed = struct.pack("<5q", *(v or 0 for v in values)) + bytes(40)
                a = pa.Array.from_buffers(pa.decimal128(18, 2), 5, [valid, pa.py_buffer(packed)])
            b_type = pa.decimal128(38, 4) if "toDecimal128(`b`, 4)" in sql else pa.decimal128(9, 4)
            b = pa.array([Decimal("-1.5")] * 5, b_type)
            table = pa.table({"a": a, "b": b})
            sink = io.BytesIO()
            with pa.ipc.new_stream(sink, table.schema) as writer:
                writer.write_table(table)
            sink.seek(0)
            return contextlib.nullcontext(sink)

    client, seen = _Old(), []
    _run_clickhouse(monkeypatch, client, seen.append)
    table = seen[0]
    assert table.schema.field("a").type == pa.decimal128(18, 2)
    assert table.schema.field("b").type == pa.decimal128(9, 4)
    assert table.column("a").to_pylist() == [
        None if v is None else Decimal(v).scaleb(-2) for v in values
    ]
    assert table.column("b").to_pylist() == [Decimal("-1.5000")] * 5


def test_clickhouse_wide_and_nested_decimals_are_sent_as_is() -> None:
    from modules.data_platform.connection import _clickhouse_column

    assert _clickhouse_column("a", "Decimal(38, 2)") == "`a`"
    assert _clickhouse_column("a", "Array(Decimal(18, 2))") == "`a`"
    assert _clickhouse_column("a", "LowCardinality(Nullable(Decimal(9, 2)))") == (
        "toDecimal128(`a`, 2) AS `a`"
    )
    assert _clickhouse_column("ip", "IPv4", legacy=True) == "IPv4NumToString(`ip`) AS `ip`"
    assert _clickhouse_column("ip", "IPv6") == "IPv6NumToString(`ip`) AS `ip`"

    assert _clickhouse_column("a", "SimpleAggregateFunction(sum, Decimal(18, 2))") == (
        "toDecimal128(`a`, 2) AS `a`"
    )
    assert _clickhouse_column("a", "SimpleAggregateFunction(quantile(0.5), Nullable(IPv4))") == (
        "IPv4NumToString(`a`) AS `a`"
    )
    assert (
        _clickhouse_column("t", "SimpleAggregateFunction(max, DateTime('UTC'))", legacy=True)
        == "`t`"
    )
    assert (
        _clickhouse_column("m", "SimpleAggregateFunction(sumMap, Array(Int8), Array(Int64))")
        == "`m`"
    )


def test_clickhouse_narrow_decimals_keep_values_wider_than_declared() -> None:

    from decimal import Decimal

    import pyarrow as pa
    import pyarrow.parquet as pq

    from modules.data_platform.connection import InvalidRequestError, _clickhouse_narrow_decimals

    def narrowed(kind: str, values: list[Decimal | None]) -> list[Decimal | None]:
        table = pa.table({"x": pa.array(values, pa.decimal128(38, 2))})
        out = _clickhouse_narrow_decimals(table, {"x": kind})
        sink = pa.BufferOutputStream()
        pq.write_table(out, sink)
        assert pq.read_table(pa.BufferReader(sink.getvalue())).column("x").to_pylist() == values
        return out.column("x").to_pylist()

    for kind, edge in (
        ("Decimal(9, 2)", "21474836.47"),
        ("SimpleAggregateFunction(sum, Decimal(18, 2))", "92233720368547758.07"),
        ("Decimal(10, 2)", "5000000000.00"),
        ("Decimal(10, 2)", "5497558138.87"),
    ):
        values = [Decimal(edge), -Decimal(edge), None]
        assert narrowed(kind, values) == values
    assert narrowed("Decimal(10, 2)", [Decimal("-5497558138.88")]) == [Decimal("-5497558138.88")]
    for value in ("6000000000.00", "5497558138.88", "-5497558138.89"):
        with pytest.raises(
            InvalidRequestError, match=r"列 x（Decimal\(10, 2\)）有超出声明位数的值"
        ):
            narrowed("Decimal(10, 2)", [Decimal("1.00"), Decimal(value)])


@pytest.mark.parametrize(
    ("kind", "nested", "words"),
    [
        ("Int128", True, "128 / 256 位整数"),
        ("Nullable(UInt256)", True, "128 / 256 位整数"),
        ("Array(Decimal(18, 2))", False, "21.8 以前"),
        ("Tuple(String, Decimal(9, 4))", False, "21.8 以前"),
        ("Map(String, Int64)", False, "21.8 以前"),
    ],
)
def test_clickhouse_columns_that_cannot_be_read_right_name_the_column(
    kind: str, nested: bool, words: str
) -> None:

    from contracts.errors import InvalidRequestError
    from modules.data_platform.connection import _clickhouse_column

    with pytest.raises(InvalidRequestError) as caught:
        _clickhouse_column("x", kind, nested=nested)
    assert f"x（{kind}）" in str(caught.value) and words in str(caught.value)
