from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest
from sqlalchemy import create_engine, event, text
from sqlalchemy.exc import OperationalError
from sqlalchemy.pool import StaticPool

from contracts.connection import ColumnRef, ConnectionSpec, TableDetail, TableRef
from contracts.errors import ErrorCode, InvalidRequestError
from core.logging import request_id_var
from modules.data_platform import connection as engine
from modules.data_platform import warehouse
from modules.governance import space_connections

_SPEC = ConnectionSpec(id="c1", name="连接", kind="postgresql", dsn="postgresql://h/d")


def _sqlite_with_orders() -> tuple[Any, list[str]]:

    sqlite = create_engine("sqlite://", poolclass=StaticPool)
    with sqlite.begin() as conn:
        conn.execute(text("CREATE TABLE orders (id INTEGER, amount TEXT)"))
        conn.execute(text("INSERT INTO orders VALUES (1, '9.10'), (2, '8.20')"))
    statements: list[str] = []

    @event.listens_for(sqlite, "before_cursor_execute")
    def _record(_conn: Any, _cursor: Any, statement: str, *_rest: Any) -> None:
        statements.append(statement)

    return sqlite, statements


def _selects_from_orders(statements: list[str]) -> list[str]:
    return [s for s in statements if s.lstrip().upper().startswith("SELECT") and "orders" in s]


def test_sample为False时不发取样查询_列照常返回() -> None:
    sqlite, statements = _sqlite_with_orders()
    detail = engine._describe(sqlite, _SPEC, table="orders", schema="", sample=False)
    assert [c.name for c in detail.columns] == ["id", "amount"]
    assert detail.sample == []

    assert _selects_from_orders(statements) == []


def test_sample默认为True_原有调用方行为不变() -> None:
    sqlite, statements = _sqlite_with_orders()
    detail = engine._describe(sqlite, _SPEC, table="orders", schema="")
    assert detail.sample == [{"id": 1, "amount": "9.10"}, {"id": 2, "amount": "8.20"}]
    assert len(_selects_from_orders(statements)) == 1


def test_公开的describe把sample一路透传到取样那一步(tmp_path: Path) -> None:

    import duckdb

    path = tmp_path / "warehouse.duckdb"
    con = duckdb.connect(str(path))
    con.execute("CREATE TABLE dim_org(code TEXT, name TEXT)")
    con.execute("INSERT INTO dim_org VALUES ('21040', '上海一号库')")
    con.close()
    spec = ConnectionSpec(id="d", name="D", kind="duckdb", dsn="duckdb:///warehouse.duckdb")

    with_sample = engine.describe(spec, spec.dsn, table="dim_org", data_root=tmp_path)
    assert with_sample.sample == [{"code": "21040", "name": "上海一号库"}]

    columns_only = engine.describe(
        spec, spec.dsn, table="dim_org", data_root=tmp_path, sample=False
    )
    assert [c.name for c in columns_only.columns] == ["code", "name"]
    assert columns_only.sample == []


@pytest.mark.integration
@pytest.mark.parametrize(("query", "expected"), [("", True), ("&sample=false", False)])
def test_路由的sample参数默认True_false时透传给引擎(
    connection_api: Any, monkeypatch: pytest.MonkeyPatch, query: str, expected: bool
) -> None:
    client, auth, source, table, _db = connection_api
    asked: list[dict[str, Any]] = []

    def describe(*_args: Any, **kwargs: Any) -> TableDetail:
        asked.append(kwargs)
        return TableDetail(table=TableRef(name=table, schema_name="public"))

    monkeypatch.setattr(engine, "describe", describe)
    response = client.get(
        f"/api/v1/connections/{source}/tables/{table}?schema=public{query}",
        headers=auth(admin=True),
    )
    assert response.status_code == 200, response.text
    assert [call.get("sample") for call in asked] == [expected]


