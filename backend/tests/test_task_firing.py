from __future__ import annotations

import threading
import uuid
from collections.abc import Iterator
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import create_engine, delete, select, text
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session, sessionmaker

from core.settings import get_settings
from db.task_models import TaskRun, TaskSchedule
from modules.tasks import firing
from modules.tasks.schedules import next_fire
from tests.test_code_repository import default_env  # noqa: F401
from tests.test_model_follow import chain, env  # noqa: F401  pytest

pytestmark = pytest.mark.integration

UTC = timezone.utc


class Space:
    def __init__(self, factory: sessionmaker[Session], tenant: str) -> None:
        self.factory, self.tenant = factory, tenant

    def schedule(self, cron: str, next_fire_at: datetime, **values) -> str:
        schedule_id = str(uuid.uuid4())
        with self.factory.begin() as session:
            session.info["tenant_id"] = self.tenant
            session.add(
                TaskSchedule(
                    id=schedule_id,
                    tenant_id=self.tenant,
                    space_id=None,
                    kind="dataset",
                    target_id=f"fire_{uuid.uuid4().hex[:12]}",
                    tables=[],
                    cron=cron,
                    timezone=values.pop("timezone", "UTC"),
                    enabled=values.pop("enabled", True),
                    next_fire_at=next_fire_at,
                    created_by="alice",
                    updated_by="alice",
                    **values,
                )
            )
        return schedule_id

    def runs(self, schedule_id: str) -> list[TaskRun]:
        with self.factory() as session:
            session.info["tenant_id"] = self.tenant
            return list(
                session.scalars(
                    select(TaskRun)
                    .where(TaskRun.schedule_id == schedule_id)
                    .order_by(TaskRun.scheduled_for)
                )
            )

    def get(self, schedule_id: str) -> TaskSchedule:
        with self.factory() as session:
            session.info["tenant_id"] = self.tenant
            row = session.get(TaskSchedule, schedule_id)
            assert row is not None
            return row


@pytest.fixture
def space() -> Iterator[Space]:
    engine = create_engine(get_settings().database_url)
    factory = sessionmaker(engine, expire_on_commit=False)
    tenant = "fire_" + uuid.uuid4().hex[:10]
    yield Space(factory, tenant)
    with factory.begin() as session:
        session.execute(delete(TaskRun.__table__).where(TaskRun.__table__.c.tenant_id == tenant))
        session.execute(
            delete(TaskSchedule.__table__).where(TaskSchedule.__table__.c.tenant_id == tenant)
        )
    engine.dispose()


def fire(space: Space, now: datetime) -> list[firing.Fired]:
    with space.factory() as session:
        fired = firing.fire_due(session, now)
        session.commit()
    return fired


NOW = datetime(2026, 11, 23, 2, 0, 30, tzinfo=UTC)


