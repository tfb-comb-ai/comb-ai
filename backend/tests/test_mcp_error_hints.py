from __future__ import annotations

import json
from types import SimpleNamespace

import httpx
import pytest

from contracts.errors import InvalidQueryError
from contracts.query import NativeQueryRequest
from modules.cube_gateway import execution, mcp
from modules.cube_gateway.client import CubeClient, CubeTransportError
from modules.cube_gateway.query import validated_query

SECRET = "secret-secret-secret-secret-secret-32"


def test_视图名写错_列出能用的视图_相近的排前面_看不到的不列() -> None:
    art = SimpleNamespace(
        model={
            "views": [
                {"name": "work_hour_view"},
                {"name": "project_view"},
                {"name": "secret_view", "access_policy": [{"group": "dag_x"}]},
            ]
        }
    )
    with pytest.raises(InvalidQueryError) as raised:
        execution._deny_view(art, "work_hour", ["project_view", "work_hour_view"])  # type: ignore[arg-type]
    assert raised.value.params["candidates"] == ["work_hour_view", "project_view"]
    assert "work_hour_view" in raised.value.message
    assert "secret_view" not in raised.value.message
    body = mcp.failed(raised.value, raised.value.message)
    details = json.loads(body["content"][1]["text"])["error"]["details"]
    assert details["candidates"] == ["work_hour_view", "project_view"]


META = {
    "cubes": [
        {
            "name": "v",
            "measures": [
                {"name": "v.rent_ytd"},
                {"name": "v.hidden_amount", "public": False},
            ],
            "dimensions": [{"name": "v.park_name"}, {"name": "v.month_start"}],
            "segments": [],
        }
    ]
}


def _req(**query) -> NativeQueryRequest:
    return NativeQueryRequest.model_validate({"model_id": "m", "view": "v", "query": query})


def test_度量写进维度_说是度量() -> None:
    with pytest.raises(InvalidQueryError) as raised:
        validated_query(_req(dimensions=["v.rent_ytd"]), META)
    assert "是度量" in raised.value.message and "measures" in raised.value.message


def test_维度名拼错_给最接近的候选() -> None:
    with pytest.raises(InvalidQueryError) as raised:
        validated_query(_req(dimensions=["v.park_nam"]), META)
    assert raised.value.params["candidates"] == ["v.park_name"]
    assert "v.park_name" in raised.value.message


def test_看不到的成员不出现在候选里_也不说它存在() -> None:
    with pytest.raises(InvalidQueryError) as raised:
        validated_query(_req(measures=["v.hidden_amoun"]), META)
    assert "hidden_amount" not in raised.value.message
    assert "hidden_amount" not in json.dumps(raised.value.params or {})

    with pytest.raises(InvalidQueryError) as raised2:
        validated_query(_req(dimensions=["v.hidden_amount"]), META)
    assert "是度量" not in raised2.value.message


def test_只有不设粒度的时间维度_说要加粒度或度量维度() -> None:
    td = {"dimension": "v.month_start", "dateRange": ["2026-01-01", "2026-01-31"]}
    with pytest.raises(InvalidQueryError) as raised:
        validated_query(_req(timeDimensions=[td]), META)
    assert "粒度" in raised.value.message and "度量" in raised.value.message
    validated_query(_req(timeDimensions=[{**td, "granularity": "month"}]), META)
    validated_query(_req(measures=["v.rent_ytd"], timeDimensions=[td]), META)
    validated_query(_req(dimensions=["v.park_name"]), META)


def test_筛选成员写错_带名字和候选() -> None:
    with pytest.raises(InvalidQueryError) as raised:
        validated_query(
            _req(
                measures=["v.rent_ytd"],
                filters=[{"member": "v.park_nme", "operator": "equals", "values": ["a"]}],
            ),
            META,
        )
    assert "v.park_nme" in raised.value.message
    assert raised.value.params["candidates"] == ["v.park_name"]


