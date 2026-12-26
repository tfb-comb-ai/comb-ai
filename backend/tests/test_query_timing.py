from __future__ import annotations

import time
from collections.abc import Iterator
from unittest.mock import Mock

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import NullPool

from apps.api.deps import get_principal, get_session
from apps.api.main import create_app
from contracts.query import NativeQueryResult
from core.settings import get_settings
from modules.cube_gateway import execution
from modules.cube_gateway.timing import StageTimer, current_timer, stage
from modules.governance.tokens import Principal
from tests.test_cube_gateway_execution import _artifact

ORDER = ["resolve", "authorize", "cube_meta", "cube_load", "postprocess", "total"]
BODY = {
    "model_id": "valuation",
    "view": "report",
    "query": {"measures": ["report.revenue"], "dimensions": ["report.region"], "limit": 1},
}


SENT: list[dict] = []


def _names(header: str) -> list[str]:
    return [part.split(";")[0].strip() for part in header.split(",")]


def _ms(header: str, name: str) -> int:
    return int(header.split(f"{name};dur=")[1].split(",")[0])


def test_stage_timer_accumulates_same_stage():
    t = StageTimer()
    with t.stage("cube_load"):
        time.sleep(0.01)
    with t.stage("cube_load"):
        time.sleep(0.01)
    assert dict(t.items())["cube_load"] >= 20
    assert t.header().endswith(f"total;dur={sum(ms for _, ms in t.items())}")


def test_header_always_lists_all_stages_in_fixed_order():

    t = StageTimer()
    with t.stage("cube_load"):
        pass
    with t.stage("resolve"):
        pass
    assert _names(t.header()) == ORDER
    assert "postprocess;dur=0" in t.header()


def test_a_failing_stage_still_counts_its_time():
    t = StageTimer()
    with pytest.raises(RuntimeError), t.stage("cube_load"):
        time.sleep(0.01)
        raise RuntimeError("上游报错")
    assert dict(t.items())["cube_load"] >= 10


def test_stage_without_timer_is_a_noop():
    assert current_timer.get() is None
    with stage("cube_load"):
        pass


@pytest.fixture
def api(monkeypatch) -> Iterator[TestClient]:

    monkeypatch.setenv("CUBE_URLS", "http://cube:4000")
    monkeypatch.setenv("CUBEJS_API_SECRET", "s" * 40)
    get_settings.cache_clear()
    engine = create_engine(get_settings().database_url, poolclass=NullPool)
    artifact = _artifact()
    metadata = {
        "cubes": [
            {
                "name": "report",
                "measures": [{"name": "report.revenue"}],
                "dimensions": [{"name": "report.region"}],
            }
        ]
    }
    monkeypatch.setattr(
        execution,
        "resolve",
        Mock(return_value=(artifact, metadata, "release", artifact.snapshot_set_id, "UTC")),
    )
    monkeypatch.setattr(execution.version_references, "acquire", Mock())
    monkeypatch.setattr(execution.cluster, "query_urls", lambda session, fallback: ["http://cube"])
    monkeypatch.setattr(execution.cluster, "instance_version", lambda session, url: "1.7.8")

    class Client:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def meta(self, context):
            return metadata

        def load_response(self, query, context):
            time.sleep(0.02)
            SENT.append(query)

            start = query.get("offset", 0)
            return {
                "data": [
                    {"report.region": f"R{start + i}", "report.revenue": "1.000000"}
                    for i in range(query["limit"])
                ],
                "annotation": {"measures": {"report.revenue": {"type": "number"}}},
            }

    monkeypatch.setattr(execution, "CubeClient", Client)

    app = create_app()

    def session_dependency():
        with Session(engine, expire_on_commit=False) as session:
            yield session
            session.commit()

    app.dependency_overrides[get_session] = session_dependency
    app.dependency_overrides[get_principal] = lambda: Principal(
        actor_type="user", actor_id="viewer", role="viewer", tenant_id="default"
    )
    yield TestClient(app, raise_server_exceptions=False)
    engine.dispose()
    get_settings.cache_clear()


@pytest.mark.integration
def test_server_timing_header_lists_stages_in_order(api):
    r = api.post("/api/v1/query", json=BODY)
    assert r.status_code == 200, r.text
    assert _names(r.headers["Server-Timing"]) == ORDER

    assert "postprocess;dur=0" in r.headers["Server-Timing"]

    assert _ms(r.headers["Server-Timing"], "cube_load") >= 20


@pytest.mark.integration
def test_preview_query_route_also_sets_server_timing(api, monkeypatch):

    from apps.api.routers import code

    def fake_preview(session, principal, space_id, change_id, body, query_service):
        timer = current_timer.get()
        assert timer is not None
        with timer.stage("cube_load"):
            time.sleep(0.01)
        return NativeQueryResult(
            data=[], annotation={}, release_id="preview", snapshot_set_id="a" * 64
        )

    monkeypatch.setattr(code.preview, "preview_query", fake_preview)
    r = api.post(
        "/api/v1/spaces/s/code/changes/c/preview/query", json={**BODY, "artifact_id": "a" * 64}
    )
    assert r.status_code == 200, r.text
    header = r.headers["Server-Timing"]
    assert _names(header) == ORDER
    assert _ms(header, "cube_load") >= 10


@pytest.mark.integration
def test_response_format_reshapes_rest_results_and_pages_with_the_same_cursor(api):

    SENT.clear()
    compact = {**BODY, "query": {**BODY["query"], "responseFormat": "compact"}}
    r = api.post("/api/v1/query", json=compact)
    assert r.status_code == 200, r.text
    assert _names(r.headers["Server-Timing"]) == ORDER
    page = r.json()
    assert page["data"] == {
        "members": ["report.region", "report.revenue"],
        "dataset": [["R0", "1.000000"]],
    }
    assert all("responseFormat" not in q for q in SENT)
    assert page["next_cursor"]
    nxt = api.post("/api/v1/query", json={**compact, "cursor": page["next_cursor"]}).json()
    assert nxt["data"]["dataset"] == [["R1", "1.000000"]]

    plain = api.post("/api/v1/query", json={**BODY, "cursor": page["next_cursor"]}).json()
    assert plain["data"] == [{"report.region": "R1", "report.revenue": "1.000000"}]
    columnar = {**BODY, "query": {**BODY["query"], "responseFormat": "columnar"}}
    cols = api.post("/api/v1/query", json=columnar).json()["data"]
    assert cols == {
        "members": ["report.region", "report.revenue"],
        "columns": [["R0"], ["1.000000"]],
    }
