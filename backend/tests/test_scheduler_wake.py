from __future__ import annotations

from datetime import datetime, timezone
from types import SimpleNamespace

import pytest
from apscheduler.schedulers.background import BackgroundScheduler


def test_wake_runs_the_job_now_and_ignores_unknown_ids() -> None:
    from apps.scheduler.main import SchedulerApp

    scheduler = BackgroundScheduler(timezone="UTC")
    scheduler.add_job(lambda: None, trigger="interval", hours=1, id="code_deployments")
    scheduler.start(paused=True)
    try:
        app = SimpleNamespace(scheduler=scheduler)
        SchedulerApp._wake(app, "code_deployments")  # type: ignore[arg-type]
        SchedulerApp._wake(app, "没有这个任务")  # type: ignore[arg-type]
        due = scheduler.get_job("code_deployments").next_run_time
        assert (due - datetime.now(timezone.utc)).total_seconds() < 5
    finally:
        scheduler.shutdown(wait=False)


def test_every_wake_target_is_a_registered_job() -> None:
    from pathlib import Path

    from apps.scheduler import main

    source = Path(main.__file__).read_text(encoding="utf-8")
    for jobs in main.WAKES.values():
        for job_id in jobs:
            assert f'id="{job_id}"' in source, job_id


@pytest.mark.integration
def test_inserting_a_job_row_notifies_the_scheduler() -> None:

    import threading
    import time

    from sqlalchemy import text

    from apps.scheduler.main import WAKES, SchedulerApp
    from db.session import get_engine

    engine = get_engine()
    with engine.connect() as conn:
        triggers = set(
            conn.execute(
                text("SELECT tgname FROM pg_trigger WHERE tgname LIKE '%\\_wake'")
            ).scalars()
        )
    assert triggers == {f"{table}_wake" for table in WAKES}

    woken: list[str] = []
    fake = SimpleNamespace(
        settings=SimpleNamespace(database_url=engine.url.render_as_string(hide_password=False)),
        _wake=woken.append,
    )
    threading.Thread(target=SchedulerApp._listen_for_wakes, args=(fake,), daemon=True).start()
    deadline = time.monotonic() + 5
    while "drain_landing_jobs" not in woken and time.monotonic() < deadline:
        with engine.begin() as conn:
            conn.execute(text("SELECT pg_notify('shuzi_wake', 'landing_job')"))
        time.sleep(0.2)
    assert "drain_landing_jobs" in woken


def test_ai_model_specs_failure_logs_reason_and_keeps_going(monkeypatch) -> None:

    from contextlib import contextmanager

    from apps.scheduler import main
    from apps.scheduler.main import SchedulerApp
    from contracts.errors import UpstreamError
    from modules.governance import ai_agent

    class _Session:
        def scalars(self, _stmt):
            return SimpleNamespace(all=lambda: [1, 2, 3])

        def commit(self) -> None:
            pass

    @contextmanager
    def factory():
        yield _Session()

    synced: list[int] = []

    def fake_sync(_session, provider_id, details=False):
        if provider_id == 1:
            raise UpstreamError("服务商接口 https://u:secret@x.example/v1 返回 401")
        if provider_id == 2:
            raise TimeoutError("read timed out")
        synced.append(provider_id)

    monkeypatch.setattr(ai_agent, "sync_provider", fake_sync)

    logs: list[dict] = []
    monkeypatch.setattr(
        main,
        "logger",
        SimpleNamespace(error=lambda event, **kw: logs.append({"event": event, **kw})),
    )
    SchedulerApp.refresh_ai_model_specs(SimpleNamespace(session_factory=factory))  # type: ignore[arg-type]

    assert synced == [3]
    failed = [entry for entry in logs if entry["event"] == "ai_model_specs_refresh_failed"]
    assert [entry["provider_id"] for entry in failed] == [1, 2]
    assert failed[0]["code"] == "UPSTREAM_ERROR"
    assert "返回 401" in failed[0]["error"] and "secret" not in failed[0]["error"]
    assert "read timed out" in failed[1]["error"]