def _client(status: int, body: dict) -> CubeClient:
    transport = httpx.MockTransport(lambda _r: httpx.Response(status, json=body))
    return CubeClient("http://cube:4000", SECRET, timeout=5, transport=transport)


CTX = {"model_id": "m"}
JOIN = {"error": "Can't find join path to join 'dim_month', 'dim_park'"}


def test_join_path_只查维度_说带上一个度量() -> None:
    with pytest.raises(InvalidQueryError) as raised:
        _client(400, JOIN).compile_sql(
            {"dimensions": ["yeji_all_view.month_key", "yeji_all_view.park_name"]}, CTX
        )
    assert "带上一个度量" in raised.value.message


def test_join_path_带度量_还是原来那句() -> None:
    with pytest.raises(InvalidQueryError) as raised:
        _client(400, JOIN).compile_sql({"measures": ["v.noi"], "dimensions": ["v.month_key"]}, CTX)
    assert "共用的维度" in raised.value.message and "带上一个度量" not in raised.value.message


@pytest.mark.parametrize(
    "query",
    [
        {"dimensions": ["cmp_newsign_view.month_start"]},
        {"dimensions": ["trial__dim_floor.a", "trial__dim_floor.b"]},
    ],
)
def test_join_path_只查一张表_说行权限或重新发布(query: dict) -> None:
    with pytest.raises(InvalidQueryError) as raised:
        _client(400, JOIN).compile_sql(query, CTX)
    assert "行权限" in raised.value.message


def test_SQL_API_的_join_path_也翻译() -> None:
    transport = httpx.MockTransport(lambda _r: httpx.Response(200, json=JOIN))
    client = CubeClient("http://cube:4000", SECRET, timeout=5, transport=transport)
    with pytest.raises(InvalidQueryError) as raised:
        client.sql("SELECT 1", CTX, detail=True)
    assert "Can't find" not in raised.value.message and "带上一个度量" in raised.value.message


@pytest.mark.parametrize(
    ("body", "expect"),
    [
        (
            {
                "type": "UserError",
                "error": "project.x_pname references cubes (project, project_member) that lead "
                "to row multiplication. Please rewrite it using sub query.",
            },
            "放大",
        ),
        (
            {
                "error": "operator does not exist: text >= timestamp with time zone\n"
                "Query: SELECT * FROM analytics_0123456789abcdef0123.t_0123456789abcdef01"
            },
            "文字类型",
        ),
        (
            {"type": "UserError", "error": "Error: Unknown thing in analytics_0123456789abcdef01"},
            "查询不成立",
        ),
        (
            {
                "error": "Error: Query failed: Error: Code: 153, e.displayText() = DB::Exception: "
                "Division by zero (version 20.8.9.6 (official build))\n; query id: x"
            },
            "除以 0",
        ),
        (
            {
                "error": "Error: Query failed: Error: Code: 43. DB::Exception: Expression for "
                "function arrayFilter must return UInt8, found Nullable(UInt8): while processing "
                "query: 'SELECT secret_col FROM analytics_0123456789abcdef0123.t'"
            },
            "类型对不上",
        ),
        (
            {
                "error": "Error: Query failed: Error: Code: 62, e.displayText() = DB::Exception: "
                "Syntax error: failed at position 16 ('x') (line 2, col 10): x SELECT secret_col. "
                "Expected identifier (version 20.8.9.6 (official build))"
            },
            "写法这个库不支持",
        ),
    ],
)
def test_Cube_400_是调用方错误_给原因_不可重试(body: dict, expect: str) -> None:
    with pytest.raises(InvalidQueryError) as raised:
        _client(400, body).compile_sql({"measures": ["v.x"]}, CTX)
    message = raised.value.message + json.dumps(raised.value.params or {}, ensure_ascii=False)
    assert expect in message
    assert "analytics_0123" not in message and "SELECT" not in message
    assert "secret_col" not in message
    tool = mcp.failed(raised.value, raised.value.message)
    error = json.loads(tool["content"][1]["text"])["error"]
    assert error["code"] == "INVALID_PARAMS" and error["retryable"] is False