def test_两个会话并发触发_同一个计划时间点只有一条执行记录(space: Space) -> None:

    schedule_id = space.schedule("0 2 * * *", datetime(2026, 11, 23, 2, tzinfo=UTC))
    barrier = threading.Barrier(2)
    results: list[list[firing.Fired]] = []
    errors: list[BaseException] = []

    def worker() -> None:
        try:
            with space.factory() as session:
                barrier.wait()
                fired = firing.fire_due(session, NOW)
                session.commit()
            results.append([f for f in fired if f.schedule_id == schedule_id])
        except BaseException as exc:  # noqa: BLE001
            errors.append(exc)

    threads = [threading.Thread(target=worker) for _ in range(2)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(30)
    assert not errors, errors
    runs = space.runs(schedule_id)
    assert [(r.status, r.trigger, r.scheduled_for) for r in runs] == [
        ("queued", "schedule", datetime(2026, 11, 23, 2, tzinfo=UTC))
    ]
    assert sorted(len(r) for r in results) == [0, 1], "只有一个调度器触发了它"
    assert space.get(schedule_id).next_fire_at == datetime(2026, 11, 24, 2, tzinfo=UTC)


def test_另一个调度器正在处理这个计划时_不等它也不重复触发(space: Space) -> None:

    schedule_id = space.schedule("0 2 * * *", datetime(2026, 11, 23, 2, tzinfo=UTC))
    with space.factory() as first:
        fired = firing.fire_due(first, NOW)
        assert [f.schedule_id for f in fired if f.schedule_id == schedule_id] == [schedule_id]
        with space.factory() as second:
            second.execute(text("SET LOCAL lock_timeout = '2s'"))
            try:
                again = firing.fire_due(second, NOW)
            except OperationalError as exc:  # pragma: no cover - 撤掉 SKIP LOCKED 时走到这里
                pytest.fail(f"第二个调度器在第一个的行锁上等住了：{exc}")
            assert [f for f in again if f.schedule_id == schedule_id] == []
            second.commit()
        first.commit()
    assert len(space.runs(schedule_id)) == 1


def test_没拿锁的两个触发同时插同一个计划时间点_唯一约束只放进一条(space: Space) -> None:

    schedule_id = space.schedule("0 2 * * *", datetime(2026, 11, 23, 2, tzinfo=UTC))
    schedules = TaskSchedule.__table__
    barrier = threading.Barrier(2)
    outcomes: list[str] = []

    def worker() -> None:
        with space.factory() as session:
            row = session.execute(select(schedules).where(schedules.c.id == schedule_id)).one()
            barrier.wait()
            try:
                with session.begin_nested():
                    firing._fire_one(session, row, NOW)
                outcomes.append("fired")
            except firing._AlreadyFiredError:
                outcomes.append("already")
            session.commit()

    threads = [threading.Thread(target=worker) for _ in range(2)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(30)
    assert sorted(outcomes) == ["already", "fired"]
    assert len(space.runs(schedule_id)) == 1


def test_停了三个周期再起来_三次都只记错过_不补跑_下一次在未来(space: Space) -> None:

    first = datetime(2026, 11, 23, 0, 0, tzinfo=UTC)
    schedule_id = space.schedule("0 * * * *", first)
    now = datetime(2026, 11, 23, 2, 40, tzinfo=UTC)
    fire(space, now)
    runs = space.runs(schedule_id)
    assert [(r.scheduled_for.hour, r.status, r.trigger) for r in runs] == [
        (0, "missed", "schedule"),
        (1, "missed", "schedule"),
        (2, "missed", "schedule"),
    ]
    assert all(r.finished_at is not None for r in runs)
    assert "不补跑" in (runs[-1].reason or "")
    assert space.get(schedule_id).next_fire_at == datetime(2026, 11, 23, 3, tzinfo=UTC)

    fire(space, now)
    fire(space, now + timedelta(minutes=10))
    assert len(space.runs(schedule_id)) == 3

    fire(space, datetime(2026, 11, 23, 3, 0, 30, tzinfo=UTC))
    last = space.runs(schedule_id)[-1]
    assert (last.scheduled_for.hour, last.status, last.trigger) == (3, "queued", "schedule")


def test_错过太多次_只逐条记最近的二十次_最早那条写明还有多少_准点的那次照常跑(
    space: Space,
) -> None:
    schedule_id = space.schedule("*/10 * * * *", datetime(2026, 11, 22, 0, 0, tzinfo=UTC))
    now = datetime(2026, 11, 23, 0, 5, tzinfo=UTC)
    fire(space, now)
    runs = space.runs(schedule_id)
    missed = [r for r in runs if r.status == "missed"]
    queued = [r for r in runs if r.status == "queued"]
    assert len(missed) == firing.MISSED_RECORDED and len(queued) == 1
    assert queued[0].scheduled_for == datetime(2026, 11, 23, 0, 0, tzinfo=UTC)
    assert queued[0].trigger == "schedule"
    omitted = 145 - 1 - firing.MISSED_RECORDED
    assert f"还有 {omitted} 次错过" in (missed[0].reason or ""), missed[0].reason
    assert space.get(schedule_id).next_fire_at == datetime(2026, 11, 23, 0, 10, tzinfo=UTC)


def test_准点触发的照常跑_晚了五分钟以上才发现的记成错过_不补跑(space: Space) -> None:
    on_time = space.schedule("0 2 * * *", datetime(2026, 11, 23, 2, tzinfo=UTC))
    late = space.schedule("0 1 * * *", datetime(2026, 11, 23, 1, tzinfo=UTC))
    fire(space, NOW)
    assert [(r.status, r.trigger) for r in space.runs(on_time)] == [("queued", "schedule")]
    assert [r.status for r in space.runs(late)] == ["missed"]


def test_暂停的计划不触发(space: Space) -> None:
    schedule_id = space.schedule("0 * * * *", datetime(2026, 11, 23, 0, tzinfo=UTC), enabled=False)
    fire(space, NOW)
    assert space.runs(schedule_id) == []
    assert space.get(schedule_id).next_fire_at == datetime(2026, 11, 23, 0, tzinfo=UTC)


def test_上一次还在跑_这一次记跳过_连续跳过有计数_真正开跑一次清零(space: Space) -> None:
    schedule_id = space.schedule("0 * * * *", datetime(2026, 11, 23, 0, tzinfo=UTC))
    fire(space, datetime(2026, 11, 23, 0, 0, 5, tzinfo=UTC))
    (first,) = space.runs(schedule_id)
    assert first.status == "queued"
    fire(space, datetime(2026, 11, 23, 1, 0, 5, tzinfo=UTC))
    fire(space, datetime(2026, 11, 23, 2, 0, 5, tzinfo=UTC))
    runs = space.runs(schedule_id)
    assert [r.status for r in runs] == ["queued", "skipped", "skipped"]
    assert first.id in (runs[1].reason or "") and "已连续跳过 2 次" in (runs[2].reason or "")
    assert space.get(schedule_id).consecutive_skips == 2

    with space.factory.begin() as session:
        session.info["tenant_id"] = space.tenant
        session.get(TaskRun, first.id).status = "succeeded"
    fire(space, datetime(2026, 11, 23, 3, 0, 5, tzinfo=UTC))
    assert [r.status for r in space.runs(schedule_id)][-1] == "queued"
    assert space.get(schedule_id).consecutive_skips == 0


def test_计划时区是上海_按上海时间触发(space: Space) -> None:
    schedule_id = space.schedule(
        "0 2 * * *", next_fire("0 2 * * *", "Asia/Shanghai", NOW), timezone="Asia/Shanghai"
    )
    upcoming = space.get(schedule_id).next_fire_at
    assert upcoming == datetime(2026, 11, 23, 18, tzinfo=UTC)
    fire(space, upcoming - timedelta(seconds=1))
    assert space.runs(schedule_id) == []
    fire(space, upcoming + timedelta(seconds=3))
    assert [r.scheduled_for for r in space.runs(schedule_id)] == [upcoming]
    assert space.get(schedule_id).next_fire_at == datetime(2026, 11, 24, 18, tzinfo=UTC)


def test_下一次时间是空的计划_从现在起补上_不补过去的(space: Space) -> None:

    schedule_id = space.schedule("0 * * * *", None)  # type: ignore[arg-type]
    fire(space, NOW)
    assert space.runs(schedule_id) == []
    assert space.get(schedule_id).next_fire_at == datetime(2026, 11, 23, 3, tzinfo=UTC)


def test_处理计划时出错_那个计划时间点记一条失败_下一次时间按计划从现在往后算(
    space: Space, monkeypatch
) -> None:

    now = datetime(2026, 11, 23, 10, 2, tzinfo=UTC)
    sid = space.schedule("0 * * * *", datetime(2026, 11, 23, 10, 0, tzinfo=UTC))

    def boom(*_a, **_k):
        raise RuntimeError("生成执行图出错（模拟）")

    monkeypatch.setattr(firing, "_plan", boom)
    fire(space, now)
    runs = space.runs(sid)
    assert [(r.status, r.scheduled_for) for r in runs] == [
        ("failed", datetime(2026, 11, 23, 10, 0, tzinfo=UTC))
    ], [(r.status, r.scheduled_for) for r in runs]
    assert "生成执行图出错" in (runs[0].reason or "")
    assert space.get(sid).next_fire_at == datetime(2026, 11, 23, 11, 0, tzinfo=UTC)


def test_这个计划时间点已有记录_也前移下一次时间_不每轮重复撞(space: Space) -> None:

    now = datetime(2026, 11, 23, 10, 3, tzinfo=UTC)
    slot = datetime(2026, 11, 23, 10, 0, tzinfo=UTC)
    sid = space.schedule("0 * * * *", slot)
    fire(space, now)
    with space.factory.begin() as session:
        session.info["tenant_id"] = space.tenant
        session.get(TaskSchedule, sid).next_fire_at = slot
    fire(space, now)
    assert len(space.runs(sid)) == 1
    assert space.get(sid).next_fire_at == datetime(2026, 11, 23, 11, 0, tzinfo=UTC)


def test_环境里没有要生成数据的数据集_记成跳过不是失败_不发告警也不算连续跳过(
    space: Space, monkeypatch
) -> None:

    from core.settings import get_settings as settings
    from modules.tasks import alerting, graph

    def empty(*_a, **_k):
        raise graph.NothingToRefreshError("这个环境里没有要生成数据的数据集")

    monkeypatch.setattr(firing, "_plan", empty)
    sid = space.schedule("0 * * * *", datetime(2026, 11, 23, 10, 0, tzinfo=UTC))
    fire(space, datetime(2026, 11, 23, 10, 1, tzinfo=UTC))
    fire(space, datetime(2026, 11, 23, 11, 1, tzinfo=UTC))
    runs = space.runs(sid)
    assert [(r.status, (r.plan or {}).get("nothing_to_do")) for r in runs] == [
        ("skipped", True),
        ("skipped", True),
    ]
    assert "没有要生成数据的数据集" in (runs[0].reason or "")
    assert space.get(sid).consecutive_skips == 0
    assert space.get(sid).next_fire_at == datetime(2026, 11, 23, 12, 0, tzinfo=UTC)
    alerting.collect(
        space.factory,
        settings(),
        datetime(2026, 11, 23, 11, 2, tzinfo=UTC),
        only={r.id for r in runs},
    )
    assert space.get(sid).alert_state in (None, "ok"), "不是故障：不进失败 / 没执行的告警状态"


def test_环境级计划_没有数据集时抛的是没东西可做(chain) -> None:  # noqa: F811

    from db.code_models import CodeEnvironment, CodeRepo
    from modules.tasks import graph

    with chain.env.factory() as session:
        session.info["tenant_id"] = chain.env.tenant
        env = session.scalar(
            select(CodeEnvironment)
            .join(CodeRepo, CodeRepo.id == CodeEnvironment.repo_id)
            .where(CodeRepo.space_id == chain.env.sid, CodeEnvironment.name == "production")
        )
        assert env is not None
        with pytest.raises(graph.NothingToRefreshError):
            graph.plan(
                session,
                TaskSchedule(
                    kind="environment", target_id=env.id, tenant_id=env.tenant_id, after=[]
                ),
            )
