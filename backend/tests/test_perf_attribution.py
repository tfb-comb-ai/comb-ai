from __future__ import annotations

import contextvars

import pytest

from contracts.query import NativeQueryRequest
from modules.cube_gateway import perf_monitor, query_log
from modules.cube_gateway.query_log import Record
from modules.cube_gateway.timing import current_timer

REQ = NativeQueryRequest.model_validate(
    {"model_id": "m", "view": "report", "query": {"measures": ["report.revenue"]}}
)


def test_来源与归属用完即还原_出错也一样() -> None:

    contextvars.Context().run(_attribution_restores)


def _attribution_restores() -> None:
    with perf_monitor.attributed("dashboard", "d1", "t1"):
        assert perf_monitor.query_source.get() == "dashboard"
        with perf_monitor.attributed("export"):
            assert perf_monitor.query_source.get() == "export"
            assert perf_monitor.query_report.get() is None
        assert (perf_monitor.query_report.get(), perf_monitor.query_tile.get()) == ("d1", "t1")
    with pytest.raises(RuntimeError), perf_monitor.attributed("chart", "c1"):
        raise RuntimeError("取数出错")
    assert perf_monitor.query_source.get() == "api"
    assert perf_monitor.query_report.get() is None and perf_monitor.last_recorded.get() is None


def test_watching_without_recorder_is_a_passthrough(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(perf_monitor, "_recorder", None)
    with perf_monitor.watching(None, REQ, Record(kind="query")):  # type: ignore[arg-type]
        assert current_timer.get() is not None
    assert current_timer.get() is None
    with pytest.raises(ValueError), perf_monitor.watching(None, REQ, Record(kind="query")):  # type: ignore[arg-type]
        raise ValueError("取数本来的错误照抛")


def test_recorder_errors_never_escape(monkeypatch: pytest.MonkeyPatch) -> None:
    def boom(*_args: object) -> None:
        raise ZeroDivisionError

    monkeypatch.setattr(perf_monitor, "_recorder", boom)
    with perf_monitor.watching(None, REQ, Record(kind="query")):  # type: ignore[arg-type]
        pass


def test_recorder_gets_status(monkeypatch: pytest.MonkeyPatch) -> None:
    got: list[str] = []
    monkeypatch.setattr(perf_monitor, "_recorder", lambda *a: got.append(a[-1]))
    with pytest.raises(ValueError), perf_monitor.watching(None, REQ, Record(kind="query")):  # type: ignore[arg-type]
        raise ValueError
    assert got == [query_log.status_of(ValueError())]
