from __future__ import annotations

from collections.abc import Iterator
from datetime import datetime, timezone

import pytest
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import NullPool

from contracts.errors import ConflictError
from core.settings import get_settings
from db.models import ExportJobRecord, LandingJob

pytestmark = pytest.mark.integration


@pytest.fixture(scope="module")
def engine() -> Iterator[Engine]:
    eng = create_engine(get_settings().database_url, poolclass=NullPool)
    try:
        with eng.connect() as conn:
            conn.execute(text("SELECT cancel_requested FROM export_job LIMIT 0"))
    except Exception as exc:
        pytest.skip(f"无可用 PostgreSQL（make db-up && make migrate）：{exc}")
    yield eng
    eng.dispose()


@pytest.fixture
def session(engine: Engine) -> Iterator[Session]:
    factory = sessionmaker(bind=engine, expire_on_commit=False)
    with factory() as s:
        yield s
        s.rollback()


def _now() -> datetime:
    return datetime.now(timezone.utc)


def test_every_raw_status_has_a_home() -> None:

    from apps.api.routers.jobs import _EXPORT_STATUS, _LANDING_STATUS, _WORKFLOW_STATUS
    from modules.cube_gateway.export import _STATUSES

    assert set(_EXPORT_STATUS) == _STATUSES, "导出的状态词表和映射对不上"

    import re

    from db.models import LandingJob as LandingModel
    from db.models import WorkflowRun as RunModel

    def allowed(model: object) -> set[str]:
        for constraint in model.__table__.constraints:  # type: ignore[attr-defined]
            text_ = str(getattr(constraint, "sqltext", ""))
            if "status IN" in text_:
                return set(re.findall(r"'([a-z]+)'", text_))
        raise AssertionError("找不到状态约束")

    assert allowed(RunModel) == set(_WORKFLOW_STATUS)
    assert allowed(LandingModel) == set(_LANDING_STATUS)


def test_export_pending_reads_as_queued() -> None:

    from apps.api.routers.jobs import _EXPORT_STATUS, _job_of_export

    assert _EXPORT_STATUS["pending"] == "queued"
    assert _EXPORT_STATUS["done"] == "success", "done 和别人的 success 是同一件事"

    record = ExportJobRecord(id="e1", query={}, format="csv", status="pending", created_at=_now())
    job = _job_of_export(record)
    assert (job.status, job.raw_status) == ("queued", "pending"), "原始状态也要带上，好对库"


def test_landing_can_be_cancelled_while_queued(session: Session) -> None:
    from modules.data_platform import landing

    job = LandingJob(id="lj_q", dataset_id="ds", status="queued", created_at=_now())
    session.add(job)
    session.flush()

    landing.request_cancel(session, "lj_q")
    session.refresh(job)
    assert job.status == "cancelled"


def test_landing_running_says_why_it_cannot_stop(session: Session) -> None:

    from modules.data_platform import landing

    job = LandingJob(id="lj_r", dataset_id="ds", status="running", created_at=_now())
    session.add(job)
    session.flush()

    with pytest.raises(ConflictError) as caught:
        landing.request_cancel(session, "lj_r")
    assert "版本目录" in caught.value.message, "要说清代价，不能只回一句不行"


def test_landing_cancel_loses_the_race_honestly(session: Session) -> None:

    from modules.data_platform import landing

    job = LandingJob(id="lj_race", dataset_id="ds", status="queued", created_at=_now())
    session.add(job)
    session.flush()

    session.execute(text("UPDATE landing_job SET status='running' WHERE id='lj_race'"))

    with pytest.raises(ConflictError) as caught:
        landing.request_cancel(session, "lj_race")
    assert "停不了" in caught.value.message


def test_export_queued_is_settled_without_starting(session: Session) -> None:
    from modules.cube_gateway import export

    record = ExportJobRecord(id="e_q", query={}, format="csv", status="pending", created_at=_now())
    session.add(record)
    session.flush()

    export.request_cancel(session, "e_q")
    session.refresh(record)
    assert record.status == "cancelled"
    assert record.cancel_requested is True


def test_export_running_sets_the_flag_for_the_watcher(session: Session) -> None:

    from modules.cube_gateway import export

    record = ExportJobRecord(id="e_r", query={}, format="csv", status="running", created_at=_now())
    session.add(record)
    session.flush()

    export.request_cancel(session, "e_r")
    session.refresh(record)
    assert record.status == "running", "还没停，只是立了旗"
    assert record.cancel_requested is True


def test_a_finished_job_cannot_be_cancelled(session: Session) -> None:
    from modules.cube_gateway import export

    record = ExportJobRecord(id="e_d", query={}, format="csv", status="done", created_at=_now())
    session.add(record)
    session.flush()
    with pytest.raises(ConflictError):
        export.request_cancel(session, "e_d")


def test_duckdb_queries_really_can_be_interrupted() -> None:

    import threading
    import time

    import duckdb

    conn = duckdb.connect()
    threading.Timer(0.3, conn.interrupt).start()
    started = time.perf_counter()
    with pytest.raises(duckdb.InterruptException):
        conn.execute("SELECT count(*) FROM range(100000000000) t(i)").fetchall()
    assert time.perf_counter() - started < 5, "该当场停下"
    conn.close()


def test_sync_runs_are_not_jobs() -> None:

    import apps.api.routers.jobs as jobs_router

    source = __import__("inspect").getsource(jobs_router)
    assert "SyncRun" not in source
