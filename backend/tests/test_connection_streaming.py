from __future__ import annotations

from contextlib import contextmanager
from decimal import Decimal
from types import SimpleNamespace

import duckdb
import pyarrow as pa
import pyarrow.parquet as pq
import pytest
from impala.hiveserver2 import HiveServer2Cursor

from contracts.connection import ConnectionSpec
from contracts.errors import InvalidRequestError
from core.duckdb_sandbox import QueryCancelledError, QueryTimeoutError
from modules.data_platform import connection


class _Cursor(HiveServer2Cursor):
    def __init__(self, rows, *, description=None, pending=1):
        super().__init__(SimpleNamespace())
        self._description = description or [("amount", "DECIMAL", None, None, 38, 6, True)]
        self.rows = list(rows)
        self.pending = pending
        self.polls = 0
        self.sql = None
        self.fetches = []
        self.closed = False
        self.cancelled = False

    def execute_async(self, sql):
        self.sql = sql

    def is_executing(self):
        self.polls += 1
        return self.pending is None or self.polls <= self.pending

    def fetchmany(self, size):
        self.fetches.append((size, self.arraysize, self.buffersize))
        fetched, self.rows = self.rows[:size], self.rows[size:]
        return fetched

    def cancel_operation(self):
        self.cancelled = True

    def close(self):
        self.closed = True


class _Result:
    def __init__(self, cursor):
        self.cursor = cursor

    def keys(self):
        return [column[0] for column in self.cursor.description]

    def fetchmany(self, size):
        return self.cursor.fetchmany(size)


class _Engine:
    def __init__(self, cursor):
        self.cursor = cursor
        self.options = None
        self.closed = False

    @contextmanager
    def connect(self):
        yield SimpleNamespace(
            connection=SimpleNamespace(
                driver_connection=SimpleNamespace(cursor=lambda: self.cursor)
            ),
            execution_options=self._options,
        )
        self.closed = True

    def _options(self, **options):
        self.options = options

        def execute(sql):
            self.cursor.sql = str(sql)
            return _Result(self.cursor)

        return SimpleNamespace(execute=execute)


def _spec(kind="impala"):
    scheme = {
        "hive": "impala",
        "spark": "impala",
        "sqlserver": "mssql",
        "tidb": "mysql",
        "doris": "mysql",
        "starrocks": "mysql",
    }.get(kind, kind)
    return ConnectionSpec(
        id="warehouse", name="warehouse", kind=kind, dsn=f"{scheme}://warehouse/dw"
    )


@pytest.mark.parametrize("kind", ["impala", "hive", "spark"])
def test_hs2_binary_rpc_socket_timeout_is_finite(kind):
    spec = _spec(kind).model_copy(update={"query_timeout": 7})
    assert connection._connect_args(spec)["timeout"] == 7


@pytest.mark.parametrize("secure", [False, True])
def test_hs2_http_transport_has_timeout_before_first_cursor(monkeypatch, secure):
    import ssl

    from impala import _thrift_api
    from thrift.transport.TTransport import TBufferedTransport

    calls = []

    class HttpConnection:
        def __init__(self, host, port, *, timeout, context=None):
            calls.append((timeout, context))

        def close(self):
            pass

    monkeypatch.setattr(_thrift_api.http_client, "HTTPConnection", HttpConnection)
    monkeypatch.setattr(_thrift_api.http_client, "HTTPSConnection", HttpConnection)
    monkeypatch.setattr(_thrift_api.urllib.request, "getproxies", lambda: {})
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT) if secure else None
    transport = _thrift_api.ImpalaHttpClient(
        f"{'https' if secure else 'http'}://warehouse/query", ssl_context=context
    )

    def headers(cookie_header, has_auth_cookie):
        return {"Authorization": "test-placeholder"}

    transport.setGetCustomHeadersFunc(headers)
    transport.open()
    buffered = TBufferedTransport(transport)
    raw = SimpleNamespace(
        default_db="dw",
        rollback=lambda: None,
        service=SimpleNamespace(client=SimpleNamespace(_iprot=SimpleNamespace(trans=buffered))),
    )
    spec = _spec().model_copy(update={"query_timeout": 7})
    engine = connection.build_engine(spec, spec.dsn)
    try:
        for on_connect in engine.pool.dispatch.connect:
            on_connect(raw, None)
        assert calls[-1] == (7.0, context)
        assert buffered._TBufferedTransport__trans is transport
        assert transport._ImpalaHttpClient__get_custom_headers_func is headers
    finally:
        engine.dispose()


