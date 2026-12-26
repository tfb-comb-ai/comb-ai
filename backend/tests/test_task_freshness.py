from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import select, update

from db.models import CollectionJob, CollectionSnapshot
from db.task_models import TaskSchedule
from tests.editions import MULTI_TENANT
from tests.test_code_deploy import codes
from tests.test_code_repository import default_env  # noqa: F401
from tests.test_model_follow import (
    chain,  # noqa: F401  pytest
    dataset,
    env,  # noqa: F401
    live,
    model,
    publish,
    write_source,
)
from tests.test_task_executor import advance, fire_own, jobs_of, plan_schedule, run_of

pytestmark = pytest.mark.integration

UTC = timezone.utc


def _get(chain, path: str, user: str = "owner", **kwargs):  # noqa: F811
    return chain.env.client.get(f"/api/v1{path}", headers=chain.env.auth(user, **kwargs))


def _ts(value: str | None) -> datetime | None:

    return datetime.fromisoformat(value.replace("Z", "+00:00")) if value else None


def _latest(chain, code: str) -> CollectionSnapshot:  # noqa: F811
    with chain.env.factory() as session:
        return session.scalars(
            select(CollectionSnapshot)
            .where(CollectionSnapshot.collection_id == code, CollectionSnapshot.status == "ready")
            .order_by(CollectionSnapshot.number.desc())
        ).first()


def test_数据集_数据截至是现在用的那一版_没配定时不给下次刷新_停用也不给(chain) -> None:  # noqa: F811
    sales, finance = codes(chain.env)
    live(chain)
    snap = _latest(chain, sales)
    got = _get(chain, f"/dataset-collections/{sales}/freshness")
    assert got.status_code == 200, got.text
    body = got.json()
    assert _ts(body["as_of"]) == snap.finished_at
    assert body["run_id"] is None, "部署构建出的版本没有定时任务执行"
    assert body["next_refresh_at"] is None, "没配定时：只给数据截至，不给下次刷新"
    model_body = _get(chain, f"/semantic-models/{finance}/freshness").json()
    assert _ts(model_body["as_of"]) == snap.finished_at and model_body["source_id"] == sales
    assert model_body["next_refresh_at"] is None

    schedule_id = plan_schedule(chain)
    with chain.env.factory() as session:
        next_fire = session.get(TaskSchedule, schedule_id).next_fire_at
    assert _ts(
        _get(chain, f"/dataset-collections/{sales}/freshness").json()["next_refresh_at"]
    ) == (next_fire)
    assert _ts(_get(chain, f"/semantic-models/{finance}/freshness").json()["next_refresh_at"]) == (
        next_fire
    ), "模型绑的数据集配了定时，模型也给下次刷新"
    with chain.env.factory.begin() as session:
        session.execute(
            update(TaskSchedule).where(TaskSchedule.id == schedule_id).values(enabled=False)
        )
    assert _get(chain, f"/dataset-collections/{sales}/freshness").json()["next_refresh_at"] is None
    listed = _get(chain, f"/spaces/{chain.env.sid}/tasks/schedules").json()
    assert [_ts(s["data_as_of"]) for s in listed if s["id"] == schedule_id] == [snap.finished_at]

    assert _get(chain, f"/dataset-collections/{sales}/freshness", "stranger").status_code in (
        403,
        404,
    )
    assert _get(chain, f"/semantic-models/{finance}/freshness", "stranger").status_code in (
        403,
        404,
    )
    foreign = _get(chain, f"/dataset-collections/{sales}/freshness", other_tenant=True)
    assert foreign.status_code in (403, 404)


