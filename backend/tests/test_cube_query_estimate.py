from __future__ import annotations

import json
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from uuid import uuid4

import pytest
from sqlalchemy import create_engine, delete
from sqlalchemy.orm import Session

from contracts.query import NativeQueryRequest
from core.settings import get_settings
from db.models import QueryLog
from modules.cube_gateway import estimate, query_log

BUDGET = 50.0


@pytest.fixture
def engine():
    engine = create_engine(get_settings().database_url)
    yield engine
    engine.dispose()


@pytest.fixture
def tenant(engine):
    tenant = "t_" + uuid4().hex[:10]
    yield tenant
    with Session(engine) as s, s.begin():
        s.execute(delete(QueryLog).where(QueryLog.tenant_id == tenant))


def _session(engine, tenant: str) -> Session:
    session = Session(engine)
    session.info["cube_identity"] = {"tenant": tenant, "actor": "me", "groups": [], "spaces": []}
    return session


def _log(engine, tenant: str, samples: list[tuple[float, str]], **kw) -> None:

    now = datetime.now(timezone.utc)
    with Session(engine) as s, s.begin():
        for seconds, status in samples:
            s.add(
                QueryLog(
                    request_id=uuid4().hex[:32],
                    actor_type="user",
                    actor_id=kw.get("actor", "someone"),
                    tenant_id=tenant,
                    model_id=kw.get("model", "market"),
                    kind=kw.get("kind", "query"),
                    status=status,
                    metrics=kw.get("metrics", ["bars.close"]),
                    dimensions=kw.get("dimensions", ["bars.day"]),
                    row_count=kw.get("rows", 10),
                    duration_ms=int(seconds * 1000),
                    occurred_at=kw.get("at", now),
                )
            )


def _request(**query) -> NativeQueryRequest:
    return NativeQueryRequest.model_validate(
        {
            "model_id": "market",
            "view": "bars",
            "query": query or {"measures": ["bars.close"], "dimensions": ["bars.day"]},
        }
    )


@pytest.mark.integration
def test_no_samples_is_unknown(engine, tenant) -> None:
    with _session(engine, tenant) as session:
        out = estimate.estimate(session, _request(), budget_seconds=BUDGET)
    assert out["level"] == "unknown" and "basis" not in out and "view" not in out


@pytest.mark.integration
def test_quick_history_is_fast_and_prefers_the_same_query(engine, tenant) -> None:
    _log(engine, tenant, [(1.0, "ok"), (2.0, "ok"), (3.0, "ok")], rows=12)

    _log(engine, tenant, [(30.0, "ok")], metrics=["bars.volume"], dimensions=[])
    with _session(engine, tenant) as session:
        out = estimate.estimate(session, _request(), budget_seconds=BUDGET)
    assert out["level"] == "fast" and out["basis"] == "same_query"
    assert out["same_query"]["samples"] == 3 and out["same_query"]["p50_seconds"] == 2.0
    assert out["same_query"]["typical_rows"] == 12
    assert out["view"]["samples"] == 4 and out["view"]["p90_seconds"] == 30.0


@pytest.mark.integration
def test_history_near_the_budget_is_slow(engine, tenant) -> None:
    _log(engine, tenant, [(5.0, "ok"), (44.0, "ok")])
    with _session(engine, tenant) as session:
        out = estimate.estimate(session, _request(), budget_seconds=BUDGET)
    assert out["level"] == "slow"


@pytest.mark.integration
def test_mostly_timeouts_is_likely_timeout(engine, tenant) -> None:
    _log(engine, tenant, [(50.0, "timeout"), (50.0, "timeout"), (60.0, "timeout"), (20.0, "ok")])
    with _session(engine, tenant) as session:
        out = estimate.estimate(session, _request(), budget_seconds=BUDGET)
    assert out["level"] == "likely_timeout"
    assert out["same_query"]["timeouts"] == 3


