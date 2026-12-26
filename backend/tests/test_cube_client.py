from __future__ import annotations

import json
from decimal import Decimal

import httpx
import jwt
import pytest

from contracts.errors import ErrorCode, UpstreamError
from core.logging import request_id_var
from modules.cube_gateway import client as cube_client
from modules.cube_gateway.client import (
    CubeClient,
    CubeEngineTimeoutError,
    CubeProtocolError,
    CubeTimeoutError,
)

SECRET = "cube-secret-that-is-at-least-thirty-two-bytes-long"


def test_sql_sends_cube_http_protocol_request_and_security_context() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.method == "POST"
        assert str(request.url) == "http://cube:4000/cubejs-api/v1/cubesql"
        assert json.loads(request.content) == {"query": "SELECT 1 AS answer"}
        assert request.headers["content-type"] == "application/json"
        token = request.headers["authorization"].removeprefix("Bearer ")
        claims = jwt.decode(token, SECRET, algorithms=["HS256"])
        assert claims["tenant_id"] == "tenant-a"
        assert claims["exp"] > claims["iat"]
        assert 60 <= claims["exp"] - claims["iat"] <= 90
        return httpx.Response(
            200,
            json={"schema": [{"name": "answer", "column_type": "Int64"}], "data": [["1"]]},
        )

    client = CubeClient("http://cube:4000/", SECRET, transport=httpx.MockTransport(handler))

    assert client.sql("SELECT 1 AS answer", {"tenant_id": "tenant-a"}) == [{"answer": "1"}]


def test_token_and_http_read_timeout_cover_a_long_operation() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        token = request.headers["authorization"].removeprefix("Bearer ")
        claims = jwt.decode(token, SECRET, algorithms=["HS256"])
        assert claims["exp"] - claims["iat"] >= 630
        assert 0 < request.extensions["timeout"]["read"] <= 600
        return httpx.Response(200, json={"data": []})

    CubeClient("http://cube:4000", SECRET, timeout=600, transport=httpx.MockTransport(handler)).sql(
        "SELECT 1", {}
    )


def test_sql_preserves_json_decimals_and_numeric_strings_exactly() -> None:
    body = (
        '{"schema":[{"name":"amount","column_type":"Decimal128"},'
        '{"name":"identifier","column_type":"Utf8"}],'
        '"data":[[9007199254740993.123456789,"900719925474099312345"]]}'
    )
    transport = httpx.MockTransport(lambda _: httpx.Response(200, text=body))

    rows = CubeClient("http://cube:4000", SECRET, transport=transport).sql(
        "SELECT amount, identifier FROM facts", {}
    )

    assert rows == [
        {
            "amount": Decimal("9007199254740993.123456789"),
            "identifier": "900719925474099312345",
        }
    ]


def test_sql_accepts_mapping_rows_without_coercing_values() -> None:
    transport = httpx.MockTransport(
        lambda _: httpx.Response(200, json={"data": [{"amount": "12.30"}]})
    )

    assert CubeClient("http://cube:4000", SECRET, transport=transport).sql(
        "SELECT amount FROM facts", {}
    ) == [{"amount": "12.30"}]