def test_定时任务出的版本_数据截至带上那次执行(chain) -> None:  # noqa: F811
    sales, _ = codes(chain.env)
    live(chain)
    write_source(chain, "99.00")
    run_id = fire_own(chain, plan_schedule(chain))
    advance(chain, run_id)
    from tests.test_model_follow import build_queued

    build_queued(chain)
    advance(chain, run_id)
    [job] = jobs_of(chain, run_id)
    publish(chain, job.id)
    advance(chain, run_id)
    assert run_of(chain, run_id).status == "succeeded"
    body = _get(chain, f"/dataset-collections/{sales}/freshness").json()
    with chain.env.factory() as session:
        snap = session.get(CollectionSnapshot, session.get(CollectionJob, job.id).snapshot_id)
    assert (_ts(body["as_of"]), body["run_id"]) == (snap.finished_at, run_id)


def test_模型绑两个数据集_数据截至取最旧的那个(chain) -> None:  # noqa: F811

    sales, finance = codes(chain.env)
    other = sales + "_b"
    live(
        chain,
        [
            ("dataset", sales, dataset(chain), {}),
            ("dataset", other, dataset(chain, code=other), {}),
            ("model", finance, model(chain, {"orders": sales, "items": other}), {}),
        ],
    )
    old = datetime(2026, 1, 2, 3, 4, tzinfo=UTC)
    for code, when in ((sales, old + timedelta(days=30)), (other, old)):
        snap = _latest(chain, code)
        with chain.env.factory.begin() as session:
            session.execute(
                update(CollectionSnapshot)
                .where(CollectionSnapshot.id == snap.id)
                .values(finished_at=when)
            )
    body = _get(chain, f"/semantic-models/{finance}/freshness").json()
    assert (_ts(body["as_of"]), body["source_kind"], body["source_id"]) == (old, "dataset", other)

    with chain.env.factory.begin() as session:
        session.execute(
            update(CollectionSnapshot)
            .where(CollectionSnapshot.id == _latest(chain, sales).id)
            .values(finished_at=old - timedelta(days=1))
        )
    body = _get(chain, f"/semantic-models/{finance}/freshness").json()
    assert (_ts(body["as_of"]), body["source_id"]) == (old - timedelta(days=1), sales)


def test_全部空间总览_只给平台管理员_列出各空间的计划和执行_别的租户进不来(chain) -> None:  # noqa: F811
    live(chain)
    schedule_id = plan_schedule(chain)
    run_id = fire_own(chain, schedule_id)

    plain = "plain_" + uuid.uuid4().hex[:8]
    for path in ("/tasks/schedules", "/tasks/runs"):
        assert _get(chain, path, plain).status_code == 403, "不是平台管理员"
        if MULTI_TENANT:
            assert _get(chain, path, other_tenant=True, admin=True).status_code in (403, 404), (
                "非默认租户：这一族没登记，进不来"
            )
    schedules = _get(chain, "/tasks/schedules", admin=True)
    assert schedules.status_code == 200, schedules.text
    mine = [s for s in schedules.json() if s["id"] == schedule_id]
    assert [(s["space_id"], s["last_run_id"]) for s in mine] == [(chain.env.sid, run_id)]
    assert mine[0]["data_as_of"] is not None
    runs = _get(chain, "/tasks/runs?limit=200", admin=True).json()
    assert run_id in [r["id"] for r in runs["items"]]
    scoped = _get(chain, f"/tasks/runs?space_id={chain.env.sid}", admin=True).json()
    assert {r["space_id"] for r in scoped["items"]} == {chain.env.sid}

    assert chain.env.client.post(
        f"/api/v1/tasks/schedules/{schedule_id}/run", headers=chain.env.auth(admin=True)
    ).status_code in (404, 405)