def test_取样SELECT的列不带库名限定_Hive不认库点表点列() -> None:

    sqlite, statements = _sqlite_with_orders()
    detail = engine._describe(sqlite, _SPEC, table="orders", schema="main")
    assert detail.sample == [{"id": 1, "amount": "9.10"}, {"id": 2, "amount": "8.20"}]
    (sample_sql,) = _selects_from_orders(statements)
    assert "main.orders." not in sample_sql, sample_sql
    assert "FROM main.orders" in sample_sql


_HIVE_DESCRIBE = [
    ("order_id", "string", "订单号"),
    ("amount", "decimal(18,2)", "金额（元）"),
    ("raw", "string", "from deserializer"),
    ("dt", "string", "分区日期"),
    ("", None, None),
    ("# Partition Information", None, None),
    ("# col_name", "data_type", "comment"),
    ("dt", "string", "分区日期（重复一遍）"),
]


def test_DESCRIBE的结果读成列备注_分区段和占位文字不算() -> None:
    assert engine._describe_comments(_HIVE_DESCRIBE) == {
        "order_id": "订单号",
        "amount": "金额（元）",
        "dt": "分区日期",
    }


def test_hive类连接的列补上DESCRIBE读到的备注(monkeypatch: pytest.MonkeyPatch) -> None:
    sqlite, _ = _sqlite_with_orders()
    calls: list[tuple[str, str]] = []

    def fake(_engine: Any, schema: str, table: str) -> dict[str, str]:
        calls.append((schema, table))
        return {"amount": "金额（元）"}

    monkeypatch.setattr(engine, "_hive_comments", fake)
    hive = _SPEC.model_copy(update={"kind": "hive"})
    detail = engine._describe(sqlite, hive, table="orders", schema="", sample=False)
    assert {c.name: c.comment for c in detail.columns} == {"id": "", "amount": "金额（元）"}
    assert calls == [("", "orders")]

    engine._describe(sqlite, _SPEC, table="orders", schema="", sample=False)
    assert calls == [("", "orders")]


def test_DESCRIBE失败不影响列本身() -> None:
    sqlite, _ = _sqlite_with_orders()
    hive = _SPEC.model_copy(update={"kind": "impala"})
    detail = engine._describe(sqlite, hive, table="orders", schema="", sample=False)
    assert [(c.name, c.comment) for c in detail.columns] == [("id", ""), ("amount", "")]


_STARROCKS_DDL = """CREATE TABLE `valuation` (
  `id` int(11) NOT NULL COMMENT "",
  `amount` decimal(38, 6) NULL COMMENT "",
  `price` decimal(12, 2) NOT NULL COMMENT "",
  `rate` decimal(6,6) NULL COMMENT ""
) ENGINE=OLAP"""


def test_StarRocks建表语句里的小数列读出精度和是否可空() -> None:
    assert engine._parse_starrocks_decimals(_STARROCKS_DDL) == {
        "amount": {"type": "DECIMAL(38, 6)", "nullable": True},
        "price": {"type": "DECIMAL(12, 2)", "nullable": False},
        "rate": {"type": "DECIMAL(6, 6)", "nullable": True},
    }


def test_StarRocks聚合表的度量列_聚合方式不影响是否可空() -> None:
    ddl = """  `amount` decimal(38, 6) SUM NOT NULL COMMENT "",
  `price` decimal(12, 2) REPLACE NULL COMMENT "" """
    assert engine._parse_starrocks_decimals(ddl) == {
        "amount": {"type": "DECIMAL(38, 6)", "nullable": False},
        "price": {"type": "DECIMAL(12, 2)", "nullable": True},
    }


def test_StarRocks旧版本带位宽的小数类型也认() -> None:
    ddl = """  `a` decimal32(9, 2) NULL COMMENT "",
  `b` decimal64(12, 2) NOT NULL COMMENT "",
  `c` decimal128(38, 6) NULL COMMENT "" """
    assert engine._parse_starrocks_decimals(ddl) == {
        "a": {"type": "DECIMAL(9, 2)", "nullable": True},
        "b": {"type": "DECIMAL(12, 2)", "nullable": False},
        "c": {"type": "DECIMAL(38, 6)", "nullable": True},
    }