def test_Cube_500_和不认识的数据库错误_照旧是上游故障() -> None:
    with pytest.raises(CubeTransportError):
        _client(500, {"error": "boom"}).compile_sql({"measures": ["v.x"]}, CTX)
    with pytest.raises(CubeTransportError):
        _client(400, {"error": "Connection terminated unexpectedly"}).compile_sql(
            {"measures": ["v.x"]}, CTX
        )


_CH = "Error: Query failed: Error: Code: {}. DB::Exception: {}"


@pytest.mark.parametrize(
    ("error", "expect"),
    [
        (_CH.format(47, "Missing columns: 'salary_raw' while processing query"), "找不到"),
        (_CH.format(215, "Column `salary_raw` is not under aggregate function"), "聚合"),
        (_CH.format(6, "Cannot parse string 'Alice 13812345678' as Float64"), "转换不了"),
        (_CH.format(43, "Illegal type String: While processing sum(hr.pay.salary_raw)"), "类型"),
        (
            _CH.format(
                47,
                "Unknown expression identifier `salary_raw` in scope "
                "SELECT salary_raw FROM hr.pay WHERE dept = 'Finance-7'",
            ),
            "找不到",
        ),
        (
            "Error: Query failed: Error: Code: 153. DB::Exception: Received from "
            "ch-node-3.internal:9000. DB::Exception: Division by zero",
            "除以 0",
        ),
        (
            _CH.format(
                403,
                "Cannot determine join keys in JOIN ON expression "
                "hr.pay.salary_raw >= ch-node-3.internal:9000 'Finance-7'",
            ),
            "滚动累计",
        ),
        (
            'invalid input syntax for type double precision: "Alice 13812345678"',
            "invalid input syntax for type double precision",
        ),
    ],
)
def test_数据库原话不给调用方_只给固定的话(error: str, expect: str) -> None:
    with pytest.raises(InvalidQueryError) as raised:
        _client(400, {"error": error}).compile_sql({"measures": ["v.x"]}, CTX)
    tool = mcp.failed(raised.value, raised.value.message)
    params = json.dumps(raised.value.params or {}, ensure_ascii=False)
    full = raised.value.message + params + json.dumps(tool, ensure_ascii=False)
    assert expect in full
    for leaked in ("salary_raw", "Alice", "1381234", "hr.pay", "Finance-7", "ch-node-3", "9000"):
        assert leaked not in full, (leaked, full)


@pytest.mark.parametrize("code", [60, 516])
def test_ClickHouse_自己的故障仍是上游错误(code: int) -> None:
    body = {"error": f"Error: Query failed: Error: Code: {code}. DB::Exception: something broke"}
    with pytest.raises(CubeTransportError):
        _client(400, body).compile_sql({"measures": ["v.x"]}, CTX)


_MEMORY = (
    "Error: Query failed: Error: Code: 241, e.displayText() = DB::Exception: Memory limit "
    "(for query) exceeded: would use 9.40 GiB (attempt to allocate chunk of ? bytes), maximum: "
    "9.31 GiB: While executing AggregatingTransform hr.pay.salary_raw (version 20.8.9.6)"
)


def test_ClickHouse_超内存_说查得太大_不可重试_原话不给() -> None:
    with pytest.raises(InvalidQueryError) as raised:
        _client(400, {"error": _MEMORY}).load_response({"measures": ["v.x"]}, CTX)
    assert "内存上限" in raised.value.message and "缩小" in raised.value.message
    failed = mcp.failed(raised.value, raised.value.message)
    error = json.loads(failed["content"][1]["text"])["error"]
    assert error["code"] == "INVALID_PARAMS" and error["retryable"] is False
    tool = json.dumps(failed, ensure_ascii=False)
    for leaked in ("salary_raw", "hr.pay", "GiB", "Aggregating"):
        assert leaked not in tool


