from __future__ import annotations

import contextlib
import json
import os
import shutil
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, delete, select, text
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import NullPool

from modules.codebase import profiling
from modules.cube_gateway.service import CubeQueryService

pytestmark = pytest.mark.integration


FACT_TABLE = f"fact_valuation_{uuid.uuid4().hex[:6]}"

_SOURCE_ID_HOLDER: dict[str, str] = {}


@pytest.fixture(scope="module")
def api_env(tmp_path_factory: pytest.TempPathFactory) -> Iterator[dict[str, Any]]:

    from cryptography.fernet import Fernet

    root = tmp_path_factory.mktemp("api")
    data_root = root / "data"

    os.environ["DATA_ROOT"] = str(data_root)
    os.environ["SECRET_ENCRYPTION_KEY"] = Fernet.generate_key().decode()
    os.environ["DEV_SKIP_AUTH"] = "false"
    os.environ["JWT_SIGNING_KEYS"] = "test-key-" + "x" * 40

    from core.settings import get_settings

    get_settings.cache_clear()
    settings = get_settings()

    engine = create_engine(settings.database_url, poolclass=NullPool)
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1 FROM table_asset LIMIT 0"))
    except Exception as exc:
        pytest.skip(f"无可用 PostgreSQL：{exc}")

    source_id = f"src_{uuid.uuid4().hex[:8]}"

    from contracts.dataset import DatasetSpec
    from modules.data_platform import repository, versioning
    from modules.data_platform.mapping import RowMapper
    from modules.data_platform.merge import merge_into_new_version
    from modules.data_platform.storage import VersionLayout

    spec = DatasetSpec(
        id=source_id,
        name="估值主表",
        table=FACT_TABLE,
        primary_key=["record_id"],
        columns=[
            {"column": "record_id", "type": "string", "nullable": False},
            {"column": "period", "type": "string"},
            {
                "column": "amount",
                "type": "decimal",
                "precision": 38,
                "scale": 6,
            },
        ],
    )

    factory = sessionmaker(bind=engine, expire_on_commit=False)
    with factory() as session:
        repository.save_dataset(session, spec)
        layout = VersionLayout(data_root, source_id, "v20260901T120000000")
        layout.ensure_directory()
        merge_into_new_version(
            delta=RowMapper(spec.columns).to_arrow(
                [
                    {"record_id": "r1", "period": "2026-07", "amount": Decimal("1000.000001")},
                    {"record_id": "r2", "period": "2026-08", "amount": Decimal("2000.000002")},
                ]
            ),
            previous_parquet=None,
            output_parquet=layout.table_path(FACT_TABLE),
            primary_key=["record_id"],
        )
        versioning.begin_version(session, source_id=source_id, layout=layout)
        versioning.publish_version(
            session, source_id=source_id, version_id=layout.version_id, row_counts={FACT_TABLE: 2}
        )

        from db.models import CubeSnapshotPublication
        from modules.data_platform.cube_snapshot import publish_query_snapshot

        tables = publish_query_snapshot(
            engine, source_id, layout.version_id, layout.directory, reader_role=None
        )
        session.add(
            CubeSnapshotPublication(
                source_id=source_id, version_id=layout.version_id, tables=tables
            )
        )
        session.commit()

    from apps.api.main import create_app

    patcher = pytest.MonkeyPatch()

    client = TestClient(create_app(), raise_server_exceptions=False)

    _SOURCE_ID_HOLDER["id"] = source_id
    yield {"client": client, "source_id": source_id, "engine": engine, "factory": factory}

    patcher.undo()
    from modules.data_platform.cube_snapshot import drop_snapshot

    drop_snapshot(engine, source_id, layout.version_id)
    with engine.begin() as conn:
        conn.execute(text("DELETE FROM table_asset WHERE id = :i"), {"i": source_id})
    engine.dispose()
    get_settings.cache_clear()


@pytest.fixture
def client(api_env: dict[str, Any]) -> TestClient:
    return api_env["client"]


@pytest.fixture
def admin_token() -> str:
    from modules.governance.tokens import issue_token

    return issue_token(actor_type="user", actor_id="tester", role="admin")


@pytest.fixture
def viewer_token() -> str:
    from modules.governance.tokens import issue_token

    return issue_token(actor_type="user", actor_id="viewer", role="viewer")


@pytest.fixture
def sql_connection_id(api_env: dict[str, Any]) -> Iterator[str]:
    from db.models import DataConnection

    identifier = "sql_api_" + uuid.uuid4().hex[:12]
    with api_env["factory"].begin() as session:
        session.add(
            DataConnection(
                id=identifier,
                name="SQL selection fixture",
                kind="postgresql",
                dsn="postgresql://example.invalid/test",
            )
        )
    try:
        yield identifier
    finally:
        with api_env["engine"].begin() as connection:
            connection.execute(delete(DataConnection).where(DataConnection.id == identifier))


@pytest.fixture
def export_model_id(api_env: dict[str, Any]) -> Iterator[str]:
    from db.models import ExportJobRecord, SemanticModel

    identifier = "export_api_" + uuid.uuid4().hex[:12]
    with api_env["factory"].begin() as session:
        session.add(SemanticModel(id=identifier, draft={}, revision=1))
    try:
        yield identifier
    finally:
        with api_env["engine"].begin() as connection:
            connection.execute(
                delete(ExportJobRecord).where(
                    ExportJobRecord.query["model_id"].astext == identifier
                )
            )
            connection.execute(delete(SemanticModel).where(SemanticModel.id == identifier))


def _auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def test_health_needs_no_auth(client: TestClient) -> None:
    assert client.get("/health").json() == {"status": "ok"}


def test_ready_reports_dependencies(client: TestClient) -> None:
    body = client.get("/ready").json()
    assert body["database"] == "ok"
    assert body["status"] in {"ok", "degraded"}


def test_missing_token_returns_401_with_error_contract(client: TestClient) -> None:
    response = client.post("/api/v1/query", json={"metrics": ["metric_valuation_amount"]})
    assert response.status_code == 401
    error = response.json()["error"]
    assert error["code"] == "UNAUTHENTICATED"
    assert error["request_id"]


def test_old_metric_query_payload_is_rejected(client: TestClient, viewer_token: str) -> None:
    response = client.post("/api/v1/query", json={"metrics": ["nope"]}, headers=_auth(viewer_token))
    assert response.status_code == 422, response.text
    assert response.json()["error"]["code"] == "INVALID_REQUEST"


def test_malformed_request_returns_422_naming_the_field(
    client: TestClient, viewer_token: str
) -> None:

    response = client.post(
        "/api/v1/query",
        json={"metrics": ["metric_valuation_amount"], "dimension": ["period"]},
        headers=_auth(viewer_token),
    )
    assert response.status_code == 422
    error = response.json()["error"]
    assert error["code"] == "INVALID_REQUEST"
    assert "dimension" in error["message"]


def test_request_id_is_echoed(client: TestClient) -> None:

    response = client.get("/health", headers={"X-Request-Id": "trace-me-123"})
    assert response.headers["X-Request-Id"] == "trace-me-123"


def test_request_id_uuid_is_echoed_verbatim(client: TestClient) -> None:
    rid = str(uuid.uuid4())
    assert client.get("/health", headers={"X-Request-Id": rid}).headers["X-Request-Id"] == rid


@pytest.mark.parametrize("sent", ["req_123", "a" * 37, "a b"])
def test_request_id_not_fitting_is_replaced_by_uuid(client: TestClient, sent: str) -> None:

    got = client.get("/health", headers={"X-Request-Id": sent}).headers["X-Request-Id"]
    assert got != sent
    assert str(uuid.UUID(got)) == got


def test_unhandled_exception_header_matches_body_request_id(
    client: TestClient, viewer_token: str, monkeypatch: pytest.MonkeyPatch
) -> None:

    def _boom(self: CubeQueryService, *args: Any, **kwargs: Any) -> list[Any]:
        raise RuntimeError("装的：模拟未预期异常")

    monkeypatch.setattr(CubeQueryService, "native_metadata", _boom)

    response = client.get(
        "/api/v1/schema", params={"model_id": "valuation"}, headers=_auth(viewer_token)
    )

    assert response.status_code == 500
    error = response.json()["error"]
    assert error["code"] == "INTERNAL"
    assert error["request_id"]
    assert response.headers.get("X-Request-Id") == error["request_id"]


def test_query_returns_decimal_as_string(
    client: TestClient, viewer_token: str, monkeypatch: pytest.MonkeyPatch
) -> None:

    from contracts.query import NativeQueryResult

    monkeypatch.setattr(
        CubeQueryService,
        "run_native",
        lambda self, session, request: NativeQueryResult(
            data=[{"report.period": "2026-07", "report.amount": "1000.000001"}],
            annotation={"measures": {"report.amount": {"type": "number"}}},
            release_id="release-1",
            snapshot_set_id="a" * 64,
        ),
    )
    response = client.post(
        "/api/v1/query",
        json={
            "model_id": "valuation",
            "view": "report",
            "query": {
                "measures": ["report.amount"],
                "dimensions": ["report.period"],
            },
        },
        headers=_auth(viewer_token),
    )
    assert response.status_code == 200, response.text
    body = response.json()

    assert body["release_id"] == "release-1"
    assert body["data"][0]["report.amount"] == "1000.000001"
    assert isinstance(body["data"][0]["report.amount"], str), "金额必须序列化为字符串"


def test_query_rejects_injection_in_dimension(client: TestClient, viewer_token: str) -> None:

    response = client.post(
        "/api/v1/query",
        json={
            "model_id": "valuation",
            "view": "report",
            "query": {"dimensions": ["report.period; DROP TABLE data_source"]},
        },
        headers=_auth(viewer_token),
    )
    assert response.status_code == 422