@pytest.mark.parametrize(("kind", "expected"), [("starrocks", "DECIMAL(38, 6)"), ("mysql", "TEXT")])
def test_只有StarRocks的小数列改用建表语句里的类型(
    monkeypatch: pytest.MonkeyPatch, kind: str, expected: str
) -> None:
    sqlite, _ = _sqlite_with_orders()
    monkeypatch.setattr(
        engine,
        "_starrocks_decimals",
        lambda *_args: {"amount": {"type": "DECIMAL(38, 6)", "nullable": True}},
    )
    spec = _SPEC.model_copy(update={"kind": kind})
    detail = engine._describe(sqlite, spec, table="orders", schema="", sample=False)
    assert [c.type for c in detail.columns] == ["INTEGER", expected]


def test_StarRocks读不到建表语句时保持反射的结果() -> None:
    sqlite, _ = _sqlite_with_orders()
    spec = _SPEC.model_copy(update={"kind": "starrocks"})
    detail = engine._describe(sqlite, spec, table="orders", schema="", sample=False)
    assert [c.type for c in detail.columns] == ["INTEGER", "TEXT"]


def test_取样失败时不丢已反射的列并返回sample_error() -> None:

    sqlite, _ = _sqlite_with_orders()
    reason = (
        "Query abc failed:\n"
        "File 'hdfs:///warehouse/ads_kpi/pt_day=20251024/000000_0' "
        "column 'vintage' does not have the decimal precision set."
    )

    @event.listens_for(sqlite, "before_cursor_execute")
    def _fail_sample(_conn: Any, _cursor: Any, statement: str, *_rest: Any) -> None:
        if statement.lstrip().upper().startswith("SELECT") and "orders" in statement:
            raise OperationalError(statement, {}, RuntimeError(reason))

    detail = engine._describe(sqlite, _SPEC, table="orders", schema="", sample=True)
    assert [(c.name, c.type) for c in detail.columns] == [("id", "INTEGER"), ("amount", "TEXT")]
    assert detail.sample == []
    assert "column 'vintage' does not have the decimal precision set." in detail.sample_error


def test_取样成功或关闭时sample_error为空() -> None:
    sqlite, _ = _sqlite_with_orders()
    with_sample = engine._describe(sqlite, _SPEC, table="orders", schema="", sample=True)
    assert with_sample.sample_error == ""
    assert len(with_sample.sample) == 2

    without_sample = engine._describe(sqlite, _SPEC, table="orders", schema="", sample=False)
    assert without_sample.sample_error == ""
    assert without_sample.sample == []


def test_字段反射本身失败时仍按400报错不降级(monkeypatch: pytest.MonkeyPatch) -> None:
    sqlite, _ = _sqlite_with_orders()

    class _BrokenInspector:
        def get_columns(self, *_args: Any, **_kwargs: Any) -> list[dict[str, Any]]:
            raise OperationalError("DESCRIBE", {}, RuntimeError("Table not found: orders"))

    monkeypatch.setattr(engine, "inspect", lambda _engine: _BrokenInspector())
    with pytest.raises(InvalidRequestError) as exc_info:
        engine._describe(sqlite, _SPEC, table="orders", schema="", sample=True)
    assert exc_info.value.code == ErrorCode.UPSTREAM_ERROR
    assert "读表结构失败" in str(exc_info.value)
    assert "Table not found: orders" in str(exc_info.value)