def test_只刷了一部分表_沿用上一版的表不算新_数据集和模型的数据截至都不前移(chain) -> None:  # noqa: F811

    sales, finance = codes(chain.env)
    live(
        chain,
        [
            ("dataset", sales, dataset(chain, tables=("orders", "extra")), {}),
            ("model", finance, model(chain), {}),
        ],
    )
    old = datetime(2026, 1, 2, 3, 4, tzinfo=UTC)
    base = _latest(chain, sales)
    with chain.env.factory.begin() as session:
        session.execute(
            update(CollectionSnapshot)
            .where(CollectionSnapshot.id == base.id)
            .values(finished_at=old)
        )
        session.add(
            CollectionSnapshot(
                collection_id=sales,
                tenant_id=chain.env.tenant,
                number=base.number + 1,
                definition_revision=base.definition_revision,
                trigger="schedule",
                status="ready",
                tables={
                    "orders": {**base.tables["orders"], "origin": "reused"},
                    "extra": {**base.tables["extra"], "version_id": "v_only_extra"},
                },
                created_by="system",
                finished_at=old + timedelta(days=10),
            )
        )
    body = _get(chain, f"/dataset-collections/{sales}/freshness").json()
    assert _ts(body["as_of"]) == old, "orders 还是第一版出的数据，数据集的数据截至不前移"
    model_body = _get(chain, f"/semantic-models/{finance}/freshness").json()
    assert _ts(model_body["as_of"]) == old, "模型只读 orders，数据截至不前移"
    schedule_id = plan_schedule(chain)
    listed = _get(chain, f"/spaces/{chain.env.sid}/tasks/schedules").json()
    assert [_ts(s["data_as_of"]) for s in listed if s["id"] == schedule_id] == [old]


@pytest.fixture(autouse=True)
def _fresh_cache():
    from modules.tasks import freshness

    freshness._QUERY_STATUS.clear()
    yield
    freshness._QUERY_STATUS.clear()


def _status(chain, snapshot_set_id: str | None = None):  # noqa: F811
    from modules.tasks import freshness

    _, finance = codes(chain.env)
    freshness._QUERY_STATUS.clear()
    with chain.env.factory() as session:
        session.info["tenant_id"] = chain.env.tenant
        return freshness.for_query(session, finance, snapshot_set_id)


def _current_set(chain) -> str:  # noqa: F811
    from db.models import SemanticModel

    _, finance = codes(chain.env)
    with chain.env.factory() as session:
        return session.get(SemanticModel, finance).current_snapshot_set_id


def test_取数结果_数据截至取这次读的那份数据_平常没有refresh(chain) -> None:  # noqa: F811
    sales, _ = codes(chain.env)
    live(chain)
    snap = _latest(chain, sales)
    got = _status(chain, _current_set(chain))
    assert got == {"data_as_of": snap.finished_at.astimezone(UTC).isoformat(timespec="seconds")}
    assert _status(chain) == got, "不给快照组合 = 模型眼下读的"

    from modules.tasks import freshness

    with chain.env.factory() as session:
        session.info["tenant_id"] = chain.env.tenant + "_other"
        assert freshness.for_query(session, codes(chain.env)[1]) is None


def test_取数结果_最近一次刷新失败就带refresh_之后又出了新的一版就不带(chain) -> None:  # noqa: F811

    sales, _ = codes(chain.env)
    live(chain)
    now = datetime.now(UTC)
    with chain.env.factory.begin() as session:
        session.execute(
            update(CollectionSnapshot)
            .where(CollectionSnapshot.id == _latest(chain, sales).id)
            .values(finished_at=now - timedelta(hours=1))
        )
        session.add(
            CollectionJob(
                tenant_id=chain.env.tenant,
                collection_id=sales,
                kind="refresh",
                status="failed",
                error="连接 jdbc:hive2://secret-host:10000 失败：SELECT * FROM other_space.t",
                created_at=now - timedelta(minutes=5),
                finished_at=now - timedelta(minutes=4),
            )
        )
    got = _status(chain, _current_set(chain))
    assert got["refresh"]["state"] == "failed" and got["data_as_of"]
    assert "secret-host" not in str(got) and "SELECT" not in str(got), "报错原文不给外部客户端"

    with chain.env.factory.begin() as session:
        session.execute(
            update(CollectionJob)
            .where(CollectionJob.collection_id == sales, CollectionJob.status == "failed")
            .values(change_id="some-change")
        )
    assert "refresh" not in _status(chain, _current_set(chain))
    with chain.env.factory.begin() as session:
        session.execute(
            update(CollectionJob)
            .where(CollectionJob.collection_id == sales, CollectionJob.status == "failed")
            .values(change_id=None)
        )

        session.execute(
            update(CollectionSnapshot)
            .where(CollectionSnapshot.id == _latest(chain, sales).id)
            .values(finished_at=now)
        )
    assert "refresh" not in _status(chain, _current_set(chain))