_NEW = "Error: Query failed: Error: {}; query id: 2ccec689-60ede484"


@pytest.mark.parametrize(
    "error",
    [
        _NEW.format(
            "Query memory limit exceeded: would use 29.21 MiB (attempt to allocate chunk of "
            "7.50 MiB), maximum: 28.61 MiB: While executing AggregatingTransform. "
        )
    ],
    ids=["26.5"],
)
def test_新版本ClickHouse超内存_没有码也认得(error: str) -> None:
    with pytest.raises(InvalidQueryError) as raised:
        _client(400, {"error": error}).load_response({"measures": ["v.x"]}, CTX)
    assert "内存上限" in raised.value.message


@pytest.mark.parametrize(
    "error",
    [
        _MEMORY.replace("(for query)", "(total)"),
        _MEMORY.replace("(for query)", "(for user)"),
        _NEW.format("(total) memory limit exceeded: would use 643.45 MiB, maximum: 667.57 MiB. "),
        _NEW.format("User memory limit exceeded: would use 49.26 MiB, maximum: 47.68 MiB. "),
    ],
    ids=["20.8-total", "20.8-user", "26.5-total", "26.5-user"],
)
def test_ClickHouse_整台服务器或账号内存不够_说稍后再查_可重试(error: str) -> None:
    from contracts.errors import UpstreamError

    with pytest.raises(UpstreamError) as raised:
        _client(400, {"error": error}).load_response({"measures": ["v.x"]}, CTX)
    assert "稍后再查" in raised.value.message and "内存上限" not in raised.value.message
    error_body = json.loads(mcp.failed(raised.value, raised.value.message)["content"][1]["text"])
    assert error_body["error"]["code"] == "UPSTREAM_UNAVAILABLE"
    assert error_body["error"]["retryable"] is True


def test_Impala的内存上限原文_不被认成ClickHouse服务器内存紧张() -> None:
    error = (
        "Error: Memory limit exceeded: Error occurred on backend dw-node:22000 by fragment "
        "e64b1f0a:2. Memory left in process limit: 1.2 GB. Query(e64b1f0a) limit 2.0 GB"
    )
    with pytest.raises(Exception) as raised:
        _client(400, {"error": error}).load_response({"measures": ["v.x"]}, CTX)
    assert "稍后再查" not in str(raised.value) and "内存上限" not in str(raised.value)


@pytest.mark.parametrize(
    "error",
    [
        _NEW.format("Timeout exceeded: elapsed 3000.157571 ms, maximum: 3000 ms. "),
        _NEW.format("Estimated query execution time (15.61907 seconds) is too long. Maximum: 3. "),
    ],
    ids=["26.5-159", "26.5-160"],
)
def test_新版本ClickHouse执行超时_没有码也按引擎超时(error: str) -> None:
    from modules.cube_gateway.client import CubeEngineTimeoutError

    with pytest.raises(CubeEngineTimeoutError):
        _client(400, {"error": error}).load_response({"measures": ["v.x"]}, CTX)


@pytest.mark.parametrize("code", [159, 160])
def test_ClickHouse_执行超时_按引擎超时_不可重试(code: int) -> None:
    from modules.cube_gateway.client import CubeEngineTimeoutError

    body = {"error": _CH.format(code, "Timeout exceeded: elapsed 600 seconds, maximum: 600")}
    with pytest.raises(CubeEngineTimeoutError):
        _client(400, body).load_response({"measures": ["v.x"]}, CTX)


def test_试点报告照旧写数据库原话_只给平台管理员看() -> None:
    from modules.cube_gateway import rolling

    cube = _client(400, {"error": _CH.format(47, "Missing columns: 'salary_raw'")})
    query = {"measures": ["v.x"], "dimensions": ["v.y"]}
    with pytest.raises(InvalidQueryError) as raised:
        cube.load_response(query, CTX)
    assert "salary_raw" in rolling._failure(raised.value, cube, query, CTX, 1.0)