@pytest.mark.parametrize("buffered", [False, True])
def test_hs2_http_timeout_hook_never_reopens_binary_socket(monkeypatch, buffered):
    from thrift.transport.TSocket import TSocket
    from thrift.transport.TTransport import TBufferedTransport

    calls = []
    socket = TSocket("warehouse", 21050)
    monkeypatch.setattr(socket, "close", lambda: calls.append("close"))
    monkeypatch.setattr(socket, "setTimeout", lambda ms: calls.append(("timeout", ms)))
    monkeypatch.setattr(socket, "open", lambda: calls.append("open"))
    transport = TBufferedTransport(socket) if buffered else socket
    raw = SimpleNamespace(
        service=SimpleNamespace(client=SimpleNamespace(_iprot=SimpleNamespace(trans=transport)))
    )
    connection._hs2_http_timeout(raw, 7)
    assert calls == []


@pytest.mark.parametrize("kind", ["impala", "hive", "spark"])
def test_hs2_first_page_does_not_fetch_the_rest_and_preserves_decimal_metadata(monkeypatch, kind):
    monkeypatch.setattr(connection.time, "sleep", lambda _: None)
    rows = [(None,)] * 200 + [(Decimal("9007199254740993.123456"),), (Decimal("0.000001"),)]
    cursor = _Cursor(rows)
    engine = _Engine(cursor)
    batches = []
    sql = '-- 说明\nSELECT amount FROM revenue WHERE pt="20261011"'

    def consume(table):
        batches.append(table)
        if len(batches) == 1:
            assert len(cursor.rows) == 2

    connection.for_each_batch_on(
        engine, _spec(kind), sql, consume=consume, first_batch_rows=200, batch_rows=5000
    )

    assert [table.num_rows for table in batches] == [200, 2]
    assert all(table.schema.field(0).type == pa.decimal128(38, 6) for table in batches)
    assert batches[1].column(0).to_pylist() == [
        Decimal("9007199254740993.123456"),
        Decimal("0.000001"),
    ]
    assert cursor.sql == sql
    assert cursor.fetches == [(200, 200, 200), (5000, 5000, 5000), (5000, 5000, 5000)]
    assert cursor.polls >= 2
    assert cursor.closed and engine.closed and not cursor.cancelled


@pytest.mark.parametrize("kind", ["impala", "hive"])
def test_hs2_empty_result_keeps_declared_decimal_type(monkeypatch, kind):
    monkeypatch.setattr(connection.time, "sleep", lambda _: None)
    cursor = _Cursor([])
    batches = []
    connection.for_each_batch_on(
        _Engine(cursor), _spec(kind), "SELECT amount FROM revenue", consume=batches.append
    )
    assert len(batches) == 1
    assert batches[0].num_rows == 0
    assert batches[0].schema.field(0).type == pa.decimal128(38, 6)
    assert cursor.closed


@pytest.mark.parametrize("interruption", ["cancel", "deadline"])
def test_hs2_cancels_remote_operation_while_waiting_and_closes(monkeypatch, interruption):
    monkeypatch.setattr(connection.time, "sleep", lambda _: None)
    clock = iter([0.0, 0.0, 0.0, 2.0, 3.0])
    monkeypatch.setattr(connection.time, "monotonic", lambda: next(clock, 3.0))
    cursor = _Cursor([], pending=None)
    batches = []
    error = QueryCancelledError if interruption == "cancel" else QueryTimeoutError
    with pytest.raises(error):
        connection.for_each_batch_on(
            _Engine(cursor),
            _spec(),
            "SELECT amount FROM revenue",
            consume=batches.append,
            deadline=1.0 if interruption == "deadline" else None,
            should_stop=(lambda: cursor.polls > 0) if interruption == "cancel" else None,
        )
    assert batches == []
    assert cursor.cancelled and cursor.closed


def test_hs2_cancels_after_first_page_without_consuming_remaining_rows(monkeypatch):
    monkeypatch.setattr(connection.time, "sleep", lambda _: None)
    cursor = _Cursor([(Decimal("1.000000"),)] * 201, pending=0)
    batches = []
    with pytest.raises(QueryCancelledError):
        connection.for_each_batch_on(
            _Engine(cursor),
            _spec(),
            "SELECT amount FROM revenue",
            consume=batches.append,
            first_batch_rows=200,
            batch_rows=5000,
            should_stop=lambda: bool(batches),
        )
    assert [table.num_rows for table in batches] == [200]
    assert len(cursor.rows) == 1
    assert cursor.cancelled and cursor.closed