def test_取样fetchall异常时关闭游标并保留已反射列(monkeypatch: pytest.MonkeyPatch) -> None:
    sqlite, _ = _sqlite_with_orders()
    reflected = engine.inspect(sqlite).get_columns("orders")
    closed = {"cursor": False, "conn": False}

    class _Inspector:
        def get_columns(self, *_args: Any, **_kwargs: Any) -> list[dict[str, Any]]:
            return reflected

    class _FailingCursor:
        def keys(self) -> list[str]:
            return ["id", "amount"]

        def fetchall(self) -> list[tuple[Any, ...]]:
            raise OperationalError("SELECT", {}, RuntimeError("bad parquet page"))

        def close(self) -> None:
            closed["cursor"] = True

    class _FailingConn:
        def __enter__(self) -> _FailingConn:
            return self

        def __exit__(self, *_exc: Any) -> None:
            closed["conn"] = True

        def execute(self, *_args: Any, **_kwargs: Any) -> _FailingCursor:
            return _FailingCursor()

    monkeypatch.setattr(engine, "inspect", lambda _engine: _Inspector())
    monkeypatch.setattr(sqlite, "connect", lambda: _FailingConn())
    detail = engine._describe(sqlite, _SPEC, table="orders", schema="", sample=True)
    assert [c.name for c in detail.columns] == ["id", "amount"]
    assert detail.sample == []
    assert "bad parquet page" in detail.sample_error
    assert closed == {"cursor": True, "conn": True}


def test_空间连接取样失败时脱敏sample_error并保留列() -> None:
    raw = TableDetail(
        table=TableRef(schema_name="dw", name="orders"),
        columns=[ColumnRef(name="id", type="BIGINT", nullable=False)],
        sample=[],
        sample_error="driver failed: host=10.0.0.1 password=private-token",
    )
    token = request_id_var.set(None)
    try:
        masked = space_connections._mask_sample_error(raw)
        assert [c.name for c in masked.columns] == ["id"]
        assert masked.sample == []
        assert masked.sample_error == "样例读取失败，可联系连接维护者查看日志"
        assert "请提供请求编号" not in masked.sample_error
        assert "private-token" not in masked.sample_error
        assert "10.0.0.1" not in masked.sample_error

        request_id_var.set("req-397")
        masked_with_rid = space_connections._mask_sample_error(raw)
        assert (
            masked_with_rid.sample_error
            == "样例读取失败，可联系连接维护者查看日志（请求编号：req-397）"
        )
        assert "private-token" not in masked_with_rid.sample_error
    finally:
        request_id_var.reset(token)

    ok = TableDetail(table=TableRef(schema_name="dw", name="orders"), sample=[{"id": 1}])
    assert space_connections._mask_sample_error(ok) is ok


def test_取样失败记日志与返回sample_error都脱敏DSN与口令(monkeypatch: pytest.MonkeyPatch) -> None:
    sqlite, _ = _sqlite_with_orders()
    logged: list[tuple[str, dict[str, Any]]] = []

    def _warn(event_name: str, **kwargs: Any) -> None:
        logged.append((event_name, kwargs))

    monkeypatch.setattr(engine.logger, "warning", _warn)

    @event.listens_for(sqlite, "before_cursor_execute")
    def _fail_with_secret(_conn: Any, _cursor: Any, statement: str, *_rest: Any) -> None:
        if statement.lstrip().upper().startswith("SELECT") and "orders" in statement:
            raise OperationalError(
                statement,
                {},
                RuntimeError(
                    "impala://alice:super-secret@10.1.2.3:21050/dw password=plain-pass failed"
                ),
            )

    detail = engine._describe(sqlite, _SPEC, table="orders", schema="", sample=True)
    assert [c.name for c in detail.columns] == ["id", "amount"]
    assert detail.sample == []
    assert "super-secret" not in detail.sample_error and "plain-pass" not in detail.sample_error
    assert "impala://***:***@10.1.2.3:21050/dw" in detail.sample_error
    assert len(logged) == 1 and logged[0][0] == "table_sample_unavailable"
    logged_err = logged[0][1]["error"]
    assert "super-secret" not in logged_err and "plain-pass" not in logged_err
    assert "impala://***:***@10.1.2.3:21050/dw" in logged_err