def test_mcp_query_uses_same_gateway_and_authentication(
    client: TestClient, viewer_token: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    from contracts.query import NativeQueryResult

    monkeypatch.setattr(
        CubeQueryService,
        "run_native",
        lambda self, session, request: NativeQueryResult(
            data=[{"report.amount": "9007199254740993.123456"}],
            annotation={},
            release_id="release-1",
            snapshot_set_id="a" * 64,
        ),
    )
    payload = {
        "jsonrpc": "2.0",
        "id": 1,
        "method": "tools/call",
        "params": {
            "name": "cube_query",
            "arguments": {
                "model_id": "valuation",
                "view": "report",
                "query": {"measures": ["report.amount"]},
            },
        },
    }

    assert client.post("/api/v1/mcp", json=payload).status_code == 401
    response = client.post("/api/v1/mcp", json=payload, headers=_auth(viewer_token))
    assert response.status_code == 200
    assert (
        response.json()["result"]["structuredContent"]["data"][0]["report.amount"]
        == "9007199254740993.123456"
    )


def test_mcp_query_results_carry_the_status_for_external_clients_and_the_assistant(
    client: TestClient, viewer_token: str, monkeypatch: pytest.MonkeyPatch
) -> None:

    from contracts.query import NativeQueryResult
    from modules.tasks import freshness

    monkeypatch.setattr(
        CubeQueryService,
        "run_native",
        lambda self, session, request: NativeQueryResult(
            data=[], annotation={}, release_id="release-1", snapshot_set_id="b" * 64
        ),
    )
    seen: list[tuple[str, str | None]] = []

    def read(session, model_id, snapshot_set_id=None):
        seen.append((model_id, snapshot_set_id))
        return {"data_as_of": "2026-11-29T02:00:00+00:00"}

    monkeypatch.setattr(freshness, "for_query", read)
    payload = {
        "jsonrpc": "2.0",
        "id": 1,
        "method": "tools/call",
        "params": {
            "name": "cube_query",
            "arguments": {
                "model_id": "valuation",
                "view": "report",
                "query": {"measures": ["report.amount"]},
            },
        },
    }
    for extra in ({}, {"X-Shuzi-Via": "assistant"}):
        response = client.post(
            "/api/v1/mcp", json=payload, headers={**_auth(viewer_token), **extra}
        )
        assert response.status_code == 200, response.text
        result = response.json()["result"]
        status = result["structuredContent"]["status"]
        assert status["outcome"] == "empty" and status["data_as_of"].startswith("2026-11-29")
        assert "succeeded with 0 rows" in result["content"][0]["text"]
        assert "isError" not in result
    assert seen == [("valuation", "b" * 64)] * 2


def _rpc(client: TestClient, token: str, method: str, params: dict | None = None, **extra):
    body = {"jsonrpc": "2.0", "method": method, "params": params or {}, **extra}
    return client.post("/api/v1/mcp", json=body, headers=_auth(token))


def test_mcp_speaks_2026_07_28_and_the_handshake_versions(
    client: TestClient, viewer_token: str
) -> None:
    meta = {"io.modelcontextprotocol/protocolVersion": "2026-07-28",
            "io.modelcontextprotocol/clientCapabilities": {}}  # fmt: skip
    discovered = _rpc(client, viewer_token, "server/discover", {"_meta": meta}, id=1).json()
    assert discovered["result"]["supportedVersions"] == ["2026-07-28"]
    assert discovered["result"]["resultType"] == "complete"
    assert "tools" in discovered["result"]["capabilities"]

    assert "cube_get_metadata" in discovered["result"]["instructions"]

    def post(body: dict, **headers: str):
        return client.post(
            "/api/v1/mcp",
            json={"jsonrpc": "2.0", "id": 9, **body},
            headers={**_auth(viewer_token), **headers},
        )

    supported = ["2026-07-28", "2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"]
    unknown = post(
        {
            "method": "tools/list",
            "params": {"_meta": {**meta, "io.modelcontextprotocol/protocolVersion": "2099-01-01"}},
        }
    )
    assert unknown.status_code == 400 and unknown.json()["error"]["code"] == -32022
    assert unknown.json()["error"]["data"] == {"supported": supported, "requested": "2099-01-01"}
    mismatch = post(
        {"method": "tools/list", "params": {"_meta": meta}}, **{"Mcp-Method": "tools/call"}
    )
    assert mismatch.status_code == 400 and mismatch.json()["error"]["code"] == -32020
    modern_missing = post({"method": "nope/x", "params": {"_meta": meta}})
    assert modern_missing.status_code == 404 and modern_missing.json()["error"]["code"] == -32601

    init = post({"method": "initialize", "params": {"protocolVersion": "2025-06-18"}}).json()
    assert init["result"]["protocolVersion"] == "2025-06-18"

    ours = {"resources": {}, "extensions": {"io.modelcontextprotocol/ui": {}}}
    assert init["result"]["capabilities"] == {"tools": {"listChanged": True}, **ours}
    assert init["result"]["serverInfo"] == {"name": "shuzi", "version": "1.0"}

    assert "cube_get_metadata" in init["result"]["instructions"]
    newer = post({"method": "initialize", "params": {"protocolVersion": "2030-01-01"}}).json()
    assert newer["result"]["protocolVersion"] == "2025-11-25"
    legacy = {"MCP-Protocol-Version": "2025-06-18"}
    assert post({"method": "ping"}, **legacy).json()["result"]["resultType"] == "complete"
    legacy_list = post({"method": "tools/list"}, **legacy).json()["result"]["tools"]
    assert legacy_list

    legacy_missing = post({"method": "nope/x"}, **legacy)
    assert legacy_missing.status_code == 200
    assert legacy_missing.json()["error"]["code"] == -32601

    legacy_bad = post({"method": "tools/call", "params": {"name": "cube_query", "arguments": {}}})
    assert legacy_bad.status_code == 200 and legacy_bad.json()["result"]["isError"] is True

    notified = _rpc(client, viewer_token, "notifications/cancelled")
    assert notified.status_code == 202 and notified.content == b""
    listed = post({"method": "tools/list", "params": {"_meta": meta}},
                  **{"MCP-Protocol-Version": "2026-07-28", "Mcp-Method": "tools/list"}).json()["result"]  # fmt: skip
    assert listed["resultType"] == "complete" and listed["cacheScope"] == "private"
    assert listed["ttlMs"] > 0
    assert listed["tools"] and all(
        t["annotations"]["readOnlyHint"] is True for t in listed["tools"]
    )
    assert client.get("/api/v1/mcp", headers=_auth(viewer_token)).status_code == 405


def test_mcp_get_stream_tells_handshake_clients_when_tools_changed(
    client: TestClient, viewer_token: str, monkeypatch: pytest.MonkeyPatch
) -> None:

    from apps.api.routers import mcp as mcp_router
    from modules.cube_gateway.mcp import INSTRUCTIONS
    from modules.governance import agent_skills

    sse = {**_auth(viewer_token), "Accept": "text/event-stream"}

    def event(**headers: str) -> dict[str, str]:
        got = client.get("/api/v1/mcp", headers={**sse, **headers})
        assert got.status_code == 200
        assert got.headers["content-type"].startswith("text/event-stream")
        fields = dict(
            line.split(": ", 1) if ": " in line else (line.rstrip(":"), "")
            for line in got.text.strip("\n").split("\n")
        )
        return fields

    first = event()
    current = mcp_router.fingerprint()
    assert first["id"].startswith(current + ".") and first["retry"] == "60000"
    assert first["data"] == "", "没带 Last-Event-ID：只是占位事件"
    again = event(**{"Last-Event-ID": first["id"]})
    assert again["data"] == "" and again["id"] != first["id"], "指纹没变不通知，编号不重复"
    changed = event(**{"Last-Event-ID": "0123456789abcdef.00000000"})
    assert json.loads(changed["data"]) == {
        "jsonrpc": "2.0",
        "method": "notifications/tools/list_changed",
    }
    assert changed["id"].startswith(current + ".")

    assert client.get("/api/v1/mcp", headers={"Accept": "text/event-stream"}).status_code == 401

    mcp_router._definitions_fingerprint.cache_clear()
    monkeypatch.setattr(mcp_router, "_slimmed", lambda: ({"name": "x"},))
    try:
        assert mcp_router.fingerprint() != current
    finally:
        monkeypatch.undo()
        mcp_router._definitions_fingerprint.cache_clear()
    assert mcp_router.fingerprint() == current

    assert mcp_router.fingerprint({"cube_compare"}) != current
    assert mcp_router.fingerprint({"cube_nope"}) == current

    init = {"jsonrpc": "2.0", "id": 1, "method": "initialize",
            "params": {"protocolVersion": "2025-06-18"}}  # fmt: skip
    external = client.post("/api/v1/mcp", json=init, headers=_auth(viewer_token)).json()
    note = agent_skills.skills_note()
    assert external["result"]["instructions"] == mcp_router.FAST_PATHS + INSTRUCTIONS + note
    for skill in agent_skills.skills():
        assert f"{skill.name} {skill.version}" in note
    assistant = client.post(
        "/api/v1/mcp", json=init, headers={**_auth(viewer_token), "X-Shuzi-Via": "assistant"}
    ).json()
    assert assistant["result"]["capabilities"] == {"tools": {"listChanged": False}}
    assert assistant["result"]["instructions"] == INSTRUCTIONS
    meta = {"io.modelcontextprotocol/protocolVersion": "2026-07-28"}
    discover = {"jsonrpc": "2.0", "id": 2, "method": "server/discover", "params": {"_meta": meta}}
    found = client.post("/api/v1/mcp", json=discover, headers=_auth(viewer_token)).json()

    assert found["result"]["capabilities"] == {
        "tools": {},
        "resources": {},
        "extensions": {"io.modelcontextprotocol/ui": {}},
    }
    assert found["result"]["instructions"] == mcp_router.FAST_PATHS + INSTRUCTIONS + note


def test_mcp_caller_errors_are_tool_errors_for_external_clients_only(
    client: TestClient, viewer_token: str, monkeypatch: pytest.MonkeyPatch
) -> None:

    from contracts.errors import InvalidRequestError
    from modules.cube_gateway import query_guide

    near = "Dimension not found or not visible to you: report.perio; closest: report.period"

    def refuse(self, session, request):
        raise InvalidRequestError(near)

    monkeypatch.setattr(CubeQueryService, "run_native", refuse)
    meta = {"io.modelcontextprotocol/protocolVersion": "2026-07-28",
            "io.modelcontextprotocol/clientCapabilities": {}}  # fmt: skip
    modern = {"MCP-Protocol-Version": "2026-07-28", "Mcp-Method": "tools/call"}
    assistant = {"X-Shuzi-Via": "assistant"}
    query = {"model_id": "valuation", "view": "report", "query": {"dimensions": ["report.perio"]}}

    def call(name: str, arguments: object, *, new: bool = False, **headers: str):
        params: dict = {"name": name, "arguments": arguments}
        extra = dict(headers)
        if new:
            params["_meta"] = meta
            extra |= {**modern, "Mcp-Name": name}
        return client.post(
            "/api/v1/mcp",
            json={"jsonrpc": "2.0", "id": 7, "method": "tools/call", "params": params},
            headers={**_auth(viewer_token), **extra},
        )

    for new in (False, True):
        bad = call("cube_query", {"model_id": "valuation"}, new=new)
        assert bad.status_code == 200, new
        result = bad.json()["result"]
        assert result["isError"] is True and "Invalid MCP arguments" in result["content"][0]["text"]
        assert "structuredContent" not in result, (
            "错误不带 structuredContent（TS SDK 会按 outputSchema 校验）"
        )
        machine = json.loads(result["content"][1]["text"])["error"]
        assert machine["code"] == "INVALID_PARAMS" and machine["retryable"] is False
        assert machine["message"] == result["content"][0]["text"]
        assert {e["path"] for e in machine["details"]["errors"]} >= {"view", "query"}

        missing = call("cube_query", query, new=new)
        assert missing.status_code == 200, new
        result = missing.json()["result"]

        guided = near + query_guide.for_error(near)
        assert "## Members" in guided
        assert result["isError"] is True and result["content"][0]["text"] == guided
        assert "structuredContent" not in result
        assert json.loads(result["content"][1]["text"]) == {
            "error": {"code": "INVALID_PARAMS", "message": guided, "retryable": False}
        }

        for headers in (assistant, {"X-Shuzi-Space": "s-any"}):
            own = call("cube_query", query, new=new, **headers)
            assert own.json()["error"] == {"code": -32602, "message": near}, headers
            assert own.status_code == (400 if new else 200)
        own_bad = call("cube_query", {"model_id": "valuation"}, new=new, **assistant)
        assert own_bad.json()["error"]["code"] == -32602

        for headers in ({}, assistant):
            unknown = call("cube_nope", {}, new=new, **headers)
            assert unknown.json()["error"]["code"] == -32602, headers
            assert unknown.status_code == (400 if new else 200)
            for name in ("cube_query", "report_search"):
                shape = call(name, [1, 2], new=new, **headers)
                assert shape.json()["error"] == {
                    "code": -32602,
                    "message": "MCP tool arguments must be an object",
                }, (name, headers)


def test_admin_can_switch_off_a_platform_mcp_tool(
    client: TestClient, admin_token: str, viewer_token: str
) -> None:

    from apps.api.routers import mcp as mcp_router

    listed = client.get("/api/v1/admin/mcp-tools", headers=_auth(admin_token)).json()
    assert {"cube_query", "cube_compare", "report_search"} <= {t["name"] for t in listed}
    assert client.get("/api/v1/admin/mcp-tools", headers=_auth(viewer_token)).status_code == 403
    assert client.get("/api/v1/mcp/catalog").status_code == 401
    bad = client.put(
        "/api/v1/admin/ai-settings",
        json={"mcp_disabled_tools": ["cube_nope"]},
        headers=_auth(admin_token),
    )
    assert bad.status_code == 400
    try:
        saved = client.put(
            "/api/v1/admin/ai-settings",
            json={"mcp_disabled_tools": ["cube_compare"]},
            headers=_auth(admin_token),
        )
        assert saved.json()["mcp_disabled_tools"] == ["cube_compare"]

        before = mcp_router.fingerprint()
        polled = client.get(
            "/api/v1/mcp",
            headers={
                **_auth(viewer_token),
                "Accept": "text/event-stream",
                "Last-Event-ID": f"{before}.00000000",
            },
        )
        assert "notifications/tools/list_changed" in polled.text
        assert not polled.text.startswith(f"id: {before}.")
        names = {
            t["name"]
            for t in _rpc(client, viewer_token, "tools/list", id=1).json()["result"]["tools"]
        }
        assert "cube_compare" not in names and "cube_query" in names
        refused = _rpc(
            client, viewer_token, "tools/call", {"name": "cube_compare", "arguments": {}}, id=2
        ).json()["result"]
        assert refused["isError"] is True and "turned off" in refused["content"][0]["text"]
        machine = json.loads(refused["content"][1]["text"])["error"]
        assert machine["code"] == "TOOL_DISABLED" and machine["retryable"] is False

        own = client.post(
            "/api/v1/mcp",
            json={
                "jsonrpc": "2.0",
                "id": 3,
                "method": "tools/call",
                "params": {"name": "cube_compare", "arguments": {}},
            },
            headers={**_auth(viewer_token), "X-Shuzi-Via": "assistant"},
        ).json()["result"]
        assert own["content"] == refused["content"][:1] and own["isError"] is True
        listed = client.get("/api/v1/admin/mcp-tools", headers=_auth(admin_token)).json()
        assert next(t for t in listed if t["name"] == "cube_compare")["enabled"] is False

        catalog = client.get("/api/v1/mcp/catalog", headers=_auth(viewer_token)).json()
        by_name = {t["name"]: t for t in catalog}

        assert [t["name"] for t in catalog] == [
            t["name"] for t in listed if t["name"] not in profiling.NAMES
        ]
        assert {t["name"] for t in listed} >= profiling.NAMES
        assert by_name["cube_compare"]["enabled"] is False
        assert by_name["cube_query"] == {**by_name["cube_query"], "group": "mcp:query"}
        assert by_name["cube_query"]["enabled"] and by_name["cube_query"]["read_only"]
        assert by_name["code_apply"]["group"] == "mcp:write"
        assert by_name["code_apply"]["read_only"] is False
    finally:
        client.put(
            "/api/v1/admin/ai-settings",
            json={"mcp_disabled_tools": []},
            headers=_auth(admin_token),
        )


def test_mcp_people_info_setting_defaults_off_and_survives_other_saves(
    client: TestClient, admin_token: str
) -> None:

    url, headers = "/api/v1/admin/ai-settings", _auth(admin_token)
    before = client.get(url, headers=headers).json()
    assert before["mcp_people_info"] is False, "缺省不提供人员信息"
    try:
        on = client.put(url, json={"mcp_people_info": True}, headers=headers)
        assert on.status_code == 200 and on.json()["mcp_people_info"] is True
        other = client.put(url, json={"mcp_disabled_tools": []}, headers=headers).json()
        assert other["mcp_people_info"] is True, "没带这个字段的保存不动它"
        assert client.get(url, headers=headers).json()["mcp_people_info"] is True
    finally:
        client.put(url, json={"mcp_people_info": False}, headers=headers)


def test_viewer_discovers_scoped_definitions_but_cannot_manage_connections(
    client: TestClient, viewer_token: str
) -> None:

    response = client.get("/api/v1/datasets", headers=_auth(viewer_token))
    assert response.status_code == 200
    assert all(item["space_id"] is not None for item in response.json())
    config = client.get("/api/v1/connections", headers=_auth(viewer_token))
    assert config.status_code == 200
    assert all(item["spec"]["space_id"] for item in config.json())
    probe = client.post(
        "/api/v1/connections/check",
        headers=_auth(viewer_token),
        json={"id": "x", "name": "x", "kind": "postgresql", "dsn": "postgresql://h/db"},
    )
    assert probe.status_code == 403
    assert probe.json()["error"]["code"] == "FORBIDDEN"


def test_admin_can_list_datasets(client: TestClient, admin_token: str) -> None:
    response = client.get("/api/v1/datasets", headers=_auth(admin_token))
    assert response.status_code == 200
    assert isinstance(response.json(), list)


async def test_internal_table_assets_are_hidden_from_the_shared_list(
    client: TestClient, admin_token: str, api_env: dict[str, Any]
) -> None:

    from db.models import TableAsset

    factory = api_env["factory"]
    internal_id = f"ta_internal_{uuid.uuid4().hex[:8]}"
    try:
        with factory() as session:
            session.add(
                TableAsset(
                    id=internal_id,
                    name="内部产物",
                    table_name="internal_t",
                    primary_key=[],
                    columns=[],
                    origin="dataset_internal",
                    owner_dataset_id="ds_whatever",
                )
            )
            session.commit()

        listed = client.get("/api/v1/datasets", headers=_auth(admin_token))
        assert listed.status_code == 200, listed.text
        assert internal_id not in [d["id"] for d in listed.json()], "内部表资产出现在共享列表里了"
    finally:
        with factory() as session:
            session.execute(delete(TableAsset).where(TableAsset.id == internal_id))
            session.commit()


async def test_internal_tables_can_be_listed_for_the_data_factory_but_not_edited(
    client: TestClient, admin_token: str, api_env: dict[str, Any]
) -> None:

    from db.models import DatasetCollection, TableAsset

    factory = api_env["factory"]
    internal_id = f"ta_internal_{uuid.uuid4().hex[:8]}"
    owner_id = f"ds_dim_{uuid.uuid4().hex[:8]}"
    columns = [{"column": "id", "type": "integer", "nullable": False}]
    try:
        with factory() as session:
            session.add(
                DatasetCollection(
                    id=owner_id,
                    tenant_id="default",
                    draft=_collection_draft(owner_id, [_materialized_entry(api_env["source_id"])]),
                    draft_revision=1,
                )
            )
            session.flush()
            session.add(
                TableAsset(
                    id=internal_id,
                    name="维度构建",
                    table_name=internal_id,
                    primary_key=["id"],
                    columns=columns,
                    origin="dataset_internal",
                    owner_dataset_id=owner_id,
                )
            )
            session.commit()
        headers = _auth(admin_token)
        listed = client.get("/api/v1/datasets?include_internal=true", headers=headers)
        assert listed.status_code == 200, listed.text
        found = next(d for d in listed.json() if d["id"] == internal_id)
        assert found["origin"] == "dataset_internal" and found["owner_dataset_id"] == owner_id

        shared = [d for d in listed.json() if d["id"] != internal_id]
        assert all(d["origin"] == "shared" and d["owner_dataset_id"] is None for d in shared)

        plain = client.get("/api/v1/datasets", headers=headers)
        assert internal_id not in [d["id"] for d in plain.json()]

        upload = {
            "dataset_id": internal_id,
            "name": "改名",
            "sheet": "数据",
            "primary_key": ["id"],
            "columns": columns,
            "existing": True,
        }
        uploaded = client.post(
            "/api/v1/uploads",
            files={"file": ("换数据.xlsx", _workbook([["id"], [1]]), "x")},
            data={"payload": json.dumps(upload)},
            headers=headers,
        )
        assert uploaded.status_code == 409, uploaded.text
        assert "转为共享表资产" in uploaded.json()["error"]["message"]
        removed = client.delete(f"/api/v1/datasets/{internal_id}", headers=headers)
        assert removed.status_code == 409, removed.text

        for method, path in (
            ("post", f"/api/v1/datasets/{internal_id}/versions/v1/activate"),
            ("post", f"/api/v1/datasets/{internal_id}/purge"),
            ("delete", f"/api/v1/datasets/{internal_id}/versions/v1"),
        ):
            refused = getattr(client, method)(path, headers=headers)
            assert refused.status_code == 409, (path, refused.text)

        dry = client.post(f"/api/v1/datasets/{internal_id}/purge?dry_run=true", headers=headers)
        assert dry.status_code == 200, dry.text
        with factory() as session:
            assert session.get(TableAsset, internal_id).name == "维度构建"

        shared_now = client.post(f"/api/v1/datasets/{internal_id}/share", headers=headers)
        assert shared_now.status_code == 200, shared_now.text
        assert shared_now.json()["origin"] == "shared"
        assert shared_now.json()["owner_dataset_id"] is None
        removed = client.delete(
            f"/api/v1/datasets/{internal_id}",
            params={"recycle": "false", "confirmation": "确认删除"},
            headers=headers,
        )
        assert removed.status_code == 204, removed.text
    finally:
        with factory() as session:
            session.execute(delete(TableAsset).where(TableAsset.id == internal_id))
            session.execute(delete(DatasetCollection).where(DatasetCollection.id == owner_id))
            session.commit()


def test_whoami(client: TestClient, admin_token: str) -> None:
    body = client.get("/api/v1/auth/me", headers=_auth(admin_token)).json()
    assert body["role"] == "admin"
    assert body["actor_type"] == "user"


def test_client_credentials_flow(
    client: TestClient, admin_token: str, monkeypatch: pytest.MonkeyPatch
) -> None:

    created = client.post(
        "/api/v1/admin/clients",
        json={"name": "下游系统 A"},
        headers=_auth(admin_token),
    )
    assert created.status_code == 200, created.text
    credentials = created.json()
    assert credentials["client_secret"]

    token_response = client.post(
        "/api/v1/auth/token",
        data={
            "grant_type": "client_credentials",
            "client_id": credentials["client_id"],
            "client_secret": credentials["client_secret"],
        },
    )
    assert token_response.status_code == 200, token_response.text
    access = token_response.json()["access_token"]

    import jwt

    from contracts.query import NativeQueryResult
    from core.settings import get_settings

    claims = jwt.decode(
        access,
        get_settings().signing_keys[0],
        algorithms=["HS256"],
        issuer="shuzi",
    )
    assert claims["iss"] == "shuzi"

    monkeypatch.setattr(
        CubeQueryService,
        "run_native",
        lambda self, session, request: NativeQueryResult(
            data=[{"report.amount": "3000.000003"}],
            annotation={},
            release_id="release-1",
            snapshot_set_id="a" * 64,
        ),
    )

    query = client.post(
        "/api/v1/query",
        json={
            "model_id": "valuation",
            "view": "report",
            "query": {"measures": ["report.amount"]},
        },
        headers=_auth(access),
    )
    assert query.status_code == 200
    assert query.json()["data"][0]["report.amount"] == "3000.000003"


def test_client_credentials_rejects_wrong_secret(client: TestClient, admin_token: str) -> None:
    created = client.post(
        "/api/v1/admin/clients", json={"name": "下游系统 B"}, headers=_auth(admin_token)
    ).json()
    response = client.post(
        "/api/v1/auth/token",
        data={
            "grant_type": "client_credentials",
            "client_id": created["client_id"],
            "client_secret": "wrong",
        },
    )
    assert response.status_code == 401


def test_external_client_cannot_reach_admin(client: TestClient, admin_token: str) -> None:

    created = client.post(
        "/api/v1/admin/clients", json={"name": "下游系统 C"}, headers=_auth(admin_token)
    ).json()
    access = client.post(
        "/api/v1/auth/token",
        data={
            "grant_type": "client_credentials",
            "client_id": created["client_id"],
            "client_secret": created["client_secret"],
        },
    ).json()["access_token"]

    assert client.get("/api/v1/datasets", headers=_auth(access)).status_code == 403


def test_filter_values_runs_a_cube_native_dimension_query(
    client: TestClient, viewer_token: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    from contracts.query import NativeQueryResult

    captured = []

    def run_native(self, session, request):
        captured.append(request)
        return NativeQueryResult(
            data=[{"report.period": "2026-07"}],
            annotation={"dimensions": {"report.period": {"type": "string"}}},
            release_id="release-1",
            snapshot_set_id="a" * 64,
            next_cursor="more",
        )

    monkeypatch.setattr(CubeQueryService, "run_native", run_native)
    response = client.get(
        "/api/v1/filter-values",
        params={
            "model_id": "valuation",
            "view": "report",
            "member": "report.period",
            "release_id": "release-1",
            "snapshot_set_id": "a" * 64,
            "limit": 1,
            "search": "2026",
        },
        headers=_auth(viewer_token),
    )
    assert response.status_code == 200
    assert response.json() == {
        "member": "report.period",
        "values": ["2026-07"],
        "truncated": True,
    }
    request = captured[0]
    assert request.model_id == "valuation"
    assert request.release_id == "release-1"
    assert request.snapshot_set_id == "a" * 64
    assert request.view == "report"
    assert request.query.model_dump(mode="json", by_alias=True) == {
        "measures": [],
        "dimensions": ["report.period"],
        "timeDimensions": [],
        "segments": [],
        "filters": [
            {"member": "report.period", "operator": "set", "values": None, "and": None, "or": None},
            {
                "member": "report.period",
                "operator": "contains",
                "values": ["2026"],
                "and": None,
                "or": None,
            },
        ],
        "order": [["report.period", "asc"]],
        "limit": 1,
    }


def test_filter_values_rejects_legacy_metric_and_field_contract(
    client: TestClient, viewer_token: str
) -> None:
    response = client.get(
        "/api/v1/filter-values",
        params={"field": "period", "metric": "metric_valuation_amount"},
        headers=_auth(viewer_token),
    )
    assert response.status_code == 422


def test_filter_values_rejects_injection_in_member_name(
    client: TestClient, viewer_token: str
) -> None:
    response = client.get(
        "/api/v1/filter-values",
        params={
            "model_id": "valuation",
            "view": "report",
            "member": 'report.period"; DROP TABLE x --',
        },
        headers=_auth(viewer_token),
    )
    assert response.status_code == 422


def test_legacy_views_routes_are_removed(client: TestClient, viewer_token: str) -> None:
    assert client.get("/api/v1/views", headers=_auth(viewer_token)).status_code == 404


def test_sql_schema_lists_visible_tables(client: TestClient, admin_token: str) -> None:
    r = client.get("/api/v1/sql/schema", headers=_auth(admin_token))
    assert r.status_code == 200
    names = [d["name"] for d in r.json()["datasets"]]
    assert FACT_TABLE in names


def test_sql_executes_select(client: TestClient, admin_token: str) -> None:
    r = client.post(
        "/api/v1/sql",
        json={"sql": f"SELECT period, amount FROM {FACT_TABLE} ORDER BY period"},
        headers=_auth(admin_token),
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["row_count"] == 2
    assert not body["truncated"]


def test_sql_queries_one_selected_database(
    client: TestClient,
    admin_token: str,
    monkeypatch: pytest.MonkeyPatch,
    sql_connection_id: str,
) -> None:
    import pyarrow as pa

    from apps.api.routers import sql as sql_router
    from modules.sql_console.external import ExternalTable

    def selected_source(
        session: object, sources: list, *, data_root: Path, deadline: float | None = None
    ) -> list[ExternalTable]:
        assert len(sources) == 1
        assert (sources[0].connection_id, sources[0].sql) == (
            sql_connection_id,
            "SELECT amount FROM orders",
        )
        return [
            ExternalTable(
                alias=sources[0].alias,
                connection_id=sql_connection_id,
                table=pa.table({"amount": [Decimal("9007199254740993.01")]}),
                rows=1,
            )
        ]

    monkeypatch.setattr(sql_router.external, "resolve", selected_source)
    response = client.post(
        "/api/v1/sql",
        json={"connection_id": sql_connection_id, "sql": "SELECT amount FROM orders"},
        headers=_auth(admin_token),
    )
    assert response.status_code == 200, response.text
    assert response.json()["rows"] == [["9007199254740993.01"]]
    assert response.json()["columns"][0]["type"] == "decimal"


def test_sql_history_remembers_the_selected_database(
    client: TestClient,
    admin_token: str,
    api_env: dict[str, Any],
    monkeypatch: pytest.MonkeyPatch,
    sql_connection_id: str,
) -> None:

    import pyarrow as pa

    from apps.api.routers import sql as sql_router
    from db.models import SqlQueryHistory
    from modules.sql_console.external import ExternalTable

    def selected_source(
        session: object, sources: list, *, data_root: Path, deadline: float | None = None
    ) -> list[ExternalTable]:
        return [
            ExternalTable(
                alias=source.alias,
                connection_id=sql_connection_id,
                table=pa.table({"x": [1]}),
                rows=1,
            )
            for source in sources
        ]

    monkeypatch.setattr(sql_router.external, "resolve", selected_source)
    try:
        run = client.post(
            "/api/v1/sql",
            json={"connection_id": sql_connection_id, "sql": "SELECT 1 AS x"},
            headers=_auth(admin_token),
        )
        assert run.status_code == 200, run.text
        history = client.get("/api/v1/sql/history", headers=_auth(admin_token)).json()
        mine = [e for e in history if e["connection_id"] == sql_connection_id]
        assert [(e["source_kind"], e["sql"]) for e in mine] == [("connection", "SELECT 1 AS x")]

        platform = client.post("/api/v1/sql", json={"sql": "SELECT 1"}, headers=_auth(admin_token))
        assert platform.status_code == 200, platform.text
        newest = client.get("/api/v1/sql/history?limit=1", headers=_auth(admin_token)).json()[0]
        assert (newest["source_kind"], newest["connection_id"]) == ("platform", None)
    finally:
        with api_env["factory"].begin() as session:
            session.execute(
                delete(SqlQueryHistory).where(
                    SqlQueryHistory.actor_id == "tester",
                    SqlQueryHistory.sql.in_(["SELECT 1 AS x", "SELECT 1"]),
                    SqlQueryHistory.source_kind.is_not(None),
                )
            )


def test_sql_returns_decimal_as_string(client: TestClient, admin_token: str) -> None:

    r = client.post(
        "/api/v1/sql",
        json={"sql": f"SELECT amount FROM {FACT_TABLE} ORDER BY amount"},
        headers=_auth(admin_token),
    )
    assert r.status_code == 200
    body = r.json()
    assert body["columns"][0]["type"] == "decimal"
    assert body["rows"][0][0] == "1000.000001", "精度不能在序列化时丢掉"


def test_sql_truncates_and_says_so(client: TestClient, admin_token: str) -> None:

    r = client.post(
        "/api/v1/sql",
        json={"sql": f"SELECT * FROM {FACT_TABLE}", "limit": 1},
        headers=_auth(admin_token),
    )
    assert r.json()["row_count"] == 1
    assert r.json()["truncated"] is True


def test_sql_rejects_non_select(client: TestClient, admin_token: str) -> None:
    r = client.post(
        "/api/v1/sql",
        json={"sql": f"DELETE FROM {FACT_TABLE}"},
        headers=_auth(admin_token),
    )
    assert r.status_code == 400
    assert "只允许 SELECT" in r.json()["error"]["message"]


def test_sql_rejects_statement_smuggled_behind_comment(
    client: TestClient, admin_token: str
) -> None:

    r = client.post(
        "/api/v1/sql",
        json={"sql": f"SELECT 1 -- x\n; DROP TABLE {FACT_TABLE}"},
        headers=_auth(admin_token),
    )
    assert r.status_code == 400
    assert "一次只能执行一条" in r.json()["error"]["message"]


def test_sql_cannot_read_server_files(client: TestClient, admin_token: str) -> None:

    r = client.post(
        "/api/v1/sql",
        json={"sql": "SELECT * FROM read_csv('/etc/passwd', header=false)"},
        headers=_auth(admin_token),
    )
    assert r.status_code == 400


def test_sql_validate_reports_specific_error(client: TestClient, admin_token: str) -> None:
    r = client.post(
        "/api/v1/sql/validate",
        json={"sql": f"SELECT amonut FROM {FACT_TABLE}"},
        headers=_auth(admin_token),
    )
    assert r.json()["ok"] is False
    assert "amonut" in r.json()["error"], "报错要指出具体是哪个列名写错了"


def test_sql_validate_accepts_good_sql(client: TestClient, admin_token: str) -> None:
    r = client.post(
        "/api/v1/sql/validate",
        json={"sql": f"SELECT amount FROM {FACT_TABLE}"},
        headers=_auth(admin_token),
    )
    assert r.json() == {"ok": True, "error": None}


def test_sql_is_admin_only_for_now(client: TestClient, viewer_token: str) -> None:
    for path, payload in (
        ("/api/v1/sql", {"sql": "SELECT 1"}),
        ("/api/v1/sql/validate", {"sql": "SELECT 1"}),
    ):
        r = client.post(path, json=payload, headers=_auth(viewer_token))
        assert r.status_code == 403, path
    assert client.get("/api/v1/sql/schema", headers=_auth(viewer_token)).status_code == 403


def test_sql_history_records_success_and_failure(client: TestClient, admin_token: str) -> None:

    client.post(
        "/api/v1/sql", json={"sql": f"SELECT 1 FROM {FACT_TABLE}"}, headers=_auth(admin_token)
    )
    client.post("/api/v1/sql", json={"sql": "SELECT * FROM nope"}, headers=_auth(admin_token))

    entries = client.get("/api/v1/sql/history", headers=_auth(admin_token)).json()
    statuses = [e["status"] for e in entries[:2]]
    assert "failed" in statuses and "success" in statuses
    failed = next(e for e in entries if e["status"] == "failed")
    assert failed["error"]


def test_sql_history_only_shows_own_queries(
    client: TestClient, admin_token: str, viewer_token: str
) -> None:

    client.post("/api/v1/sql", json={"sql": "SELECT 42"}, headers=_auth(admin_token))
    from modules.governance.tokens import issue_token

    other = issue_token(actor_type="user", actor_id="other_admin", role="admin")
    entries = client.get("/api/v1/sql/history", headers=_auth(other)).json()
    assert entries == []


def test_ingest_creates_a_registered_version(
    client: TestClient, admin_token: str, api_env: dict[str, Any]
) -> None:

    r = client.post(
        f"/api/v1/ingest/{_SOURCE_ID_HOLDER['id']}",
        json={
            "rows": [
                {"record_id": "p1", "period": "2026-09", "amount": "3000.000003"},
                {"record_id": "p2", "period": "2026-09", "amount": "4000.000004"},
            ],
            "flow_id": "flow_demo",
            "flow_version": "3",
        },
        headers=_auth(admin_token),
    )
    assert r.status_code == 202, r.text
    assert r.json()["rows_received"] == 2

    _drain_landing(api_env)

    body = client.get(
        f"/api/v1/ingest/jobs/{r.json()['job_id']}", headers=_auth(admin_token)
    ).json()
    assert body["status"] == "success", body
    assert body["version_id"], "必须产出一个版本号"


def test_ingest_data_requires_a_published_cube_model_for_query(
    client: TestClient, admin_token: str, api_env: dict[str, Any]
) -> None:

    client.post(
        f"/api/v1/ingest/{_SOURCE_ID_HOLDER['id']}",
        json={"rows": [{"record_id": "p9", "period": "2026-10", "amount": "9999.000009"}]},
        headers=_auth(admin_token),
    )
    _drain_landing(api_env)
    r = client.post(
        "/api/v1/query",
        json={"metrics": ["metric_valuation_amount"], "dimensions": ["period"]},
        headers=_auth(admin_token),
    )
    assert r.status_code == 422, r.text
    assert r.json()["error"]["code"] == "INVALID_REQUEST"


def test_ingest_takes_rows_already_aligned_to_dataset_columns(
    client: TestClient, admin_token: str, api_env: dict[str, Any]
) -> None:

    r = client.post(
        f"/api/v1/ingest/{_SOURCE_ID_HOLDER['id']}",
        json={"rows": [{"record_id": "p3", "period": "2026-11", "amount": "1.5"}]},
        headers=_auth(admin_token),
    )
    assert r.status_code == 202
    _drain_landing(api_env)
    done = client.get(
        f"/api/v1/ingest/jobs/{r.json()['job_id']}", headers=_auth(admin_token)
    ).json()
    assert done["rows_written"] > 0, done


def test_ingest_rejects_unknown_source(client: TestClient, admin_token: str) -> None:
    r = client.post("/api/v1/ingest/nope", json={"rows": []}, headers=_auth(admin_token))
    assert r.status_code == 404


def test_ingest_is_admin_only(client: TestClient, viewer_token: str) -> None:
    r = client.post(
        f"/api/v1/ingest/{_SOURCE_ID_HOLDER['id']}",
        json={"rows": []},
        headers=_auth(viewer_token),
    )
    assert r.status_code == 403


def test_ingest_records_flow_provenance_in_audit(
    client: TestClient, admin_token: str, api_env: dict[str, Any]
) -> None:

    response = client.post(
        f"/api/v1/ingest/{_SOURCE_ID_HOLDER['id']}",
        json={
            "rows": [{"record_id": "p4", "period": "2026-12", "amount": "2.5"}],
            "flow_id": "flow_token_then_fetch",
            "flow_version": "7",
        },
        headers=_auth(admin_token),
    )

    assert response.status_code == 202, response.text
    with api_env["engine"].connect() as conn:
        detail = conn.execute(
            text(
                "SELECT detail FROM audit_log WHERE action = 'dataset.ingest' "
                "ORDER BY occurred_at DESC LIMIT 1"
            )
        ).scalar_one()
    assert detail["flow_id"] == "flow_token_then_fetch"
    assert detail["flow_version"] == "7"


def test_sql_reports_version_per_dataset(client: TestClient, admin_token: str) -> None:

    r = client.post(
        "/api/v1/sql", json={"sql": f"SELECT 1 FROM {FACT_TABLE}"}, headers=_auth(admin_token)
    )
    versions = r.json()["versions"]
    assert versions[FACT_TABLE].startswith("v")


@pytest.fixture
def workflow_id(api_env: dict[str, Any]) -> Iterator[str]:

    from contracts.flow import FlowSpec
    from modules.flow import repository as flows

    wid = f"wf_{uuid.uuid4().hex[:8]}"
    with api_env["factory"].begin() as session:
        flows.save_workflow(session, workflow_id=wid, name="测试流程").code_managed = True
        flows.save_draft(session, wid, FlowSpec(), actor_id="tester")
    yield wid
    with api_env["engine"].begin() as conn:
        conn.execute(text("DELETE FROM workflow WHERE id = :i"), {"i": wid})


def _deploy_flow(api_env: dict[str, Any], workflow_id: str, spec: dict[str, Any]) -> None:

    from contracts.flow import FlowSpec
    from modules.flow import registry
    from modules.flow import repository as flows

    with api_env["factory"].begin() as session:
        pinned = registry.pin_versions(FlowSpec.model_validate(spec))
        flows.save_draft(session, workflow_id, pinned, actor_id="tester")
        flows.publish(session, workflow_id, actor_id="tester", note="部署")


def _drain_landing(api_env: dict[str, Any]) -> None:

    from core.settings import get_settings
    from modules.data_platform import landing

    factory = api_env["factory"]
    while True:
        with factory() as session:
            job = landing.claim_next(session)
            if job is None:
                _publish_cube_snapshot_for_ready_versions(api_env)
                return
            job_id = job.id
            session.commit()
        landing.execute(job_id, factory, get_settings().data_root)


def _publish_cube_snapshot_for_ready_versions(api_env: dict[str, Any]) -> None:

    from core.settings import get_settings
    from db.models import CubeSnapshotPublication, DataVersion
    from modules.data_platform.cube_snapshot import publish_query_snapshot
    from modules.data_platform.storage import VersionLayout

    factory = api_env["factory"]
    settings = get_settings()
    with factory() as session:
        ready = session.execute(
            select(DataVersion.source_id, DataVersion.version_id).where(
                DataVersion.status == "ready",
                DataVersion.path.startswith(f"{settings.data_root}/", autoescape=True),
            )
        ).all()
        for source_id, version_id in ready:
            if session.get(CubeSnapshotPublication, (source_id, version_id)) is None:
                directory = VersionLayout(settings.data_root, source_id, version_id).directory
                tables = publish_query_snapshot(
                    api_env["engine"], source_id, version_id, directory, reader_role=None
                )
                session.add(
                    CubeSnapshotPublication(
                        source_id=source_id, version_id=version_id, tables=tables
                    )
                )
        session.commit()


def _drain(api_env: dict[str, Any]) -> None:

    from core.settings import get_settings
    from modules.flow import repository as flow_repository
    from modules.flow import runner

    settings = get_settings()
    factory = api_env["factory"]
    while True:
        with factory() as session:
            run = flow_repository.claim_next_run(session)
            if run is None:
                return
            claimed = run.id
            session.commit()
        try:
            with factory() as session:
                from db.models import WorkflowRun

                record = session.get(WorkflowRun, claimed)
                assert record is not None
                runner.execute(
                    record,
                    session_factory=factory,
                    data_root=settings.data_root,
                )
        except Exception as exc:  # noqa: BLE001
            from contracts.flow import FlowRunResult

            with factory() as session:
                flow_repository.finish_run(
                    session,
                    run_id=claimed,
                    result=FlowRunResult(status="failed", error=str(exc)[:500]),
                )
                session.commit()


def _simple_spec() -> dict[str, Any]:
    return {
        "nodes": [
            {"id": "a", "kind": "http", "label": "取数", "config": {"url": "http://x/y"}},
            {
                "id": "b",
                "kind": "rename",
                "label": "改名",
                "config": {"rules": [{"source": "A", "target": "a"}]},
            },
        ],
        "edges": [{"source": "a", "target": "b"}],
    }


def test_transform_compile_returns_the_sql_that_will_actually_run(
    client: TestClient, admin_token: str
) -> None:

    body = {
        "mode": "steps",
        "steps": [
            {"kind": "filter", "filters": [{"column": "bu", "operator": "eq", "values": ["A"]}]},
            {"kind": "aggregate", "columns": ["bu"], "measures": [{"func": "sum", "column": "n"}]},
        ],
    }
    r = client.post("/api/v1/flows/transform/compile", json=body, headers=_auth(admin_token))
    assert r.status_code == 200
    sql = r.json()["sql"]
    assert r.json()["error"] == ""

    assert "s0 AS" in sql and "s1 AS" in sql
    assert 'sum("n")' in sql


def test_transform_compile_says_which_step_is_missing_what(
    client: TestClient, admin_token: str
) -> None:

    body = {"mode": "steps", "steps": [{"kind": "filter"}]}
    r = client.post("/api/v1/flows/transform/compile", json=body, headers=_auth(admin_token))
    assert r.status_code == 200, "缺配不是故障"
    assert r.json()["sql"] == ""
    assert "第 1 步" in r.json()["error"] and "行过滤" in r.json()["error"]


def test_deploy_compile_validates_the_workflow_graph(api_env: dict[str, Any]) -> None:

    from contracts.flow import WorkflowDefinition
    from db.space_models import Space
    from modules.codebase import deploy

    broken = {
        "nodes": [
            {"id": "s", "kind": "start", "label": "开始", "config": {}},
            {
                "id": "x",
                "kind": "http",
                "label": "取数",
                "config": {"url": "https://upstream.example.com/{{不存在的节点}}"},
            },
            {"id": "e", "kind": "end", "label": "结束", "config": {}},
        ],
        "edges": [{"source": "s", "target": "x"}, {"source": "x", "target": "e"}],
    }
    flow = WorkflowDefinition(name="坏图", spec=broken)
    with api_env["factory"]() as session:
        issues = deploy._check_workflow(session, Space(id="unused"), "wf", flow, set())
    assert any("没有这个节点" in issue.message for issue in issues)


def test_land_nodes_cannot_create_tables_or_add_columns_at_runtime(
    api_env: dict[str, Any],
) -> None:

    from contracts.flow import WorkflowDefinition
    from db.space_models import Space
    from modules.codebase import deploy

    column = {"column": "note", "type": "string", "nullable": True}
    new_table = {
        "id": "orders_new",
        "name": "新表",
        "table": "orders_new",
        "primary_key": ["id"],
        "columns": [{"column": "id", "type": "string", "nullable": False}],
    }
    for config, expected in (
        ({"new_table": new_table}, "写成仓库里的表资产"),
        ({"dataset_id": "orders", "add_columns": [column]}, "table.yaml"),
    ):
        spec = {
            "nodes": [
                {"id": "s", "kind": "start", "label": "开始", "config": {}},
                {"id": "l", "kind": "land", "label": "落地", "config": config},
                {"id": "e", "kind": "end", "label": "结束", "config": {}},
            ],
            "edges": [{"source": "s", "target": "l"}, {"source": "l", "target": "e"}],
        }
        flow = WorkflowDefinition(name="落地", spec=spec)
        with api_env["factory"]() as session:
            issues = deploy._check_workflow(session, Space(id="unused"), "wf", flow, {"orders"})
        assert any(expected in issue.message for issue in issues), issues


def test_workflow_versions_are_listed_newest_first(
    api_env: dict[str, Any], client: TestClient, admin_token: str, workflow_id: str
) -> None:
    _deploy_flow(api_env, workflow_id, _simple_spec())
    versions = client.get(
        f"/api/v1/flows/{workflow_id}/versions", headers=_auth(admin_token)
    ).json()

    assert [v["version"] for v in versions] == [1, 0]

    assert [n["kind"] for n in versions[0]["nodes"]] == ["http", "rename"]
    assert versions[0]["nodes"][0]["label"] == "取数"


def test_workflow_schedule_requires_a_published_version(
    client: TestClient, admin_token: str, workflow_id: str
) -> None:

    from modules.flow import repository as flow_repository

    r = client.post(
        f"/api/v1/flows/{workflow_id}/run", json={"draft": False}, headers=_auth(admin_token)
    )
    assert r.status_code == 400
    assert "还没有发布过版本" in r.json()["error"]["message"]
    assert flow_repository.DRAFT == 0


def test_workflow_list_shows_node_count_and_last_run(
    api_env: dict[str, Any], client: TestClient, admin_token: str, workflow_id: str
) -> None:
    _deploy_flow(api_env, workflow_id, _simple_spec())
    rows = client.get("/api/v1/flows", headers=_auth(admin_token)).json()
    mine = next(w for w in rows if w["id"] == workflow_id)
    assert mine["node_count"] == 2
    assert mine["last_run_status"] is None


def test_workflow_run_is_recorded_with_node_details(
    client: TestClient,
    admin_token: str,
    workflow_id: str,
    api_env: dict[str, Any],
) -> None:

    spec = {
        "nodes": [
            {
                "id": "t",
                "kind": "http",
                "label": "会失败的取数",
                "config": {"url": "http://nowhere.invalid/x"},
            }
        ],
        "edges": [],
    }
    _deploy_flow(api_env, workflow_id, spec)
    client.post(
        f"/api/v1/flows/{workflow_id}/run", json={"draft": True}, headers=_auth(admin_token)
    )
    _drain(api_env)

    runs = client.get(
        f"/api/v1/flows/runs?workflow_id={workflow_id}", headers=_auth(admin_token)
    ).json()
    assert len(runs) == 1
    assert runs[0]["status"] == "failed", "出站白名单会拦住 nowhere.invalid"

    detail = client.get(f"/api/v1/flows/runs/{runs[0]['id']}", headers=_auth(admin_token)).json()

    assert [n["label"] for n in detail["nodes"]][:2] == ["开始", "会失败的取数"]
    failed = next(n for n in detail["nodes"] if n["status"] == "failed")
    assert failed["label"] == "会失败的取数"
    assert failed["error"]


def _template_spec(text: str = "共 {{ count }} 行") -> dict[str, Any]:

    return {
        "nodes": [
            {"id": "s", "kind": "start", "label": "开始", "config": {"params": {"year": "2026"}}},
            {"id": "t", "kind": "template", "label": "拼一句", "config": {"template": text}},
            {"id": "e", "kind": "end", "label": "结束", "config": {}},
        ],
        "edges": [{"source": "s", "target": "t"}, {"source": "t", "target": "e"}],
    }


def test_start_params_reach_downstream_nodes(
    client: TestClient,
    admin_token: str,
    workflow_id: str,
    api_env: dict[str, Any],
) -> None:

    spec = _template_spec()
    spec["nodes"][1]["config"]["template"] = "跑的是 {{ rows | length }} 行"
    _deploy_flow(api_env, workflow_id, spec)
    ip_client = TestClient(
        client.app, client=("203.0.113.42", 50000), raise_server_exceptions=False
    )
    r = ip_client.post(
        f"/api/v1/flows/{workflow_id}/run",
        json={"draft": True, "params": {"year": "2025"}},
        headers={
            **_auth(admin_token),
            "X-Forwarded-For": "198.51.100.9",
            "User-Agent": "TestBrowser/" + "a" * 1000,
        },
    )
    assert r.status_code == 202, "入队即返回，真正的执行在 scheduler 里"
    _drain(api_env)

    detail = client.get(f"/api/v1/flows/runs/{r.json()['id']}", headers=_auth(admin_token)).json()
    assert detail["actor_id"] == "tester"
    assert detail["request_ip"] == "203.0.113.42", "不能用可伪造的转发头当运行来源"
    assert detail["request_user_agent"] == ("TestBrowser/" + "a" * 1000)[:512]
    start = next(s for s in detail["nodes"] if s["label"] == "开始")
    assert "year=2025" in start["note"]
    assert "改了 year" in start["note"]


def test_debug_cache_failure_does_not_lose_the_run_result(
    client: TestClient,
    admin_token: str,
    workflow_id: str,
    api_env: dict[str, Any],
    monkeypatch: pytest.MonkeyPatch,
) -> None:

    from modules.flow import debug as debug_cache

    def _boom(*_args: Any, **_kwargs: Any) -> None:
        raise TypeError("Object of type Decimal is not JSON serializable")

    monkeypatch.setattr(debug_cache, "save", _boom)

    _deploy_flow(api_env, workflow_id, _template_spec())
    r = client.post(
        f"/api/v1/flows/{workflow_id}/run", json={"draft": True}, headers=_auth(admin_token)
    )
    _drain(api_env)

    detail = client.get(f"/api/v1/flows/runs/{r.json()['id']}", headers=_auth(admin_token)).json()
    assert detail["status"] == "success", "缓存写不进去不代表这次没跑成"
    assert [s["status"] for s in detail["nodes"]] == ["success"] * len(detail["nodes"])


def _cache_rows(
    api_env: dict[str, Any],
    workflow_id: str,
    node_id: str,
    rows: list[dict[str, Any]],
    *,
    label: str = "",
    age_seconds: int = 0,
) -> None:

    from datetime import datetime, timedelta, timezone

    from db.models import FlowDebugCache
    from modules.flow import debug as debug_cache
    from modules.flow.variables import VariablePool

    pool = VariablePool()
    pool.publish(node_id, label=label or node_id, rows=rows)
    with api_env["factory"]() as session:
        debug_cache.save(session, workflow_id, "tester", pool)
        if age_seconds:
            record = session.get(FlowDebugCache, (workflow_id, "tester", node_id))
            assert record is not None
            record.updated_at = datetime.now(timezone.utc) - timedelta(seconds=age_seconds)
        session.commit()


def test_download_name_is_a_plain_identifier_plus_a_timestamp(
    client: TestClient, admin_token: str, workflow_id: str, api_env: dict[str, Any]
) -> None:

    import re

    _cache_rows(api_env, workflow_id, "n1", [{"金额": "1.10"}], label="解析JSON (第2步)")

    response = client.get(
        f"/api/v1/flows/{workflow_id}/debug/n1/download?format=csv", headers=_auth(admin_token)
    )
    assert response.status_code == 200, response.text

    disposition = response.headers["content-disposition"]
    name = re.fullmatch(r'attachment; filename="([^"]+)"', disposition)
    assert name, disposition
    assert re.fullmatch(rf"{workflow_id}_n1_\d{{8}}T\d{{6}}\.csv", name.group(1)), name.group(1)
    assert response.content.startswith(b"\xef\xbb\xbf"), "中文列名要靠 BOM 才能在 Excel 里打开"


def test_node_output_download_goes_to_the_download_center(
    client: TestClient, admin_token: str, workflow_id: str, api_env: dict[str, Any]
) -> None:

    from db.models import ExportJobRecord

    _cache_rows(api_env, workflow_id, "n1", [{"金额": "1.10"}], label="解析")
    response = client.post(
        f"/api/v1/flows/{workflow_id}/debug/n1/download?format=csv", headers=_auth(admin_token)
    )
    assert response.status_code == 202, response.text
    item = response.json()
    assert item["kind"] == "debug_output" and item["format"] == "csv"
    assert item["title"].startswith(f"{workflow_id}_n1_") and item["title"].endswith(".csv")
    with api_env["factory"]() as session:
        record = session.get(ExportJobRecord, item["id"])
        assert record is not None and record.content is not None
        assert record.content.startswith(b"\xef\xbb\xbf")
        session.delete(record)
        session.commit()


def test_download_leaves_an_audit_record(
    client: TestClient, admin_token: str, workflow_id: str, api_env: dict[str, Any]
) -> None:

    from sqlalchemy import select

    from db.models import AuditLog

    _cache_rows(api_env, workflow_id, "n1", [{"a": "1"}, {"a": "2"}], label="解析")
    client.get(
        f"/api/v1/flows/{workflow_id}/debug/n1/download?format=xlsx", headers=_auth(admin_token)
    )

    with api_env["factory"]() as session:
        entry = session.scalars(
            select(AuditLog)
            .where(AuditLog.action == "workflow.download")
            .where(AuditLog.resource == f"{workflow_id}#n1")
        ).one()
    assert entry.actor_id == "tester"
    assert entry.detail["format"] == "xlsx"
    assert entry.detail["rows"] == 2
    assert entry.detail["bytes"] > 0

    assert entry.detail["label"] == "解析"


def test_stale_output_is_released_and_says_to_rerun(
    client: TestClient, admin_token: str, workflow_id: str, api_env: dict[str, Any]
) -> None:

    from db.models import FlowDebugCache
    from modules.flow import debug as debug_cache

    _cache_rows(
        api_env,
        workflow_id,
        "n1",
        [{"a": "1"}],
        label="解析",
        age_seconds=debug_cache.TTL_SECONDS + 60,
    )

    body = client.get(
        f"/api/v1/flows/{workflow_id}/debug/n1/data", headers=_auth(admin_token)
    ).json()
    assert body["expired"] is True
    assert body["oversized"] is False, "过期和太大是两回事，不能混着报"
    assert body["rows"] == []

    with api_env["factory"]() as session:
        record = session.get(FlowDebugCache, (workflow_id, "tester", "n1"))
        assert record is not None and record.rows is None

    failed = client.get(
        f"/api/v1/flows/{workflow_id}/debug/n1/download?format=csv", headers=_auth(admin_token)
    )
    assert failed.status_code == 400
    assert "重新跑一次整条" in failed.json()["error"]["message"]


def test_rerunning_makes_a_stale_node_fresh_again(
    client: TestClient, admin_token: str, workflow_id: str, api_env: dict[str, Any]
) -> None:

    from db.models import FlowDebugCache
    from modules.flow import debug as debug_cache

    aged = debug_cache.TTL_SECONDS - 60
    _cache_rows(api_env, workflow_id, "n1", [{"a": "1"}], age_seconds=aged)
    with api_env["factory"]() as session:
        before = session.get(FlowDebugCache, (workflow_id, "tester", "n1")).updated_at

    _cache_rows(api_env, workflow_id, "n1", [{"a": "1"}, {"a": "2"}])
    with api_env["factory"]() as session:
        after = session.get(FlowDebugCache, (workflow_id, "tester", "n1")).updated_at

    assert after > before, "重跑之后时间戳没动——它会一直老下去，最后永远算过期"

    body = client.get(
        f"/api/v1/flows/{workflow_id}/debug/n1/data", headers=_auth(admin_token)
    ).json()
    assert body["expired"] is False
    assert body["total"] == 2


def test_looking_at_a_node_keeps_its_cache_alive(
    client: TestClient, admin_token: str, workflow_id: str, api_env: dict[str, Any]
) -> None:

    from db.models import FlowDebugCache
    from modules.flow import debug as debug_cache

    aged = debug_cache.TTL_SECONDS - 60
    _cache_rows(api_env, workflow_id, "n1", [{"a": "1"}], age_seconds=aged)

    body = client.get(
        f"/api/v1/flows/{workflow_id}/debug/n1/data", headers=_auth(admin_token)
    ).json()
    assert body["expired"] is False

    with api_env["factory"]() as session:
        record = session.get(FlowDebugCache, (workflow_id, "tester", "n1"))
        assert record is not None
        age = (datetime.now(timezone.utc) - record.updated_at).total_seconds()
    assert age < 60, f"读过之后还是 {age:.0f} 秒前——没续上，再过一分钟就白白过期了"


def test_single_node_debug_refuses_to_use_stale_input(
    client: TestClient, admin_token: str, workflow_id: str, api_env: dict[str, Any]
) -> None:

    from modules.flow import debug as debug_cache

    _deploy_flow(api_env, workflow_id, _template_spec())
    _cache_rows(
        api_env,
        workflow_id,
        "s",
        [{"a": "1"}],
        label="开始",
        age_seconds=debug_cache.TTL_SECONDS + 60,
    )

    response = client.post(
        f"/api/v1/flows/{workflow_id}/debug",
        json={"node_id": "t", "draft": True},
        headers=_auth(admin_token),
    )
    assert response.status_code == 400
    message = response.json()["error"]["message"]
    assert "超过 10 分钟" in message
    assert "从头跑一次整条" in message


def test_node_data_keeps_the_column_order_the_sql_asked_for(
    client: TestClient, admin_token: str, workflow_id: str, api_env: dict[str, Any]
) -> None:

    from modules.flow import debug as debug_cache
    from modules.flow.variables import VariablePool

    ordered = ["entity_id", "year", "bu", "amount", "version_name"]
    pool = VariablePool()
    pool.publish("n1", label="解析", rows=[{name: str(i) for i, name in enumerate(ordered)}])

    factory = api_env["factory"]
    with factory() as session:
        debug_cache.save(session, workflow_id, "tester", pool)
        session.commit()

    body = client.get(
        f"/api/v1/flows/{workflow_id}/debug/n1/data", headers=_auth(admin_token)
    ).json()
    assert [c["name"] for c in body["columns"]] == ordered
    assert list(body["rows"][0].keys()) == ordered


def test_debug_single_node_requires_upstream_to_have_run(
    api_env: dict[str, Any], client: TestClient, admin_token: str, workflow_id: str
) -> None:

    _deploy_flow(api_env, workflow_id, _template_spec())
    client.delete(f"/api/v1/flows/{workflow_id}/debug", headers=_auth(admin_token))
    r = client.post(
        f"/api/v1/flows/{workflow_id}/debug",
        json={"node_id": "t", "draft": True},
        headers=_auth(admin_token),
    )
    assert r.status_code == 400
    message = r.json()["error"]["message"]
    assert "开始" in message and "运行到此" in message


def test_debug_single_node_reuses_the_previous_run(
    client: TestClient,
    admin_token: str,
    workflow_id: str,
    api_env: dict[str, Any],
) -> None:

    _deploy_flow(api_env, workflow_id, _template_spec())
    ran = client.post(
        f"/api/v1/flows/{workflow_id}/run",
        json={"draft": True, "until": "t"},
        headers=_auth(admin_token),
    )
    assert ran.status_code == 202
    _drain(api_env)

    changed = _template_spec("换了一句 {{ count }}")
    _deploy_flow(api_env, workflow_id, changed)
    r = client.post(
        f"/api/v1/flows/{workflow_id}/debug",
        json={"node_id": "t", "draft": True},
        headers=_auth(admin_token),
    )
    assert r.status_code == 202, r.text
    _drain(api_env)

    detail = client.get(f"/api/v1/flows/runs/{r.json()['id']}", headers=_auth(admin_token)).json()
    assert detail["status"] == "success"
    assert "换了一句" in detail["nodes"][0]["note"]

    cached = client.get(f"/api/v1/flows/{workflow_id}/debug", headers=_auth(admin_token)).json()
    assert "s" in cached and "t" in cached


def test_run_stream_reports_each_node_as_it_finishes(
    client: TestClient,
    admin_token: str,
    workflow_id: str,
    api_env: dict[str, Any],
) -> None:

    _deploy_flow(api_env, workflow_id, _template_spec())
    queued = client.post(
        f"/api/v1/flows/{workflow_id}/run", json={"draft": True}, headers=_auth(admin_token)
    )
    assert queued.status_code == 202

    _drain(api_env)
    with client.stream(
        "GET",
        f"/api/v1/flows/runs/{queued.json()['id']}/stream",
        headers=_auth(admin_token),
    ) as response:
        assert response.status_code == 200
        events = [json.loads(line) for line in response.iter_lines() if line.strip()]

    assert events[-1]["type"] == "done"
    assert events[-1]["result"]["status"] == "success"
    finished = [e["step"]["label"] for e in events if e["type"] == "node_finished"]
    assert finished == ["开始", "拼一句", "结束"]


def test_viewer_workflow_directory_does_not_expose_platform_definitions(
    client: TestClient, viewer_token: str
) -> None:
    response = client.get("/api/v1/flows", headers=_auth(viewer_token))
    assert response.status_code == 200
    assert all(item["space_id"] is not None for item in response.json())


def test_storage_overview_counts_what_is_on_disk(client: TestClient, admin_token: str) -> None:
    body = client.get("/api/v1/platform/storage", headers=_auth(admin_token)).json()
    assert body["backend"] == "parquet"
    assert body["engine"].startswith("DuckDB")
    mine = next(d for d in body["datasets"] if d["id"] == _SOURCE_ID_HOLDER["id"])
    assert mine["current_version"]
    assert mine["bytes_total"] > 0


def test_version_snapshot_can_be_browsed_like_an_external_table(
    client: TestClient, admin_token: str
) -> None:

    source = _SOURCE_ID_HOLDER["id"]
    version = client.get(
        f"/api/v1/datasets/{source}/current-version", headers=_auth(admin_token)
    ).json()["version_id"]

    tables = client.get(
        f"/api/v1/platform/storage/{source}/versions/{version}/tables", headers=_auth(admin_token)
    ).json()
    assert [t["name"] for t in tables] == [FACT_TABLE]

    detail = client.get(
        f"/api/v1/platform/storage/{source}/versions/{version}/tables/{FACT_TABLE}",
        headers=_auth(admin_token),
    ).json()
    columns = {c["name"]: c for c in detail["columns"]}

    assert columns["record_id"]["comment"] == "主键"
    assert columns["record_id"]["nullable"] is False

    assert detail["sample"][0]["amount"] == str(detail["sample"][0]["amount"])
    assert "." in detail["sample"][0]["amount"]


def test_version_snapshot_browsing_accepts_a_limit(
    client: TestClient, admin_token: str, api_env: dict[str, Any]
) -> None:

    from sqlalchemy import delete

    from contracts.dataset import DatasetSpec
    from core.settings import get_settings
    from db.models import TableAsset
    from modules.data_platform import repository, versioning
    from modules.data_platform.mapping import RowMapper
    from modules.data_platform.merge import merge_into_new_version
    from modules.data_platform.storage import VersionLayout

    dataset_id = f"lim_{uuid.uuid4().hex[:8]}"
    test_table = f"test_lim_{uuid.uuid4().hex[:6]}"
    columns = [
        {"column": "record_id", "type": "string", "nullable": False},
        {"column": "period", "type": "string"},
        {"column": "amount", "type": "decimal", "precision": 38, "scale": 6},
    ]

    factory = api_env["factory"]
    try:
        with factory() as session:
            spec = DatasetSpec(
                id=dataset_id,
                name="限制参数测试",
                table=test_table,
                primary_key=["record_id"],
                columns=columns,
            )
            repository.save_dataset(session, spec)
            session.commit()

            data_root = get_settings().data_root
            layout = VersionLayout(data_root, dataset_id, f"v{uuid.uuid4().hex[:12]}")
            layout.ensure_directory()
            merge_into_new_version(
                delta=RowMapper(spec.columns).to_arrow(
                    [
                        {"record_id": "lim1", "period": "2026-09", "amount": Decimal("100.000001")},
                        {"record_id": "lim2", "period": "2026-09", "amount": Decimal("200.000002")},
                        {"record_id": "lim3", "period": "2026-09", "amount": Decimal("300.000003")},
                    ]
                ),
                previous_parquet=None,
                output_parquet=layout.table_path(test_table),
                primary_key=["record_id"],
            )
            versioning.begin_version(session, source_id=dataset_id, layout=layout)
            versioning.publish_version(
                session,
                source_id=dataset_id,
                version_id=layout.version_id,
                row_counts={test_table: 3},
            )
            session.commit()

        version = layout.version_id

        unlimited = client.get(
            f"/api/v1/platform/storage/{dataset_id}/versions/{version}/tables/{test_table}",
            headers=_auth(admin_token),
        ).json()
        limit_1 = client.get(
            f"/api/v1/platform/storage/{dataset_id}/versions/{version}/tables/{test_table}?limit=1",
            headers=_auth(admin_token),
        ).json()
        limit_2 = client.get(
            f"/api/v1/platform/storage/{dataset_id}/versions/{version}/tables/{test_table}?limit=2",
            headers=_auth(admin_token),
        ).json()

        assert len(unlimited["sample"]) == 3
        assert len(limit_1["sample"]) == 1
        assert len(limit_2["sample"]) == 2
    finally:
        with factory() as session:
            session.execute(delete(TableAsset).where(TableAsset.id == dataset_id))
            session.commit()


def test_version_rows_sort_filter_and_page_across_the_whole_table(
    client: TestClient, admin_token: str, api_env: dict[str, Any]
) -> None:

    from contracts.dataset import DatasetSpec
    from core.settings import get_settings
    from db.models import TableAsset
    from modules.data_platform import repository, versioning
    from modules.data_platform.mapping import RowMapper
    from modules.data_platform.merge import merge_into_new_version
    from modules.data_platform.storage import VersionLayout

    dataset_id = f"rows_{uuid.uuid4().hex[:8]}"
    test_table = f"test_rows_{uuid.uuid4().hex[:6]}"
    columns = [
        {"column": "record_id", "type": "string", "nullable": False},
        {"column": "region", "type": "string"},
        {"column": "amount", "type": "decimal", "precision": 38, "scale": 6},
    ]
    factory = api_env["factory"]
    try:
        with factory() as session:
            spec = DatasetSpec(
                id=dataset_id,
                name="版本表格测试",
                table=test_table,
                primary_key=["record_id"],
                columns=columns,
            )
            repository.save_dataset(session, spec)
            session.commit()
            layout = VersionLayout(
                get_settings().data_root, dataset_id, f"v{uuid.uuid4().hex[:12]}"
            )
            layout.ensure_directory()
            merge_into_new_version(
                delta=RowMapper(spec.columns).to_arrow(
                    [
                        {
                            "record_id": f"r{i:03d}",
                            "region": "北方" if i % 3 == 0 else "华南",
                            "amount": Decimal(f"{i}.000001"),
                        }
                        for i in range(250)
                    ]
                ),
                previous_parquet=None,
                output_parquet=layout.table_path(test_table),
                primary_key=["record_id"],
            )
            versioning.begin_version(session, source_id=dataset_id, layout=layout)
            versioning.publish_version(
                session,
                source_id=dataset_id,
                version_id=layout.version_id,
                row_counts={test_table: 250},
            )
            session.commit()
        base = f"/api/v1/platform/storage/{dataset_id}/versions/{layout.version_id}/tables/{test_table}"

        first = client.get(f"{base}/rows?page_size=50", headers=_auth(admin_token)).json()
        assert first["total_rows"] == 250 and first["matched_rows"] == 250
        assert len(first["rows"]) == 50 and first["complete"] is True
        assert {c["column"] for c in first["columns"]} == {"record_id", "region", "amount"}

        top = client.get(
            f"{base}/rows?page_size=5&sort=amount&direction=desc", headers=_auth(admin_token)
        ).json()
        assert [r["amount"] for r in top["rows"]][:2] == ["249.000001", "248.000001"]

        north = json.dumps([{"column": "region", "operator": "in", "values": ["北方"]}])
        page = client.get(
            f"{base}/rows?page=2&page_size=50&filters={north}", headers=_auth(admin_token)
        ).json()
        assert page["matched_rows"] == 84 and page["total_rows"] == 250
        assert len(page["rows"]) == 34 and {r["region"] for r in page["rows"]} == {"北方"}

        values = client.get(f"{base}/values?column=region", headers=_auth(admin_token)).json()
        assert values["values"] == sorted(["北方", "华南"]) and values["distinct"] == 2

        missing = client.get(f"{base}/rows?sort=nope", headers=_auth(admin_token))
        assert missing.status_code == 409
        other = client.get(
            f"/api/v1/platform/storage/{dataset_id}/versions/{layout.version_id}/tables/nope/rows",
            headers=_auth(admin_token),
        )
        assert other.status_code == 404
    finally:
        with factory() as session:
            session.execute(delete(TableAsset).where(TableAsset.id == dataset_id))
            session.commit()


def test_version_snapshot_browsing_full_returns_everything_under_the_size_budget(
    client: TestClient, admin_token: str, api_env: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:

    from sqlalchemy import delete

    from apps.api.routers import platform as platform_router
    from contracts.dataset import DatasetSpec
    from db.models import TableAsset
    from modules.data_platform import repository, versioning
    from modules.data_platform.mapping import RowMapper
    from modules.data_platform.merge import merge_into_new_version
    from modules.data_platform.storage import VersionLayout

    dataset_id = f"full_{uuid.uuid4().hex[:8]}"
    test_table = f"test_full_{uuid.uuid4().hex[:6]}"
    columns = [{"column": "record_id", "type": "string", "nullable": False}]

    factory = api_env["factory"]
    try:
        with factory() as session:
            spec = DatasetSpec(
                id=dataset_id,
                name="全量返回测试",
                table=test_table,
                primary_key=["record_id"],
                columns=columns,
            )
            repository.save_dataset(session, spec)
            session.commit()

            from core.settings import get_settings

            data_root = get_settings().data_root
            layout = VersionLayout(data_root, dataset_id, f"v{uuid.uuid4().hex[:12]}")
            layout.ensure_directory()
            merge_into_new_version(
                delta=RowMapper(spec.columns).to_arrow([{"record_id": f"r{i}"} for i in range(5)]),
                previous_parquet=None,
                output_parquet=layout.table_path(test_table),
                primary_key=["record_id"],
            )
            versioning.begin_version(session, source_id=dataset_id, layout=layout)
            versioning.publish_version(
                session,
                source_id=dataset_id,
                version_id=layout.version_id,
                row_counts={test_table: 5},
            )
            session.commit()

        version = layout.version_id
        url = f"/api/v1/platform/storage/{dataset_id}/versions/{version}/tables/{test_table}"

        within_budget = client.get(f"{url}?full=true&limit=1", headers=_auth(admin_token)).json()
        assert len(within_budget["sample"]) == 5
        assert within_budget["total_rows"] == 5
        assert within_budget["truncated"] is False

        monkeypatch.setattr(platform_router, "FULL_TABLE_MAX_BYTES", 1)
        over_budget = client.get(f"{url}?full=true&limit=2", headers=_auth(admin_token)).json()
        assert len(over_budget["sample"]) == 2
        assert over_budget["total_rows"] == 5
        assert over_budget["truncated"] is True

        default = client.get(f"{url}?limit=2", headers=_auth(admin_token)).json()
        assert len(default["sample"]) == 2
        assert default["truncated"] is False
    finally:
        with factory() as session:
            session.execute(delete(TableAsset).where(TableAsset.id == dataset_id))
            session.commit()


def test_browsing_refuses_a_table_that_is_not_in_the_snapshot(
    client: TestClient, admin_token: str
) -> None:

    source = _SOURCE_ID_HOLDER["id"]
    version = client.get(
        f"/api/v1/datasets/{source}/current-version", headers=_auth(admin_token)
    ).json()["version_id"]
    response = client.get(
        f"/api/v1/platform/storage/{source}/versions/{version}/tables/..%2F.._manifest",
        headers=_auth(admin_token),
    )
    assert response.status_code == 404


def _workbook(rows: list[list[object]]) -> bytes:
    import io

    import openpyxl

    book = openpyxl.Workbook()
    sheet = book.active
    sheet.title = "数据"
    for row in rows:
        sheet.append(row)
    buffer = io.BytesIO()
    book.save(buffer)
    return buffer.getvalue()


@pytest.fixture
def upload_table(api_env: dict[str, Any]) -> Iterator[Any]:

    from contracts.dataset import DatasetSpec
    from db.models import CubeSnapshotPublication, LandingJob, TableAsset
    from modules.data_platform import repository
    from modules.data_platform.analytical_snapshot import namespace

    created: list[str] = []

    def make(dataset_id: str, columns: list[dict[str, Any]], **fields: Any) -> None:
        spec = {"name": "上传的表", "primary_key": ["entity_id"], "uploads": True, **fields}
        with api_env["factory"].begin() as session:
            repository.save_dataset(
                session, DatasetSpec.model_validate({"id": dataset_id, "columns": columns, **spec})
            )
        created.append(dataset_id)

    yield make
    with api_env["engine"].begin() as conn:
        for dataset_id in created:
            conn.execute(text(f'DROP SCHEMA IF EXISTS "{namespace(dataset_id)}" CASCADE'))
    with api_env["factory"].begin() as session:
        for model, column in (
            (CubeSnapshotPublication, CubeSnapshotPublication.source_id),
            (LandingJob, LandingJob.dataset_id),
            (TableAsset, TableAsset.id),
        ):
            session.execute(delete(model).where(column.in_(created)))


def test_upload_preview_writes_nothing(client: TestClient, admin_token: str) -> None:

    raw = _workbook([["机构", "金额"], ["021040", "100.5"]])
    response = client.post(
        "/api/v1/uploads/preview",
        files={"file": ("上传.xlsx", raw, "application/vnd.ms-excel")},
        headers=_auth(admin_token),
    )
    assert response.status_code == 200, response.text
    sheet = response.json()["sheets"][0]
    assert sheet["name"] == "数据"

    assert [c["label"] for c in sheet["columns"]] == ["机构", "金额"]
    assert [c["column"] for c in sheet["columns"]] == ["col_1", "col_2"]

    assert [c["type"] for c in sheet["columns"]] == ["string", "decimal"]


def test_upload_lands_a_version_through_the_queue(
    client: TestClient, admin_token: str, api_env: dict[str, Any], upload_table: Any
) -> None:

    import json as jsonlib

    dataset_id = f"up_{uuid.uuid4().hex[:8]}"
    raw = _workbook([["机构", "金额"], ["21040", "100.500001"], ["21041", "200"]])
    payload = {
        "dataset_id": dataset_id,
        "name": "上传的表",
        "table": f"t_{dataset_id}",
        "sheet": "数据",
        "primary_key": ["entity_id"],
        "columns": [
            {"column": "entity_id", "label": "机构", "type": "string", "nullable": False},
            {"column": "amount", "label": "金额", "type": "decimal", "precision": 38, "scale": 6},
        ],
        "mode": "full",
        "existing": True,
    }
    upload_table(dataset_id, payload["columns"], table=payload["table"])
    created = client.post(
        "/api/v1/uploads",
        files={"file": ("上传.xlsx", raw, "application/vnd.ms-excel")},
        data={"payload": jsonlib.dumps(payload)},
        headers=_auth(admin_token),
    )
    assert created.status_code == 202, created.text
    job_id = created.json()["job_id"]
    assert created.json()["status"] == "queued"

    _drain_landing(api_env)

    done = client.get(f"/api/v1/uploads/{job_id}", headers=_auth(admin_token)).json()
    assert done["status"] == "success", done
    assert done["rows_written"] == 2

    detail = client.get(
        f"/api/v1/platform/storage/{dataset_id}/versions/{done['version_id']}"
        f"/tables/t_{dataset_id}",
        headers=_auth(admin_token),
    ).json()

    amounts = sorted(row["amount"] for row in detail["sample"])
    assert amounts == ["100.500001", "200.000000"]


def test_upload_diff_agrees_with_what_actually_lands(
    client: TestClient, admin_token: str, api_env: dict[str, Any], upload_table: Any
) -> None:

    import json as jsonlib

    dataset_id = f"dif_{uuid.uuid4().hex[:8]}"
    columns = [
        {"column": "entity_id", "label": "机构", "type": "string", "nullable": False},
        {"column": "flag", "label": "标记", "type": "boolean"},
    ]
    payload: dict[str, Any] = {
        "dataset_id": dataset_id,
        "name": "对比用",
        "table": f"t_{dataset_id}",
        "sheet": "数据",
        "primary_key": ["entity_id"],
        "columns": columns,
        "mode": "full",
        "existing": True,
    }
    upload_table(dataset_id, columns, table=payload["table"])

    first = client.post(
        "/api/v1/uploads",
        files={"file": ("上传.xlsx", _workbook([["机构", "标记"], ["a", "1"], ["b", "1"]]))},
        data={"payload": jsonlib.dumps(payload)},
        headers=_auth(admin_token),
    )
    assert first.status_code == 202, first.text
    _drain_landing(api_env)

    same = client.post(
        "/api/v1/uploads/diff",
        files={"file": ("上传.xlsx", _workbook([["机构", "标记"], ["a", "1"], ["b", "1"]]))},
        data={"payload": jsonlib.dumps(payload)},
        headers=_auth(admin_token),
    ).json()
    assert (same["added"], same["changed"], same["removed"]) == (0, 0, 0), same

    changed_file = _workbook([["机构", "标记"], ["a", "0"]])
    preview = client.post(
        "/api/v1/uploads/diff",
        files={"file": ("上传.xlsx", changed_file)},
        data={"payload": jsonlib.dumps(payload)},
        headers=_auth(admin_token),
    ).json()
    assert (preview["added"], preview["changed"], preview["removed"]) == (0, 1, 1), preview
    assert preview["changed_rows"][0]["changed_keys"] == ["flag"]
    assert preview["changed_rows"][0]["before"]["flag"] is True
    assert preview["changed_rows"][0]["after"]["flag"] is False
    assert preview["removed_rows"][0]["entity_id"] == "b"

    done = client.post(
        "/api/v1/uploads",
        files={"file": ("上传.xlsx", changed_file)},
        data={"payload": jsonlib.dumps(payload)},
        headers=_auth(admin_token),
    )
    assert done.status_code == 202, done.text
    _drain_landing(api_env)
    job = client.get(f"/api/v1/uploads/{done.json()['job_id']}", headers=_auth(admin_token)).json()
    assert job["status"] == "success", job

    landed = client.get(
        f"/api/v1/platform/storage/{dataset_id}/versions/{job['version_id']}/tables/t_{dataset_id}",
        headers=_auth(admin_token),
    ).json()

    assert [r["entity_id"] for r in landed["sample"]] == ["a"]
    assert landed["sample"][0]["flag"] is False


def test_upload_records_who_uploaded(
    client: TestClient, admin_token: str, api_env: dict[str, Any], upload_table: Any
) -> None:

    import json as jsonlib

    from db.models import LandingJob

    dataset_id = f"who_{uuid.uuid4().hex[:8]}"
    columns = [{"column": "entity_id", "label": "机构", "type": "string", "nullable": False}]
    upload_table(dataset_id, columns, name="记操作人")
    payload = {
        "dataset_id": dataset_id,
        "name": "记操作人",
        "sheet": "数据",
        "primary_key": ["entity_id"],
        "columns": columns,
        "mode": "full",
        "existing": True,
    }
    created = client.post(
        "/api/v1/uploads",
        files={"file": ("上传.xlsx", _workbook([["机构"], ["a"]]))},
        data={"payload": jsonlib.dumps(payload)},
        headers=_auth(admin_token),
    )
    assert created.status_code == 202, created.text

    with api_env["factory"]() as session:
        job = session.get(LandingJob, created.json()["job_id"])

        assert job is not None and job.actor_id == "tester", job and job.actor_id


def test_upload_diff_reports_conflicting_duplicate_keys(
    client: TestClient, admin_token: str, api_env: dict[str, Any]
) -> None:

    import json as jsonlib

    dataset_id = f"dup_{uuid.uuid4().hex[:8]}"
    payload = {
        "dataset_id": dataset_id,
        "name": "重复主键",
        "table": f"t_{dataset_id}",
        "sheet": "数据",
        "primary_key": ["entity_id"],
        "columns": [
            {"column": "entity_id", "label": "机构", "type": "string", "nullable": False},
            {"column": "flag", "label": "标记", "type": "boolean"},
        ],
        "mode": "full",
    }

    raw = _workbook([["机构", "标记"], ["a", "1"], ["a", "0"], ["b", "1"], ["b", "1"]])
    result = client.post(
        "/api/v1/uploads/diff",
        files={"file": ("上传.xlsx", raw)},
        data={"payload": jsonlib.dumps(payload)},
        headers=_auth(admin_token),
    ).json()

    assert result["duplicate_keys"] == 2

    assert result["conflicting_keys"] == 1

    assert result["added"] == 2
    assert {r["entity_id"]: r["flag"] for r in result["added_rows"]} == {"a": False, "b": True}


def test_upload_with_a_stale_column_says_so_instead_of_500(
    client: TestClient, admin_token: str
) -> None:

    import json as jsonlib

    raw = _workbook([["机构"], ["21040"]])
    payload = {
        "dataset_id": f"up_{uuid.uuid4().hex[:8]}",
        "name": "坏的",
        "table": "t_bad",
        "sheet": "数据",
        "primary_key": ["missing_col"],
        "columns": [{"column": "entity_id", "label": "机构", "type": "string"}],
        "mode": "full",
    }
    response = client.post(
        "/api/v1/uploads/diff",
        files={"file": ("上传.xlsx", raw, "application/vnd.ms-excel")},
        data={"payload": jsonlib.dumps(payload)},
        headers=_auth(admin_token),
    )
    assert response.status_code == 400, response.text
    assert "主键列不在 columns 里" in response.json()["error"]["message"]


def test_push_ingest_also_goes_through_the_queue(
    client: TestClient, admin_token: str, api_env: dict[str, Any]
) -> None:

    response = client.post(
        f"/api/v1/ingest/{_SOURCE_ID_HOLDER['id']}",
        json={"rows": [{"record_id": "q1", "period": "2026-12", "amount": "7.5"}]},
        headers=_auth(admin_token),
    )
    assert response.status_code == 202, response.text
    job_id = response.json()["job_id"]

    _drain_landing(api_env)

    done = client.get(f"/api/v1/ingest/jobs/{job_id}", headers=_auth(admin_token)).json()
    assert done["status"] == "success", done
    assert done["version_id"]


def test_uploading_into_an_existing_dataset_replaces_the_data_not_the_definition(
    client: TestClient, admin_token: str, api_env: dict[str, Any], upload_table: Any
) -> None:

    import json as jsonlib

    dataset_id = f"up_{uuid.uuid4().hex[:8]}"
    columns = [
        {"column": "entity_id", "label": "机构", "type": "string", "nullable": False},
        {"column": "amount", "label": "金额", "type": "decimal", "precision": 38, "scale": 6},
    ]
    base = {
        "dataset_id": dataset_id,
        "name": "上传的表",
        "sheet": "数据",
        "primary_key": ["entity_id"],
        "columns": columns,
        "mode": "full",
        "existing": True,
    }
    upload_table(dataset_id, columns)
    first = client.post(
        "/api/v1/uploads",
        files={"file": ("一.xlsx", _workbook([["机构", "金额"], ["a", "1"], ["b", "2"]]), "x")},
        data={"payload": jsonlib.dumps(base)},
        headers=_auth(admin_token),
    )
    assert first.status_code == 202, first.text
    _drain_landing(api_env)

    second = client.post(
        "/api/v1/uploads",
        files={"file": ("二.xlsx", _workbook([["机构", "金额"], ["a", "9"]]), "x")},
        data={"payload": jsonlib.dumps(base)},
        headers=_auth(admin_token),
    )
    assert second.status_code == 202, second.text
    _drain_landing(api_env)

    done = client.get(
        f"/api/v1/uploads/{second.json()['job_id']}", headers=_auth(admin_token)
    ).json()
    assert done["status"] == "success", done

    assert done["rows_written"] == 1
    versions = client.get(
        f"/api/v1/datasets/{dataset_id}/versions", headers=_auth(admin_token)
    ).json()
    assert len(versions) == 2

    spec = client.get(f"/api/v1/datasets/{dataset_id}", headers=_auth(admin_token)).json()
    assert [c["column"] for c in spec["columns"]] == ["entity_id", "amount"]


def test_upload_page_cannot_touch_a_table_it_never_uploaded_into(
    client: TestClient, admin_token: str, api_env: dict[str, Any], upload_table: Any
) -> None:

    import json as jsonlib

    from db.models import TableAsset

    table_id = f"wf_{uuid.uuid4().hex[:8]}"
    columns = [{"column": "entity_id", "type": "string", "nullable": False}]
    upload_table(table_id, columns, name="工作流落地的表", uploads=False)

    def upload() -> Any:
        payload = {
            "dataset_id": table_id,
            "name": "工作流落地的表",
            "sheet": "数据",
            "primary_key": ["entity_id"],
            "columns": columns,
            "mode": "full",
            "existing": True,
        }
        return client.post(
            "/api/v1/uploads",
            files={"file": ("换数据.xlsx", _workbook([["entity_id"], ["a"]]), "x")},
            data={"payload": jsonlib.dumps(payload)},
            headers=_auth(admin_token),
        )

    def uploaded_only() -> set[str]:
        listed = client.get("/api/v1/datasets?uploaded_only=true", headers=_auth(admin_token))
        return {d["id"] for d in listed.json()}

    response = upload()
    assert response.status_code == 400, response.text
    assert "不是通过上传创建或维护的" in response.json()["error"]["message"]
    assert table_id not in uploaded_only()

    with api_env["factory"].begin() as session:
        session.get(TableAsset, table_id).uploads_allowed = True
    response = upload()
    assert response.status_code == 202, response.text
    assert table_id in uploaded_only()


def test_uploading_a_column_the_dataset_never_declared_is_refused(
    client: TestClient, admin_token: str, upload_table: Any
) -> None:

    import json as jsonlib

    dataset_id = f"up_{uuid.uuid4().hex[:8]}"
    upload_table(
        dataset_id, [{"column": "entity_id", "label": "机构", "type": "string", "nullable": False}]
    )
    payload = {
        "dataset_id": dataset_id,
        "name": "x",
        "sheet": "数据",
        "primary_key": ["entity_id"],
        "columns": [{"column": "never_declared", "label": "机构", "type": "string"}],
        "existing": True,
    }
    response = client.post(
        "/api/v1/uploads",
        files={"file": ("二.xlsx", _workbook([["机构"], ["a"]]), "x")},
        data={"payload": jsonlib.dumps(payload)},
        headers=_auth(admin_token),
    )
    assert response.status_code == 400, response.text
    assert "never_declared" in response.json()["error"]["message"]


def _clear_stale_queue() -> None:

    from core.settings import get_settings

    engine = create_engine(get_settings().database_url, poolclass=NullPool)
    old = "now() - interval '10 minutes'"
    with engine.begin() as conn:
        conn.execute(
            text(
                f"UPDATE workflow_run SET status = 'cancelled' WHERE status IN ('queued', 'running', 'waiting') AND started_at < {old}"
            )
        )
        for table, pending in (
            ("export_job", "'pending', 'running'"),
            ("landing_job", "'queued', 'running'"),
            ("collection_job", "'queued', 'running'"),
        ):
            conn.execute(
                text(
                    f"UPDATE {table} SET status = 'cancelled' WHERE status IN ({pending}) AND created_at < {old}"
                )
            )
    engine.dispose()


def test_the_two_buckets_answer_different_questions(
    api_env: dict[str, Any], client: TestClient, admin_token: str, workflow_id: str
) -> None:

    _clear_stale_queue()
    _deploy_flow(api_env, workflow_id, _simple_spec())
    queued = client.post(
        f"/api/v1/flows/{workflow_id}/run",
        json={"draft": True, "params": {}},
        headers=_auth(admin_token),
    ).json()

    active = client.get("/api/v1/jobs?bucket=active", headers=_auth(admin_token)).json()
    done = client.get("/api/v1/jobs?bucket=done", headers=_auth(admin_token)).json()

    mine = next(j for j in active["items"] if j["id"] == queued["id"])
    assert mine["kind"] == "workflow"
    assert mine["status"] == "queued", "统一词表，不是各说各的"
    assert mine["cancellable"] is True, "排着队的当然能停"
    assert queued["id"] not in [j["id"] for j in done["items"]]

    assert active["active_count"] >= 1


def test_cancelling_a_queued_job_settles_it(
    api_env: dict[str, Any], client: TestClient, admin_token: str, workflow_id: str
) -> None:

    _deploy_flow(api_env, workflow_id, _simple_spec())
    queued = client.post(
        f"/api/v1/flows/{workflow_id}/run",
        json={"draft": True, "params": {}},
        headers=_auth(admin_token),
    ).json()

    stopped = client.post(
        f"/api/v1/jobs/workflow/{queued['id']}/cancel", headers=_auth(admin_token)
    )
    assert stopped.status_code == 200
    assert stopped.json()["status"] == "cancelled"

    again = client.post(f"/api/v1/jobs/workflow/{queued['id']}/cancel", headers=_auth(admin_token))
    assert again.status_code == 409


def test_viewer_sees_and_cancels_only_own_jobs(
    api_env: dict[str, Any],
    client: TestClient,
    admin_token: str,
    viewer_token: str,
    workflow_id: str,
    monkeypatch: pytest.MonkeyPatch,
    export_model_id: str,
) -> None:

    _clear_stale_queue()
    _deploy_flow(api_env, workflow_id, _simple_spec())
    admins_job = client.post(
        f"/api/v1/flows/{workflow_id}/run",
        json={"draft": True, "params": {}},
        headers=_auth(admin_token),
    ).json()

    monkeypatch.setattr(CubeQueryService, "freeze_native", lambda self, session, query: query)
    monkeypatch.setattr(
        CubeQueryService, "pin_native_export", lambda self, session, query, job_id: None
    )

    viewers_export = client.post(
        "/api/v1/query/export",
        json={
            "query": {
                "model_id": export_model_id,
                "view": "report",
                "query": {"measures": ["report.amount"]},
            }
        },
        headers=_auth(viewer_token),
    )
    assert viewers_export.status_code == 202, viewers_export.text
    viewers_job_id = viewers_export.json()["job_id"]

    as_viewer = client.get("/api/v1/jobs?bucket=active", headers=_auth(viewer_token)).json()
    viewer_ids = [j["id"] for j in as_viewer["items"]]
    assert viewers_job_id in viewer_ids, "自己的任务必须看得到"
    assert admins_job["id"] not in viewer_ids, "看不到别人的任务"

    as_admin = client.get("/api/v1/jobs?bucket=active", headers=_auth(admin_token)).json()
    admin_ids = [j["id"] for j in as_admin["items"]]
    assert admins_job["id"] in admin_ids
    assert viewers_job_id in admin_ids, "管理员仍然看全租户，不因为放开了读权限就收窄"

    forbidden = client.post(
        f"/api/v1/jobs/workflow/{admins_job['id']}/cancel", headers=_auth(viewer_token)
    )
    assert forbidden.status_code == 403
    assert forbidden.json()["error"]["code"] == "FORBIDDEN"

    own_cancel = client.post(
        f"/api/v1/jobs/export/{viewers_job_id}/cancel", headers=_auth(viewer_token)
    )
    assert own_cancel.status_code == 200, own_cancel.text
    assert own_cancel.json()["status"] == "cancelled"


def _dataset_collection_draft(**over: Any) -> Any:
    from contracts.dataset_collection import DatasetCollectionDraft, DatasetTableEntry

    base = dict(
        id="ds_demo",
        name="演示集合",
        tables=[
            DatasetTableEntry(
                id="t_fact",
                name="事实",
                source={"kind": "table_asset", "table_asset_id": "demo_valuation"},
            )
        ],
    )
    base.update(over)
    return DatasetCollectionDraft(**base)


async def test_saving_a_stale_draft_is_rejected(api_env: dict[str, Any]) -> None:

    from contracts.errors import ConflictError
    from db.models import DatasetCollection
    from modules.data_platform import collections

    factory = api_env["factory"]
    try:
        with factory() as session:
            collections.save_draft(session, _dataset_collection_draft(), expected_revision=0)
            session.commit()

        with factory() as session:
            collections.save_draft(
                session, _dataset_collection_draft(name="改了一次"), expected_revision=1
            )
            session.commit()

        with factory() as session, pytest.raises(ConflictError):
            collections.save_draft(
                session, _dataset_collection_draft(name="并发的另一个人"), expected_revision=1
            )
    finally:
        with factory() as session:
            session.execute(delete(DatasetCollection).where(DatasetCollection.id == "ds_demo"))
            session.commit()


async def test_a_session_that_cached_the_old_revision_still_gets_rejected(
    api_env: dict[str, Any],
) -> None:

    from contracts.errors import ConflictError
    from db.models import DatasetCollection
    from modules.data_platform import collections

    factory = api_env["factory"]
    try:
        with factory() as session:
            collections.save_draft(session, _dataset_collection_draft(), expected_revision=0)
            session.commit()

        session_a = factory()
        try:
            cached = session_a.get(DatasetCollection, "ds_demo")
            assert cached is not None
            assert cached.draft_revision == 1

            with factory() as session_b:
                collections.save_draft(
                    session_b, _dataset_collection_draft(name="B 先手"), expected_revision=1
                )
                session_b.commit()

            with pytest.raises(ConflictError):
                collections.save_draft(
                    session_a,
                    _dataset_collection_draft(name="A 的缓存还是旧的"),
                    expected_revision=1,
                )
        finally:
            session_a.close()
    finally:
        with factory() as session:
            session.execute(delete(DatasetCollection).where(DatasetCollection.id == "ds_demo"))
            session.commit()


async def test_dataset_collection_is_tenant_scoped(api_env: dict[str, Any]) -> None:

    from db.models import DatasetCollection
    from modules.data_platform import collections

    factory = api_env["factory"]
    collection_id = f"ds_tenant_probe_{uuid.uuid4().hex[:8]}"
    try:
        with factory() as session:
            session.info["tenant_id"] = "tenant_a"
            collections.save_draft(
                session, _dataset_collection_draft(id=collection_id), expected_revision=0
            )
            session.commit()

        with factory() as session:
            session.info["tenant_id"] = "acme"
            assert session.get(DatasetCollection, collection_id) is None
            assert session.query(DatasetCollection).filter_by(id=collection_id).count() == 0
    finally:
        with factory() as session:
            session.info["tenant_id"] = "tenant_a"
            session.execute(delete(DatasetCollection).where(DatasetCollection.id == collection_id))
            session.commit()


async def test_publish_moves_the_pointer_and_keeps_the_draft(api_env: dict[str, Any]) -> None:

    from db.models import CollectionJob, CollectionRevision, CollectionSnapshot, DatasetCollection
    from modules.data_platform import collection_jobs, collections

    factory = api_env["factory"]
    draft = _dataset_collection_draft(
        tables=[
            {
                "id": "t_fact",
                "name": "事实",
                "source": {"kind": "table_asset", "table_asset_id": api_env["source_id"]},
            }
        ]
    )
    try:
        with factory() as session:
            collections.save_draft(session, draft, expected_revision=0)
            job_id = collection_jobs.enqueue(
                session, collection_id="ds_demo", kind="publish", actor_id="tester"
            ).id
            session.commit()
        _drain_collection_jobs(factory)

        with factory() as session:
            job = session.get(CollectionJob, job_id)
            assert job.status == "success", job.error
            record = session.get(DatasetCollection, "ds_demo")
            assert record.published_revision == 1
            assert record.published_draft == record.draft
            assert record.published_draft["name"] == "演示集合"

        with factory() as session:
            got = collections.get_collection(session, "ds_demo")
            assert got.published_revision == 1
            assert got.draft.name == "演示集合"

            row = session.get(DatasetCollection, "ds_demo")
            assert row is not None
            assert row.published_draft == row.draft
            assert row.published_draft["name"] == "演示集合"
    finally:
        with factory() as session:
            for model in (CollectionJob, CollectionSnapshot, CollectionRevision):
                session.execute(delete(model).where(model.collection_id == "ds_demo"))
            session.execute(delete(DatasetCollection).where(DatasetCollection.id == "ds_demo"))
            session.commit()


def test_renaming_a_table_does_not_need_revalidation() -> None:

    from contracts.dataset_collection import TableAssetSource
    from modules.data_platform.collections import definition_fingerprint

    draft = _dataset_collection_draft()
    renamed = draft.model_copy(
        update={
            "name": "改过的显示名",
            "description": "改过的说明",
            "tags": ["x", "y"],
            "folder_id": "folder_1",
            "tables": [
                draft.tables[0].model_copy(
                    update={"name": "改过的表名", "description": "改过的表说明"}
                )
            ],
        }
    )
    assert definition_fingerprint(draft) == definition_fingerprint(renamed)

    changed_source = draft.model_copy(
        update={
            "tables": [
                draft.tables[0].model_copy(
                    update={"source": TableAssetSource(table_asset_id="other_asset")}
                )
            ]
        }
    )
    assert definition_fingerprint(draft) != definition_fingerprint(changed_source)


@contextmanager
def _legacy_domain_column(conn: Any) -> Iterator[None]:

    conn.execute(
        text(
            "ALTER TABLE table_asset ADD COLUMN domain_id varchar(64) NOT NULL DEFAULT 'valuation'"
        )
    )
    yield
    conn.execute(text("ALTER TABLE table_asset DROP COLUMN domain_id"))


async def test_every_table_asset_gets_a_compat_collection(
    client: TestClient, admin_token: str, api_env: dict[str, Any]
) -> None:

    import importlib.util
    from pathlib import Path

    from alembic.migration import MigrationContext
    from alembic.operations import Operations

    from db.models import DatasetCollection, TableAsset

    migration_path = (
        Path(__file__).resolve().parents[1] / "db/migrations/versions/0049_compat_collections.py"
    )
    spec = importlib.util.spec_from_file_location("m0049_compat_collections", migration_path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)

    factory = api_env["factory"]
    engine = api_env["engine"]

    asset_ids: list[str] = []
    preexisting_collection_ids: set[str] = set()
    try:
        with factory() as session:
            asset_ids = [row.id for row in session.query(TableAsset.id).all()]
            preexisting_collection_ids = {
                row.id
                for row in session.query(DatasetCollection.id).filter(
                    DatasetCollection.id.in_([f"ds_{i}" for i in asset_ids])
                )
            }

        with (
            engine.begin() as conn,
            Operations.context(MigrationContext.configure(conn)),
            _legacy_domain_column(conn),
        ):
            module.upgrade()

        with factory() as session:
            assets = session.query(TableAsset).all()
            assert assets, "夹具应至少有一个表资产"
            for asset in assets:
                collection = session.get(DatasetCollection, f"ds_{asset.id}")
                assert collection is not None, f"{asset.id} 没有兼容集合"
                tables = collection.draft["tables"]
                assert len(tables) == 1
                assert tables[0]["source"] == {
                    "kind": "table_asset",
                    "table_asset_id": asset.id,
                }

                assert collection.published_revision == 1
    finally:
        created_ids = [f"ds_{i}" for i in asset_ids if f"ds_{i}" not in preexisting_collection_ids]
        with factory() as session:
            session.execute(delete(DatasetCollection).where(DatasetCollection.id.in_(created_ids)))
            session.commit()


async def test_collection_list_is_filtered_by_space(
    client: TestClient, admin_token: str, viewer_token: str, api_env: dict[str, Any]
) -> None:

    from db.models import DatasetCollection
    from db.space_models import Space, SpaceMember

    factory = api_env["factory"]
    space_id = f"space_{uuid.uuid4().hex[:8]}"
    hidden_id = f"ds_hidden_{uuid.uuid4().hex[:8]}"
    platform_id = f"ds_platform_{uuid.uuid4().hex[:8]}"

    own_space = f"space_{uuid.uuid4().hex[:8]}"
    own_id = f"ds_own_{uuid.uuid4().hex[:8]}"

    def _draft(collection_id: str, space: str | None) -> dict[str, Any]:
        return {
            "id": collection_id,
            "name": collection_id,
            "description": "",
            "space_id": space,
            "folder_id": None,
            "tags": [],
            "tables": [],
        }

    try:
        with factory() as session:
            session.add(
                Space(
                    id=space_id,
                    tenant_id="default",
                    name="别人的空间",
                    kind="team",
                    owner_id="someone_else",
                )
            )
            session.add(
                Space(
                    id=own_space,
                    tenant_id="default",
                    name="普通用户在的空间",
                    kind="team",
                    owner_id="someone_else",
                )
            )
            session.flush()

            session.add(
                SpaceMember(space_id=own_space, user_id="viewer", actions=["datasets.view"])
            )
            for collection_id, space in (
                (hidden_id, space_id),
                (platform_id, None),
                (own_id, own_space),
            ):
                draft = _draft(collection_id, space)
                session.add(
                    DatasetCollection(
                        id=collection_id,
                        tenant_id="default",
                        space_id=space,
                        draft=draft,
                        draft_revision=1,
                        published_revision=1,
                        published_draft=draft,
                    )
                )
            session.commit()

        response = client.get("/api/v1/dataset-collections", headers=_auth(viewer_token))
        assert response.status_code == 200, response.text
        listed = {item["draft"]["id"] for item in response.json()}
        assert own_id in listed, "自己空间里的集合应该看得到"
        assert hidden_id not in listed, "挂在够不着的空间下的集合不该出现在列表里"

        admin_listed = {
            item["draft"]["id"]
            for item in client.get("/api/v1/dataset-collections", headers=_auth(admin_token)).json()
        }
        assert {hidden_id, own_id, platform_id} <= admin_listed
    finally:
        with factory() as session:
            session.execute(
                delete(DatasetCollection).where(
                    DatasetCollection.id.in_([hidden_id, platform_id, own_id])
                )
            )
            session.execute(delete(SpaceMember).where(SpaceMember.space_id == own_space))
            session.execute(delete(Space).where(Space.id.in_([space_id, own_space])))
            session.commit()


async def test_migration_refuses_a_table_asset_id_that_cannot_be_an_entry_id(
    api_env: dict[str, Any],
) -> None:

    import importlib.util
    from pathlib import Path

    from alembic.migration import MigrationContext
    from alembic.operations import Operations

    migration_path = (
        Path(__file__).resolve().parents[1] / "db/migrations/versions/0049_compat_collections.py"
    )
    spec = importlib.util.spec_from_file_location("m0049_bad_id", migration_path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)

    from db.models import TableAsset

    engine = api_env["engine"]
    factory = api_env["factory"]
    bad_id = "bad-id-with-dashes"
    try:
        with factory() as session:
            session.add(
                TableAsset(
                    id=bad_id,
                    name="带横杠的表",
                    table_name="bad_table",
                    primary_key=[],
                    columns=[],
                )
            )
            session.commit()

        with (
            pytest.raises(RuntimeError, match=bad_id),
            engine.begin() as conn,
            Operations.context(MigrationContext.configure(conn)),
            _legacy_domain_column(conn),
        ):
            module.upgrade()
    finally:
        with engine.begin() as conn:
            conn.execute(text("DELETE FROM table_asset WHERE id = :i"), {"i": bad_id})

            conn.execute(
                text("DELETE FROM dataset_collection WHERE id = :i"), {"i": f"ds_{bad_id}"}
            )


async def test_collection_detail_refuses_an_unreachable_space(
    client: TestClient, admin_token: str, viewer_token: str, api_env: dict[str, Any]
) -> None:

    from db.models import DatasetCollection
    from db.space_models import Space

    factory = api_env["factory"]
    space_id = f"space_{uuid.uuid4().hex[:8]}"
    collection_id = f"ds_probe_{uuid.uuid4().hex[:8]}"
    draft = {
        "id": collection_id,
        "name": "别人空间下的集合",
        "description": "",
        "space_id": space_id,
        "folder_id": None,
        "tags": [],
        "tables": [],
    }
    try:
        with factory() as session:
            session.add(
                Space(
                    id=space_id,
                    tenant_id="default",
                    name="别人的空间",
                    kind="team",
                    owner_id="someone_else",
                )
            )
            session.flush()
            session.add(
                DatasetCollection(
                    id=collection_id,
                    tenant_id="default",
                    space_id=space_id,
                    draft=draft,
                    draft_revision=1,
                    published_revision=1,
                    published_draft=draft,
                )
            )
            session.commit()

        response = client.get(
            f"/api/v1/dataset-collections/{collection_id}", headers=_auth(viewer_token)
        )
        assert response.status_code == 404, response.text

        admin_view = client.get(
            f"/api/v1/dataset-collections/{collection_id}", headers=_auth(admin_token)
        )
        assert admin_view.status_code == 200, admin_view.text
    finally:
        with factory() as session:
            session.execute(delete(DatasetCollection).where(DatasetCollection.id == collection_id))
            session.execute(delete(Space).where(Space.id == space_id))
            session.commit()


async def test_uploading_a_file_for_a_collection_returns_an_id(
    client: TestClient, admin_token: str, api_env: dict[str, Any]
) -> None:

    from db.models import CollectionUpload

    content = b"project_id,amount\np1,100\np2,200\n"
    response = client.post(
        "/api/v1/dataset-collections/uploads",
        headers=_auth(admin_token),
        files={"file": ("demo.csv", content, "text/csv")},
    )
    assert response.status_code == 201, response.text
    upload_id = response.json()["upload_id"]

    factory = api_env["factory"]
    try:
        with factory() as session:
            record = session.get(CollectionUpload, upload_id)
            assert record is not None
            assert record.file == content
            assert record.file_name == "demo.csv"

            assert record.created_by == "tester"
    finally:
        with factory() as session:
            session.execute(delete(CollectionUpload).where(CollectionUpload.id == upload_id))
            session.commit()


def test_uploads_route_registered_before_collection_id_catchall() -> None:

    from apps.api.routers.dataset_collections import router

    paths = [route.path for route in router.routes]
    assert paths.index("/dataset-collections/uploads") < paths.index(
        "/dataset-collections/{collection_id}"
    )


async def test_staging_an_oversized_upload_is_refused(
    client: TestClient, admin_token: str, api_env: dict[str, Any]
) -> None:

    from apps.api.routers.uploads import MAX_BYTES
    from db.models import CollectionUpload

    oversized = b"x" * (MAX_BYTES + 1)
    factory = api_env["factory"]

    try:
        response = client.post(
            "/api/v1/dataset-collections/uploads",
            headers=_auth(admin_token),
            files={"file": ("big.csv", oversized, "text/csv")},
        )
        assert response.status_code == 400, response.text
        assert "上限" in response.json()["error"]["message"]

        with factory() as session:
            leaked = (
                session.execute(
                    select(CollectionUpload).where(CollectionUpload.file_name == "big.csv")
                )
                .scalars()
                .all()
            )
        assert leaked == [], "被拒的上传还是写进库了"
    finally:
        with factory() as session:
            session.execute(delete(CollectionUpload).where(CollectionUpload.file_name == "big.csv"))
            session.commit()


async def test_load_source_table_asset_reads_the_published_snapshot(
    api_env: dict[str, Any],
) -> None:

    import duckdb

    from contracts.dataset_collection import TableAssetSource
    from core.settings import get_settings
    from modules.data_platform import versioning
    from modules.data_platform.entry_sources import load_source
    from modules.data_platform.storage import VersionLayout

    conn = duckdb.connect()
    try:
        with api_env["factory"]() as session:
            published = versioning.current_version(session, api_env["source_id"])
            load_source(
                conn,
                session,
                source=TableAssetSource(table_asset_id=api_env["source_id"]),
                view="v",
            )
        parquet = str(
            VersionLayout(
                get_settings().data_root, api_env["source_id"], published.version_id
            ).table_path(FACT_TABLE)
        )
        expected = conn.execute(
            'SELECT "record_id", "amount" FROM read_parquet(?) ORDER BY "record_id"', [parquet]
        ).fetchall()
        actual = conn.execute('SELECT "record_id", "amount" FROM v ORDER BY "record_id"').fetchall()
        assert actual, "已发布版本不该是空的"
        assert actual == expected
        assert all(isinstance(r[1], Decimal) for r in actual), "金额过一次 float 就回不来了"
    finally:
        conn.close()


async def test_load_source_table_asset_without_a_published_version_is_a_clean_error(
    api_env: dict[str, Any],
) -> None:

    import duckdb

    from contracts.dataset import DatasetSpec
    from contracts.dataset_collection import TableAssetSource
    from db.models import TableAsset
    from modules.data_platform import repository
    from modules.data_platform.entry_sources import SourceError, load_source

    asset_id = f"src_never_published_{uuid.uuid4().hex[:8]}"
    conn = duckdb.connect()
    try:
        with api_env["factory"]() as session:
            repository.save_dataset(
                session,
                DatasetSpec(
                    id=asset_id,
                    name="没发布过任何版本",
                    primary_key=["id"],
                    columns=[{"column": "id", "type": "string", "nullable": False}],
                ),
            )
            session.commit()

        with api_env["factory"]() as session, pytest.raises(SourceError):
            load_source(conn, session, source=TableAssetSource(table_asset_id=asset_id), view="v")
    finally:
        conn.close()
        with api_env["factory"]() as session:
            session.execute(delete(TableAsset).where(TableAsset.id == asset_id))
            session.commit()


async def test_load_source_upload_parses_and_returns_rows(api_env: dict[str, Any]) -> None:

    import duckdb

    from contracts.dataset_collection import UploadSource
    from db.models import CollectionUpload
    from modules.data_platform.entry_sources import load_source

    factory = api_env["factory"]
    upload_id = ""
    conn = duckdb.connect()
    try:
        with factory() as session:
            record = CollectionUpload(
                file=b"project_id,amount\np1,100\np2,200\n",
                file_name="demo.csv",
                created_by="tester",
            )
            session.add(record)
            session.flush()
            upload_id = record.id
            session.commit()

        with factory() as session:
            session.info["actor_id"] = "tester"
            load_source(conn, session, source=UploadSource(upload_id=upload_id), view="v")

        rows = conn.execute('SELECT "project_id", "amount" FROM v ORDER BY "project_id"').fetchall()
        assert rows == [("p1", "100"), ("p2", "200")], "解析出来的列必须是字符串，不是数字"
    finally:
        conn.close()
        if upload_id:
            with factory() as session:
                session.execute(delete(CollectionUpload).where(CollectionUpload.id == upload_id))
                session.commit()


async def test_load_source_missing_upload_id_is_a_clean_error(api_env: dict[str, Any]) -> None:

    import duckdb

    from contracts.dataset_collection import UploadSource
    from modules.data_platform.entry_sources import SourceError, load_source

    conn = duckdb.connect()
    try:
        with api_env["factory"]() as session, pytest.raises(SourceError):
            load_source(conn, session, source=UploadSource(upload_id=str(uuid.uuid4())), view="v")
    finally:
        conn.close()


async def test_load_source_upload_refuses_someone_elses_upload(api_env: dict[str, Any]) -> None:

    import duckdb

    from contracts.dataset_collection import UploadSource
    from db.models import CollectionUpload
    from modules.data_platform.entry_sources import SourceError, load_source

    factory = api_env["factory"]
    upload_id = ""
    conn = duckdb.connect()
    try:
        with factory() as session:
            record = CollectionUpload(
                file=b"secret,val\nx,1\n", file_name="a_only.csv", created_by="user_a"
            )
            session.add(record)
            session.flush()
            upload_id = record.id
            session.commit()

        with factory() as session, pytest.raises(SourceError):
            session.info["actor_id"] = "user_b"
            load_source(
                conn,
                session,
                source=UploadSource(upload_id=upload_id),
                view="v",
                reachable_space_ids=set(),
            )
    finally:
        conn.close()
        if upload_id:
            with factory() as session:
                session.execute(delete(CollectionUpload).where(CollectionUpload.id == upload_id))
                session.commit()


async def test_load_source_upload_reachable_via_shared_space(api_env: dict[str, Any]) -> None:

    import duckdb

    from contracts.dataset_collection import UploadSource
    from db.models import CollectionUpload
    from db.space_models import Space
    from modules.data_platform.entry_sources import load_source

    factory = api_env["factory"]
    space_id = f"space_{uuid.uuid4().hex[:8]}"
    upload_id = ""
    conn = duckdb.connect()
    try:
        with factory() as session:
            session.add(
                Space(
                    id=space_id,
                    tenant_id="default",
                    name="团队空间",
                    kind="team",
                    owner_id="user_a",
                )
            )
            session.flush()
            record = CollectionUpload(
                file=b"x\n1\n", file_name="team.csv", created_by="user_a", space_id=space_id
            )
            session.add(record)
            session.flush()
            upload_id = record.id
            session.commit()

        with factory() as session:
            session.info["actor_id"] = "user_b"
            load_source(
                conn,
                session,
                source=UploadSource(upload_id=upload_id),
                view="v",
                reachable_space_ids={space_id},
            )
        assert conn.execute("SELECT count(*) FROM v").fetchone()[0] == 1
    finally:
        conn.close()
        if upload_id:
            with factory() as session:
                session.execute(delete(CollectionUpload).where(CollectionUpload.id == upload_id))
                session.execute(delete(Space).where(Space.id == space_id))
                session.commit()


async def test_load_source_table_asset_refuses_an_unreachable_space(
    api_env: dict[str, Any],
) -> None:

    import duckdb

    from contracts.dataset_collection import TableAssetSource
    from db.models import TableAsset
    from db.space_models import Space
    from modules.data_platform.entry_sources import SourceError, load_source

    factory = api_env["factory"]
    source_id = api_env["source_id"]
    space_id = f"space_{uuid.uuid4().hex[:8]}"
    conn = duckdb.connect()
    try:
        with factory() as session:
            session.add(
                Space(
                    id=space_id,
                    tenant_id="default",
                    name="别人的空间",
                    kind="team",
                    owner_id="someone_else",
                )
            )
            session.flush()
            session.get(TableAsset, source_id).space_id = space_id
            session.commit()

        with factory() as session:
            session.info["tenant_id"] = "default"
            session.info["actor_id"] = "tester"

            with pytest.raises(SourceError):
                load_source(
                    conn,
                    session,
                    source=TableAssetSource(table_asset_id=source_id),
                    view="v_denied",
                    reachable_space_ids=set(),
                )

            load_source(
                conn,
                session,
                source=TableAssetSource(table_asset_id=source_id),
                view="v_allowed",
                reachable_space_ids={space_id},
            )
            assert conn.execute("SELECT count(*) FROM v_allowed").fetchone()[0] >= 0
    finally:
        conn.close()

        with factory() as session:
            asset = session.get(TableAsset, source_id)
            if asset is not None:
                asset.space_id = None
            session.execute(delete(Space).where(Space.id == space_id))
            session.commit()


async def test_staging_an_upload_into_an_unreachable_space_is_refused(
    client: TestClient, admin_token: str, viewer_token: str, api_env: dict[str, Any]
) -> None:

    from db.models import CollectionUpload
    from db.space_models import Space

    factory = api_env["factory"]
    space_id = f"space_{uuid.uuid4().hex[:8]}"
    try:
        with factory() as session:
            session.add(
                Space(
                    id=space_id,
                    tenant_id="default",
                    name="别人的空间",
                    kind="team",
                    owner_id="someone_else",
                )
            )
            session.commit()

        response = client.post(
            "/api/v1/dataset-collections/uploads",
            headers=_auth(viewer_token),
            files={"file": ("x.csv", b"a,b\n1,2\n", "text/csv")},
            data={"space_id": space_id},
        )
        assert response.status_code in (403, 404), response.text
        with factory() as session:
            leaked = (
                session.execute(
                    select(CollectionUpload).where(CollectionUpload.space_id == space_id)
                )
                .scalars()
                .all()
            )
        assert leaked == [], "被拒了还是把文件写进去了"
    finally:
        with factory() as session:
            session.execute(delete(CollectionUpload).where(CollectionUpload.space_id == space_id))
            session.execute(delete(Space).where(Space.id == space_id))
            session.commit()


def _collection_draft(collection_id: str, tables: list[dict[str, Any]]) -> dict[str, Any]:
    return {
        "id": collection_id,
        "name": collection_id,
        "description": "",
        "space_id": None,
        "folder_id": None,
        "tags": [],
        "tables": tables,
    }


def _drain_collection_jobs(factory) -> None:

    from apps.scheduler.main import reachable_for_job
    from core.settings import get_settings
    from modules.data_platform import collection_builds, collection_jobs

    while True:
        with factory() as session:
            job = collection_jobs.claim_next(session) or collection_jobs.claim_next_build(session)
            if job is None:
                return
            job_id, kind = job.id, job.kind

            reachable = reachable_for_job(session, job)
            session.commit()
        if kind in collection_jobs.BUILD_KINDS:
            collection_builds.run_build(
                job_id, factory, data_root=get_settings().data_root, reachable_space_ids=reachable
            )
        else:
            collection_jobs.execute(
                job_id,
                factory,
                data_root=get_settings().data_root,
                reachable_space_ids=reachable,
            )


def test_preview_and_publish_share_one_execution_path() -> None:

    from modules.data_platform import collection_builds, collection_jobs

    for helper in (
        collection_jobs._run_preview,
        collection_builds._build_table,
    ):
        names = helper.__code__.co_names
        assert "run_entry" in names, f"{helper.__name__} 没走 run_entry，执行路径又分叉了"
        assert "apply_steps" not in names, (
            f"{helper.__name__} 自己调了 apply_steps，绕开了 run_entry"
        )


async def test_a_queued_collection_job_is_claimed_once(api_env: dict[str, Any]) -> None:

    from db.models import CollectionJob
    from modules.data_platform import collection_jobs

    factory = api_env["factory"]
    job_id = None
    try:
        with factory() as session:
            job = CollectionJob(
                collection_id="ds_nope",
                kind="preview",
                table_id="t1",
                actor_id="tester",
                tenant_id="default",
            )
            session.add(job)
            session.flush()
            job_id = job.id
            session.commit()

        with factory() as a, factory() as b:
            first = collection_jobs.claim_next(a)
            assert first is not None and first.id == job_id
            second = collection_jobs.claim_next(b)
            assert second is None or second.id != job_id
            a.commit()
    finally:
        if job_id:
            with factory() as session:
                session.execute(delete(CollectionJob).where(CollectionJob.id == job_id))
                session.commit()


async def test_executing_a_preview_job_stores_rows_and_columns(api_env: dict[str, Any]) -> None:
    from db.models import CollectionJob, DatasetCollection

    factory = api_env["factory"]
    source_id = api_env["source_id"]
    collection_id = f"ds_job_{uuid.uuid4().hex[:8]}"
    draft = _collection_draft(
        collection_id,
        [
            {
                "id": "t_fact",
                "name": "事实",
                "description": "",
                "source": {"kind": "table_asset", "table_asset_id": source_id},
                "prep_steps": [
                    {"kind": "rename_column", "id": "s1", "column": "amount", "to": "money"}
                ],
            }
        ],
    )
    try:
        with factory() as session:
            session.add(
                DatasetCollection(
                    id=collection_id, tenant_id="default", draft=draft, draft_revision=1
                )
            )
            session.commit()
        _drain_collection_jobs(factory)

        with factory() as session:
            from modules.data_platform import collection_jobs

            job_id = collection_jobs.enqueue(
                session,
                collection_id=collection_id,
                kind="preview",
                table_id="t_fact",
                actor_id="tester",
            ).id
            session.commit()
        _drain_collection_jobs(factory)

        with factory() as session:
            done = session.get(CollectionJob, job_id)
            assert done.status == "success", done.error
            assert "money" in [c["column"] for c in done.result["columns"]]
            assert done.result["rows"]
    finally:
        with factory() as session:
            session.execute(
                delete(CollectionJob).where(CollectionJob.collection_id == collection_id)
            )
            session.execute(delete(DatasetCollection).where(DatasetCollection.id == collection_id))
            session.commit()


async def test_a_failing_preview_job_is_recorded_not_crashed(api_env: dict[str, Any]) -> None:

    from db.models import CollectionJob, DatasetCollection

    factory = api_env["factory"]
    source_id = api_env["source_id"]
    collection_id = f"ds_jobf_{uuid.uuid4().hex[:8]}"
    draft = _collection_draft(
        collection_id,
        [
            {
                "id": "t_fact",
                "name": "事实",
                "description": "",
                "source": {"kind": "table_asset", "table_asset_id": source_id},
                "prep_steps": [
                    {"kind": "select_columns", "id": "s1", "columns": ["no_such_column"]}
                ],
            }
        ],
    )
    try:
        with factory() as session:
            session.add(
                DatasetCollection(
                    id=collection_id, tenant_id="default", draft=draft, draft_revision=1
                )
            )
            session.commit()
        _drain_collection_jobs(factory)

        with factory() as session:
            from modules.data_platform import collection_jobs

            job_id = collection_jobs.enqueue(
                session,
                collection_id=collection_id,
                kind="preview",
                table_id="t_fact",
                actor_id="tester",
            ).id
            session.commit()
        _drain_collection_jobs(factory)

        with factory() as session:
            done = session.get(CollectionJob, job_id)
            assert done.status == "failed"
            assert "第 1 步" in done.error and "no_such_column" in done.error
    finally:
        with factory() as session:
            session.execute(
                delete(CollectionJob).where(CollectionJob.collection_id == collection_id)
            )
            session.execute(delete(DatasetCollection).where(DatasetCollection.id == collection_id))
            session.commit()


async def test_publish_marks_a_grain_column_poisoned_by_try_cast(
    api_env: dict[str, Any],
) -> None:

    from db.models import CollectionJob, CollectionSnapshot, CollectionUpload, DatasetCollection

    factory = api_env["factory"]
    collection_id = f"ds_taint_{uuid.uuid4().hex[:8]}"
    upload_id = None
    try:
        with factory() as session:
            record = CollectionUpload(
                file=b"key,val\naaa,1\nbbb,2\nccc,3\n",
                file_name="taint.csv",
                created_by="tester",
                tenant_id="default",
            )
            session.add(record)
            session.flush()
            upload_id = record.id
            draft = _collection_draft(
                collection_id,
                [
                    {
                        "id": "t_bad",
                        "name": "沾污",
                        "description": "",
                        "source": {"kind": "upload", "upload_id": upload_id},
                        "prep_steps": [
                            {
                                "kind": "cast_column",
                                "id": "s1",
                                "column": "key",
                                "type": "integer",
                            }
                        ],
                        "columns": [{"column": "key", "type": "integer", "nullable": False}],
                        "grain": ["key"],
                        "storage_mode": "materialized",
                    }
                ],
            )
            session.add(
                DatasetCollection(
                    id=collection_id, tenant_id="default", draft=draft, draft_revision=1
                )
            )
            session.commit()
        _drain_collection_jobs(factory)

        with factory() as session:
            from modules.data_platform import collection_jobs

            job_id = collection_jobs.enqueue(
                session, collection_id=collection_id, kind="publish", actor_id="tester"
            ).id
            session.commit()
        _drain_collection_jobs(factory)

        with factory() as session:
            done = session.get(CollectionJob, job_id)
            assert done.status == "failed", "grain 列被 TRY_CAST 喂了 NULL，发布却成功了"
            snap = session.get(CollectionSnapshot, done.snapshot_id)
            reason = snap.failed_tables["t_bad"]
            assert "类型转换失败产生的 NULL" in reason and "key" in reason, reason
            assert session.get(DatasetCollection, collection_id).published_revision is None
    finally:
        with factory() as session:
            for model in (CollectionJob, CollectionSnapshot):
                session.execute(delete(model).where(model.collection_id == collection_id))
            session.execute(delete(DatasetCollection).where(DatasetCollection.id == collection_id))
            if upload_id:
                session.execute(delete(CollectionUpload).where(CollectionUpload.id == upload_id))
            session.commit()


async def test_publish_fails_as_a_whole_when_one_table_breaks(api_env: dict[str, Any]) -> None:

    from db.models import CollectionJob, CollectionSnapshot, DatasetCollection

    factory = api_env["factory"]
    source_id = api_env["source_id"]
    collection_id = f"ds_part_{uuid.uuid4().hex[:8]}"
    draft = _collection_draft(
        collection_id,
        [
            {
                "id": "t_good",
                "name": "好的",
                "description": "",
                "source": {"kind": "table_asset", "table_asset_id": source_id},
                "prep_steps": [],
            },
            {
                "id": "t_bad",
                "name": "坏的",
                "description": "",
                "source": {"kind": "table_asset", "table_asset_id": source_id},
                "prep_steps": [
                    {"kind": "select_columns", "id": "s1", "columns": ["no_such_column"]}
                ],
            },
        ],
    )
    try:
        with factory() as session:
            session.add(
                DatasetCollection(
                    id=collection_id, tenant_id="default", draft=draft, draft_revision=1
                )
            )
            session.commit()
        _drain_collection_jobs(factory)

        with factory() as session:
            from modules.data_platform import collection_jobs

            job_id = collection_jobs.enqueue(
                session, collection_id=collection_id, kind="publish", actor_id="tester"
            ).id
            session.commit()
        _drain_collection_jobs(factory)

        with factory() as session:
            done = session.get(CollectionJob, job_id)
            assert done.status == "failed"

            assert "坏的" in done.error and "no_such_column" in done.error, done.error
            snap = session.get(CollectionSnapshot, done.snapshot_id)
            assert snap.status == "failed"
            assert set(snap.failed_tables) == {"t_bad"}

            assert session.get(DatasetCollection, collection_id).published_revision is None
    finally:
        with factory() as session:
            for model in (CollectionJob, CollectionSnapshot):
                session.execute(delete(model).where(model.collection_id == collection_id))
            session.execute(delete(DatasetCollection).where(DatasetCollection.id == collection_id))
            session.commit()


def _purge_collection(factory, collection_id: str, asset_id: str) -> None:

    from db.models import (
        CollectionJob,
        CollectionOutput,
        CollectionRevision,
        CollectionSnapshot,
        DatasetCollection,
        TableAsset,
    )
    from modules.data_platform import version_references

    with factory() as session:
        session.info["include_recycled"] = True
        for job_id in session.scalars(
            select(CollectionOutput.job_id).where(CollectionOutput.collection_id == collection_id)
        ).all():
            version_references.release(session, kind="collection_output", owner_id=job_id)
        for model in (CollectionOutput, CollectionRevision, CollectionJob, CollectionSnapshot):
            session.execute(delete(model).where(model.collection_id == collection_id))
        session.execute(delete(DatasetCollection).where(DatasetCollection.id == collection_id))
        session.execute(delete(TableAsset).where(TableAsset.id == asset_id))
        session.commit()


def _materialized_entry(source_id: str) -> dict[str, Any]:

    return {
        "id": "t_mat",
        "name": "物化表",
        "description": "",
        "source": {"kind": "table_asset", "table_asset_id": source_id},
        "prep_steps": [],
        "columns": [
            {"column": "record_id", "type": "string", "nullable": False},
            {"column": "period", "type": "string"},
            {"column": "amount", "type": "decimal", "precision": 38, "scale": 6},
        ],
        "grain": ["record_id"],
        "storage_mode": "materialized",
        "readiness": "never_refreshed",
    }


async def test_publishing_creates_an_internal_table_asset(
    api_env: dict[str, Any],
) -> None:

    from core.settings import get_settings
    from db.models import CollectionJob, DatasetCollection, DataVersion, TableAsset
    from modules.data_platform import collection_jobs
    from modules.data_platform.materialize import internal_asset_id
    from modules.data_platform.storage import VersionLayout

    factory = api_env["factory"]
    source_id = api_env["source_id"]
    collection_id = f"ds_mat_{uuid.uuid4().hex[:8]}"
    draft = _collection_draft(collection_id, [_materialized_entry(source_id)])
    asset_id = internal_asset_id(collection_id, "t_mat")
    try:
        with factory() as session:
            session.add(
                DatasetCollection(
                    id=collection_id, tenant_id="default", draft=draft, draft_revision=1
                )
            )
            session.commit()
        _drain_collection_jobs(factory)

        with factory() as session:
            job_id = collection_jobs.enqueue(
                session,
                collection_id=collection_id,
                kind="publish",
                actor_id="tester",
            ).id
            session.commit()
        _drain_collection_jobs(factory)

        with factory() as session:
            done = session.get(CollectionJob, job_id)
            assert done.status == "success", done.error

            asset = session.get(TableAsset, asset_id)
            assert asset is not None, "没有产出内部 TableAsset"
            assert asset.origin == "dataset_internal"
            assert asset.owner_dataset_id == collection_id
            assert asset.space_id is None

            version = session.execute(
                select(DataVersion).where(
                    DataVersion.source_id == asset_id, DataVersion.is_current.is_(True)
                )
            ).scalar_one()
            assert version.status == "ready"
            all_versions = session.scalars(
                select(DataVersion).where(DataVersion.source_id == asset_id)
            ).all()
            assert [v.is_current for v in all_versions] == [True], "整版成功后版本没有切成当前"

            layout = VersionLayout(get_settings().data_root, asset_id, version.version_id)
            assert layout.table_path(asset.table_name).is_file(), "版本已发布但 parquet 不在盘上"
    finally:
        _purge_collection(factory, collection_id, asset_id)
        shutil.rmtree(Path(get_settings().data_root) / asset_id, ignore_errors=True)


async def test_refresh_reuses_the_same_internal_asset(
    api_env: dict[str, Any],
) -> None:

    from core.settings import get_settings
    from db.models import CollectionJob, DatasetCollection, DataVersion, TableAsset
    from modules.data_platform import collection_jobs
    from modules.data_platform.materialize import internal_asset_id

    factory = api_env["factory"]
    source_id = api_env["source_id"]
    collection_id = f"ds_matrf_{uuid.uuid4().hex[:8]}"
    draft = _collection_draft(collection_id, [_materialized_entry(source_id)])
    asset_id = internal_asset_id(collection_id, "t_mat")
    try:
        with factory() as session:
            session.add(
                DatasetCollection(
                    id=collection_id, tenant_id="default", draft=draft, draft_revision=1
                )
            )
            session.commit()
        _drain_collection_jobs(factory)

        for first in (True, False):
            with factory() as session:
                if first:
                    job = collection_jobs.enqueue(
                        session,
                        collection_id=collection_id,
                        kind="publish",
                        actor_id="tester",
                    )
                else:
                    job = collection_jobs.enqueue_refresh(
                        session,
                        collection_id=collection_id,
                        actor_id="tester",
                        trigger="manual",
                        tables=["t_mat"],
                    )
                job_id = job.id
                session.commit()
            _drain_collection_jobs(factory)
            with factory() as session:
                done = session.get(CollectionJob, job_id)
                assert done.status == "success", done.error

        with factory() as session:
            assets = (
                session.execute(
                    select(TableAsset).where(TableAsset.owner_dataset_id == collection_id)
                )
                .scalars()
                .all()
            )
            assert [a.id for a in assets] == [asset_id], "刷新新建了另一张内部表资产"

            versions = (
                session.execute(
                    select(DataVersion)
                    .where(DataVersion.source_id == asset_id)
                    .order_by(DataVersion.created_at)
                )
                .scalars()
                .all()
            )
            assert len(versions) == 2, "刷新没有给同一张资产加新版本"
            assert versions[0].is_current is False
            assert versions[1].is_current is True
    finally:
        _purge_collection(factory, collection_id, asset_id)
        shutil.rmtree(Path(get_settings().data_root) / asset_id, ignore_errors=True)


async def test_publish_leaves_no_version_directory_when_validation_fails(
    api_env: dict[str, Any],
) -> None:

    from core.settings import get_settings
    from db.models import (
        CollectionJob,
        CollectionUpload,
        DatasetCollection,
        DataVersion,
    )
    from modules.data_platform import collection_jobs
    from modules.data_platform.materialize import internal_asset_id

    factory = api_env["factory"]
    collection_id = f"ds_matbad_{uuid.uuid4().hex[:8]}"
    asset_id = internal_asset_id(collection_id, "t_mat")
    upload_id = None
    try:
        with factory() as session:
            upload = CollectionUpload(
                file=b"record_id,period\nx1,TARGET\nx2,OTHER\n",
                file_name="matbad.csv",
                created_by="tester",
                tenant_id="default",
            )
            session.add(upload)
            session.flush()
            upload_id = upload.id
            draft = _collection_draft(
                collection_id,
                [
                    {
                        "id": "t_mat",
                        "name": "物化表",
                        "description": "",
                        "source": {"kind": "upload", "upload_id": upload_id},
                        "prep_steps": [
                            {
                                "kind": "clean_column",
                                "id": "s1",
                                "column": "period",
                                "replacements": [["TARGET", ""]],
                                "empty_to_null": True,
                            }
                        ],
                        "columns": [
                            {"column": "record_id", "type": "string", "nullable": False},
                            {"column": "period", "type": "string", "nullable": False},
                        ],
                        "grain": ["record_id"],
                        "storage_mode": "materialized",
                        "readiness": "never_refreshed",
                    }
                ],
            )
            session.add(
                DatasetCollection(
                    id=collection_id, tenant_id="default", draft=draft, draft_revision=1
                )
            )
            session.commit()
        _drain_collection_jobs(factory)

        with factory() as session:
            job_id = collection_jobs.enqueue(
                session, collection_id=collection_id, kind="publish", actor_id="tester"
            ).id
            session.commit()
        _drain_collection_jobs(factory)

        with factory() as session:
            done = session.get(CollectionJob, job_id)
            assert done.status == "failed", "声明非空的列拿到了 NULL，作业不该报成功"
            assert "period" in (done.error or "")

            assert session.get(DatasetCollection, collection_id).published_revision is None

            versions = session.scalars(
                select(DataVersion).where(DataVersion.source_id == asset_id)
            ).all()
            assert versions and all(v.status == "failed" and not v.is_current for v in versions)

        asset_dir = Path(get_settings().data_root) / asset_id
        assert not asset_dir.is_dir() or list(asset_dir.iterdir()) == [], (
            "验证失败却留下了半个版本目录"
        )
    finally:
        _purge_collection(factory, collection_id, asset_id)
        with factory() as session:
            if upload_id:
                session.execute(delete(CollectionUpload).where(CollectionUpload.id == upload_id))
            session.commit()
        shutil.rmtree(Path(get_settings().data_root) / asset_id, ignore_errors=True)


async def test_refresh_is_enqueued_not_computed(
    client: TestClient, admin_token: str, api_env: dict[str, Any]
) -> None:

    from core.settings import get_settings
    from db.models import DatasetCollection
    from modules.data_platform import collection_jobs
    from modules.data_platform.materialize import internal_asset_id

    source_id = api_env["source_id"]
    factory = api_env["factory"]
    collection_id = f"ds_matq_{uuid.uuid4().hex[:8]}"
    draft = _collection_draft(collection_id, [_materialized_entry(source_id)])
    asset_id = internal_asset_id(collection_id, "t_mat")
    with factory() as session:
        session.add(
            DatasetCollection(id=collection_id, tenant_id="default", draft=draft, draft_revision=1)
        )
        session.commit()
    _drain_collection_jobs(factory)

    try:
        with factory() as session:
            collection_jobs.enqueue(
                session, collection_id=collection_id, kind="publish", actor_id="tester"
            )
            session.commit()
        _drain_collection_jobs(factory)
        directory = Path(get_settings().data_root) / asset_id
        before = sorted(p.name for p in directory.iterdir())
        assert before, "发布没有写出版本目录"

        accepted = client.post(
            f"/api/v1/dataset-collections/{collection_id}/refresh",
            json={"tables": ["t_mat"]},
            headers=_auth(admin_token),
        )
        assert accepted.status_code == 202, accepted.text
        job_id = accepted.json()["job_id"]

        pending = client.get(
            f"/api/v1/dataset-collections/jobs/{job_id}", headers=_auth(admin_token)
        )
        assert pending.json()["status"] == "queued"
        assert sorted(p.name for p in directory.iterdir()) == before, "api 进程写了数据"

        _drain_collection_jobs(factory)

        done = client.get(
            f"/api/v1/dataset-collections/jobs/{job_id}", headers=_auth(admin_token)
        ).json()
        assert done["status"] == "success", done
        assert len(list(directory.iterdir())) == len(before) + 1, "刷新没有产出新版本目录"
    finally:
        _purge_collection(factory, collection_id, asset_id)
        shutil.rmtree(Path(get_settings().data_root) / asset_id, ignore_errors=True)


async def test_sharing_an_internal_asset_does_not_move_data(
    client: TestClient, admin_token: str, api_env: dict[str, Any]
) -> None:

    from core.settings import get_settings
    from db.models import DatasetCollection, DataVersion, TableAsset
    from modules.data_platform import collection_jobs
    from modules.data_platform.materialize import internal_asset_id
    from modules.data_platform.storage import VersionLayout

    source_id = api_env["source_id"]
    factory = api_env["factory"]
    collection_id = f"ds_share_{uuid.uuid4().hex[:8]}"
    draft = _collection_draft(collection_id, [_materialized_entry(source_id)])
    asset_id = internal_asset_id(collection_id, "t_mat")
    with factory() as session:
        session.add(
            DatasetCollection(id=collection_id, tenant_id="default", draft=draft, draft_revision=1)
        )
        session.commit()
    _drain_collection_jobs(factory)

    try:
        with factory() as session:
            collection_jobs.enqueue(
                session,
                collection_id=collection_id,
                kind="publish",
                actor_id="tester",
            )
            session.commit()
        _drain_collection_jobs(factory)

        with factory() as session:
            before_version = session.execute(
                select(DataVersion).where(
                    DataVersion.source_id == asset_id, DataVersion.is_current.is_(True)
                )
            ).scalar_one()
            before_version_id = before_version.version_id
            before_row_counts = dict(before_version.row_counts)
            before_path = VersionLayout(
                get_settings().data_root, asset_id, before_version_id
            ).table_path(session.get(TableAsset, asset_id).table_name)
            assert before_path.is_file()

        response = client.post(f"/api/v1/datasets/{asset_id}/share", headers=_auth(admin_token))
        assert response.status_code == 200, response.text

        with factory() as session:
            asset = session.get(TableAsset, asset_id)
            assert asset.origin == "shared"
            assert asset.owner_dataset_id is None

            after_version = session.execute(
                select(DataVersion).where(
                    DataVersion.source_id == asset_id, DataVersion.is_current.is_(True)
                )
            ).scalar_one()
            assert after_version.version_id == before_version_id, "共享不该新开一个版本"
            assert dict(after_version.row_counts) == before_row_counts, "共享不该改动行数"
            after_path = VersionLayout(
                get_settings().data_root, asset_id, after_version.version_id
            ).table_path(asset.table_name)
            assert after_path == before_path, "共享不该挪版本目录"
            assert after_path.is_file(), "原来的 Parquet 必须还在原地"
    finally:
        _purge_collection(factory, collection_id, asset_id)
        shutil.rmtree(Path(get_settings().data_root) / asset_id, ignore_errors=True)


async def test_an_internal_asset_cannot_be_referenced_by_another_collection(
    api_env: dict[str, Any],
) -> None:

    import duckdb

    from contracts.dataset import DatasetSpec
    from contracts.dataset_collection import TableAssetSource
    from db.models import TableAsset
    from modules.data_platform import repository
    from modules.data_platform.entry_sources import SourceError, load_source

    factory = api_env["factory"]
    owner_collection_id = f"ds_owner_{uuid.uuid4().hex[:8]}"
    other_collection_id = f"ds_other_{uuid.uuid4().hex[:8]}"
    asset_id = f"ta_int_test_{uuid.uuid4().hex[:8]}"
    conn = duckdb.connect()
    try:
        with factory() as session:
            repository.save_dataset(
                session,
                DatasetSpec(
                    id=asset_id,
                    name="内部产物",
                    table=asset_id,
                    primary_key=["id"],
                    columns=[{"column": "id", "type": "string", "nullable": False}],
                ),
            )
            asset = session.get(TableAsset, asset_id)
            asset.origin = "dataset_internal"
            asset.owner_dataset_id = owner_collection_id
            session.commit()

        with factory() as session:
            with pytest.raises(SourceError) as denied:
                load_source(
                    conn,
                    session,
                    source=TableAssetSource(table_asset_id=asset_id),
                    view="v_other",
                    collection_id=other_collection_id,
                )
            assert "不存在或不可访问" in str(denied.value)

            with pytest.raises(SourceError) as allowed:
                load_source(
                    conn,
                    session,
                    source=TableAssetSource(table_asset_id=asset_id),
                    view="v_owner",
                    collection_id=owner_collection_id,
                )
            assert "已发布" in str(allowed.value)
            assert "不存在或不可访问" not in str(allowed.value)
    finally:
        conn.close()
        with factory() as session:
            session.execute(delete(TableAsset).where(TableAsset.id == asset_id))
            session.commit()


async def test_deleting_a_collection_cascades_to_its_internal_assets(
    client: TestClient, admin_token: str, api_env: dict[str, Any]
) -> None:

    from core.settings import get_settings
    from db.models import CollectionSnapshot, DatasetCollection, DataVersion, TableAsset
    from modules.data_platform import collection_jobs
    from modules.data_platform.materialize import internal_asset_id

    source_id = api_env["source_id"]
    factory = api_env["factory"]
    collection_id = f"ds_del_{uuid.uuid4().hex[:8]}"
    draft = _collection_draft(collection_id, [_materialized_entry(source_id)])
    asset_id = internal_asset_id(collection_id, "t_mat")
    with factory() as session:
        session.add(
            DatasetCollection(id=collection_id, tenant_id="default", draft=draft, draft_revision=1)
        )
        session.commit()
    _drain_collection_jobs(factory)

    try:
        with factory() as session:
            collection_jobs.enqueue(
                session,
                collection_id=collection_id,
                kind="publish",
                actor_id="tester",
            )
            session.commit()
        _drain_collection_jobs(factory)

        with factory() as session:
            assert session.get(TableAsset, asset_id) is not None, "发布没有产出内部表资产"

        from db.recycle_models import RecycleEntry
        from modules.governance import recycle
        from modules.governance.tokens import Principal

        admin = Principal(actor_type="user", actor_id="tester", role="admin", tenant_id="default")
        with factory.begin() as session:
            recycle.retire(session, admin, "collection", collection_id)
            entry = session.scalar(
                select(RecycleEntry).where(RecycleEntry.resource_id == collection_id)
            )
            recycle._purge(session, entry)

        with factory() as session:
            assert session.get(DatasetCollection, collection_id) is None, "集合没有被删掉"
            assert session.get(TableAsset, asset_id) is None, "内部表资产成了孤儿"
            versions = (
                session.execute(select(DataVersion).where(DataVersion.source_id == asset_id))
                .scalars()
                .all()
            )
            assert versions == [], "版本行没有跟着一起清掉"

            snapshots = session.scalars(
                select(CollectionSnapshot).where(CollectionSnapshot.collection_id == collection_id)
            ).all()
            assert snapshots == [], "数据集版本记录成了孤儿"
    finally:
        _purge_collection(factory, collection_id, asset_id)
        shutil.rmtree(Path(get_settings().data_root) / asset_id, ignore_errors=True)


async def test_deleting_a_collection_is_refused_when_an_internal_asset_is_pinned(
    client: TestClient, admin_token: str, api_env: dict[str, Any]
) -> None:

    from core.settings import get_settings
    from db.models import DatasetCollection, DataVersion, TableAsset
    from modules.data_platform import collection_jobs, version_references
    from modules.data_platform.materialize import internal_asset_id

    source_id = api_env["source_id"]
    factory = api_env["factory"]
    collection_id = f"ds_delpin_{uuid.uuid4().hex[:8]}"
    draft = _collection_draft(collection_id, [_materialized_entry(source_id)])
    asset_id = internal_asset_id(collection_id, "t_mat")
    with factory() as session:
        session.add(
            DatasetCollection(id=collection_id, tenant_id="default", draft=draft, draft_revision=1)
        )
        session.commit()
    _drain_collection_jobs(factory)

    try:
        with factory() as session:
            collection_jobs.enqueue(
                session,
                collection_id=collection_id,
                kind="publish",
                actor_id="tester",
            )
            session.commit()
        _drain_collection_jobs(factory)

        with factory() as session:
            version_id = session.execute(
                select(DataVersion.version_id).where(
                    DataVersion.source_id == asset_id, DataVersion.is_current.is_(True)
                )
            ).scalar_one()

            version_references.acquire(
                session, [(asset_id, version_id)], kind="publication", owner_id="tester-pin"
            )
            session.commit()

        from contracts.errors import ConflictError
        from modules.governance import recycle
        from modules.governance.tokens import Principal

        admin = Principal(actor_type="user", actor_id="tester", role="admin", tenant_id="default")
        with factory() as session:
            with pytest.raises(ConflictError, match="引用"):
                recycle.retire(session, admin, "collection", collection_id)
            session.rollback()

        with factory() as session:
            assert session.get(DatasetCollection, collection_id) is not None, "拒绝却把集合删了"
            assert session.get(TableAsset, asset_id) is not None, "拒绝却把内部资产删了"
            remaining = (
                session.execute(select(DataVersion).where(DataVersion.source_id == asset_id))
                .scalars()
                .all()
            )
            assert remaining, "拒绝却把版本行删了"
    finally:
        with factory() as session:
            version_references.release(session, kind="publication", owner_id="tester-pin")
            session.commit()
        _purge_collection(factory, collection_id, asset_id)
        shutil.rmtree(Path(get_settings().data_root) / asset_id, ignore_errors=True)


async def test_publish_endpoint_fails_as_a_whole_when_one_table_breaks(
    client: TestClient, admin_token: str, api_env: dict[str, Any]
) -> None:

    from db.models import CollectionJob, CollectionSnapshot, DatasetCollection

    source_id = api_env["source_id"]
    factory = api_env["factory"]
    collection_id = f"ds_part_{uuid.uuid4().hex[:8]}"
    draft = _collection_draft(
        collection_id,
        [
            {
                "id": "t_good",
                "name": "好的",
                "description": "",
                "source": {"kind": "table_asset", "table_asset_id": source_id},
                "prep_steps": [],
            },
            {
                "id": "t_bad",
                "name": "坏的",
                "description": "",
                "source": {"kind": "table_asset", "table_asset_id": source_id},
                "prep_steps": [
                    {"kind": "select_columns", "id": "s1", "columns": ["no_such_column"]}
                ],
            },
        ],
    )
    with factory() as session:
        session.add(
            DatasetCollection(id=collection_id, tenant_id="default", draft=draft, draft_revision=1)
        )
        session.commit()
    _drain_collection_jobs(factory)

    try:
        from modules.data_platform import collection_jobs

        with factory() as session:
            job_id = collection_jobs.enqueue(
                session, collection_id=collection_id, kind="publish", actor_id="tester"
            ).id
            session.commit()

        _drain_collection_jobs(factory)

        done = client.get(
            f"/api/v1/dataset-collections/jobs/{job_id}", headers=_auth(admin_token)
        ).json()
        assert done["status"] == "failed", done
        assert "坏的" in done["error"] and "no_such_column" in done["error"], done
        assert done["result"] is None

        detail = client.get(
            f"/api/v1/dataset-collections/{collection_id}", headers=_auth(admin_token)
        ).json()
        assert detail["published_revision"] is None
    finally:
        with factory() as session:
            for model in (CollectionJob, CollectionSnapshot):
                session.execute(delete(model).where(model.collection_id == collection_id))
            session.execute(delete(DatasetCollection).where(DatasetCollection.id == collection_id))
            session.commit()


async def test_preview_does_not_touch_the_source_asset(
    client: TestClient, admin_token: str, api_env: dict[str, Any]
) -> None:

    from db.models import CollectionJob, DatasetCollection, TableAsset

    source_id = api_env["source_id"]
    factory = api_env["factory"]
    collection_id = f"ds_ro_{uuid.uuid4().hex[:8]}"
    draft = _collection_draft(
        collection_id,
        [
            {
                "id": "t_fact",
                "name": "事实",
                "description": "",
                "source": {"kind": "table_asset", "table_asset_id": source_id},
                "prep_steps": [
                    {"kind": "rename_column", "id": "s1", "column": "amount", "to": "money"}
                ],
            }
        ],
    )
    with factory() as session:
        before = [c["column"] for c in session.get(TableAsset, source_id).columns]
        session.add(
            DatasetCollection(id=collection_id, tenant_id="default", draft=draft, draft_revision=1)
        )
        session.commit()
    _drain_collection_jobs(factory)

    try:
        client.post(
            f"/api/v1/dataset-collections/{collection_id}/tables/t_fact/preview",
            headers=_auth(admin_token),
        )
        _drain_collection_jobs(factory)
        with factory() as session:
            after = [c["column"] for c in session.get(TableAsset, source_id).columns]
        assert after == before, "预览改动了源表资产的列——规格 §7.2 明令禁止"
    finally:
        with factory() as session:
            session.execute(
                delete(CollectionJob).where(CollectionJob.collection_id == collection_id)
            )
            session.execute(delete(DatasetCollection).where(DatasetCollection.id == collection_id))
            session.commit()


async def test_a_job_of_another_space_is_not_readable(
    client: TestClient, admin_token: str, viewer_token: str, api_env: dict[str, Any]
) -> None:

    from db.models import CollectionJob, DatasetCollection
    from db.space_models import Space
    from modules.data_platform import collection_jobs

    factory = api_env["factory"]
    space_id = f"space_{uuid.uuid4().hex[:8]}"
    collection_id = f"ds_hid_{uuid.uuid4().hex[:8]}"
    draft = _collection_draft(collection_id, [])
    draft["space_id"] = space_id
    with factory() as session:
        session.add(
            Space(
                id=space_id,
                tenant_id="default",
                name="别人的空间",
                kind="team",
                owner_id="someone_else",
            )
        )
        session.flush()
        session.add(
            DatasetCollection(
                id=collection_id,
                tenant_id="default",
                space_id=space_id,
                draft=draft,
                draft_revision=1,
            )
        )
        job = collection_jobs.enqueue(
            session, collection_id=collection_id, kind="publish", actor_id="someone_else"
        )
        job_id = job.id
        session.commit()
    try:
        response = client.get(
            f"/api/v1/dataset-collections/jobs/{job_id}", headers=_auth(viewer_token)
        )
        assert response.status_code == 404, response.text
    finally:
        with factory() as session:
            session.execute(delete(CollectionJob).where(CollectionJob.id == job_id))
            session.execute(delete(DatasetCollection).where(DatasetCollection.id == collection_id))
            session.execute(delete(Space).where(Space.id == space_id))
            session.commit()


def test_jobs_route_registered_before_collection_id_catchall() -> None:

    from apps.api.routers.dataset_collections import router

    paths = [route.path for route in router.routes]
    assert paths.index("/dataset-collections/jobs/{job_id}") < paths.index(
        "/dataset-collections/{collection_id}"
    )


async def test_publishing_an_entry_with_a_grain_stays_readable(api_env: dict[str, Any]) -> None:

    from db.models import CollectionJob, DatasetCollection
    from modules.data_platform import collection_jobs, collections

    factory = api_env["factory"]
    source_id = api_env["source_id"]
    collection_id = f"ds_grain_{uuid.uuid4().hex[:8]}"
    draft = _collection_draft(
        collection_id,
        [
            {
                "id": "t_fact",
                "name": "事实",
                "description": "",
                "source": {"kind": "table_asset", "table_asset_id": source_id},
                "prep_steps": [],
                "columns": [{"column": "record_id", "type": "string", "nullable": False}],
                "grain": ["record_id"],
            }
        ],
    )
    try:
        with factory() as session:
            session.add(
                DatasetCollection(
                    id=collection_id, tenant_id="default", draft=draft, draft_revision=1
                )
            )
            session.commit()
        _drain_collection_jobs(factory)

        with factory() as session:
            job_id = collection_jobs.enqueue(
                session, collection_id=collection_id, kind="publish", actor_id="tester"
            ).id
            session.commit()
        _drain_collection_jobs(factory)

        with factory() as session:
            done = session.get(CollectionJob, job_id)
            assert done.status == "success", done.error

            record = collections.get_collection(session, collection_id)
            entry = record.draft.tables[0]
            assert entry.grain == ["record_id"]
            declared = {c.column: c for c in entry.columns}
            assert declared["record_id"].nullable is False, (
                "粒度列的 nullable 被 DuckDB 的默认值覆盖了，写回去的 payload 自相矛盾"
            )
    finally:
        with factory() as session:
            session.execute(
                delete(CollectionJob).where(CollectionJob.collection_id == collection_id)
            )
            session.execute(delete(DatasetCollection).where(DatasetCollection.id == collection_id))
            session.commit()


async def test_a_job_result_is_only_returned_to_whoever_started_it(
    client: TestClient, admin_token: str, api_env: dict[str, Any]
) -> None:

    from db.models import CollectionJob, DatasetCollection

    factory = api_env["factory"]
    collection_id = f"ds_owner_{uuid.uuid4().hex[:8]}"
    draft = _collection_draft(collection_id, [])
    try:
        with factory() as session:
            session.add(
                DatasetCollection(
                    id=collection_id, tenant_id="default", draft=draft, draft_revision=1
                )
            )

            session.add(
                CollectionJob(
                    collection_id=collection_id,
                    tenant_id="default",
                    kind="preview",
                    table_id="t1",
                    status="success",
                    actor_id="someone_else",
                    result={"columns": [], "rows": [{"secret": "别人的数据"}]},
                )
            )
            session.commit()
            job_id = (
                session.execute(
                    select(CollectionJob).where(CollectionJob.collection_id == collection_id)
                )
                .scalars()
                .one()
                .id
            )

        response = client.get(
            f"/api/v1/dataset-collections/jobs/{job_id}", headers=_auth(admin_token)
        )

        assert response.status_code == 200, response.text
        body = response.json()
        assert body["status"] == "success"

        assert body["result"] is None, "别人发起的作业结果被读出来了"
    finally:
        with factory() as session:
            session.execute(
                delete(CollectionJob).where(CollectionJob.collection_id == collection_id)
            )
            session.execute(delete(DatasetCollection).where(DatasetCollection.id == collection_id))
            session.commit()


async def test_reachable_for_job_uses_the_identity_pinned_on_the_job(
    api_env: dict[str, Any],
) -> None:

    from apps.scheduler.main import reachable_for_job
    from db.models import CollectionJob
    from db.space_models import Space, SpaceMember

    factory = api_env["factory"]
    space_id = f"space_{uuid.uuid4().hex[:8]}"
    try:
        with factory() as session:
            session.add(
                Space(
                    id=space_id,
                    tenant_id="default",
                    name="团队",
                    kind="team",
                    owner_id="owner_a",
                )
            )
            session.add(SpaceMember(space_id=space_id, user_id="member_b"))
            session.commit()

        with factory() as session:
            owner_job = CollectionJob(
                collection_id="x", tenant_id="default", kind="preview", actor_id="owner_a"
            )
            assert space_id in reachable_for_job(session, owner_job)

            member_job = CollectionJob(
                collection_id="x", tenant_id="default", kind="preview", actor_id="member_b"
            )
            assert space_id in reachable_for_job(session, member_job)

            outsider_job = CollectionJob(
                collection_id="x", tenant_id="default", kind="preview", actor_id="nobody"
            )
            assert space_id not in reachable_for_job(session, outsider_job)

            other_tenant_job = CollectionJob(
                collection_id="x", tenant_id="acme", kind="preview", actor_id="owner_a"
            )
            assert space_id not in reachable_for_job(session, other_tenant_job)
    finally:
        with factory() as session:
            session.execute(delete(SpaceMember).where(SpaceMember.space_id == space_id))
            session.execute(delete(Space).where(Space.id == space_id))
            session.commit()


async def test_a_failed_build_leaves_a_reapable_row_not_an_invisible_directory(
    api_env: dict[str, Any],
) -> None:

    import tempfile

    import duckdb

    from contracts.dataset import DatasetColumn, RetentionPolicy
    from contracts.dataset_collection import DatasetTableEntry
    from db.models import DataVersion, TableAsset
    from modules.data_platform import materialize, versioning

    factory = api_env["factory"]
    asset_id = materialize.internal_asset_id("ds_crash_probe", "t_bad")
    conn = duckdb.connect()
    try:
        conn.execute("CREATE VIEW v AS SELECT 'not-a-number' AS amount")
        entry = DatasetTableEntry(
            id="t_bad",
            name="坏的",
            source={"kind": "table_asset", "table_asset_id": "whatever"},
            storage_mode="materialized",
            columns=[
                {
                    "column": "amount",
                    "type": "decimal",
                    "precision": 8,
                    "scale": 2,
                    "nullable": False,
                }
            ],
            grain=["amount"],
        )
        columns = [DatasetColumn.model_validate(c.model_dump()) for c in entry.columns]
        root = Path(tempfile.mkdtemp())
        with factory() as session:
            layout = materialize.new_layout(session, root, "ds_crash_probe", "t_bad")

            with contextlib.suppress(Exception):
                materialize.write_table_version(
                    session,
                    entry=entry,
                    columns=columns,
                    collection_id="ds_crash_probe",
                    space_id=None,
                    conn=conn,
                    view="v",
                    layout=layout,
                )

        with factory() as session:
            rows = (
                session.execute(select(DataVersion).where(DataVersion.source_id == asset_id))
                .scalars()
                .all()
            )
            assert rows, "失败之后库里一行版本都没有——那个目录对 GC 就是隐形的"
            assert any(r.status == "failed" for r in rows), (
                f"版本行留下了但不是 failed，plan_purge 不会当孤儿回收：{[r.status for r in rows]}"
            )

            plan = versioning.plan_purge(
                session,
                source_id=asset_id,
                policy=RetentionPolicy(keep_all_days=7, keep_daily_days=90, keep_monthly_months=24),
                root=root,
                now=datetime.now(timezone.utc) + timedelta(hours=1),
            )
            failed_ids = {r.version_id for r in rows if r.status == "failed"}
            assert {c.version_id for c in plan if c.reason == "orphan"} == failed_ids
    finally:
        conn.close()
        with factory() as session:
            session.execute(delete(DataVersion).where(DataVersion.source_id == asset_id))
            session.execute(delete(TableAsset).where(TableAsset.id == asset_id))
            session.commit()


async def test_sharing_someone_elses_internal_asset_is_refused(
    client: TestClient, admin_token: str, viewer_token: str, api_env: dict[str, Any]
) -> None:

    from db.models import TableAsset
    from db.space_models import Space

    factory = api_env["factory"]
    space_id = f"space_{uuid.uuid4().hex[:8]}"
    asset_id = f"ta_int_{uuid.uuid4().hex[:12]}"
    try:
        with factory() as session:
            session.add(
                Space(
                    id=space_id,
                    tenant_id="default",
                    name="别人的空间",
                    kind="team",
                    owner_id="someone_else",
                )
            )
            session.flush()
            session.add(
                TableAsset(
                    id=asset_id,
                    name="别人集合的中间结果",
                    table_name=asset_id,
                    primary_key=[],
                    columns=[],
                    space_id=space_id,
                    origin="dataset_internal",
                    owner_dataset_id="ds_someone_else",
                )
            )
            session.commit()

        response = client.post(f"/api/v1/datasets/{asset_id}/share", headers=_auth(viewer_token))
        assert response.status_code == 404, response.text

        with factory() as session:
            still = session.get(TableAsset, asset_id)
            assert still.origin == "dataset_internal", "被拒了却还是把它转成共享了"
            assert still.owner_dataset_id == "ds_someone_else"
    finally:
        with factory() as session:
            session.execute(delete(TableAsset).where(TableAsset.id == asset_id))
            session.execute(delete(Space).where(Space.id == space_id))
            session.commit()


async def test_collection_revisions_outputs_and_model_binding(api_env: dict[str, Any]) -> None:

    from contracts.dataset_collection import DatasetCollectionDraft
    from contracts.semantic_model import SemanticModelDraft
    from core.settings import get_settings
    from db.models import (
        CollectionJob,
        CollectionOutput,
        CollectionRevision,
        CollectionSnapshot,
        CubeSnapshotPublication,
        DatasetCollection,
        TableAsset,
    )
    from modules.data_platform import collection_jobs, collections, repository, version_references
    from modules.data_platform.collection_revisions import resolve_entry
    from modules.data_platform.materialize import internal_asset_id
    from modules.semantic_models.service import bind_model

    factory = api_env["factory"]
    cid = f"ds_lifecycle_{uuid.uuid4().hex[:8]}"
    asset_id = internal_asset_id(cid, "t_mat")
    first_version: str | None = None
    draft = DatasetCollectionDraft.model_validate(
        _collection_draft(cid, [_materialized_entry(api_env["source_id"])])
    )

    def run(kind: str) -> str:
        with factory() as session:
            if kind == "refresh":
                job = collection_jobs.enqueue_refresh(
                    session, collection_id=cid, actor_id="tester", trigger="manual", tables=None
                )
            else:
                job = collection_jobs.enqueue(
                    session, collection_id=cid, kind=kind, actor_id="tester"
                )
            job_id = job.id
            session.commit()
        _drain_collection_jobs(factory)
        with factory() as session:
            job = session.get(CollectionJob, job_id)
            assert job.status == "success", job.error
        return job_id

    try:
        with factory() as session:
            collections.save_draft(session, draft, expected_revision=0)
            session.commit()
        first_job = run("publish")
        with factory() as session:
            output = session.get(CollectionOutput, (first_job, "t_mat"))
            first_version = output.version_id
            assert output.inputs[api_env["source_id"]]
            assert session.get(CollectionRevision, (cid, 1))
            first_definition = session.get(CollectionRevision, (cid, 1)).definition
            repository.share_dataset(session, asset_id)
            session.get(TableAsset, asset_id).folder_id = "factory_folder"
            session.get(TableAsset, asset_id).name = "目录中重命名"
            session.commit()

        refresh_job = run("refresh")
        with factory() as session:
            refreshed_version = session.get(CollectionOutput, (refresh_job, "t_mat")).version_id
            assert session.get(TableAsset, asset_id).origin == "shared"
            assert session.get(TableAsset, asset_id).folder_id == "factory_folder"
            assert session.get(TableAsset, asset_id).name == "目录中重命名"
            assert (
                resolve_entry(session, cid, 1, "t_mat", reachable=set(), version=first_version)[2]
                == first_version
            )
            from modules.data_platform.cube_snapshot import publish_query_snapshot
            from modules.data_platform.storage import VersionLayout

            directory = VersionLayout(get_settings().data_root, asset_id, first_version).directory
            tables = publish_query_snapshot(
                api_env["engine"], asset_id, first_version, directory, reader_role=None
            )
            session.add(
                CubeSnapshotPublication(source_id=asset_id, version_id=first_version, tables=tables)
            )
            session.flush()
            model = SemanticModelDraft(
                id="collection_model",
                name="prepared",
                bindings={
                    "Prepared": {
                        "collection_id": cid,
                        "definition_revision": 1,
                        "table_id": "t_mat",
                        "version": first_version,
                    }
                },
                native={
                    "cubes": [
                        {
                            "name": "Prepared",
                            "dimensions": [
                                {
                                    "name": "record_id",
                                    "sql": '"record_id"',
                                    "type": "string",
                                    "primary_key": True,
                                }
                            ],
                            "measures": [{"name": "total", "type": "sum", "sql": '"amount"'}],
                        }
                    ],
                    "views": [
                        {
                            "name": "analysis",
                            "cubes": [{"join_path": "Prepared", "includes": ["total"]}],
                        }
                    ],
                },
            )
            artifact = bind_model(session, model, get_settings())
            assert artifact.definition["snapshots"]["Prepared"] == {
                "dataset_id": asset_id,
                "version": first_version,
                "snapshot_id": tables[asset_id]["snapshot_id"],
            }
            assert artifact.definition["bindings"]["Prepared"]["collection_id"] == cid
            current = collections.get_collection(session, cid).draft
            current.name = "只改显示名"
            saved = collections.save_draft(session, current, expected_revision=1)
            assert saved.draft["tables"][0]["readiness"] == "ready"
            session.commit()
        run("publish")
        with factory() as session:
            _, resolved_asset, second_version = resolve_entry(
                session, cid, 2, "t_mat", reachable=set()
            )
            assert resolved_asset == asset_id
            assert second_version == refreshed_version
            assert session.get(CollectionRevision, (cid, 1)).definition == first_definition
            current = collections.get_collection(session, cid).draft
            payload = current.model_dump(mode="json")
            payload["tables"][0]["prep_steps"].append(
                {"kind": "rename_column", "id": "newstep", "column": "amount", "to": "new_amount"}
            )
            collections.save_draft(
                session, DatasetCollectionDraft.model_validate(payload), expected_revision=2
            )
            session.commit()
        run("publish")
        with factory() as session:
            assert resolve_entry(session, cid, 3, "t_mat", reachable=set())[2] not in (
                first_version,
                second_version,
            )
            assert (
                resolve_entry(session, cid, 1, "t_mat", reachable=set(), version=first_version)[2]
                == first_version
            )
    finally:
        if first_version is not None:
            from modules.data_platform.cube_snapshot import drop_snapshot

            drop_snapshot(api_env["engine"], asset_id, first_version)
        with factory() as session:
            for output in session.scalars(
                select(CollectionOutput).where(CollectionOutput.collection_id == cid)
            ):
                version_references.release(
                    session, kind="collection_output", owner_id=output.job_id
                )
            session.execute(delete(CollectionOutput).where(CollectionOutput.collection_id == cid))
            session.execute(
                delete(CollectionRevision).where(CollectionRevision.collection_id == cid)
            )
            session.execute(delete(CollectionJob).where(CollectionJob.collection_id == cid))
            session.execute(
                delete(CollectionSnapshot).where(CollectionSnapshot.collection_id == cid)
            )
            session.execute(delete(DatasetCollection).where(DatasetCollection.id == cid))
            session.execute(
                delete(CubeSnapshotPublication).where(CubeSnapshotPublication.source_id == asset_id)
            )
            session.execute(delete(TableAsset).where(TableAsset.id == asset_id))
            session.commit()
        shutil.rmtree(Path(get_settings().data_root) / asset_id, ignore_errors=True)


async def test_collection_queued_revision_cannot_execute_newer_draft(
    api_env: dict[str, Any],
) -> None:
    from contracts.dataset_collection import DatasetCollectionDraft
    from contracts.errors import ConflictError
    from db.models import CollectionJob, DatasetCollection
    from db.version_references import VersionReference
    from modules.data_platform import collection_jobs, collections

    cid = f"ds_frozen_{uuid.uuid4().hex[:8]}"
    factory = api_env["factory"]
    draft = DatasetCollectionDraft.model_validate(
        _collection_draft(cid, [_materialized_entry(api_env["source_id"])])
    )
    try:
        with factory() as session:
            collections.save_draft(session, draft, expected_revision=0)
            session.commit()
        with factory() as session:
            job = collection_jobs.enqueue(
                session,
                collection_id=cid,
                kind="preview",
                table_id="t_mat",
                actor_id="tester",
                expected_revision=1,
            )
            job_id = job.id
            assert job.input_versions[api_env["source_id"]]
            draft.name = "另一个人的改动"
            collections.save_draft(session, draft, expected_revision=1)
            session.commit()
        with factory() as session, pytest.raises(ConflictError):
            collection_jobs.enqueue(session, collection_id=cid, kind="publish", expected_revision=1)
        _drain_collection_jobs(factory)
        with factory() as session:
            job = session.get(CollectionJob, job_id)
            assert job.status == "failed"
            assert "草稿已更新" in job.error
            assert not session.scalars(
                select(VersionReference).where(
                    VersionReference.kind == "collection_job", VersionReference.owner_id == job_id
                )
            ).all()
            assert collections.get_collection(session, cid).draft.name == "另一个人的改动"
    finally:
        with factory() as session:
            session.execute(delete(CollectionJob).where(CollectionJob.collection_id == cid))
            session.execute(delete(DatasetCollection).where(DatasetCollection.id == cid))
            session.commit()


async def test_prepared_binding_checks_tenant_and_query_ref_grain(api_env: dict[str, Any]) -> None:
    from contracts.errors import ConflictError, ForbiddenError
    from db.models import CollectionRevision, DatasetCollection
    from modules.data_platform.collection_revisions import resolve_entry

    cid = f"ds_binding_guard_{uuid.uuid4().hex[:8]}"
    entry = _materialized_entry(api_env["source_id"])
    entry.update(storage_mode="query_ref", readiness="ready", grain=["amount"])
    for column in entry["columns"]:
        if column["column"] == "amount":
            column["nullable"] = False
    draft = _collection_draft(cid, [entry])
    factory = api_env["factory"]
    try:
        with factory() as session:
            session.add(
                DatasetCollection(id=cid, tenant_id="default", draft=draft, draft_revision=1)
            )
            session.add(CollectionRevision(collection_id=cid, revision=1, definition=draft))
            session.commit()
        with factory() as session, pytest.raises(ConflictError, match="自定义粒度需物化"):
            resolve_entry(session, cid, 1, "t_mat", reachable=set())
        with factory() as session:
            session.info["tenant_id"] = "another_tenant"
            with pytest.raises(ForbiddenError):
                resolve_entry(session, cid, 1, "t_mat", reachable=set())
    finally:
        with factory() as session:
            session.execute(
                delete(CollectionRevision).where(CollectionRevision.collection_id == cid)
            )
            session.execute(delete(DatasetCollection).where(DatasetCollection.id == cid))
            session.commit()


def test_collection_revisions_include_created_at(client, admin_token, api_env):

    from datetime import datetime, timezone

    from db.models import CollectionRevision, DatasetCollection

    cid = "rev_time_" + uuid.uuid4().hex[:10]
    draft = _collection_draft(cid, [])
    headers = _auth(admin_token)
    factory = api_env["factory"]
    try:
        stamp = datetime(2026, 1, 2, 3, 4, 5, tzinfo=timezone.utc)
        with factory() as session:
            session.add(
                DatasetCollection(id=cid, tenant_id="default", draft=draft, draft_revision=1)
            )
            session.flush()
            session.add(
                CollectionRevision(
                    collection_id=cid, revision=1, definition=draft, created_at=stamp
                )
            )
            session.commit()
        revisions = client.get(
            f"/api/v1/dataset-collections/{cid}/revisions", headers=headers
        ).json()
        assert revisions[0]["revision"] == 1
        assert revisions[0]["created_at"].startswith("2026-01-02T03:04:05")
    finally:
        with factory() as session:
            session.execute(
                delete(CollectionRevision).where(CollectionRevision.collection_id == cid)
            )
            session.execute(delete(DatasetCollection).where(DatasetCollection.id == cid))
            session.commit()


def test_sql_preparation_preview_all_pages_and_owner_access(client, admin_token, api_env):
    from db.models import CollectionJob, DatasetCollection
    from modules.governance.tokens import issue_token

    collection_id = "sql_pages_" + uuid.uuid4().hex[:10]
    draft = _collection_draft(
        collection_id,
        [
            {
                "id": "query",
                "name": "SQL 查询",
                "storage_mode": "materialized",
                "source": {
                    "kind": "sql",
                    "sql": "SELECT i AS id, 12345678901234567890.123456::DECIMAL(38,6) AS amount FROM range(450) t(i) ORDER BY i",
                    "inputs": [],
                },
            }
        ],
    )
    headers = _auth(admin_token)
    try:
        from modules.data_platform import collection_jobs

        with api_env["factory"]() as session:
            session.add(
                DatasetCollection(
                    id=collection_id, tenant_id="default", draft=draft, draft_revision=1
                )
            )
            session.flush()

            job_id = collection_jobs.enqueue(
                session,
                collection_id=collection_id,
                kind="preview",
                table_id="query",
                actor_id="tester",
                expected_revision=1,
            ).id
            session.commit()
        _drain_collection_jobs(api_env["factory"])
        job = client.get(f"/api/v1/dataset-collections/jobs/{job_id}", headers=headers).json()
        assert job["status"] == "success", job
        assert len(job["result"]["rows"]) == 200
        assert job["result"]["total_rows"] == 450
        all_rows = []
        for page in (1, 2, 3):
            response = client.get(
                f"/api/v1/dataset-collections/jobs/{job_id}/rows?page={page}", headers=headers
            )
            assert response.status_code == 200, response.text
            all_rows.extend(response.json()["rows"])
        assert [row["id"] for row in all_rows] == list(range(450))
        assert all_rows[-1]["amount"] == "12345678901234567890.123456"
        other = issue_token(actor_type="user", actor_id="other_preview_admin", role="admin")
        forbidden = client.get(
            f"/api/v1/dataset-collections/jobs/{job_id}/rows?page=2", headers=_auth(other)
        )
        assert forbidden.status_code == 404, forbidden.text

        bigger = client.get(
            f"/api/v1/dataset-collections/jobs/{job_id}/rows?page_size=500", headers=headers
        )
        assert bigger.status_code == 200, bigger.text
        assert len(bigger.json()["rows"]) == 450
        invalid = client.get(
            f"/api/v1/dataset-collections/jobs/{job_id}/rows?page_size=1001", headers=headers
        )
        assert invalid.status_code == 422
    finally:
        with api_env["factory"]() as session:
            session.execute(
                delete(CollectionJob).where(CollectionJob.collection_id == collection_id)
            )
            session.execute(delete(DatasetCollection).where(DatasetCollection.id == collection_id))
            session.commit()


def test_mcp_tool_calls_from_external_clients_run_inside_a_time_budget(
    client: TestClient, viewer_token: str, monkeypatch: pytest.MonkeyPatch
) -> None:

    from modules.cube_gateway import client as cube_client
    from modules.cube_gateway.client import CubeTimeoutError
    from modules.cube_gateway.mcp import CALL_BUDGET_SECONDS

    seen: list[tuple[float, float] | None] = []

    def slow(self, session, request):
        seen.append(cube_client._call_budget.get())
        raise CubeTimeoutError("查询超时", params={"timeout_seconds": CALL_BUDGET_SECONDS})

    monkeypatch.setattr(CubeQueryService, "run_native", slow)
    query = {"model_id": "valuation", "view": "report", "query": {"dimensions": ["report.period"]}}

    def call(**headers: str):
        return client.post(
            "/api/v1/mcp",
            json={
                "jsonrpc": "2.0",
                "id": 9,
                "method": "tools/call",
                "params": {"name": "cube_query", "arguments": query},
            },
            headers={**_auth(viewer_token), **headers},
        )

    outside = call()
    assert outside.status_code == 200, outside.text
    assert seen[-1] is not None and seen[-1][1] == CALL_BUDGET_SECONDS
    result = outside.json()["result"]
    assert result["isError"] is True
    assert f"{CALL_BUDGET_SECONDS:g} 秒内" in result["content"][0]["text"]

    details = json.loads(result["content"][1]["text"])["error"]["details"]
    assert "estimate" in details and "state" not in details

    inside = call(**{"X-Shuzi-Via": "assistant"})
    assert seen[-1] is None

    assistant_result = inside.json()["result"]
    assert assistant_result["isError"] is True and len(assistant_result["content"]) == 1
    assert cube_client._call_budget.get() is None


def test_query_and_mcp_surface_cubestore_result_too_large_without_retry_loop(
    client: TestClient, viewer_token: str, monkeypatch: pytest.MonkeyPatch
) -> None:

    from modules.cube_gateway import engine_log
    from modules.cube_gateway.client import CubeResultTooLargeError

    def too_large(self, session, request):
        raise CubeResultTooLargeError(
            engine_log.result_too_large_message("64MiB"),
            params={"reason": "result_too_large", "max_message_size": "64MiB"},
        )

    monkeypatch.setattr(CubeQueryService, "run_native", too_large)
    body = {"model_id": "valuation", "view": "report", "query": {"dimensions": ["report.period"]}}

    page = client.post("/api/v1/query", json=body, headers=_auth(viewer_token))
    assert page.status_code == 422, page.text
    err = page.json()["error"]
    assert err["code"] == "INVALID_QUERY"
    assert "64MiB" in err["message"] and "原样重试不会成功" in err["message"]
    assert err["params"] == {"reason": "result_too_large", "max_message_size": "64MiB"}

    mcp_resp = client.post(
        "/api/v1/mcp",
        json={
            "jsonrpc": "2.0",
            "id": 10,
            "method": "tools/call",
            "params": {"name": "cube_query", "arguments": body},
        },
        headers=_auth(viewer_token),
    )
    assert mcp_resp.status_code == 200, mcp_resp.text
    result = mcp_resp.json()["result"]
    assert result["isError"] is True
    assert "64MiB" in result["content"][0]["text"]
    assert "原样再调不会拿到结果" in result["content"][0]["text"]
    structured = json.loads(result["content"][1]["text"])["error"]
    assert structured["code"] == "INVALID_PARAMS"
    assert structured["retryable"] is False
    assert structured["details"] == {"reason": "result_too_large", "max_message_size": "64MiB"}

    assistant_resp = client.post(
        "/api/v1/mcp",
        json={
            "jsonrpc": "2.0",
            "id": 11,
            "method": "tools/call",
            "params": {"name": "cube_query", "arguments": body},
        },
        headers={**_auth(viewer_token), "X-Shuzi-Via": "assistant"},
    )
    assert assistant_resp.status_code == 200, assistant_resp.text
    assistant_result = assistant_resp.json()["result"]
    assert assistant_result["isError"] is True and len(assistant_result["content"]) == 1
    assert "原样再调不会拿到结果" in assistant_result["content"][0]["text"]