@pytest.mark.parametrize(
    "kind,description",
    [
        ("postgresql", ("amount", 1700, None, None, 38, 6, True)),
        ("mysql", ("amount", 246, None, 40, 40, 6, True)),
        ("starrocks", ("amount", 246, None, 42, 42, 6, True)),
    ],
)
def test_sqlalchemy_streams_small_first_batch_with_fixed_decimal_schema(kind, description):
    cursor = _Cursor(
        [(None,), (None,), (Decimal("123456789.123456"),)],
        description=[description],
    )
    engine = _Engine(cursor)
    batches = []
    connection.for_each_batch_on(
        engine,
        _spec(kind),
        "SELECT amount FROM revenue",
        consume=batches.append,
        first_batch_rows=2,
        batch_rows=5,
    )
    assert [table.num_rows for table in batches] == [2, 1]
    assert all(table.schema.field(0).type == pa.decimal128(38, 6) for table in batches)
    assert batches[1].column(0).to_pylist() == [Decimal("123456789.123456")]
    assert engine.options == {"stream_results": True, "max_row_buffer": 5}
    assert [size for size, _, _ in cursor.fetches] == [2, 5, 5]


@pytest.mark.parametrize("kind,extra", [("mysql", 0), ("tidb", 0), ("doris", 0), ("starrocks", 2)])
@pytest.mark.parametrize(
    "length,scale,expected",
    [(40, 6, (38, 6)), (11, 0, (10, 0)), (14, 2, (12, 2)), (8, 6, (6, 6))],
)
def test_mysql_protocol_decimal_length_is_display_width(kind, extra, length, scale, expected):

    width = length + extra
    [arrow_type] = connection._decimal_types(
        [("amount", 246, None, width, width, scale, True)], kind, 1
    )
    assert arrow_type == pa.decimal128(*expected)


_SQLSERVER = ("amount", 5, None, None, None, None, None)
_PG_SUM = ("amount", 1700, None, None, None, None, None)


def _oracle(type_name, precision, scale):
    return ("amount", SimpleNamespace(name=type_name), None, None, precision, scale, True)


_ORACLE_NUMBER = _oracle("DB_TYPE_NUMBER", 0, -127)


def _merged(tmp_path, kind, description, *batches):

    size = len(batches[0])
    assert all(len(batch) == size for batch in batches)
    cursor = _Cursor([(v,) for batch in batches for v in batch], description=[description])
    parts = []

    def consume(table):
        parts.append(tmp_path / f"{len(parts)}.parquet")
        pq.write_table(table, parts[-1])

    connection.for_each_batch_on(
        _Engine(cursor), _spec(kind), "SELECT amount FROM revenue", consume=consume, batch_rows=size
    )
    assert len(parts) == len(batches)
    files = ", ".join(f"'{part}'" for part in parts)
    rows = duckdb.sql(
        f"SELECT typeof(amount), amount FROM read_parquet([{files}], union_by_name = true)"
    ).fetchall()
    return rows[0][0], [row[1] for row in rows]


@pytest.mark.parametrize("kind,description", [("sqlserver", _SQLSERVER), ("postgresql", _PG_SUM)])
def test_undeclared_decimal_keeps_every_digit_when_later_batches_grow(tmp_path, kind, description):
    big = Decimal("12345678901234567890123456789012.123456")
    merged = _merged(tmp_path, kind, description, [Decimal("1.500000")], [None], [big])
    assert merged == ("DECIMAL(38,6)", [Decimal("1.500000"), None, big])


def test_oracle_number_mixing_int_and_decimal_in_one_batch_keeps_values(tmp_path):
    values = [100, Decimal("1.5"), None, 12345678901234567890123, Decimal("-0.25")]
    kind, got = _merged(tmp_path, "oracle", _ORACLE_NUMBER, values)
    assert kind.startswith("DECIMAL") and got == values


def test_oracle_number_whole_batch_then_fractional_batch(tmp_path):
    kind, got = _merged(tmp_path, "oracle", _ORACLE_NUMBER, [2**62, 2], [Decimal("1.5"), 3])
    assert kind.startswith("DECIMAL") and got == [2**62, 2, Decimal("1.5"), 3]


def test_whole_numbers_only_stay_integers():

    assert connection._column_array("v", [1, None, 2]).type == pa.int64()


@pytest.mark.parametrize("other", ["x", True, 1.5])
def test_int_and_decimal_mixed_with_another_type_is_still_rejected(other):
    with pytest.raises(InvalidRequestError, match="混了"):
        connection._column_array("v", [1, Decimal("1.5"), other])