def test_sql_polls_after_continue_wait() -> None:
    responses = iter(
        [
            httpx.Response(200, json={"error": "Continue wait"}),
            httpx.Response(
                200,
                json={"schema": [{"name": "value", "column_type": "Int64"}], "data": [["7"]]},
            ),
        ]
    )
    calls = 0

    def handler(_: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        return next(responses)

    rows = CubeClient(
        "http://cube:4000", SECRET, timeout=1, transport=httpx.MockTransport(handler)
    ).sql("SELECT 7 AS value", {})

    assert rows == [{"value": "7"}]
    assert calls == 2


def test_continue_wait_polling_uses_bounded_backoff(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    responses = iter(
        [
            httpx.Response(200, json={"error": "Continue wait"}),
            httpx.Response(200, json={"data": []}),
        ]
    )
    sleeps: list[float] = []
    monkeypatch.setattr(cube_client.time, "sleep", sleeps.append)
    client = CubeClient(
        "http://cube:4000",
        SECRET,
        timeout=1,
        transport=httpx.MockTransport(lambda _: next(responses)),
    )

    client.sql("SELECT 1", {})

    assert sleeps == [0.1]


def test_continue_wait_polling_stops_at_the_overall_deadline(
    monkeypatch: pytest.MonkeyPatch,
) -> None:

    clock = iter([100.0, 100.0, 100.0, 101.1, 101.1])
    monkeypatch.setattr(cube_client.time, "monotonic", lambda: next(clock))
    calls = 0

    def handler(_: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        return httpx.Response(200, json={"error": "Continue wait"})

    client = CubeClient(
        "http://cube:4000", SECRET, timeout=1, transport=httpx.MockTransport(handler)
    )

    with pytest.raises(CubeTimeoutError) as caught:
        client.sql("SELECT slow_measure FROM facts", {})

    assert calls == 1

    assert caught.value.params == {"timeout_seconds": 1, "running": True, "waited_seconds": 1.1}


@pytest.mark.parametrize(
    "response",
    [
        httpx.Response(502, json={"error": "warehouse unavailable"}),
        httpx.Response(200, text="not json"),
        httpx.Response(200, json={"schema": [], "data": "wrong"}),
        httpx.Response(200, json={"schema": [{"name": "a"}], "data": [[1, 2]]}),
    ],
)
def test_sql_turns_http_json_and_shape_failures_into_stable_app_error(
    response: httpx.Response,
) -> None:
    client = CubeClient(
        "http://cube:4000", SECRET, transport=httpx.MockTransport(lambda _: response)
    )

    with pytest.raises(UpstreamError) as caught:
        client.sql("SELECT 1", {})

    assert caught.value.code == ErrorCode.UPSTREAM_ERROR


def test_sql_rejects_duplicate_column_aliases() -> None:
    response = httpx.Response(
        200,
        json={
            "schema": [{"name": "amount"}, {"name": "amount"}],
            "data": [["1", "2"]],
        },
    )
    client = CubeClient(
        "http://cube:4000", SECRET, transport=httpx.MockTransport(lambda _: response)
    )

    with pytest.raises(UpstreamError, match="重复"):
        client.sql("SELECT 1 AS amount, 2 AS amount", {})


def test_sql_does_not_follow_redirects() -> None:
    client = CubeClient(
        "http://cube:4000",
        SECRET,
        transport=httpx.MockTransport(
            lambda _: httpx.Response(307, headers={"location": "http://other.invalid"})
        ),
    )

    with pytest.raises(UpstreamError):
        client.sql("SELECT 1", {})


def test_connection_failure_is_a_stable_app_error() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("secret host detail", request=request)

    client = CubeClient("http://cube:4000", SECRET, transport=httpx.MockTransport(handler))

    with pytest.raises(UpstreamError) as caught:
        client.sql("SELECT 1", {})

    assert caught.value.code == ErrorCode.UPSTREAM_ERROR
    assert "secret host detail" not in str(caught.value)


def test_context_manager_closes_the_http_client() -> None:
    client = CubeClient(
        "http://cube:4000",
        SECRET,
        transport=httpx.MockTransport(lambda _: httpx.Response(200, json={"data": []})),
    )

    with client:
        assert client.sql("SELECT 1", {}) == []

    assert client.closed


def test_clients_without_transport_share_one_connection_pool() -> None:

    with CubeClient("http://cube:4000", SECRET) as first:
        pass
    second = CubeClient("http://cube:4000", SECRET)

    assert second._client is first._client
    assert not second._client.is_closed
    assert first.closed


def test_meta_uses_authenticated_meta_endpoint() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.method == "GET"
        assert str(request.url) == "http://cube:4000/cubejs-api/v1/meta"
        assert request.headers["authorization"].startswith("Bearer ")
        return httpx.Response(200, json={"cubes": []})

    result = CubeClient("http://cube:4000", SECRET, transport=httpx.MockTransport(handler)).meta(
        {"tenant_id": "tenant-a"}
    )

    assert result == {"cubes": []}


def test_meta_rejects_cube_error_payload() -> None:
    client = CubeClient(
        "http://cube:4000",
        SECRET,
        transport=httpx.MockTransport(
            lambda _: httpx.Response(200, json={"error": "metadata unavailable"})
        ),
    )

    with pytest.raises(CubeProtocolError):
        client.meta({})


def test_load_uses_native_json_query_and_preserves_exact_numeric_strings() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/cubejs-api/v1/load"
        assert json.loads(request.content) == {"query": {"measures": ["analysis.amount"]}}
        return httpx.Response(200, json={"data": [{"analysis.amount": "9007199254740993.123456"}]})

    with CubeClient("http://cube", SECRET, transport=httpx.MockTransport(handler)) as client:
        assert client.load({"measures": ["analysis.amount"]}, {}) == [
            {"amount": "9007199254740993.123456"}
        ]


def test_load_response_preserves_cube_data_and_annotation() -> None:
    payload = {
        "data": [{"overview.amount": "9007199254740993.123456"}],
        "annotation": {"measures": {"overview.amount": {"type": "number"}}},
    }
    client = CubeClient(
        "http://cube",
        SECRET,
        transport=httpx.MockTransport(lambda _: httpx.Response(200, json=payload)),
    )

    assert client.load_response({"measures": ["overview.amount"]}, {}) == payload


def _load_headers(request_id: str | None) -> httpx.Headers:
    seen: list[httpx.Headers] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request.headers)
        return httpx.Response(200, json={"data": []})

    token = request_id_var.set(request_id)
    try:
        CubeClient("http://cube", SECRET, transport=httpx.MockTransport(handler)).load_response(
            {"measures": ["overview.amount"]}, {}
        )
    finally:
        request_id_var.reset(token)
    return seen[0]


def test_load_sends_platform_request_id_to_cube() -> None:

    rid = "8f3c2a1e-1111-2222-3333-444455556666"
    assert _load_headers(rid)["x-request-id"] == rid


@pytest.mark.parametrize("rid", [None, "", "a b", "x" * 37, "abc\n", "req\r\nX-Evil: 1", "编号"])
def test_no_request_id_header_without_valid_context(rid: str | None) -> None:

    assert "x-request-id" not in _load_headers(rid)


def test_continue_wait_poll_resends_the_same_request_id(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(cube_client.time, "sleep", lambda _: None)
    rid = "8f3c2a1e-1111-2222-3333-444455556666"
    sent: list[str | None] = []
    responses = iter(
        [
            httpx.Response(200, json={"error": "Continue wait"}),
            httpx.Response(200, json={"data": []}),
        ]
    )

    def handler(request: httpx.Request) -> httpx.Response:
        sent.append(request.headers.get("x-request-id"))
        return next(responses)

    token = request_id_var.set(rid)
    try:
        CubeClient("http://cube", SECRET, transport=httpx.MockTransport(handler)).load_response(
            {"measures": ["overview.amount"]}, {}
        )
    finally:
        request_id_var.reset(token)

    assert sent == [rid, rid]


def test_compile_sql_hits_sql_endpoint_and_returns_text_and_params() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/cubejs-api/v1/sql"
        assert json.loads(request.content) == {"query": {"measures": ["overview.total"]}}
        return httpx.Response(
            200,
            json={
                "sql": {"sql": ["SELECT sum(amount) FROM facts", ["p1"]], "aliasNameToMember": {}}
            },
        )

    with CubeClient("http://cube", SECRET, transport=httpx.MockTransport(handler)) as client:
        sql, params = client.compile_sql({"measures": ["overview.total"]}, {})

    assert sql == "SELECT sum(amount) FROM facts"
    assert params == ["p1"]


def test_compile_sql_rejects_cube_error_payload() -> None:
    client = CubeClient(
        "http://cube:4000",
        SECRET,
        transport=httpx.MockTransport(
            lambda _: httpx.Response(200, json={"error": "compile failed"})
        ),
    )

    with pytest.raises(CubeProtocolError):
        client.compile_sql({}, {})


def test_compile_sql_rejects_missing_sql_field() -> None:
    client = CubeClient(
        "http://cube:4000",
        SECRET,
        transport=httpx.MockTransport(lambda _: httpx.Response(200, json={"sql": {}})),
    )

    with pytest.raises(CubeProtocolError):
        client.compile_sql({}, {})


def test_sql_diagnostic_accepts_actual_chunked_protocol() -> None:
    body = (
        '{"schema":[{"name":"amount","column_type":"Double"}]}\n'
        '{"data":[["1"]]}\n{"data":[["2"]]}\n'
    )
    with CubeClient(
        "http://cube",
        SECRET,
        transport=httpx.MockTransport(lambda _: httpx.Response(200, text=body)),
    ) as client:
        assert client.sql("SELECT 1", {}) == [{"amount": "1"}, {"amount": "2"}]


def test_meta_is_cached_per_model_tenant_and_groups(monkeypatch) -> None:

    calls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request.url.path)
        if len(calls) == 4:
            return httpx.Response(200, json={"error": "compile failed"})
        return httpx.Response(200, json={"cubes": [{"name": f"v{len(calls)}"}]})

    shared = httpx.Client(transport=httpx.MockTransport(handler))
    monkeypatch.setattr(cube_client, "_shared_client", lambda: shared)
    monkeypatch.setattr(cube_client, "_META_CACHE", {})
    base = {"kind": "cube-query", "tenant": "t", "model": "a" * 64, "groups": ["viewer"]}

    def meta(**changes: object) -> dict:
        return CubeClient("http://cube:4000", SECRET).meta({**base, **changes})

    first = meta()
    assert meta(actor="someone-else", artifact="x", snapshots={"c": "s"}) is first
    assert len(calls) == 1
    assert meta(groups=["admin"]) != first
    assert meta(model="b" * 64) != first
    with pytest.raises(CubeProtocolError):
        meta(channel="sql")
    assert len(calls) == 4
    meta(channel="sql")
    assert len(calls) == 5
    CubeClient("http://cube:4000", SECRET).meta(base, detail=True)
    assert len(calls) == 6


def test_a_call_budget_cuts_the_wait_short_and_is_shared_by_later_queries() -> None:

    import time as real_time

    calls = 0

    def handler(_: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        return httpx.Response(200, json={"error": "Continue wait"})

    client = CubeClient(
        "http://cube:4000", SECRET, timeout=30, transport=httpx.MockTransport(handler)
    )
    started = real_time.monotonic()
    with cube_client.budget(0.3):
        with pytest.raises(CubeTimeoutError) as caught:
            client.sql("SELECT slow_measure FROM facts", {})

        assert caught.value.params["timeout_seconds"] == 0.3
        assert real_time.monotonic() - started < 5
        sent = calls
        with pytest.raises(CubeTimeoutError) as again:
            client.sql("SELECT another FROM facts", {})
        assert calls == sent

        assert again.value.params == {"timeout_seconds": 0.3}
        with cube_client.budget(60), pytest.raises(CubeTimeoutError):
            client.sql("SELECT third FROM facts", {})
        assert calls == sent

    assert cube_client._call_budget.get() is None


def test_a_timeout_after_continue_wait_says_the_query_is_still_running() -> None:

    sent = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal sent
        sent += 1
        if sent == 1:
            return httpx.Response(200, json={"error": "Continue wait"})
        raise httpx.ReadTimeout("held", request=request)

    client = CubeClient(
        "http://cube:4000", SECRET, timeout=30, transport=httpx.MockTransport(handler)
    )
    with pytest.raises(CubeTimeoutError) as caught:
        client.load({"measures": ["facts.slow"]}, {})
    assert caught.value.params is not None
    assert caught.value.params["running"] is True
    assert caught.value.params["waited_seconds"] >= 0


def test_a_timeout_without_continue_wait_does_not_claim_the_query_is_running() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("held", request=request)

    client = CubeClient(
        "http://cube:4000", SECRET, timeout=30, transport=httpx.MockTransport(handler)
    )
    with pytest.raises(CubeTimeoutError) as caught:
        client.load({"measures": ["facts.slow"]}, {})
    assert caught.value.params == {"timeout_seconds": 30}


@pytest.mark.parametrize(
    "error",
    [
        "TimeoutError: Query execution timeout after 10 min of waiting",
        "Error: canceling statement due to statement timeout",
    ],
)
def test_cube_or_database_timeouts_are_told_apart_from_our_own(error: str) -> None:

    sent = 0

    def handler(_: httpx.Request) -> httpx.Response:
        nonlocal sent
        sent += 1
        if sent == 1:
            return httpx.Response(200, json={"error": "Continue wait"})
        return httpx.Response(400, json={"error": error})

    client = CubeClient(
        "http://cube:4000", SECRET, timeout=30, transport=httpx.MockTransport(handler)
    )
    with pytest.raises(CubeEngineTimeoutError) as caught:
        client.load({"measures": ["facts.slow"]}, {})
    assert caught.value.params == {"engine": True}
