from __future__ import annotations

import time
import uuid
from collections.abc import Iterator
from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient

from modules.governance import error_log


def test_connection_secrets_are_masked() -> None:
    text = error_log.redact(
        "连不上 postgresql+psycopg://shuzi:tUh7z%23v@pg:5432/db password=abc123 ok"
    )
    assert "tUh7z" not in text and "abc123" not in text
    assert "postgresql+psycopg://***:***@pg:5432/db" in text


@pytest.fixture
def tag() -> Iterator[str]:
    from sqlalchemy import text

    from db.session import session_scope

    value = f"t-{uuid.uuid4().hex[:12]}"
    yield value
    with session_scope() as session:
        session.execute(text("DELETE FROM error_log WHERE request_id = :r"), {"r": value})
        session.execute(text("DELETE FROM cube_log WHERE request_id = :r"), {"r": value})


@pytest.mark.integration
def test_an_error_logged_anywhere_lands_in_the_table_and_is_found_by_request_id(
    tag: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    from core import logging as core_logging
    from core.logging import configure_logging, get_logger
    from core.settings import get_settings
    from db.models import CubeLog
    from db.session import session_scope
    from modules.governance.tokens import issue_token

    writer = error_log._Writer("scheduler", get_settings().database_url)
    monkeypatch.setattr(core_logging, "ERROR_SINKS", [writer.put])
    configure_logging("INFO")
    token = core_logging.request_id_var.set(tag)
    try:
        try:
            1 / 0  # noqa: B018
        except ZeroDivisionError:
            get_logger("t").exception(
                "job_failed", error="postgresql://u:secret-pw@h/db 连不上", job="refresh"
            )
        get_logger("t").info("not_an_error")
    finally:
        core_logging.request_id_var.reset(token)
    with session_scope() as session:
        session.add(
            CubeLog(
                occurred_at=datetime.now(timezone.utc),
                instance="cube-1",
                level="error",
                message="Query error",
                request_id=tag,
                detail={"sql": "select 1"},
            )
        )

    from apps.api.main import create_app

    admin = {
        "Authorization": "Bearer "
        + issue_token(actor_type="user", actor_id="boss", role="admin", auth_version=0)
    }
    with TestClient(create_app()) as client:
        deadline = time.monotonic() + 10
        rows: list[dict] = []
        while time.monotonic() < deadline:
            rows = client.get(f"/api/v1/admin/error-logs?request_id={tag}", headers=admin).json()
            if any(r["source"] == "scheduler" for r in rows):
                break
            time.sleep(0.2)
        mine = [r for r in rows if r["source"] == "scheduler"]
        assert len(mine) == 1, rows
        assert mine[0]["event"] == "job_failed" and "ZeroDivisionError" in mine[0]["traceback"]
        assert "secret-pw" not in mine[0]["message"] and mine[0]["detail"]["job"] == "refresh"
        assert [r["event"] for r in rows if r["source"] == "cube"] == ["Query error"]

        viewer = {
            "Authorization": "Bearer "
            + issue_token(actor_type="user", actor_id="nobody", role="viewer", auth_version=0)
        }
        assert client.get("/api/v1/admin/error-logs", headers=viewer).status_code == 403


def _wait(client: TestClient, url: str, headers: dict, ok) -> list[dict]:  # type: ignore[no-untyped-def]
    deadline = time.monotonic() + 10
    rows: list[dict] = []
    while time.monotonic() < deadline:
        rows = client.get(url, headers=headers).json()
        if ok(rows):
            return rows
        time.sleep(0.2)
    return rows


def _admin() -> dict:
    from modules.governance.tokens import issue_token

    return {
        "Authorization": "Bearer "
        + issue_token(actor_type="user", actor_id="boss", role="admin", auth_version=0)
    }


@pytest.fixture
def writer(monkeypatch: pytest.MonkeyPatch, tag: str) -> Iterator[error_log._Writer]:

    import logging

    from sqlalchemy import text

    from core import logging as core_logging
    from core.logging import configure_logging
    from core.settings import get_settings
    from db.session import session_scope

    w = error_log._Writer("scheduler", get_settings().database_url)
    monkeypatch.setattr(core_logging, "ERROR_SINKS", [w.put])
    configure_logging("INFO")
    handler = error_log._StdlibHandler(w)
    logging.getLogger().addHandler(handler)
    yield w
    logging.getLogger().removeHandler(handler)
    with session_scope() as session:
        session.execute(
            text("DELETE FROM error_log WHERE message LIKE :p OR event LIKE :p OR path LIKE :p"),
            {"p": f"%{tag}%"},
        )


@pytest.mark.integration
def test_the_same_background_error_collapses_into_one_row_with_a_count(
    tag: str, writer: error_log._Writer
) -> None:

    from core.logging import get_logger

    for n in range(5):
        get_logger("t").error("demo_seed_failed", error=f"{tag} 第 {n} 个场景失败 job=12{n}")
    get_logger("t").error("other_failed", error=f"{tag} 不一样的错")
    with TestClient(_app()) as client:
        rows = _wait(
            client,
            f"/api/v1/admin/error-logs?q={tag}",
            _admin(),
            lambda r: sum(x["count"] for x in r) == 6,
        )
    by_event = {r["event"]: r for r in rows}
    assert len(rows) == 2, rows
    assert by_event["demo_seed_failed"]["count"] == 5
    assert (
        by_event["demo_seed_failed"]["last_seen_at"] >= by_event["demo_seed_failed"]["occurred_at"]
    )
    assert by_event["other_failed"]["count"] == 1


@pytest.mark.integration
def test_a_scheduler_job_that_raises_lands_in_the_error_log(
    tag: str, writer: error_log._Writer
) -> None:

    from apscheduler.schedulers.background import BackgroundScheduler

    def broken() -> None:
        raise RuntimeError(f"{tag} 任务炸了")

    scheduler = BackgroundScheduler()
    scheduler.add_job(broken, id="broken")
    scheduler.start()
    try:
        with TestClient(_app()) as client:
            rows = _wait(
                client,
                f"/api/v1/admin/error-logs?q={tag}",
                _admin(),
                lambda r: bool(r),
            )
    finally:
        scheduler.shutdown(wait=False)

    with TestClient(_app()) as client:
        rows = _wait(
            client,
            "/api/v1/admin/error-logs?q=broken",
            _admin(),
            lambda r: any(tag in x["traceback"] for x in r),
        )
    mine = [r for r in rows if tag in r["traceback"]]
    assert mine and mine[0]["logger"].startswith("apscheduler"), rows
    assert "RuntimeError" in mine[0]["traceback"]
    from sqlalchemy import text

    from db.session import session_scope

    with session_scope() as session:
        session.execute(text("DELETE FROM error_log WHERE traceback LIKE :p"), {"p": f"%{tag}%"})


@pytest.mark.integration
def test_a_background_job_marked_failed_lands_in_the_error_log(
    tag: str, writer: error_log._Writer
) -> None:

    from sqlalchemy import event, update

    from db.models import LandingJob
    from db.session import session_scope

    error_log.watch_jobs()
    try:
        with session_scope() as session:
            job = LandingJob(dataset_id=f"ds-{tag}", status="running")
            session.add(job)
            session.flush()
            job_id = job.id
        with session_scope() as session:
            row = session.get(LandingJob, job_id)
            assert row is not None
            row.status = "failed"
            row.error = f"{tag} 试点比对没通过"
        with session_scope() as session:
            session.execute(
                update(LandingJob)
                .where(LandingJob.id == job_id)
                .values(status="failed", error=f"{tag} 第二次失败")
            )
        with session_scope() as session:
            session.execute(
                update(LandingJob)
                .where(LandingJob.id == "no-such-job")
                .values(status="failed", error=f"{tag} 没改到")
            )
        session = session_scope().__enter__()
        try:
            session.execute(
                update(LandingJob)
                .where(LandingJob.id == job_id)
                .values(status="failed", error=f"{tag} 回滚了")
            )
            session.rollback()
        finally:
            session.close()
        with TestClient(_app()) as client:
            rows = _wait(
                client,
                f"/api/v1/admin/error-logs?q={tag}",
                _admin(),
                lambda r: len(r) >= 2,
            )
        assert sorted(r["message"] for r in rows) == sorted(
            [f"{tag} 试点比对没通过", f"{tag} 第二次失败"]
        ), rows
        assert all(r["event"] == "job_failed" for r in rows)
        assert {r["detail"]["table"] for r in rows} == {"landing_job"}
        assert rows[0]["detail"]["job"] == job_id
    finally:
        for name, fn in (
            ("before_flush", error_log._on_flush),
            ("do_orm_execute", error_log._on_execute),
            ("after_commit", error_log._on_commit),
            ("after_soft_rollback", error_log._on_rollback),
        ):
            if event.contains(error_log.Session, name, fn):
                event.remove(error_log.Session, name, fn)
        with session_scope() as session:
            session.query(LandingJob).filter(LandingJob.id == job_id).delete()


@pytest.mark.integration
def test_unhandled_api_exceptions_and_5xx_app_errors_land_once(
    tag: str, writer: error_log._Writer
) -> None:

    import logging

    from fastapi import APIRouter

    from contracts.errors import InvalidRequestError, UpstreamError

    router = APIRouter()

    @router.get(f"/boom-{tag}")
    def boom() -> None:
        raise ValueError(f"{tag} 炸了")

    @router.get(f"/upstream-{tag}")
    def upstream() -> None:
        raise UpstreamError(f"{tag} 上游不可用")

    @router.get(f"/client-{tag}")
    def client_mistake() -> None:
        raise InvalidRequestError(f"{tag} 参数错了")

    app = _app()
    app.include_router(router)
    with TestClient(app, raise_server_exceptions=False) as client:
        rid = client.get(f"/boom-{tag}").headers["x-request-id"]
        assert client.get(f"/upstream-{tag}").status_code == 502
        assert client.get(f"/client-{tag}").status_code == 400

        try:
            raise ValueError("x")
        except ValueError as exc:
            setattr(exc, error_log.LOGGED_ATTR, True)
            logging.getLogger("uvicorn.error").error(
                "Exception in ASGI application %s", tag, exc_info=True
            )
        rows = _wait(
            client,
            f"/api/v1/admin/error-logs?q={tag}",
            _admin(),
            lambda r: len(r) >= 2,
        )
        time.sleep(1.5)
        rows = client.get(f"/api/v1/admin/error-logs?q={tag}", headers=_admin()).json()
    events = sorted((r["event"], r["request_id"] == rid) for r in rows)
    assert events == [("app_error", False), ("unhandled_error", True)], rows


@pytest.mark.integration
def test_browser_errors_are_reported_as_source_frontend(
    tag: str, writer: error_log._Writer
) -> None:

    from apps.api.routers import error_logs as route
    from modules.governance.tokens import issue_token

    route._client_budget.clear()
    user = {
        "Authorization": "Bearer "
        + issue_token(actor_type="user", actor_id="u-frontend", role="viewer", auth_version=0)
    }
    with TestClient(_app()) as client:
        body = {
            "message": f"{tag} TypeError: x is undefined",
            "stack": "at render (chart.tsx:12)",
            "page": "/reports?token=abc",
        }
        for _ in range(route.CLIENT_PER_MINUTE + 5):
            assert client.post("/api/v1/client-errors", json=body, headers=user).status_code == 204
        rows = _wait(
            client,
            f"/api/v1/admin/error-logs?q={tag}&source=frontend",
            _admin(),
            lambda r: bool(r) and r[0]["count"] >= route.CLIENT_PER_MINUTE,
        )
        time.sleep(1.5)
        rows = client.get(
            f"/api/v1/admin/error-logs?q={tag}&source=frontend", headers=_admin()
        ).json()
    assert len(rows) == 1 and rows[0]["count"] == route.CLIENT_PER_MINUTE, rows
    assert rows[0]["path"] == "/reports" and rows[0]["detail"]["actor"] == "u-frontend"
    assert "chart.tsx" in rows[0]["traceback"] and rows[0]["request_id"] == ""


def test_fingerprint_ignores_ids_and_numbers_but_not_the_error_kind() -> None:
    def row(message: str, tb: str = "") -> dict:
        return {"source": "api", "event": "e", "logger": "", "message": message, "traceback": tb}

    a = error_log.fingerprint(row("job 0f8fad5b-d9cb-469f-a165-70867728950e 失败 3 次"))
    b = error_log.fingerprint(row("job 7c9e6679-7425-40de-944b-e07fc1f90ae7 失败 12 次"))
    assert a == b
    assert error_log.fingerprint(row("x", "Traceback\nValueError: a")) != error_log.fingerprint(
        row("x", "Traceback\nKeyError: a")
    )


def test_bearer_tokens_and_secrets_are_masked() -> None:
    text = error_log.redact("api_key=sk-live-123 token: abcdef secret=xyz")
    assert "sk-live" not in text and "abcdef" not in text and "xyz" not in text


def _app():  # type: ignore[no-untyped-def]
    from apps.api.main import create_app

    return create_app()


@pytest.mark.integration
def test_a_crashed_background_thread_lands_in_the_error_log(
    tag: str, writer: error_log._Writer, monkeypatch: pytest.MonkeyPatch
) -> None:
    import threading

    monkeypatch.setattr(threading, "excepthook", error_log._thread_crashed)

    def crash() -> None:
        raise RuntimeError(f"{tag} 线程崩了")

    thread = threading.Thread(target=crash, name=f"worker-{tag}")
    thread.start()
    thread.join()
    with TestClient(_app()) as client:
        rows = _wait(client, f"/api/v1/admin/error-logs?q={tag}", _admin(), lambda r: bool(r))
    assert rows and rows[0]["logger"] == "thread" and f"{tag} 线程崩了" in rows[0]["traceback"]


@pytest.mark.integration
def test_cube_errors_are_listed_without_a_request_id(tag: str) -> None:

    from db.models import CubeLog
    from db.session import session_scope

    with session_scope() as session:
        for level in ("error", "info"):
            session.add(
                CubeLog(
                    occurred_at=datetime.now(timezone.utc),
                    instance="cube-1",
                    level=level,
                    message=f"Error while querying {tag} {level}",
                    detail={"error": "operator does not exist"},
                )
            )
    with TestClient(_app()) as client:
        rows = client.get(f"/api/v1/admin/error-logs?q={tag}", headers=_admin()).json()
    assert [(r["source"], r["level"]) for r in rows] == [("cube", "error")], rows
    assert rows[0]["message"] == "operator does not exist"
    from sqlalchemy import text

    with session_scope() as session:
        session.execute(text("DELETE FROM cube_log WHERE message LIKE :p"), {"p": f"%{tag}%"})
