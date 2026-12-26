from __future__ import annotations

import threading
from datetime import datetime, timedelta, timezone
from uuid import uuid4

import pytest
from sqlalchemy import create_engine, delete, update
from sqlalchemy.orm import Session
from sqlalchemy.pool import NullPool

from contracts.dataset_collection import DatasetCollectionDraft
from contracts.errors import RateLimitedError
from core.settings import get_settings
from db.models import AppUser, CollectionJob, ExportJobRecord, LandingJob
from db.task_models import TaskRun, TaskSchedule
from modules.codebase import migration
from modules.data_platform import collection_jobs, downloads, job_slots, landing
from modules.tasks import executor

pytestmark = pytest.mark.integration


@pytest.fixture
def db():
    engine = create_engine(get_settings().database_url, poolclass=NullPool)
    made: list[str] = []
    with Session(engine) as s:
        s.info["made"] = made
        yield s
        s.rollback()
        s.execute(delete(LandingJob).where(LandingJob.actor_id.in_(made)))
        s.execute(delete(CollectionJob).where(CollectionJob.actor_id.in_(made)))
        s.execute(delete(TaskRun).where(TaskRun.actor_id.in_(made)))
        s.execute(delete(ExportJobRecord).where(ExportJobRecord.requested_by.in_(made)))
        s.execute(delete(AppUser).where(AppUser.id.in_(made)))
        s.commit()
    engine.dispose()


def _user(db: Session, *, self_signup: bool = True, role: str = "viewer") -> str:
    user = AppUser(code="slot-" + uuid4().hex[:12], role=role, enabled=True)
    user.self_signup = self_signup
    db.add(user)
    db.commit()
    db.info["made"].append(user.id)
    return user.id


def _land(db: Session, uid: str) -> LandingJob:
    job = landing.enqueue(
        db,
        dataset_id="slot-test",
        source="upload",
        mode="full",
        actor_id=uid,
        file=b"a\n1\n",
        file_name=f"{uuid4().hex}.csv",
    )
    db.commit()
    return job


def _download(db: Session, uid: str) -> None:
    owner = downloads.Owner(tenant_id="default", actor_type="user", actor_id=uid)
    downloads.submit(db, owner=owner, kind="client_file", title="a.csv", fmt="csv", content=b"a")
    db.commit()


DRAFT = DatasetCollectionDraft.model_validate(
    {
        "id": "slot_ds",
        "name": "名额",
        "tables": [
            {"id": "orders", "name": "orders", "source": {"kind": "sql", "sql": "select 1"}}
        ],
    }
)


def _preview(db: Session, uid: str, *, deployment_id: str | None = None) -> CollectionJob:
    job = collection_jobs.enqueue(
        db,
        collection_id="slot_ds",
        kind="preview",
        table_id="orders",
        actor_id=uid,
        definition=DRAFT,
        deployment_id=deployment_id,
    )
    db.commit()
    return job


def _task_run(db: Session, uid: str, trigger: str) -> None:
    db.add(
        TaskRun(
            id=str(uuid4()),
            tenant_id="default",
            kind="dataset",
            target_id="slot_ds",
            trigger=trigger,
            status="running",
            plan={},
            actor_id=uid,
        )
    )
    db.commit()


def test_third_preview_is_refused(db):
    uid = _user(db)
    _preview(db, uid)
    _preview(db, uid)
    with pytest.raises(RateLimitedError):
        _preview(db, uid)


def test_deployment_and_scheduled_builds_are_not_limited_and_take_no_slot(db):
    uid = _user(db)
    for _ in range(3):
        _preview(db, uid, deployment_id="slot-deploy")

    db.add(
        CollectionJob(
            collection_id="slot_ds",
            kind="refresh",
            actor_id=uid,
            task_run_id=str(uuid4()),
            definition=DRAFT.model_dump(mode="json"),
            definition_revision=1,
            input_versions={},
            tenant_id="default",
        )
    )
    db.commit()
    _task_run(db, uid, "schedule")
    assert job_slots.active_jobs(db, uid) == 0
    _preview(db, uid)
    _preview(db, uid)


