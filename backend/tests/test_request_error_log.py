from __future__ import annotations

from typing import Any

import pytest
from fastapi import FastAPI, Request
from fastapi.testclient import TestClient

from apps.api import errors
from apps.api.middleware import RequestContextMiddleware
from contracts.errors import InvalidQueryError
from contracts.query import NativeQueryRequest

QUERY = {
    "model_id": "sales",
    "view": "orders_view",
    "query": {
        "measures": ["orders_view.amount"],
        "dimensions": ["orders_view.region"],
        "timeDimensions": [
            {
                "dimension": "orders_view.created_at",
                "granularity": "month",
                "dateRange": ["2026-01-01", "2026-03-31"],
            }
        ],
        "filters": [
            {
                "or": [
                    {
                        "member": "orders_view.customer",
                        "operator": "equals",
                        "values": ["机密客户甲"],
                    }
                ]
            }
        ],
        "limit": 100,
    },
}


@pytest.fixture
def app(monkeypatch: pytest.MonkeyPatch) -> tuple[TestClient, list[dict[str, Any]]]:
    logged: list[dict[str, Any]] = []

    class _Logger:
        def _log(self, event: str, **fields: Any) -> None:
            logged.append({"event": event, **fields})

        info = warning = error = exception = _log

    monkeypatch.setattr(errors, "logger", _Logger())
    app = FastAPI()
    app.add_middleware(RequestContextMiddleware)
    errors.register_error_handlers(app)

    @app.post("/query")
    def query(request: NativeQueryRequest, http: Request) -> None:
        errors.remember_query(http, request)
        raise InvalidQueryError("查询包含未授权或不属于 View 的度量: [orders_view.amount]")

    return TestClient(app, raise_server_exceptions=False), logged


def test_a_rejected_query_logs_status_reason_and_members_but_not_filter_values(app) -> None:
    client, logged = app
    response = client.post("/query", json=QUERY)
    assert response.status_code == 422
    entry = next(e for e in logged if e["event"] == "app_error")
    assert entry["status"] == 422 and entry["method"] == "POST" and entry["path"] == "/query"
    assert entry["request_id"] == response.json()["error"]["request_id"]
    assert "不属于 View" in entry["message"]
    q = entry["query"]
    assert q["model_id"] == "sales" and q["view"] == "orders_view"
    assert q["measures"] == ["orders_view.amount"]
    assert "orders_view.created_at:month" in q["dimensions"]
    assert q["filters"] == ["orders_view.customer equals"]
    assert "机密客户甲" not in repr(entry) and "2026-01-01" not in repr(entry)


def test_a_malformed_query_body_logs_which_field_and_what_was_asked(app) -> None:
    client, logged = app
    bad = {**QUERY, "query": {**QUERY["query"], "dimension": ["orders_view.region"]}}
    response = client.post("/query", json=bad)
    assert response.status_code == 422
    entry = next(e for e in logged if e["event"] == "request_invalid")
    assert entry["status"] == 422 and entry["path"] == "/query"
    assert "dimension" in entry["details"]
    assert entry["query"]["view"] == "orders_view"
    assert "机密客户甲" not in repr(entry)
