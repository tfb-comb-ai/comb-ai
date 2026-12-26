from __future__ import annotations

import threading
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import func, select, update

from contracts.task import TaskScheduleSave
from db.models import CollectionJob, DatasetCollection
from db.task_models import TaskRun, TaskRunEvent, TaskRunNode, TaskSchedule
from modules.semantic_models import service as models
from modules.tasks import executor, firing, records, schedules
from tests.test_code_deploy import codes
from tests.test_code_repository import default_env  # noqa: F401
from tests.test_model_follow import (
    build_queued,
    chain,  # noqa: F401  pytest
    env,  # noqa: F401
    held,
    live,
    publish,
    version_of,
    write_source,
)

pytestmark = pytest.mark.integration

UTC = timezone.utc


def plan_schedule(chain, target: str | None = None, **options) -> str:  # noqa: F811

    sales = target or codes(chain.env)[0]
    cron = "0 * * * *"
    with chain.env.factory.begin() as session:
        session.info["tenant_id"] = chain.env.tenant
        collection = session.get(DatasetCollection, sales)
        row = schedules.save(
            session,
            kind="dataset",
            target_id=sales,
            tenant_id=collection.tenant_id,
            space_id=collection.space_id,
            body=TaskScheduleSave(cron=cron, timezone="UTC", **options),
            actor_id="owner",
        )

        now = datetime.now(UTC)
        latest = schedules.next_fire(cron, "UTC", now - timedelta(hours=1))
        row.next_fire_at = max(now - timedelta(seconds=30), latest)
        return row.id


def fire_own(chain, schedule_id: str) -> str:  # noqa: F811
    with chain.env.factory() as session:
        fired = firing.fire_due(session, datetime.now(UTC))
        session.commit()
    (run_id,) = [f.run_id for f in fired if f.schedule_id == schedule_id and f.status == "queued"]
    return run_id


def advance(chain, run_id: str, now: datetime | None = None) -> int:  # noqa: F811
    return executor.advance(chain.env.factory, chain.settings, now, only={run_id})


def run_of(chain, run_id: str) -> TaskRun:  # noqa: F811
    with chain.env.factory() as session:
        session.info["tenant_id"] = chain.env.tenant
        return session.get(TaskRun, run_id)


def nodes_of(chain, run_id: str) -> dict[str, TaskRunNode]:  # noqa: F811
    with chain.env.factory() as session:
        session.info["tenant_id"] = chain.env.tenant
        return {
            n.kind: n
            for n in session.scalars(select(TaskRunNode).where(TaskRunNode.run_id == run_id))
        }


def jobs_of(chain, run_id: str) -> list[CollectionJob]:  # noqa: F811
    with chain.env.factory() as session:
        return list(
            session.scalars(
                select(CollectionJob)
                .where(CollectionJob.task_run_id == run_id)
                .order_by(CollectionJob.created_at)
            )
        )


def events_of(chain, run_id: str) -> list[str]:  # noqa: F811
    with chain.env.factory() as session:
        session.info["tenant_id"] = chain.env.tenant
        return list(
            session.scalars(
                select(TaskRunEvent.message)
                .where(TaskRunEvent.run_id == run_id)
                .order_by(TaskRunEvent.id)
            )
        )


def set_job(chain, job_id: str, **values) -> None:  # noqa: F811
    with chain.env.factory.begin() as session:
        session.execute(update(CollectionJob).where(CollectionJob.id == job_id).values(**values))


def started_at(chain, run_id: str) -> datetime:  # noqa: F811
    started = run_of(chain, run_id).started_at
    assert started is not None
    return started


def test_到点触发_执行器推进到模型切到新数据_中途丢掉执行器接着推进不重复入队(chain) -> None:  # noqa: F811

    live(chain)
    first = held(chain)
    write_source(chain, "99.00")
    schedule_id = plan_schedule(chain)
    run_id = fire_own(chain, schedule_id)
    assert run_of(chain, run_id).status == "queued"
    advance(chain, run_id)
    [job] = jobs_of(chain, run_id)
    assert job.status == "queued" and job.trigger == "schedule"
    nodes = nodes_of(chain, run_id)
    assert (nodes["dataset"].status, nodes["dataset"].attempt) == ("running", 1)
    assert nodes["dataset"].job_id == job.id and nodes["models"].status == "pending"

    set_job(chain, job.id, status="running")
    for _ in range(3):
        advance(chain, run_id)
    assert [j.id for j in jobs_of(chain, run_id)] == [job.id]
    set_job(chain, job.id, status="queued")
    build_queued(chain)
    advance(chain, run_id)
    nodes = nodes_of(chain, run_id)
    assert nodes["dataset"].status == "succeeded", nodes["dataset"].error

    job = jobs_of(chain, run_id)[0]
    assert job.status == "success" and job.follow is None
    assert (
        nodes["models"].status == "waiting" and "副本还没发布" in nodes["models"].detail["waiting"]
    )
    assert held(chain) == first, "副本没齐之前模型不动"
    publish(chain, job.id)
    advance(chain, run_id)
    run = run_of(chain, run_id)
    assert run.status == "succeeded", run.reason
    nodes = nodes_of(chain, run_id)
    _, finance = codes(chain.env)
    assert [(m["model_id"], m["status"]) for m in nodes["models"].detail["models"]] == [
        (finance, "advanced")
    ]
    assert held(chain) == {"orders": version_of(chain, job.id)}
    assert len(jobs_of(chain, run_id)) == 1
    messages = events_of(chain, run_id)
    assert messages[0].startswith("定时触发") and messages[-1] == "执行成功"
    assert any("已入队构建作业" in m for m in messages)
    assert advance(chain, run_id) == 0, "结束了的执行不再推进"


def test_入队之后提交之前进程被杀_没有孤儿作业_下一轮只入队一单(chain, monkeypatch) -> None:  # noqa: F811

    live(chain)
    schedule_id = plan_schedule(chain, retry_max=1)
    run_id = fire_own(chain, schedule_id)
    original = records.event

    def crash(session, run, node_key, level, message, **kwargs):
        if "已入队构建作业" in message:
            raise RuntimeError("进程被杀（模拟）")
        return original(session, run, node_key, level, message, **kwargs)

    monkeypatch.setattr(records, "event", crash)
    t0 = datetime.now(UTC)
    advance(chain, run_id, t0)
    assert jobs_of(chain, run_id) == [], "入队和记下作业编号一起回滚，没有孤儿作业"

    assert "进程被杀" in (nodes_of(chain, run_id)["dataset"].error or "")
    monkeypatch.setattr(records, "event", original)
    advance(chain, run_id, t0 + timedelta(seconds=301))
    assert len(jobs_of(chain, run_id)) == 1