def test_manual_task_runs_count_and_run_now_is_refused_when_full(db):
    uid = _user(db)
    _task_run(db, uid, "manual")
    _task_run(db, uid, "retry")
    assert job_slots.active_jobs(db, uid) == 2
    schedule = TaskSchedule(
        id=str(uuid4()), tenant_id="default", kind="dataset", target_id="slot-none"
    )
    with pytest.raises(RateLimitedError):
        executor.start(db, schedule, trigger="manual", actor_id=uid)


def test_one_import_checks_the_slot_once(db, monkeypatch):

    uid = _user(db)

    def three(session, *_args):
        for _ in range(3):
            _land(session, uid)

    monkeypatch.setattr(migration, "_confirm_import", three)
    migration.confirm_import(db, None, "space", "change", None)  # type: ignore[arg-type]
    assert job_slots.active_jobs(db, uid) == 3
    with pytest.raises(RateLimitedError):
        _land(db, uid)


def test_third_job_is_refused_across_kinds(db):
    uid = _user(db)
    _land(db, uid)
    _download(db, uid)
    with pytest.raises(RateLimitedError) as caught:
        _land(db, uid)
    assert caught.value.params["reason"] == "signup_jobs"
    assert caught.value.message == job_slots.FULL
    db.rollback()
    with pytest.raises(RateLimitedError):
        _download(db, uid)


@pytest.mark.parametrize("kind", ["internal", "admin"])
def test_internal_and_admin_accounts_are_not_limited(db, kind):
    uid = _user(db, self_signup=kind == "admin", role="admin" if kind == "admin" else "viewer")
    for _ in range(5):
        _land(db, uid)
    assert job_slots.active_jobs(db, uid) == 5


def test_cancel_fail_and_stale_release_the_slot(db):
    uid = _user(db)
    first, second = _land(db, uid), _land(db, uid)
    landing.request_cancel(db, first.id)
    db.commit()
    third = _land(db, uid)
    db.execute(update(LandingJob).where(LandingJob.id == second.id).values(status="failed"))
    db.commit()
    fourth = _land(db, uid)

    old = datetime.now(timezone.utc) - job_slots.NO_HEARTBEAT - timedelta(minutes=1)
    db.execute(
        update(LandingJob)
        .where(LandingJob.id.in_([third.id, fourth.id]))
        .values(status="running", created_at=old)
    )
    db.commit()
    assert job_slots.active_jobs(db, uid) == 0
    _land(db, uid)
    _land(db, uid)
    with pytest.raises(RateLimitedError):
        _land(db, uid)


def test_concurrent_submits_only_admit_two(db):
    uid = _user(db)
    engine = create_engine(get_settings().database_url, poolclass=NullPool)
    start = threading.Barrier(6)
    won: list[bool] = []
    errors: list[BaseException] = []

    def one() -> None:
        try:
            with Session(engine) as s:
                start.wait()
                try:
                    _land(s, uid)
                    won.append(True)
                except RateLimitedError:
                    won.append(False)
        except BaseException as exc:
            errors.append(exc)

    threads = [threading.Thread(target=one) for _ in range(6)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    engine.dispose()
    assert errors == [] and won.count(True) == 2
    assert job_slots.active_jobs(db, uid) == 2


def test_scheduler_start_fails_orphaned_jobs_only_when_it_is_alone(db):

    from apps.scheduler.main import fail_orphaned_jobs

    uid = _user(db)

    def running() -> str:
        job = _land(db, uid)
        db.execute(update(LandingJob).where(LandingJob.id == job.id).values(status="running"))
        db.commit()
        return job.id

    engine = create_engine(get_settings().database_url, poolclass=NullPool)
    orphan = running()
    first = fail_orphaned_jobs(engine)
    try:
        failed = db.get(LandingJob, orphan, populate_existing=True)
        assert failed.status == "failed" and failed.file is None
        busy = running()
        second = fail_orphaned_jobs(engine)
        second.close()
        assert db.get(LandingJob, busy, populate_existing=True).status == "running"
    finally:
        first.close()
        engine.dispose()