@pytest.mark.integration
def test_timed_out_samples_count_as_at_least_not_as_their_cut_off_duration(engine, tenant) -> None:

    _log(engine, tenant, [(55.0, "ok"), (58.0, "ok"), (50.0, "timeout"), (50.0, "timeout")])
    with _session(engine, tenant) as session:
        out = estimate.estimate(session, _request(), budget_seconds=BUDGET)
    stats = out["same_query"]
    assert stats["p50_seconds"] == 58.0 and "p50_at_least" not in stats
    assert stats["p90_seconds"] == 50.0 and stats["p90_at_least"] is True
    assert stats["typical_rows"] == 10
    assert out["level"] == "slow"


@pytest.mark.integration
def test_only_this_tenant_model_view_window_and_query_kind_count(engine, tenant) -> None:
    other = "t_" + uuid4().hex[:10]
    try:
        _log(engine, other, [(50.0, "timeout")] * 5)
        _log(engine, tenant, [(50.0, "timeout")] * 5, model="other_model")
        _log(engine, tenant, [(50.0, "timeout")] * 5, kind="compile")
        _log(engine, tenant, [(50.0, "timeout")] * 5, metrics=["prices.close"])
        _log(engine, tenant, [(1.0, "error")] * 5)
        old = datetime.now(timezone.utc) - timedelta(days=8)
        _log(engine, tenant, [(50.0, "timeout")] * 5, at=old)
        _log(engine, tenant, [(1.0, "ok")])
        with _session(engine, tenant) as session:
            out = estimate.estimate(session, _request(), budget_seconds=BUDGET)
        assert out["view"]["samples"] == 1 and out["level"] == "fast"
    finally:
        with Session(engine) as s, s.begin():
            s.execute(delete(QueryLog).where(QueryLog.tenant_id == other))


@pytest.mark.integration
def test_only_aggregates_come_out(engine, tenant) -> None:

    _log(engine, tenant, [(3.0, "ok")], metrics=["bars.secret_margin"], actor="boss")
    with _session(engine, tenant) as session:
        out = estimate.estimate(session, _request(), budget_seconds=BUDGET)
    assert out["view"]["samples"] == 1
    dumped = json.dumps(out)
    assert "secret_margin" not in dumped and "boss" not in dumped


@pytest.mark.integration
def test_a_failing_log_read_is_unknown_not_an_error(engine, tenant, monkeypatch) -> None:
    _log(engine, tenant, [(1.0, "ok")])

    def broken(url):
        raise RuntimeError("连接池满了")

    monkeypatch.setattr(query_log, "_engine", broken)
    with _session(engine, tenant) as session:
        out = estimate.estimate(session, _request(), budget_seconds=BUDGET)
    assert out["level"] == "unknown"


def test_static_hints_without_reading_history() -> None:
    session = object()
    bare = estimate.hints(session, _request())
    assert bare == ["no_time_range_or_filter", "no_limit"]
    scoped = _request(
        measures=["bars.close"],
        timeDimensions=[{"dimension": "bars.day", "dateRange": ["2026-11-01", "2026-11-30"]}],
        limit=100,
    )
    assert estimate.hints(session, scoped) == []


def test_warehouse_direct_hint_reads_the_published_bindings(monkeypatch) -> None:
    from modules.cube_gateway import registry

    class Fake:
        @contextmanager
        def begin_nested(self):
            yield

        def get(self, *_a, **_k):
            return SimpleNamespace(published_release_id="rel")

        def scalar(self, *_a, **_k):
            return "art"

    def fetch(_session, artifact_id):
        assert artifact_id == "art"
        return SimpleNamespace(definition={"bindings": {"bars": {"registration_id": "wh"}}})

    monkeypatch.setattr(registry, "fetch", fetch)
    assert "warehouse_direct" in estimate.hints(Fake(), _request())
    monkeypatch.setattr(
        registry, "fetch", lambda *_: SimpleNamespace(definition={"bindings": {"bars": {}}})
    )
    assert "warehouse_direct" not in estimate.hints(Fake(), _request())