def test_warehouse_table_columns只反射列不发取样(monkeypatch: pytest.MonkeyPatch) -> None:
    seen: dict[str, Any] = {}
    record = type("_Record", (), {"id": "c1", "kind": "hive"})()

    monkeypatch.setattr(warehouse, "_direct", lambda _session, _cid: record)
    monkeypatch.setattr(
        warehouse, "_ready_readonly", lambda _session, _rec: (_SPEC, "impala://h/d")
    )

    def _describe(
        _spec: Any, _dsn: str, *, table: str, schema: str, sample: bool = True
    ) -> TableDetail:
        seen.update(table=table, schema=schema, sample=sample)
        return TableDetail(
            table=TableRef(schema_name=schema, name=table),
            columns=[ColumnRef(name="id", type="bigint", nullable=False)],
        )

    monkeypatch.setattr(warehouse.engine, "describe", _describe)
    columns, skipped = warehouse.table_columns(None, "c1", "dw", "orders")  # type: ignore[arg-type]
    assert [c.column for c in columns] == ["id"] and skipped == []
    assert seen == {"table": "orders", "schema": "dw", "sample": False}


def _driver_errors() -> list[Exception]:
    from clickhouse_sqlalchemy.exceptions import DatabaseException
    from requests import ConnectionError as RequestsConnectionError
    from requests import ReadTimeout

    return [
        DatabaseException(RuntimeError("Code: 46. DB::Exception: Unknown function leftPad")),
        ReadTimeout(
            "HTTPConnectionPool(host='ck-dw.example', port=8123): Read timed out. (read timeout=30)"
        ),
        RequestsConnectionError(
            "HTTPConnectionPool(host='ck-dw.example', port=8123): Max retries exceeded with url: "
            "/?database=finance_dw&query_id=x (Caused by NewConnectionError('Failed to establish "
            "a new connection: [Errno 111] Connection refused'))"
        ),
    ]


@pytest.mark.parametrize(
    ("error", "reason"),
    list(
        zip(
            _driver_errors(),
            ["Unknown function leftPad", "数仓超时没有回应", "连不上数仓"],
            strict=True,
        )
    ),
    ids=["clickhouse", "requests-timeout", "requests-refused"],
)
def test_驱动自己的异常不漏成500_翻成上游错误带原因(error: Exception, reason: str) -> None:

    sqlite, _ = _sqlite_with_orders()

    @event.listens_for(sqlite, "before_cursor_execute")
    def _fail(*_args: Any) -> None:
        raise error

    calls = [
        lambda: engine._list_tables(sqlite, _SPEC, ""),
        lambda: engine._describe(sqlite, _SPEC, table="orders", schema="", sample=False),
        lambda: engine.column_names(sqlite, _SPEC, table="orders", schema=""),
        lambda: engine._read_rows(sqlite, "SELECT 1", max_rows=10),
    ]
    for call in calls:
        with pytest.raises(InvalidRequestError) as raised:
            call()
        assert raised.value.code == ErrorCode.UPSTREAM_ERROR
        message = raised.value.message
        assert reason in message, message
        assert not any(x in message for x in ("ck-dw", "8123", "finance_dw")), message


def test_ClickHouse取样失败走sample_error_列照常返回() -> None:
    sqlite, _ = _sqlite_with_orders()
    error = _driver_errors()[0]

    @event.listens_for(sqlite, "before_cursor_execute")
    def _fail_sample(_conn: Any, _cursor: Any, statement: str, *_rest: Any) -> None:
        if statement.lstrip().upper().startswith("SELECT") and "orders" in statement:
            raise error

    detail = engine._describe(sqlite, _SPEC, table="orders", schema="", sample=True)
    assert [c.name for c in detail.columns] == ["id", "amount"]
    assert "leftPad" in detail.sample_error
