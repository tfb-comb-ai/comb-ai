from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest

from tests.test_api import api_env  # noqa: F401
from tests.test_collection_builds import A, World, world  # noqa: F401

pytestmark = pytest.mark.integration


def _app(world: World):  # noqa: F811
    from apps.scheduler.main import SchedulerApp
    from core.settings import get_settings

    app = SchedulerApp.__new__(SchedulerApp)
    app.session_factory = world.factory
    app.settings = get_settings()
    return app


def test_预览不排在构建后面(world: World) -> None:  # noqa: F811
    from modules.data_platform import collection_jobs

    world.create(A)
    world.publish()
    with world.factory() as s:
        preview = collection_jobs.enqueue(
            s, collection_id=world.cid, kind="preview", table_id="a", actor_id="tester"
        )
        s.commit()
        picked = collection_jobs.claim_next(s)
        assert picked is not None and picked.id == preview.id
        s.rollback()


def test_同一数据集同时只跑一个构建(world: World) -> None:  # noqa: F811
    from apps.scheduler.main import reachable_for_job
    from core.settings import get_settings
    from db.models import CollectionJob
    from modules.data_platform import collection_builds, collection_jobs

    world.create(A)
    world.publish()
    world.run()
    first, second = world.refresh(None), world.refresh(None)
    with world.factory() as s:
        claimed = collection_jobs.claim_next_build(s)
        s.commit()
    assert claimed.id == first
    with world.factory() as s:
        assert collection_jobs.claim_next_build(s) is None
        s.rollback()

    with world.factory() as s:
        reachable = reachable_for_job(s, s.get(CollectionJob, first))
    collection_builds.run_build(
        first, world.factory, data_root=get_settings().data_root, reachable_space_ids=reachable
    )
    world.run()
    assert world.job(first).status == "success"
    assert world.job(second).status == "success"


def test_心跳过期的构建被收回(world: World) -> None:  # noqa: F811
    from db.models import CollectionJob, CollectionSnapshot
    from modules.data_platform import collection_jobs

    world.create(A)
    job_id = world.publish()
    stale = datetime.now(timezone.utc) - timedelta(minutes=5)
    with world.factory() as s:
        job = s.get(CollectionJob, job_id)
        snap = CollectionSnapshot(
            collection_id=world.cid,
            number=1,
            definition_revision=1,
            trigger="publish",
            status="building",
            job_id=job_id,
        )
        s.add(snap)
        s.flush()
        job.status, job.heartbeat_at, job.snapshot_id = "running", stale, snap.id
        s.commit()
    with world.factory() as s:
        assert collection_jobs.reclaim_stale_builds(s, now=datetime.now(timezone.utc)) >= 1
        s.commit()
    done = world.job(job_id)
    assert done.status == "failed" and done.error == "执行中断，请重试"
    assert world.snapshots()[-1].status == "failed"
    from modules.data_platform import collection_snapshots

    with world.factory() as s:
        [record] = collection_snapshots.list_records(s, world.cid)
    assert (record.failed_tables, record.error) == ({}, "执行中断，请重试")
    world.publish()
    world.run()
    assert world.snapshots()[-1].status == "ready"


def test_构建池按数据集互斥且跑完腾位(world: World, api_env) -> None:  # noqa: F811
    from concurrent.futures import ThreadPoolExecutor, wait

    other = World(api_env)
    try:
        world.create(A)
        world.publish()
        world.run()
        other.create(A)
        other.publish()
        other.run()

        from db.models import CollectionJob as _Job

        j1 = world.refresh(None)
        with world.factory() as session:
            session.get(_Job, j1).status = "running"
            session.commit()
        j2 = world.refresh(None)
        with world.factory() as session:
            session.get(_Job, j1).status = "queued"
            session.commit()
        assert j1 != j2
        k1 = other.refresh(None)

        from db.models import CollectionJob
        from modules.governance.collection_execution import record_identity
        from modules.governance.tokens import Principal

        with world.factory() as session:
            for job_id in (j1, j2, k1):
                record_identity(
                    session,
                    Principal(actor_type="user", actor_id="tester", role="admin"),
                    session.get(CollectionJob, job_id),
                )
            session.commit()
        app = _app(world)
        app._builds = {}
        app._build_workers = ThreadPoolExecutor(2)
        app.drain_collection_builds()
        assert set(app._builds) == {j1, k1}
        wait(list(app._builds.values()))
        app.drain_collection_builds()
        assert j2 in app._builds
        wait(list(app._builds.values()))
        assert all(w.job(j).status == "success" for w, j in ((world, j1), (world, j2), (other, k1)))
    finally:
        from sqlalchemy import delete

        from db.models import AuditLog

        with world.factory() as session:
            session.execute(delete(AuditLog).where(AuditLog.resource.in_([world.cid, other.cid])))
            session.commit()
        other.cleanup()


def test_scheduler_回收心跳过期的构建(world: World) -> None:  # noqa: F811
    from db.models import CollectionJob

    world.create(A)
    job_id = world.publish()
    with world.factory() as s:
        job = s.get(CollectionJob, job_id)
        job.status = "running"
        job.heartbeat_at = datetime.now(timezone.utc) - timedelta(minutes=5)
        s.commit()
    _app(world).reclaim_collection_builds()
    done = world.job(job_id)
    assert done.status == "failed" and done.error == "执行中断，请重试"