@pytest.mark.parametrize(
    "batches,digits",
    [
        ([[Decimal("0." + "3" * 40)]], 40),
        ([[Decimal("1" * 32)], [Decimal("0.1234567890")]], 42),
        ([[38], [Decimal("1." + "1" * 20)]], 39),
    ],
)
def test_undeclared_decimal_beyond_38_digits_is_rejected_in_both_languages(
    tmp_path, batches, digits
):
    with pytest.raises(InvalidRequestError) as caught:
        _merged(tmp_path, "oracle", _ORACLE_NUMBER, *batches)
    message = str(caught.value)
    assert f"列「amount」要 {digits} 位" in message
    assert f'Column "amount" needs {digits} digits' in message
    assert message.count("CAST(ROUND(x, 6) AS DECIMAL(38, 6)) AS amount") == 2


@pytest.mark.parametrize("precision", [126, 63])
def test_oracle_float_is_double_not_decimal(precision):
    description = [_oracle("DB_TYPE_NUMBER", precision, -127)]
    assert connection._decimal_types(description, "oracle", 1) == [pa.float64()]


def test_oracle_float_detection_leaves_other_numbers_alone():
    description = [
        _ORACLE_NUMBER,
        _oracle("DB_TYPE_BINARY_FLOAT", None, None),
        _oracle("DB_TYPE_BINARY_DOUBLE", None, None),
        _oracle("DB_TYPE_NUMBER", 38, 6),
        _oracle("DB_TYPE_NUMBER", 10, 0),
    ]
    assert connection._decimal_types(description, "oracle", 5) == [
        None,
        None,
        None,
        pa.decimal128(38, 6),
        pa.decimal128(10, 0),
    ]


def test_oracle_binary_float_is_fetched_natively_like_binary_double():

    import oracledb

    engine = connection.build_engine(_spec("oracle"), "oracle+oracledb://u:p@h/?service_name=x")
    dialect_handler = engine.dialect._generate_connection_outputtype_handler()
    raw = SimpleNamespace(outputtypehandler=None)

    by_dialect_first, _initialize, *ours = engine.pool.dispatch.connect
    for listener in (by_dialect_first, *ours):
        listener(raw, None)
    assert raw.call_timeout > 0

    cursor = SimpleNamespace(arraysize=1, var=lambda *args, **kwargs: (args, kwargs))

    def both(kind, precision, scale):
        args = (cursor, "v", kind, 127, precision, scale)
        return raw.outputtypehandler(*args), dialect_handler(*args)

    native, by_dialect = both(oracledb.DB_TYPE_BINARY_FLOAT, 0, 0)
    assert native is None
    assert by_dialect is not None
    for kind, precision, scale in [
        (oracledb.DB_TYPE_BINARY_DOUBLE, 0, 0),
        (oracledb.DB_TYPE_NUMBER, 0, -127),
        (oracledb.DB_TYPE_NUMBER, 126, -127),
        (oracledb.DB_TYPE_NUMBER, 38, 6),
        (oracledb.DB_TYPE_NUMBER, 10, 0),
        (oracledb.DB_TYPE_VARCHAR, 0, 0),
        (oracledb.DB_TYPE_CLOB, 0, 0),
    ]:
        wrapped, plain = both(kind, precision, scale)
        assert wrapped == plain, kind


def test_oracle_binary_float_special_values_survive_batches(tmp_path):
    largest, smallest = float.fromhex("0x1.fffffep127"), float.fromhex("0x1p-149")
    description = _oracle("DB_TYPE_BINARY_FLOAT", None, None)
    kind, got = _merged(
        tmp_path,
        "oracle",
        description,
        [1.5, None],
        [largest, smallest],
        [-largest, float("inf")],
        [float("-inf"), float("nan")],
    )
    assert kind == "DOUBLE"
    assert got[:-1] == [1.5, None, largest, smallest, -largest, float("inf"), float("-inf")]
    assert got[-1] != got[-1]


def test_streaming_wrapper_retains_safe_connection_and_cancels_after_first_batch(monkeypatch):
    cursor = _Cursor([(Decimal("1.000000"),)] * 3, pending=0)
    engine = _Engine(cursor)
    batches = []
    opened = []

    @contextmanager
    def connected(spec, dsn, *, data_root=None):
        opened.append(spec.kind)
        yield engine

    monkeypatch.setattr(connection, "connected", connected)
    with pytest.raises(QueryCancelledError):
        connection.for_each_batch(
            _spec(),
            "impala://warehouse/dw",
            "SELECT amount FROM revenue",
            consume=batches.append,
            first_batch_rows=2,
            batch_rows=5,
            should_stop=lambda: bool(batches),
        )
    assert opened == ["impala"]
    assert [table.num_rows for table in batches] == [2]
    assert cursor.cancelled and cursor.closed