def test_取数结果_数据集出了新的一版_模型过了宽限期还没切过去是blocked(chain) -> None:  # noqa: F811

    sales, _ = codes(chain.env)
    live(chain)
    base = _latest(chain, sales)
    now = datetime.now(UTC)

    def newer(finished):
        with chain.env.factory.begin() as session:
            session.execute(
                update(CollectionSnapshot)
                .where(
                    CollectionSnapshot.collection_id == sales,
                    CollectionSnapshot.number == base.number + 1,
                )
                .values(finished_at=finished)
            )

    with chain.env.factory.begin() as session:
        session.add(
            CollectionSnapshot(
                collection_id=sales,
                tenant_id=chain.env.tenant,
                number=base.number + 1,
                definition_revision=base.definition_revision,
                trigger="schedule",
                status="ready",
                tables={
                    t: {**v, "version_id": "v_newer_" + t} for t, v in (base.tables or {}).items()
                },
                created_by="system",
                finished_at=now - timedelta(minutes=5),
            )
        )
    assert "refresh" not in _status(chain, _current_set(chain)), "宽限期内不报"
    newer(now - timedelta(hours=2))
    got = _status(chain, _current_set(chain))
    assert got["refresh"]["state"] == "blocked"
    assert got["data_as_of"] == base.finished_at.astimezone(UTC).isoformat(timespec="seconds"), (
        "数据截至还是模型读的那一版"
    )


def test_取数结果_定时任务设了多久没成功算旧_数据比那更旧就是stale(chain) -> None:  # noqa: F811

    sales, _ = codes(chain.env)
    live(chain)
    schedule_id = plan_schedule(chain)
    with chain.env.factory.begin() as session:
        session.execute(
            update(CollectionSnapshot)
            .where(CollectionSnapshot.id == _latest(chain, sales).id)
            .values(finished_at=datetime.now(UTC) - timedelta(hours=5))
        )
    assert "stale" not in _status(chain, _current_set(chain)), "没设就不判"
    with chain.env.factory.begin() as session:
        session.execute(
            update(TaskSchedule).where(TaskSchedule.id == schedule_id).values(stale_after_hours=3)
        )
    assert _status(chain, _current_set(chain))["stale"] is True
    with chain.env.factory.begin() as session:
        session.execute(
            update(TaskSchedule).where(TaskSchedule.id == schedule_id).values(stale_after_hours=24)
        )
    assert "stale" not in _status(chain, _current_set(chain))


def test_取数结果_数仓直连标实时_读取出错只是不带(chain, monkeypatch) -> None:  # noqa: F811
    from types import SimpleNamespace

    from modules.tasks import freshness

    live(chain)
    real = freshness.registry.fetch
    monkeypatch.setattr(
        freshness.registry,
        "fetch",
        lambda session, artifact_id: SimpleNamespace(
            definition={"bindings": {"orders": {"registration_id": "reg-1", "sql": "x"}}}
        ),
    )
    assert _status(chain) == {"live": True}, "数仓直连读实时数据：不编截至时间"
    monkeypatch.setattr(freshness.registry, "fetch", real)

    def boom(*args, **kwargs):
        raise RuntimeError("读挂了")

    monkeypatch.setattr(freshness, "_refresh_problem", boom)
    freshness._QUERY_STATUS.clear()
    _, finance = codes(chain.env)
    with chain.env.factory() as session:
        session.info["tenant_id"] = chain.env.tenant
        assert freshness.for_query(session, finance) is None

        assert session.scalar(select(CollectionSnapshot.id).limit(1)) is not None