def test_没设重试次数_出错一次就失败_不自己再跑(chain, monkeypatch) -> None:  # noqa: F811

    live(chain)
    run_id = fire_own(chain, plan_schedule(chain))
    original = records.event

    def crash(session, run, node_key, level, message, **kwargs):
        if "已入队构建作业" in message:
            raise RuntimeError("进程被杀（模拟）")
        return original(session, run, node_key, level, message, **kwargs)

    monkeypatch.setattr(records, "event", crash)
    t0 = datetime.now(UTC)
    advance(chain, run_id, t0)
    monkeypatch.setattr(records, "event", original)
    advance(chain, run_id, t0 + timedelta(hours=1))
    assert jobs_of(chain, run_id) == [], "没设重试：出错之后不再入队"
    assert nodes_of(chain, run_id)["dataset"].status == "failed"
    with chain.env.factory() as session:
        session.info["tenant_id"] = chain.env.tenant
        assert session.get(TaskRun, run_id).status == "failed"


def test_两个调度器同时推进同一条执行_只入队一单构建(chain) -> None:  # noqa: F811

    live(chain)
    run_id = fire_own(chain, plan_schedule(chain))
    barrier = threading.Barrier(2)
    errors: list[BaseException] = []

    def worker() -> None:
        try:
            barrier.wait()
            advance(chain, run_id)
        except BaseException as exc:  # noqa: BLE001
            errors.append(exc)

    threads = [threading.Thread(target=worker) for _ in range(2)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(60)
    assert not errors, errors
    assert len(jobs_of(chain, run_id)) == 1


def test_构建失败按间隔重试_同一条执行记录里尝试次数加一_用尽了执行失败模型不动(chain) -> None:  # noqa: F811
    live(chain)
    first = held(chain)
    run_id = fire_own(chain, plan_schedule(chain, retry_max=2, retry_interval_seconds=300))
    advance(chain, run_id)
    begun = started_at(chain, run_id)
    for attempt in (1, 2, 3):
        [*_, job] = jobs_of(chain, run_id)
        assert nodes_of(chain, run_id)["dataset"].attempt == attempt
        set_job(chain, job.id, status="failed", error=f"第 {attempt} 次构建炸了")
        failed_at = begun + timedelta(minutes=10 * attempt)
        advance(chain, run_id, failed_at)
        node = nodes_of(chain, run_id)["dataset"]
        if attempt < 3:
            assert node.status == "waiting" and node.next_attempt_at == failed_at + timedelta(
                seconds=300
            )
            advance(chain, run_id, failed_at + timedelta(seconds=299))
            assert len(jobs_of(chain, run_id)) == attempt, "退避期间不重新入队"
            advance(chain, run_id, failed_at + timedelta(seconds=300))
            assert len(jobs_of(chain, run_id)) == attempt + 1
    run = run_of(chain, run_id)
    nodes = nodes_of(chain, run_id)
    assert run.status == "failed" and "第 3 次构建炸了" in (run.reason or "")
    assert nodes["dataset"].status == "failed" and "已试 3 次" in events_of(chain, run_id)[-3]
    assert [a["error"] for a in nodes["dataset"].detail["attempts"]] == [
        "构建失败：第 1 次构建炸了",
        "构建失败：第 2 次构建炸了",
        "构建失败：第 3 次构建炸了",
    ]
    assert nodes["models"].status == "blocked", "上游没成功，模型节点不执行"
    with chain.env.factory() as session:
        assert session.scalar(select(func.count()).where(TaskRun.retry_of == run_id)) == 0
    assert held(chain) == first


def test_失败一次重试成功_执行成功(chain) -> None:  # noqa: F811
    live(chain)
    run_id = fire_own(chain, plan_schedule(chain, retry_max=1, retry_interval_seconds=60))
    advance(chain, run_id)
    [job] = jobs_of(chain, run_id)
    set_job(chain, job.id, status="failed", error="一时连不上")
    now = started_at(chain, run_id) + timedelta(minutes=1)
    advance(chain, run_id, now)
    advance(chain, run_id, now + timedelta(seconds=60))
    second = jobs_of(chain, run_id)[-1]
    assert second.id != job.id
    build_queued(chain)
    publish(chain, second.id)
    advance(chain, run_id)
    advance(chain, run_id)
    assert run_of(chain, run_id).status == "succeeded", run_of(chain, run_id).reason
    assert nodes_of(chain, run_id)["dataset"].attempt == 2


def test_入队每轮都抛意外错误_按重试规则记失败的尝试_用尽了执行失败(chain, monkeypatch) -> None:  # noqa: F811

    from modules.data_platform import collection_jobs

    live(chain)
    run_id = fire_own(chain, plan_schedule(chain, retry_max=1, retry_interval_seconds=60))

    def boom(*_a, **_k):
        raise RuntimeError("定义校验出错（模拟）")

    monkeypatch.setattr(collection_jobs, "enqueue_refresh", boom)
    t0 = datetime.now(UTC)
    advance(chain, run_id, t0)
    node = nodes_of(chain, run_id)["dataset"]
    assert run_of(chain, run_id).status == "running", "开始时间要留下"
    assert node.status == "waiting" and "定义校验出错" in (node.error or ""), node.error
    advance(chain, run_id, t0 + timedelta(seconds=61))
    run = run_of(chain, run_id)
    assert run.status == "failed", (run.status, run.reason)
    assert "定义校验出错" in (run.reason or "")
    assert jobs_of(chain, run_id) == []


def test_推进本身每轮都崩_连续出错到上限执行失败_不永远挂着(chain, monkeypatch) -> None:  # noqa: F811

    live(chain)
    run_id = fire_own(chain, plan_schedule(chain))

    def boom(*_a, **_k):
        raise RuntimeError("推进时出错（模拟）")

    monkeypatch.setattr(executor, "_step_run", boom)
    for _ in range(executor.MAX_CRASHES):
        advance(chain, run_id)
    run = run_of(chain, run_id)
    assert run.status == "failed", (run.status, run.waiting)
    assert "推进时出错" in (run.reason or ""), run.reason


def test_推进本身每轮都崩_从建立时间算起超时也收尾(chain, monkeypatch) -> None:  # noqa: F811
    live(chain)
    run_id = fire_own(chain, plan_schedule(chain, timeout_seconds=600))
    monkeypatch.setattr(executor, "_step_run", lambda *_a, **_k: 1 / 0)
    created = run_of(chain, run_id).created_at
    advance(chain, run_id, created + timedelta(seconds=601))
    run = run_of(chain, run_id)
    assert run.status == "failed" and "超时" in (run.reason or ""), (run.status, run.reason)


def test_整次执行超时_取消在跑的构建_执行失败(chain) -> None:  # noqa: F811
    live(chain)
    run_id = fire_own(chain, plan_schedule(chain, timeout_seconds=600))
    advance(chain, run_id)
    [job] = jobs_of(chain, run_id)
    late = started_at(chain, run_id) + timedelta(seconds=601)
    advance(chain, run_id, late)
    run = run_of(chain, run_id)
    assert run.status == "failed" and "超时（10 分钟）" in (run.reason or ""), run.reason
    assert jobs_of(chain, run_id)[0].status == "cancelled", "排着队的构建直接取消"
    nodes = nodes_of(chain, run_id)
    assert nodes["dataset"].status == "failed" and nodes["models"].status == "skipped"


def test_取消_等在跑的构建停下再收尾(chain) -> None:  # noqa: F811
    live(chain)
    run_id = fire_own(chain, plan_schedule(chain))
    advance(chain, run_id)
    [job] = jobs_of(chain, run_id)
    set_job(chain, job.id, status="running")
    with chain.env.factory.begin() as session:
        session.info["tenant_id"] = chain.env.tenant
        session.get(TaskRun, run_id).cancel_requested = True
    advance(chain, run_id)
    assert jobs_of(chain, run_id)[0].cancel_requested, "在跑的构建走现有的取消"
    assert run_of(chain, run_id).status == "running", "构建还没停下"
    set_job(chain, job.id, status="cancelled", error="已取消")
    advance(chain, run_id)
    run = run_of(chain, run_id)
    assert run.status == "cancelled"
    assert nodes_of(chain, run_id)["models"].status == "skipped"


def test_构建成功但模型结构检查不过_执行失败_节点上写明原因_模型不动(chain) -> None:  # noqa: F811
    import pyarrow as pa

    live(chain)
    first = held(chain)
    write_source(chain, "7.00", kind=pa.decimal128(20, 4))
    run_id = fire_own(chain, plan_schedule(chain))
    advance(chain, run_id)
    build_queued(chain)
    advance(chain, run_id)
    publish(chain, jobs_of(chain, run_id)[0].id)
    advance(chain, run_id)
    run = run_of(chain, run_id)
    node = nodes_of(chain, run_id)["models"]
    assert run.status == "failed" and node.status == "failed"
    assert "模型切换失败" in node.error and "amount" in node.error, node.error
    assert held(chain) == first


def test_跟随说没变但模型其实还在旧版本_终点核对不过_执行失败(chain, monkeypatch) -> None:  # noqa: F811
    live(chain)
    write_source(chain, "99.00")
    run_id = fire_own(chain, plan_schedule(chain))
    advance(chain, run_id)
    build_queued(chain)
    publish(chain, jobs_of(chain, run_id)[0].id)
    _, finance = codes(chain.env)
    monkeypatch.setattr(
        models,
        "_advance",
        lambda *_a, **_k: models.ModelFollow(model_id=finance, status="unchanged"),
    )
    advance(chain, run_id)
    advance(chain, run_id)
    node = nodes_of(chain, run_id)["models"]
    assert run_of(chain, run_id).status == "failed"
    assert "还在读第 1 版，没有切到第 2 版" in (node.error or ""), node.error


def test_执行中的数据集_兜底扫不替执行器切模型(chain) -> None:  # noqa: F811

    from tests.test_model_follow import scheduler

    live(chain)
    first = held(chain)
    write_source(chain, "99.00")
    run_id = fire_own(chain, plan_schedule(chain))
    advance(chain, run_id)
    build_queued(chain)
    publish(chain, jobs_of(chain, run_id)[0].id)
    scheduler(chain).refresh_published_models()
    assert held(chain) == first
    advance(chain, run_id)
    assert run_of(chain, run_id).status == "succeeded"
    assert held(chain) != first


def test_执行失败后_它构建出的那一版兜底扫不替它切_下一次普通刷新成功才跟上(chain) -> None:  # noqa: F811

    from tests.test_model_follow import refresh, scheduler

    live(chain)
    first = held(chain)
    write_source(chain, "99.00")
    run_id = fire_own(chain, plan_schedule(chain, timeout_seconds=600))
    advance(chain, run_id)
    build_queued(chain)
    advance(chain, run_id)
    late = started_at(chain, run_id) + timedelta(seconds=601)
    advance(chain, run_id, late)
    run = run_of(chain, run_id)
    assert run.status == "failed", (run.status, run.reason)
    assert "模型没有切换" in (run.reason or ""), run.reason
    publish(chain, jobs_of(chain, run_id)[0].id)
    scheduler(chain).refresh_published_models()
    assert held(chain) == first, "失败的执行产出的版本，兜底扫不能替它切"

    write_source(chain, "77.00")
    job_id = refresh(chain)
    publish(chain, job_id)
    app = scheduler(chain)
    for _ in range(3):
        app.follow_collection_refreshes()
    assert held(chain) != first


def test_执行器的作业不和手动刷新互相复用(chain) -> None:  # noqa: F811

    from modules.data_platform import collection_jobs

    live(chain)
    run_id = fire_own(chain, plan_schedule(chain))
    advance(chain, run_id)
    [mine] = jobs_of(chain, run_id)
    sales, _ = codes(chain.env)
    with chain.env.factory.begin() as session:
        session.info["tenant_id"] = chain.env.tenant
        manual = collection_jobs.enqueue_refresh(
            session, collection_id=sales, actor_id="owner", trigger="manual", tables=None
        )
        assert manual.id != mine.id and manual.task_run_id is None


def test_入队失败_记错误日志写明数据集和原因_不重试(chain, monkeypatch) -> None:  # noqa: F811
    from unittest.mock import Mock

    live(chain)
    sales, _ = codes(chain.env)
    schedule_id = plan_schedule(chain)
    with chain.env.factory.begin() as session:
        session.info["tenant_id"] = chain.env.tenant
        session.get(TaskSchedule, schedule_id).tables = ["nope"]
    run_id = fire_own(chain, schedule_id)
    logger = Mock()
    monkeypatch.setattr(executor, "logger", logger)
    advance(chain, run_id)
    event, fields = logger.error.call_args_list[0].args[0], logger.error.call_args_list[0].kwargs
    assert event == "dataset_schedule_failed" and fields["collection_id"] == sales
    assert fields["task_run_id"] == run_id and "nope" in fields["reason"]
    run = run_of(chain, run_id)
    assert run.status == "failed" and "nope" in (run.reason or "")
    assert nodes_of(chain, run_id)["dataset"].attempt == 0, "确定性的错不重试"


def test_数据集在回收站里_这次失败定时保留_恢复后照常(chain, monkeypatch) -> None:  # noqa: F811
    from unittest.mock import Mock

    live(chain)
    sales, _ = codes(chain.env)
    table = DatasetCollection.__table__
    schedule_id = plan_schedule(chain)
    run_id = fire_own(chain, schedule_id)
    logger = Mock()
    monkeypatch.setattr(executor, "logger", logger)
    try:
        with chain.env.factory.begin() as session:
            session.execute(
                update(table).where(table.c.id == sales).values(deleted_at=table.c.created_at)
            )
        advance(chain, run_id)
    finally:
        with chain.env.factory.begin() as session:
            session.execute(update(table).where(table.c.id == sales).values(deleted_at=None))
    assert run_of(chain, run_id).status == "failed"
    assert "回收站" in (run_of(chain, run_id).reason or "")
    logger.warning.assert_not_called()
    assert logger.error.call_args_list[0].args[0] == "dataset_schedule_failed"
    with chain.env.factory() as session:
        session.info["tenant_id"] = chain.env.tenant
        assert session.get(TaskSchedule, schedule_id) is not None, "回收站里的数据集，定时不能删"


def test_数据集已不存在_定时删掉并记一条_执行记录留着(chain, monkeypatch) -> None:  # noqa: F811
    from unittest.mock import Mock

    from tests.test_task_firing import Space

    gone = "gone_" + chain.source[-10:]
    space = Space(chain.env.factory, chain.env.tenant)
    schedule_id = space.schedule("0 * * * *", datetime.now(UTC) - timedelta(minutes=1))
    with chain.env.factory.begin() as session:
        session.info["tenant_id"] = chain.env.tenant
        row = session.get(TaskSchedule, schedule_id)
        row.target_id, row.space_id = gone, chain.env.sid
    run_id = fire_own(chain, schedule_id)
    logger = Mock()
    monkeypatch.setattr(executor, "logger", logger)
    advance(chain, run_id)
    assert logger.warning.call_args.args[0] == "dataset_schedule_removed"
    assert logger.warning.call_args.kwargs["collection_id"] == gone
    with chain.env.factory() as session:
        session.info["tenant_id"] = chain.env.tenant
        assert session.get(TaskSchedule, schedule_id) is None
        run = session.get(TaskRun, run_id)
        assert run.status == "failed" and run.schedule_id is None and run.target_id == gone


def tasks(chain, method: str, path: str, user: str = "owner", **kwargs):  # noqa: F811
    env = chain.env  # noqa: F811
    return env.client.request(
        method, f"/api/v1/spaces/{env.sid}/tasks{path}", headers=env.auth(user), **kwargs
    )


def test_立即运行_要运行数据集的权限_同一单没结束时再点返回那一单(chain) -> None:  # noqa: F811
    from tests.test_code_apply_dataset import grant_role

    live(chain)
    schedule_id = plan_schedule(chain)
    assert tasks(chain, "POST", f"/schedules/{schedule_id}/run", "writer").status_code == 403
    foreign = chain.env.client.post(
        f"/api/v1/spaces/{chain.env.sid}/tasks/schedules/{schedule_id}/run",
        headers=chain.env.auth("owner", other_tenant=True),
    )
    assert foreign.status_code == 404, "别的租户连存在都不承认"
    grant_role(chain.env, "writer", "data_analyst")
    first = tasks(chain, "POST", f"/schedules/{schedule_id}/run", "writer")
    assert first.status_code == 202, first.text
    again = tasks(chain, "POST", f"/schedules/{schedule_id}/run", "writer")
    assert again.json()["id"] == first.json()["id"], "还没结束：返回那一单，不排第二单"
    run = first.json()
    assert (run["trigger"], run["status"], run["actor_id"]) == ("manual", "queued", "writer")
    advance(chain, run["id"])
    [job] = jobs_of(chain, run["id"])
    assert job.actor_id == "writer"


def test_立即运行按发起人本人授权读来源_不走定时那套按空间的授权(chain) -> None:  # noqa: F811

    from tests.test_code_apply_dataset import grant_role

    live(chain)
    schedule_id = plan_schedule(chain)
    grant_role(chain.env, "writer", "data_analyst")
    started = tasks(chain, "POST", f"/schedules/{schedule_id}/run", "writer")
    assert started.status_code == 202, started.text
    run_id = started.json()["id"]
    advance(chain, run_id)
    [job] = jobs_of(chain, run_id)
    assert (job.trigger, job.actor_id) == ("manual", "writer"), (job.trigger, job.actor_id)
    grant_role(chain.env, "writer", "report_viewer")
    build_queued(chain)
    assert jobs_of(chain, run_id)[0].status == "failed", "构建开始时按本人复查，没有权限就不读来源"


def test_旧接口改表_已有计划的时区和设置不变_环境计划也不丢设置(chain) -> None:  # noqa: F811

    from contracts.dataset_collection import CollectionScheduleSave
    from db.code_models import CodeEnvironment

    live(chain)
    sales, _ = codes(chain.env)
    plan_schedule(chain, retry_max=3, timeout_seconds=1800)
    with chain.env.factory.begin() as session:
        session.info["tenant_id"] = chain.env.tenant
        row = schedules.find(session, "dataset", sales)
        row.timezone, row.cron = "Asia/Shanghai", "0 2 * * *"
        collection = session.get(DatasetCollection, sales)
        schedules.dataset_save(
            session, collection, "owner", CollectionScheduleSave(cron="0 3 * * *", tables=[])
        )
        row = schedules.find(session, "dataset", sales)
        assert (row.timezone, row.retry_max, row.timeout_seconds) == ("Asia/Shanghai", 3, 1800)

        env = session.scalar(
            select(CodeEnvironment).where(CodeEnvironment.tenant_id == chain.env.tenant).limit(1)
        )
        kwargs = dict(
            environment_id=env.id,
            tenant_id=env.tenant_id,
            space_id=chain.env.sid,
            actor_id="owner",
            owner=None,
        )
        schedules.environment_save(session, cron="0 4 * * *", **kwargs)
        schedules.find(session, "environment", env.id).retry_max = 5
        schedules.environment_save(session, cron="0 5 * * *", **kwargs)
        assert schedules.find(session, "environment", env.id).retry_max == 5
        session.rollback()


def test_删掉计划再新建_旧计划的执行还在跑_新计划到点跳过_立即运行返回那一条(chain) -> None:  # noqa: F811

    live(chain)
    sales, _ = codes(chain.env)
    old = plan_schedule(chain)
    first = fire_own(chain, old)
    assert run_of(chain, first).status == "queued"
    with chain.env.factory.begin() as session:
        session.info["tenant_id"] = chain.env.tenant
        schedules.remove(session, "dataset", sales)
    new = plan_schedule(chain)
    assert new != old
    with chain.env.factory() as session:
        fired = firing.fire_due(session, datetime.now(UTC))
        session.commit()
    statuses = [f.status for f in fired if f.schedule_id == new]
    assert statuses == ["skipped"], f"旧计划的执行还没结束，不叠加：{statuses}"
    again = tasks(chain, "POST", f"/schedules/{new}/run")
    assert again.status_code == 202, again.text
    assert again.json()["id"] == first, "立即运行返回还在跑的那一条，不排第二条"


def _other_schedule(chain, status: str) -> str:  # noqa: F811

    import uuid

    with chain.env.factory.begin() as session:
        session.info["tenant_id"] = chain.env.tenant
        sales, _ = codes(chain.env)
        collection = session.get(DatasetCollection, sales)
        row = TaskSchedule(
            id=str(uuid.uuid4()),
            tenant_id=collection.tenant_id,
            space_id=collection.space_id,
            kind="environment",
            target_id="env_" + uuid.uuid4().hex[:8],
            cron="0 * * * *",
            timezone="UTC",
            enabled=False,
            created_by="owner",
            updated_by="owner",
            consecutive_skips=0,
        )
        session.add(row)
        session.flush()
        records.create_run(
            session,
            row,
            trigger="manual",
            status=status,
            plan={"nodes": []},
            now=datetime.now(UTC),
        )
        return row.id


@pytest.mark.parametrize("upstream", ["failed", "succeeded"])
def test_声明在别的计划之后_那一轮失败下游不执行_成功照常(chain, upstream: str) -> None:  # noqa: F811

    live(chain)
    first = held(chain)
    other = _other_schedule(chain, upstream)
    run_id = fire_own(chain, plan_schedule(chain, after=[other]))
    advance(chain, run_id)
    advance(chain, run_id)
    with chain.env.factory() as session:
        session.info["tenant_id"] = chain.env.tenant
        nodes = {
            n.key: n
            for n in session.scalars(select(TaskRunNode).where(TaskRunNode.run_id == run_id))
        }
    check = nodes[f"check:schedule:{other}"]
    if upstream == "failed":
        assert check.status == "failed", check.error
        assert {k: n.status for k, n in nodes.items() if k != check.key} == {
            f"dataset:{codes(chain.env)[0]}": "blocked",
            "models": "blocked",
        }
        assert jobs_of(chain, run_id) == [], "上游没成功，不入队"
        assert run_of(chain, run_id).status == "failed"
        assert held(chain) == first
    else:
        assert check.status == "succeeded", check.error
        assert len(jobs_of(chain, run_id)) == 1


def upstream_chain(chain) -> tuple[str, str, str]:  # noqa: F811

    from modules.data_platform import repository
    from modules.data_platform.materialize import internal_asset_id
    from tests.test_code_deploy import request, run, ship
    from tests.test_model_follow import dataset, model

    sales, finance = codes(chain.env)
    down = sales + "_d"
    live(chain)
    shared = internal_asset_id(sales, "orders")
    with chain.env.factory.begin() as session:
        session.info["tenant_id"] = chain.env.tenant
        repository.share_dataset(session, shared)
    reading = dataset(chain, code=down)
    reading["tables"][0]["source"]["inputs"] = [{"alias": "src", "table_asset_id": shared}]
    ship(
        chain.env,
        [
            ("dataset", down, reading, {}),
            ("model", finance, model(chain, {"orders": sales, "items": down}), {}),
        ],
    )
    done = run(chain.env, request(chain.env))
    assert done.status == "succeeded", done.error
    return sales, down, shared


def test_下游的计划连同上游_先刷U再刷D_D读这次刚出的U_模型两个一起切(chain) -> None:  # noqa: F811

    up, down, shared = upstream_chain(chain)
    first = held(chain)
    write_source(chain, "99.00")
    run_id = fire_own(chain, plan_schedule(chain, target=down))
    advance(chain, run_id)
    assert [j.collection_id for j in jobs_of(chain, run_id)] == [up], "D 等 U 成功了才入队"
    build_queued(chain)
    up_job = jobs_of(chain, run_id)[0]
    assert up_job.status == "success", up_job.error
    publish(chain, up_job.id)
    advance(chain, run_id)
    jobs = {j.collection_id: j for j in jobs_of(chain, run_id)}
    assert set(jobs) == {up, down}
    assert jobs[down].input_versions[shared] == version_of(chain, up_job.id), "D 读这次刚出的 U"
    assert held(chain) == first, "D 还没好，模型一个都不切"
    build_queued(chain)
    publish(chain, jobs[down].id)
    advance(chain, run_id)
    advance(chain, run_id)
    assert run_of(chain, run_id).status == "succeeded", nodes_of(chain, run_id)["models"].error
    now = held(chain)
    assert now["orders"] == version_of(chain, up_job.id) != first["orders"]
    assert now["items"] == version_of(chain, jobs[down].id) != first["items"]


def test_两个都构建成功_模型切D被拦_U那一半也退回(chain, monkeypatch) -> None:  # noqa: F811

    up, down, _shared = upstream_chain(chain)
    first = held(chain)
    write_source(chain, "99.00")
    run_id = fire_own(chain, plan_schedule(chain, target=down))
    advance(chain, run_id)
    build_queued(chain)
    publish(chain, jobs_of(chain, run_id)[0].id)
    advance(chain, run_id)
    build_queued(chain)
    for job in jobs_of(chain, run_id):
        publish(chain, job.id)
    original = models._advance

    def advance_but_block_down(session, settings, row, *, only, **kwargs):
        if only == down:
            return models.ModelFollow(model_id=row.id, status="blocked", reason="列变了")
        return original(session, settings, row, only=only, **kwargs)

    monkeypatch.setattr(models, "_advance", advance_but_block_down)
    advance(chain, run_id)
    advance(chain, run_id)
    node = nodes_of(chain, run_id)["models"]
    assert node.status == "failed" and "列变了" in (node.error or ""), node.error
    assert held(chain) == first, "U 那一半不能单独切过去"


@pytest.mark.parametrize("upstream", ["failed", "ok"])
def test_关掉连同上游_U只检查_最近一次失败就拦_否则照当前版本读(chain, upstream: str) -> None:  # noqa: F811

    from tests.test_model_follow import deployed_job

    up, down, _shared = upstream_chain(chain)
    if upstream == "failed":
        set_job(
            chain, deployed_job(chain, up), status="failed", error="上游坏了", deployment_id=None
        )
    run_id = fire_own(chain, plan_schedule(chain, target=down, with_upstream=False))
    advance(chain, run_id)
    with chain.env.factory() as session:
        check = session.get(TaskRunNode, (run_id, f"check:{up}"))
    jobs = [j.collection_id for j in jobs_of(chain, run_id)]
    if upstream == "failed":
        assert check.status == "failed" and "上游坏了" in (check.error or ""), check.error
        assert jobs == [], "上游已知是坏的：D 不执行"
    else:
        assert check.status == "succeeded", check.error
        assert jobs == [down], "U 不替它跑，D 照当前版本读"


def test_任务中心_保存全部选项_预览执行图_没有定时权限的被拦(chain) -> None:  # noqa: F811
    up, down, _shared = upstream_chain(chain)
    path = f"/datasets/{down}/schedule"
    body = {"cron": "0 2 * * *", "retry_max": 4, "timeout_seconds": 3600, "with_upstream": True}
    assert tasks(chain, "PUT", path, "writer", json=body).status_code == 403
    saved = tasks(chain, "PUT", path, json=body)
    assert saved.status_code == 200, saved.text
    out = saved.json()
    assert (out["timezone"], out["retry_max"], out["timeout_seconds"]) == ("Asia/Shanghai", 4, 3600)
    listed = tasks(chain, "GET", "/schedules").json()
    assert [s["target_id"] for s in listed] == [down]
    preview = tasks(chain, "POST", "/preview", json={"collection_id": down}).json()
    assert [n["key"] for n in preview["nodes"]] == [f"dataset:{up}", f"dataset:{down}", "models"]
    alone = tasks(
        chain, "POST", "/preview", json={"collection_id": down, "with_upstream": False}
    ).json()
    assert alone["unchecked_upstreams"] == [up]
    bad = tasks(chain, "PUT", path, json={**body, "after": ["没有这个"]})
    assert bad.status_code == 400 and "不存在" in bad.text
    assert tasks(chain, "DELETE", path).status_code == 204
    assert tasks(chain, "GET", "/schedules").json() == []


def test_环境级定时_本空间的数据集按依赖排_D在U之后(chain) -> None:  # noqa: F811

    from db.code_models import CodeEnvironment, CodeRepo
    from modules.tasks import graph

    up, down, _shared = upstream_chain(chain)
    with chain.env.factory() as session:
        session.info["tenant_id"] = chain.env.tenant
        env = session.scalar(
            select(CodeEnvironment)
            .join(CodeRepo, CodeRepo.id == CodeEnvironment.repo_id)
            .where(CodeRepo.space_id == chain.env.sid, CodeEnvironment.name == "production")
        )
        planned = graph.plan(
            session,
            TaskSchedule(kind="environment", target_id=env.id, tenant_id=env.tenant_id, after=[]),
        )
    nodes = {n["key"]: n for n in planned["nodes"]}
    assert [n["key"] for n in planned["nodes"]] == [f"dataset:{up}", f"dataset:{down}", "models"]
    assert nodes[f"dataset:{down}"]["after"] == [f"dataset:{up}"]


def test_上游成功下游失败_模型两个都不切_执行结束后兜底扫也不切(chain) -> None:  # noqa: F811

    from tests.test_model_follow import scheduler

    up, down, _shared = upstream_chain(chain)
    first = held(chain)
    write_source(chain, "99.00")
    run_id = fire_own(chain, plan_schedule(chain, target=down, retry_max=0))
    advance(chain, run_id)
    build_queued(chain)
    publish(chain, jobs_of(chain, run_id)[0].id)
    advance(chain, run_id)
    down_job = next(j for j in jobs_of(chain, run_id) if j.collection_id == down)
    set_job(chain, down_job.id, status="failed", error="下游构建坏了")
    advance(chain, run_id)
    advance(chain, run_id)
    run = run_of(chain, run_id)
    assert run.status == "failed"
    assert nodes_of(chain, run_id)["models"].status == "blocked"
    assert held(chain) == first
    scheduler(chain).refresh_published_models()
    assert held(chain) == first, "兜底扫不能替失败的执行把 U 那一半切过去"


def test_重试和取消_要运行数据集的权限(chain) -> None:  # noqa: F811
    live(chain)
    schedule_id = plan_schedule(chain)
    run_id = fire_own(chain, schedule_id)
    assert tasks(chain, "POST", f"/runs/{run_id}/cancel", "writer").status_code == 403
    cancelled = tasks(chain, "POST", f"/runs/{run_id}/cancel")
    assert cancelled.status_code == 200 and cancelled.json()["cancel_requested"]
    advance(chain, run_id)
    assert run_of(chain, run_id).status == "cancelled"
    assert tasks(chain, "POST", f"/runs/{run_id}/retry", "writer").status_code == 403
    retried = tasks(chain, "POST", f"/runs/{run_id}/retry")
    assert retried.status_code == 202, retried.text
    body = retried.json()
    assert (body["trigger"], body["retry_of"], body["status"]) == ("retry", run_id, "queued")
    assert tasks(chain, "POST", f"/runs/{run_id}/retry").json()["id"] == body["id"]
    running = tasks(chain, "POST", f"/runs/{body['id']}/retry")
    assert running.status_code == 409, "还没结束的不能重试"


def test_执行器正拿着这条执行时点取消_接口不在请求里干等_回稍后再试(chain) -> None:  # noqa: F811

    import time

    live(chain)
    run_id = fire_own(chain, plan_schedule(chain))
    holder = chain.env.factory()
    holder.execute(select(TaskRun.id).where(TaskRun.id == run_id).with_for_update())
    result: dict = {}

    def call() -> None:
        result["response"] = tasks(chain, "POST", f"/runs/{run_id}/cancel")

    worker = threading.Thread(target=call)
    try:
        started = time.monotonic()
        worker.start()
        worker.join(10)
        waited = worker.is_alive()
        spent = time.monotonic() - started
    finally:
        holder.rollback()
        holder.close()
        worker.join(30)
    assert not waited, f"取消接口在请求里等执行器的锁，等了 {spent:.0f} 秒还没返回"
    response = result["response"]
    assert response.status_code == 409, response.text
    assert not run_of(chain, run_id).cancel_requested
    assert tasks(chain, "POST", f"/runs/{run_id}/cancel").status_code == 200


def test_取消后构建一直不理取消_等停下有上限_到点收尾且之后的结果不被采用(chain) -> None:  # noqa: F811

    from tests.test_model_follow import scheduler

    live(chain)
    first = held(chain)
    write_source(chain, "99.00")
    run_id = fire_own(chain, plan_schedule(chain))
    advance(chain, run_id)
    [job] = jobs_of(chain, run_id)
    set_job(chain, job.id, status="running")
    with chain.env.factory.begin() as session:
        session.info["tenant_id"] = chain.env.tenant
        session.get(TaskRun, run_id).cancel_requested = True
    t0 = datetime.now(UTC)
    advance(chain, run_id, t0)
    assert run_of(chain, run_id).status == "running"
    advance(chain, run_id, t0 + timedelta(seconds=executor.STOP_WAIT_SECONDS + 1))
    run = run_of(chain, run_id)
    assert run.status == "cancelled", (run.status, run.waiting)
    assert "仍在运行" in (run.reason or ""), run.reason

    set_job(chain, job.id, status="queued", cancel_requested=False)
    build_queued(chain)
    publish(chain, job.id)
    scheduler(chain).refresh_published_models()
    assert run_of(chain, run_id).status == "cancelled"
    assert held(chain) == first


def test_别的空间和别的租户读不到这个空间的执行(chain) -> None:  # noqa: F811
    live(chain)
    run_id = fire_own(chain, plan_schedule(chain))
    env = chain.env  # noqa: F811
    own = tasks(chain, "GET", f"/runs/{run_id}")
    assert own.status_code == 200 and own.json()["nodes"][0]["kind"] == "dataset"
    other = env.client.post(
        "/api/v1/spaces",
        json={"kind": "team", "name": "别的空间"},
        headers=env.auth(scopes=("spaces.create",)),
    )
    assert other.status_code == 201, other.text
    other_sid = other.json()["id"]
    try:
        via_other = env.client.get(
            f"/api/v1/spaces/{other_sid}/tasks/runs/{run_id}", headers=env.auth()
        )
        assert via_other.status_code == 404
        listed = env.client.get(f"/api/v1/spaces/{other_sid}/tasks/runs", headers=env.auth())
        assert listed.status_code == 200 and listed.json()["items"] == []
    finally:
        env.client.delete(f"/api/v1/spaces/{other_sid}", headers=env.auth())
    foreign = env.client.get(
        f"/api/v1/spaces/{env.sid}/tasks/runs/{run_id}", headers=env.auth(other_tenant=True)
    )
    assert foreign.status_code == 404


def test_执行记录按状态和触发方式筛_游标翻页不重不漏(chain) -> None:  # noqa: F811
    live(chain)
    schedule_id = plan_schedule(chain)
    with chain.env.factory.begin() as session:
        session.info["tenant_id"] = chain.env.tenant
        row = session.get(TaskSchedule, schedule_id)
        base = datetime(2026, 11, 1, tzinfo=UTC)
        made: list[str] = []
        for index in range(7):
            made.append(
                records.create_run(
                    session,
                    row,
                    trigger="catchup" if index % 3 == 0 else "schedule",
                    status="missed" if index % 2 else "succeeded",
                    plan={},
                    scheduled_for=base + timedelta(hours=index),
                    now=base + timedelta(hours=index, minutes=1),
                )
            )
    seen: list[str] = []
    cursor = None
    while True:
        params = {"limit": 3, "target_id": codes(chain.env)[0], "until": "2026-11-02T00:00:00Z"}
        if cursor:
            params["cursor"] = cursor
        page = tasks(chain, "GET", "/runs", params=params).json()
        seen += [item["id"] for item in page["items"]]
        cursor = page["next_cursor"]
        if not cursor:
            break
    assert seen == list(reversed(made)), "按时间倒序，翻完正好一遍"
    missed = tasks(chain, "GET", "/runs", params={"status": "missed", "trigger": "catchup"}).json()
    assert [item["id"] for item in missed["items"]] == [made[3]]
    listed = tasks(chain, "GET", "/schedules").json()
    assert [s["id"] for s in listed] == [schedule_id]
    assert listed[0]["last_status"] in ("succeeded", "missed", "queued")


def test_执行记录过了保留期由清理删掉_在跑的不删(chain) -> None:  # noqa: F811
    from modules.governance import log_retention

    live(chain)
    schedule_id = plan_schedule(chain)
    old = datetime(2025, 1, 1, tzinfo=UTC)
    with chain.env.factory.begin() as session:
        session.info["tenant_id"] = chain.env.tenant
        row = session.get(TaskSchedule, schedule_id)
        done = records.create_run(
            session,
            row,
            trigger="schedule",
            status="succeeded",
            plan={},
            scheduled_for=old,
            now=old,
        )
        records.event(session, done, None, "info", "很久以前", tenant_id=chain.env.tenant)
        active = records.create_run(
            session,
            row,
            trigger="manual",
            status="queued",
            plan=executor.plan_for(session, row),
            now=old,
        )
    with chain.env.factory() as session:
        log_retention.purge_task_runs(session, old + timedelta(days=1))
    with chain.env.factory() as session:
        session.info["tenant_id"] = chain.env.tenant
        assert session.get(TaskRun, done) is None
        assert session.scalar(select(func.count()).where(TaskRunEvent.run_id == done)) == 0
        assert session.get(TaskRun, active) is not None, "在跑的不删"


def test_在之后成环_保存时拒绝_不让两边互相等到超时(chain) -> None:  # noqa: F811

    up, down, _shared = upstream_chain(chain)
    body = {"cron": "0 2 * * *", "with_upstream": False}
    first = tasks(chain, "PUT", f"/datasets/{down}/schedule", json=body)
    assert first.status_code == 200, first.text
    second = tasks(
        chain, "PUT", f"/datasets/{up}/schedule", json={**body, "after": [first.json()["id"]]}
    )
    assert second.status_code == 200, second.text
    loop = tasks(
        chain, "PUT", f"/datasets/{down}/schedule", json={**body, "after": [second.json()["id"]]}
    )
    assert loop.status_code == 400 and "成环" in loop.text, loop.text
    for code in (up, down):
        assert tasks(chain, "DELETE", f"/datasets/{code}/schedule").status_code == 204


def test_在之后_中间点过一次立即运行_到点的那次不去等上游的下一轮(chain) -> None:  # noqa: F811

    live(chain)
    other = _other_schedule(chain, "succeeded")
    mine = plan_schedule(chain, after=[other])
    with chain.env.factory.begin() as session:
        session.info["tenant_id"] = chain.env.tenant
        row = session.get(TaskSchedule, mine)
        records.create_run(
            session,
            row,
            trigger="manual",
            status="succeeded",
            plan={"nodes": []},
            now=datetime.now(UTC),
        )
    run_id = fire_own(chain, mine)
    advance(chain, run_id)
    with chain.env.factory() as session:
        check = session.get(TaskRunNode, (run_id, f"check:schedule:{other}"))
    assert check.status == "succeeded", (check.status, (check.detail or {}).get("waiting"))


def test_只检查的上游是别的空间的_它的报错原文不进这个空间的执行记录(chain) -> None:  # noqa: F811

    from tests.test_model_follow import deployed_job

    up, down, _shared = upstream_chain(chain)

    set_job(
        chain,
        deployed_job(chain, up),
        status="failed",
        error="SECRET-列 x 的值 42 不对",
        deployment_id=None,
    )
    run_id = fire_own(chain, plan_schedule(chain, target=down, with_upstream=False))
    with chain.env.factory.begin() as session:
        space = session.get(TaskRun, run_id).space_id
        session.execute(update(TaskRun).where(TaskRun.id == run_id).values(space_id="别的空间"))
    try:
        advance(chain, run_id)
        with chain.env.factory() as session:
            check = session.get(TaskRunNode, (run_id, f"check:{up}"))
        assert check.status == "failed", check.error
        assert "SECRET" not in (check.error or "")
        assert not any("SECRET" in m for m in events_of(chain, run_id))
    finally:
        with chain.env.factory.begin() as session:
            session.execute(update(TaskRun).where(TaskRun.id == run_id).values(space_id=space))


def test_补跑的执行成功了_原因里那句补跑说明还在(chain) -> None:  # noqa: F811

    live(chain)
    sid = plan_schedule(chain)
    with chain.env.factory.begin() as session:
        session.info["tenant_id"] = chain.env.tenant
        row = session.get(TaskSchedule, sid)
        run_id = records.create_run(
            session,
            row,
            trigger="catchup",
            status="queued",
            plan={"nodes": []},
            reason="补跑：错过了 3 次，只补最近的一次",
            now=datetime.now(UTC),
        )
    advance(chain, run_id)
    run = run_of(chain, run_id)
    assert run.status == "succeeded"
    assert run.reason and "补跑" in run.reason


def _plan_keys(chain, run_id: str, tenant: str | None = None) -> dict[str, str]:  # noqa: F811
    with chain.env.factory() as session:
        session.info["tenant_id"] = tenant or chain.env.tenant
        return {
            n.key: n.kind
            for n in session.scalars(select(TaskRunNode).where(TaskRunNode.run_id == run_id))
        }


def test_上游只检查_声明在别的计划之后_那一轮没跑完D不入队(chain) -> None:  # noqa: F811

    up, down, _shared = upstream_chain(chain)
    other = _other_schedule(chain, "running")
    run_id = fire_own(chain, plan_schedule(chain, target=down, with_upstream=False, after=[other]))
    advance(chain, run_id)
    advance(chain, run_id)
    assert jobs_of(chain, run_id) == [], "X 这一轮还没跑完，D 不入队"
    with chain.env.factory() as session:
        wait = session.get(TaskRunNode, (run_id, f"check:schedule:{other}"))
        mine = session.get(TaskRunNode, (run_id, f"dataset:{down}"))
    assert wait.status == "waiting", wait.status
    assert sorted(mine.after) == sorted([f"check:schedule:{other}", f"check:{up}"])
    assert mine.status == "pending"


def test_非默认租户的计划由调度器触发_执行图照样看得到它的上游(chain) -> None:  # noqa: F811

    import uuid

    from sqlalchemy import delete, insert

    from modules.data_platform.materialize import internal_asset_id

    tenant = "t_rvw_" + uuid.uuid4().hex[:8]
    up, down = f"u_{uuid.uuid4().hex[:8]}", f"d_{uuid.uuid4().hex[:8]}"

    def draft(cid: str, reads: list[str]) -> dict:
        source = {
            "kind": "sql",
            "sql": "select 1 as id",
            "inputs": [{"alias": f"t{i}", "table_asset_id": a} for i, a in enumerate(reads)],
        }
        return {
            "id": cid,
            "name": cid,
            "tables": [
                {
                    "id": "t",
                    "name": "t",
                    "source": source,
                    "storage_mode": "materialized",
                    "columns": [{"column": "id", "type": "integer", "nullable": False}],
                }
            ],
        }

    collections, scheds = DatasetCollection.__table__, TaskSchedule.__table__
    sid = str(uuid.uuid4())
    with chain.env.factory.begin() as session:
        session.execute(
            insert(collections),
            [
                {"id": up, "tenant_id": tenant, "space_id": chain.env.sid, "draft": draft(up, [])},
                {
                    "id": down,
                    "tenant_id": tenant,
                    "space_id": chain.env.sid,
                    "draft": draft(down, [internal_asset_id(up, "t")]),
                },
            ],
        )
        session.execute(
            insert(scheds).values(
                id=sid,
                tenant_id=tenant,
                space_id=chain.env.sid,
                kind="dataset",
                target_id=down,
                tables=[],
                cron="0 * * * *",
                timezone="UTC",
                enabled=True,
                next_fire_at=datetime.now(UTC) - timedelta(seconds=30),
                retry_max=0,
                retry_interval_seconds=60,
                timeout_seconds=3600,
                with_upstream=False,
                after=[],
                channel_ids=[],
                consecutive_skips=0,
                created_by="owner",
                updated_by="owner",
            )
        )
    try:
        run_id = fire_own(chain, sid)
        keys = _plan_keys(chain, run_id, tenant)
        assert keys == {f"check:{up}": "check", f"dataset:{down}": "dataset", "models": "models"}
    finally:
        with chain.env.factory.begin() as session:
            session.execute(
                delete(TaskRun.__table__).where(TaskRun.__table__.c.tenant_id == tenant)
            )
            session.execute(delete(scheds).where(scheds.c.id == sid))
            session.execute(delete(collections).where(collections.c.id.in_([up, down])))


def _model_versions(chain, model_id: str) -> dict:  # noqa: F811
    from db.models import CubeSnapshotSet, SemanticModel

    with chain.env.factory() as session:
        session.info["tenant_id"] = chain.env.tenant
        row = session.get(SemanticModel, model_id)
        bindings = session.get(CubeSnapshotSet, row.current_snapshot_set_id).bindings
        return {name: entry["version"] for name, entry in bindings.items()}


def test_一个数据集失败_只绑成功数据集的模型照切_绑了失败那个的不切_兜底扫也不切(chain) -> None:  # noqa: F811

    from tests.test_code_deploy import request, run, ship
    from tests.test_model_follow import model, scheduler

    up, down, _shared = upstream_chain(chain)
    _, finance = codes(chain.env)
    only_up = finance + "_a"
    production = chain.env.ok("GET", "/environments")[0]
    chain.env.ok(
        "PUT",
        "/environments/production",
        json={
            "auto_deploy": False,
            "row_policies": {finance: {"unrestricted": True}, only_up: {"unrestricted": True}},
            "expected_revision": production["revision"],
        },
    )
    ship(chain.env, [("model", only_up, {**model(chain, {"orders": up}), "id": only_up}, {})])
    done = run(chain.env, request(chain.env))
    assert done.status == "succeeded", done.error
    first, first_a = held(chain), _model_versions(chain, only_up)
    write_source(chain, "99.00")
    run_id = fire_own(chain, plan_schedule(chain, target=down, retry_max=0))
    advance(chain, run_id)
    build_queued(chain)
    up_job = jobs_of(chain, run_id)[0]
    publish(chain, up_job.id)
    advance(chain, run_id)
    down_job = next(j for j in jobs_of(chain, run_id) if j.collection_id == down)
    set_job(chain, down_job.id, status="failed", error="下游构建坏了")
    for _ in range(3):
        advance(chain, run_id)
    run_ = run_of(chain, run_id)
    assert run_.status == "failed"
    node = nodes_of(chain, run_id)["models"]
    assert node.status == "failed", (node.status, node.error)
    assert down in (node.error or "") and finance in (node.error or ""), node.error
    assert _model_versions(chain, only_up) == {"orders": version_of(chain, up_job.id)} != first_a
    assert held(chain) == first, "绑了失败的 D 的模型两个绑定都不切"
    assert "部分模型" in (run_.reason or ""), run_.reason
    scheduler(chain).refresh_published_models()
    assert held(chain) == first, "兜底扫也不替它把 U 那一半切过去"


@pytest.mark.parametrize("actor", ["writer", "离开了的人"])
def test_负责人没有上游的定时权限_到点时上游只检查(chain, actor: str) -> None:  # noqa: F811

    up, down, _shared = upstream_chain(chain)
    schedule_id = plan_schedule(chain, target=down)
    with chain.env.factory.begin() as session:
        session.execute(
            update(TaskSchedule).where(TaskSchedule.id == schedule_id).values(updated_by=actor)
        )
    run_id = fire_own(chain, schedule_id)
    keys = _plan_keys(chain, run_id)
    assert keys.get(f"check:{up}") == "check" and f"dataset:{up}" not in keys, keys
    with chain.env.factory() as session:
        notes = (session.get(TaskRun, run_id).plan or {}).get("notes") or []
    assert any(up in n and "定时" in n for n in notes), notes
    preview = tasks(chain, "POST", "/preview", "writer", json={"collection_id": down}).json()
    assert [n["key"] for n in preview["nodes"]] == [f"check:{up}", f"dataset:{down}", "models"]


def test_只检查的上游_部署时的构建失败不算它坏了(chain) -> None:  # noqa: F811

    from tests.test_model_follow import deployed_job

    up, down, _shared = upstream_chain(chain)
    set_job(chain, deployed_job(chain, up), status="failed", error="部署时构建坏了")
    run_id = fire_own(chain, plan_schedule(chain, target=down, with_upstream=False))
    advance(chain, run_id)
    with chain.env.factory() as session:
        check = session.get(TaskRunNode, (run_id, f"check:{up}"))
    assert check.status == "succeeded", check.error


def test_删掉一个计划_别的计划的在之后里去掉它(chain) -> None:  # noqa: F811

    up, down, _shared = upstream_chain(chain)
    body = {"cron": "0 2 * * *", "with_upstream": False}
    first = tasks(chain, "PUT", f"/datasets/{up}/schedule", json=body)
    assert first.status_code == 200, first.text
    second = tasks(
        chain, "PUT", f"/datasets/{down}/schedule", json={**body, "after": [first.json()["id"]]}
    )
    assert second.status_code == 200, second.text
    assert tasks(chain, "DELETE", f"/datasets/{up}/schedule").status_code == 204
    with chain.env.factory() as session:
        assert session.get(TaskSchedule, second.json()["id"]).after == []
    assert tasks(chain, "DELETE", f"/datasets/{down}/schedule").status_code == 204