def test_hs2_writes_are_rejected_before_creating_a_cursor():
    cursor = _Cursor([])
    with pytest.raises(InvalidRequestError):
        connection.for_each_batch_on(
            _Engine(cursor),
            _spec(),
            "DELETE FROM revenue",
            consume=lambda _: None,
            first_batch_rows=200,
        )
    assert cursor.sql is None


def test_declared_decimal_rejects_float_without_silently_retyping_money(monkeypatch):
    monkeypatch.setattr(connection.time, "sleep", lambda _: None)
    cursor = _Cursor([(0.1,)], pending=0)
    batches = []
    with pytest.raises(InvalidRequestError, match="amount"):
        connection.for_each_batch_on(
            _Engine(cursor), _spec(), "SELECT amount FROM revenue", consume=batches.append
        )
    assert batches == []
    assert cursor.closed


def test_hs2_query_failure_is_reported_and_cursor_is_closed():
    from impala.error import OperationalError

    cursor = _Cursor([], pending=0)

    def fail(_sql):
        raise OperationalError("unknown column amount")

    cursor.execute_async = fail
    with pytest.raises(InvalidRequestError, match="查询失败"):
        connection.for_each_batch_on(
            _Engine(cursor), _spec(), "SELECT amount FROM revenue", consume=lambda _: None
        )
    assert cursor.closed


def test_hs2_configured_timeout_cancels_when_no_overall_deadline_is_supplied(monkeypatch):
    monkeypatch.setattr(connection.time, "sleep", lambda _: None)
    clock = iter([0.0, 0.5, 1.1, 1.2])
    monkeypatch.setattr(connection.time, "monotonic", lambda: next(clock, 1.2))
    cursor = _Cursor([], pending=None)
    original = cursor.is_executing

    def pending():
        assert cursor.polls < 4, "配置的语句超时没有中断状态轮询"
        return original()

    cursor.is_executing = pending
    with pytest.raises(QueryTimeoutError):
        connection.for_each_batch_on(
            _Engine(cursor),
            _spec().model_copy(update={"query_timeout": 1}),
            "SELECT amount FROM revenue",
            consume=lambda _: None,
        )
    assert cursor.cancelled and cursor.closed


def test_hs2_terminal_execution_error_from_fetch_does_not_become_an_empty_success():
    from impala.error import OperationalError

    cursor = _Cursor([], pending=0)
    batches = []

    def fail(_size):
        raise OperationalError("Operation is in ERROR_STATE")

    cursor.fetchmany = fail
    with pytest.raises(InvalidRequestError, match="ERROR_STATE"):
        connection.for_each_batch_on(
            _Engine(cursor), _spec(), "SELECT amount FROM revenue", consume=batches.append
        )
    assert batches == []
    assert cursor.closed


def test_hs2_configured_timeout_stops_counting_once_rows_are_flowing(monkeypatch):

    monkeypatch.setattr(connection.time, "sleep", lambda _: None)
    now = [0.0]

    def tick():
        now[0] += 0.4
        return now[0]

    monkeypatch.setattr(connection.time, "monotonic", tick)
    cursor = _Cursor([(Decimal("1.000000"),)] * 5, pending=0)
    batches = []
    connection.for_each_batch_on(
        _Engine(cursor),
        _spec().model_copy(update={"query_timeout": 2}),
        "SELECT amount FROM revenue",
        consume=batches.append,
        batch_rows=1,
    )
    assert [t.num_rows for t in batches] == [1] * 5
    assert not cursor.cancelled


def test_hs2_overall_deadline_still_bounds_streaming_after_first_batch(monkeypatch):
    monkeypatch.setattr(connection.time, "sleep", lambda _: None)
    now = [0.0]

    def tick():
        now[0] += 0.4
        return now[0]

    monkeypatch.setattr(connection.time, "monotonic", tick)
    cursor = _Cursor([(Decimal("1.000000"),)] * 50, pending=0)
    batches = []
    with pytest.raises(QueryTimeoutError):
        connection.for_each_batch_on(
            _Engine(cursor),
            _spec().model_copy(update={"query_timeout": 100}),
            "SELECT amount FROM revenue",
            consume=batches.append,
            batch_rows=1,
            deadline=5.0,
        )
    assert 0 < len(batches) < 50
    assert cursor.cancelled and cursor.closed
