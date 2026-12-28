from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone

import httpx
import pytest
from sqlalchemy import create_engine, delete, text, update
from sqlalchemy.orm import Session

from contracts.errors import ConflictError, InvalidRequestError
from core.settings import get_settings
from db.models import CubeCluster, CubeInstance, CubeJoinToken, CubeNode, CubeRollingJob
from modules.cube_gateway import cluster, rolling, versions

pytestmark = pytest.mark.integration

T0 = datetime(2026, 10, 10, 12, 0, tzinfo=timezone.utc)


def _at(seconds: float) -> datetime:
    return T0 + timedelta(seconds=seconds)


@pytest.fixture
def session(monkeypatch):
    monkeypatch.setattr(rolling, "DRAIN_SECONDS", 0)
    current = versions.get("1.7.8")
    monkeypatch.setattr(
        versions, "load", lambda: (current, current.model_copy(update={"version": "1.9.0"}))
    )
    cluster.clear_cache()
    engine = create_engine(get_settings().database_url)
    with engine.connect() as connection, connection.begin() as transaction:
        with Session(connection) as db:
            for model in (CubeRollingJob, CubeNode, CubeJoinToken):
                db.execute(delete(model))

            db.execute(
                update(CubeCluster)
                .where(CubeCluster.id == "default")
                .values(target_version="1.7.8")
            )
            yield db
        transaction.rollback()
    engine.dispose()
    cluster.clear_cache()


def _node(db: Session, node_id: str, *, role: str = "extension", version: str = "1.7.8") -> None:
    db.add(CubeNode(id=node_id, cluster_id="default", role=role, last_seen_at=T0))
    db.flush()
    db.add(
        CubeInstance(
            id=f"{node_id}:cube",
            node_id=node_id,
            service="cube",
            url=f"http://{node_id}:4000",
            version=version,
            ready=True,
            ever_ready=True,
            running_generation=0,
            reported_at=T0,
        )
    )
    db.flush()


def _report(db: Session, instance_id: str, at: datetime, **values) -> None:

    row = db.get(CubeInstance, instance_id)
    row.running_generation = row.generation
    row.ready = True
    row.reported_at = at
    for key, value in values.items():
        setattr(row, key, value)
    db.get(CubeNode, row.node_id).last_seen_at = at
    db.flush()


def _never(*args) -> list[str]:
    raise AssertionError("重启任务不做试点比对")


def _job(db: Session, job_id: str) -> CubeRollingJob:
    return db.get(CubeRollingJob, job_id, populate_existing=True)


def test_网页部署无执行器时不创建永等任务(session: Session) -> None:
    _node(session, "local", role="primary")
    with pytest.raises(InvalidRequestError, match="部署执行器"):
        rolling.start(
            session, kind="upgrade", target_version="1.9.0", actor="admin", now=T0, automatic=True
        )
    assert rolling.latest(session) is None


def test_网页部署试点通过后才升级依赖且等全部真实心跳(session: Session) -> None:
    _node(session, "local", role="primary")
    session.get(CubeNode, "local").deployment_mode = "host"
    for name in ("cube-refresh-worker", "cubestore"):
        session.add(
            CubeInstance(
                id=f"local:{name}",
                node_id="local",
                service=name,
                version="1.7.8",
                reported_at=T0,
                running_generation=0,
            )
        )
    session.flush()
    job = rolling.start(
        session, kind="upgrade", target_version="1.9.0", actor="admin", now=T0, automatic=True
    )
    rolling.advance(session, now=_at(1), validate=_never)
    rolling.advance(session, now=_at(2), validate=_never)
    assert job.step == "waiting_pipeline"
    assert session.get(CubeInstance, "local:cubestore").target_version is None
    _report(session, "local:cube", _at(3), version="1.9.0")

    rolling.advance(session, now=_at(4), validate=_never)
    assert job.step == "validating" and job.status == "running"
    rolling.advance(session, now=_at(5), validate=lambda *_: [])
    assert job.step == "waiting_dependencies" and job.status == "running"
    assert session.get(CubeInstance, "local:cubestore").target_version == "1.9.0"
    rolling.advance(session, now=_at(6), validate=_never)
    assert job.status == "running"
    job.step = "dependencies_applied"
    _report(session, "local:cube-refresh-worker", _at(7), version="1.9.0")
    rolling.advance(session, now=_at(8), validate=_never)
    assert job.status == "running"
    _report(session, "local:cubestore", _at(9), version="1.9.0")
    _report(session, "local:cube", _at(9), version="1.9.0")
    rolling.advance(session, now=_at(10), validate=_never)
    assert job.status == "done"
    assert session.get(CubeCluster, "default").target_version == "1.9.0"


def test_网页部署执行器停止不能永久等待(session: Session) -> None:
    _node(session, "local", role="primary")
    session.get(CubeNode, "local").deployment_mode = "host"
    job = rolling.start(
        session, kind="upgrade", target_version="1.9.0", actor="admin", now=T0, automatic=True
    )
    rolling.advance(session, now=_at(1), validate=_never)
    rolling.advance(session, now=_at(2), validate=_never)
    rolling.advance(session, now=_at(1000), validate=_never)
    assert job.status == "failed" and "恢复" in job.error


def test_滚动重启逐台推进到完成(session: Session) -> None:
    _node(session, "ext-a")
    _node(session, "ext-b")
    job = rolling.start(session, kind="restart", target_version=None, actor="admin", now=T0)
    assert job.instances == ["ext-a:cube", "ext-b:cube"]

    rolling.advance(session, now=_at(1), validate=_never)
    a = session.get(CubeInstance, "ext-a:cube")
    assert a.drained and not session.get(CubeInstance, "ext-b:cube").drained
    rolling.advance(session, now=_at(2), validate=_never)
    assert a.generation == 1 and _job(session, job.id).step == "waiting"
    rolling.advance(session, now=_at(3), validate=_never)
    assert a.drained
    _report(session, "ext-a:cube", _at(4))
    rolling.advance(session, now=_at(5), validate=_never)
    assert not a.drained and _job(session, job.id).position == 1

    for second in (6, 7):
        rolling.advance(session, now=_at(second), validate=_never)
    _report(session, "ext-b:cube", _at(8))
    rolling.advance(session, now=_at(9), validate=_never)
    finished = _job(session, job.id)
    assert finished.status == "done"
    assert not session.get(CubeInstance, "ext-b:cube").drained


def test_就绪还是重启前的旧回报不算恢复(session: Session) -> None:
    _node(session, "ext-a")
    rolling.start(session, kind="restart", target_version=None, actor="admin", now=T0)
    rolling.advance(session, now=_at(1), validate=_never)
    rolling.advance(session, now=_at(2), validate=_never)
    row = session.get(CubeInstance, "ext-a:cube")

    row.running_generation = row.generation
    row.reported_at = _at(1)
    session.flush()
    rolling.advance(session, now=_at(3), validate=_never)
    assert row.drained


def test_某台超时停下并保持摘除(session: Session) -> None:
    _node(session, "ext-a")
    _node(session, "ext-b")
    job = rolling.start(session, kind="restart", target_version=None, actor="admin", now=T0)
    for second in (1, 2):
        rolling.advance(session, now=_at(second), validate=_never)
    _report(session, "ext-a:cube", _at(3))
    for second in (4, 5, 6):
        rolling.advance(session, now=_at(second), validate=_never)
    rolling.advance(session, now=_at(6 + 121), validate=_never)
    failed = _job(session, job.id)
    assert failed.status == "failed" and "ext-b:cube" in failed.error
    assert session.get(CubeInstance, "ext-b:cube").drained
    assert not session.get(CubeInstance, "ext-a:cube").drained


def test_升级试点比对有差异就停下_其余不动(session: Session) -> None:
    _node(session, "ext-a")
    _node(session, "ext-b")
    job = rolling.start(session, kind="upgrade", target_version="1.9.0", actor="admin", now=T0)
    rolling.advance(session, now=_at(1), validate=_never)
    rolling.advance(session, now=_at(2), validate=_never)
    pilot = session.get(CubeInstance, "ext-a:cube")
    assert pilot.target_version == "1.9.0"
    asked = []

    def validate(pilot_url: str, baseline: str | None) -> list[str]:
        asked.append((pilot_url, baseline))
        return ["valuation: 新旧版本结果不一致"]

    rolling.advance(session, now=_at(3), validate=validate)
    assert asked == []
    _report(session, "ext-a:cube", _at(4), version="1.9.0")
    rolling.advance(session, now=_at(5), validate=validate)
    assert asked == [] and _job(session, job.id).step == "validating"
    rolling.advance(session, now=_at(6), validate=validate)
    assert asked == [("http://ext-a:4000", "http://ext-b:4000")]
    failed = _job(session, job.id)
    assert failed.status == "failed" and "不一致" in failed.error
    assert pilot.drained
    other = session.get(CubeInstance, "ext-b:cube")
    assert other.target_version is None and not other.drained
    assert session.get(CubeCluster, "default").target_version == "1.7.8"


def test_本机实例升级等部署流水线_回报新版本后继续(session: Session) -> None:
    _node(session, "local", role="primary")
    job = rolling.start(session, kind="upgrade", target_version="1.9.0", actor="admin", now=T0)
    rolling.advance(session, now=_at(1), validate=_never)
    rolling.advance(session, now=_at(2), validate=_never)
    assert _job(session, job.id).step == "waiting_pipeline"

    assert cluster.target_version(session).version == "1.9.0"

    rolling.advance(session, now=_at(900), validate=_never)
    assert _job(session, job.id).status == "running"
    _report(session, "local:cube", _at(901), version="1.9.0")
    rolling.advance(session, now=_at(902), validate=_never)
    assert _job(session, job.id).step == "validating"
    rolling.advance(session, now=_at(903), validate=lambda pilot, baseline: [])
    assert _job(session, job.id).status == "done"
    assert session.get(CubeCluster, "default").target_version == "1.9.0"
    assert session.get(CubeInstance, "local:cube").target_version is None


def test_同时只能一个任务_版本只能选清单里的(session: Session) -> None:
    _node(session, "ext-a")
    rolling.start(session, kind="restart", target_version=None, actor="admin", now=T0)
    with pytest.raises(ConflictError):
        rolling.start(session, kind="restart", target_version=None, actor="admin", now=T0)
    with pytest.raises(InvalidRequestError):
        rolling.start(session, kind="upgrade", target_version="9.9.9", actor="admin", now=T0)


def test_没有实例不能发起(session: Session) -> None:
    with pytest.raises(InvalidRequestError, match="没有"):
        rolling.start(session, kind="restart", target_version=None, actor="admin", now=T0)


META = {
    "cubes": [
        {"name": "base", "type": "cube", "measures": [{"name": "base.n"}]},
        {"name": "hidden", "type": "view", "public": False, "measures": [{"name": "hidden.n"}]},
        {
            "name": "report",
            "type": "view",
            "measures": [{"name": "report.amount"}, {"name": "report.count"}],
            "dimensions": [{"name": "report.region"}],
        },
    ]
}


def test_试点比对_第一个公开视图_结果不同或跑不通都算问题(monkeypatch) -> None:
    contexts = [("m1", {"g": 1}), ("m1", {"g": 2}), ("m2", {"g": 1})]
    monkeypatch.setattr(rolling.registry, "published_contexts", lambda session: contexts)
    answers = {
        ("http://new", "m1"): [{"report.region": "CN", "report.amount": "1.00"}],
        ("http://old", "m1"): [{"report.region": "CN", "report.amount": "1.00"}],
        ("http://new", "m2"): [{"report.region": "CN", "report.amount": "2.00"}],
        ("http://old", "m2"): [{"report.region": "CN", "report.amount": "3.00"}],
    }
    loaded = []

    class Client:
        def __init__(self, urls, *args):
            self.url = urls[0]
            self.instance = self.url

        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def meta(self, context):
            return META

        def load_response(self, query, context, **_):
            return {"data": self.load(query, context)}

        def load(self, query, context):
            model = "m1" if context is contexts[0][1] else "m2"
            loaded.append((self.url, model, query))
            return answers[(self.url, model)]

    monkeypatch.setattr(rolling, "CubeClient", Client)
    problems = rolling.compare(None, "http://new", "http://old")
    assert problems == ["m2：新旧版本结果不一致（report.amount 按 report.region）"]

    assert [(u, m) for u, m, _ in loaded] == [
        ("http://new", "m1"),
        ("http://new", "m2"),
        ("http://old", "m1"),
        ("http://old", "m2"),
    ]
    assert loaded[0][2] == {
        "measures": ["report.amount"],
        "dimensions": ["report.region"],
        "order": [["report.region", "asc"]],
        "limit": 20,
    }

    loaded.clear()
    assert rolling.compare(None, "http://new", None) == []
    assert {u for u, _, _ in loaded} == {"http://new"}

    def broken(self, context):
        raise RuntimeError("compile error")

    monkeypatch.setattr(Client, "meta", broken)

    both = rolling.compare(None, "http://new", "http://old")
    assert both == [] and both.notes[0].startswith("m1：升级前也跑不通")

    def broken_new(self, context):
        if self.url == "http://new":
            raise RuntimeError("compile error")
        return META

    monkeypatch.setattr(Client, "meta", broken_new)
    assert rolling.compare(None, "http://new", "http://old") == [
        "m1：新版本上编译模型（/meta）失败：compile error（升级前 0.0 秒跑完）",
        "m2：新版本上编译模型（/meta）失败：compile error（升级前 0.0 秒跑完）",
    ]


def test_试点比对期间不锁实例行_心跳照常写入(monkeypatch) -> None:

    monkeypatch.setattr(rolling, "DRAIN_SECONDS", 0)
    current = versions.get("1.7.8")
    monkeypatch.setattr(
        versions, "load", lambda: (current, current.model_copy(update={"version": "1.9.0"}))
    )
    engine = create_engine(get_settings().database_url)

    def clean() -> None:
        with Session(engine) as db:
            for model in (CubeRollingJob, CubeNode, CubeJoinToken):
                db.execute(delete(model))
            db.commit()

    clean()
    try:
        with Session(engine) as db:
            _node(db, "ext-a")
            _node(db, "ext-b")
            rolling.start(db, kind="upgrade", target_version="1.9.0", actor="admin", now=T0)
            db.commit()
            for second in (1, 2):
                rolling.advance(db, now=_at(second), validate=_never)
                db.commit()
            _report(db, "ext-a:cube", _at(3), version="1.9.0")
            db.commit()
            beats = []

            def validate(pilot: str, baseline: str | None) -> list[str]:
                with engine.connect() as other:
                    other.execute(text("SET lock_timeout = '1s'"))
                    other.execute(
                        text("UPDATE cube_instance SET reported_at = now() WHERE id = 'ext-a:cube'")
                    )
                    other.commit()
                    beats.append(pilot)
                return []

            rolling.advance(db, now=_at(4), validate=_never)
            db.commit()
            assert beats == []
            rolling.advance(db, now=_at(5), validate=validate)
            db.commit()
            assert beats == ["http://ext-a:4000"]
    finally:
        clean()
        engine.dispose()


def _to_pilot_check(session: Session) -> CubeRollingJob:
    _node(session, "ext-a")
    _node(session, "ext-b")
    job = rolling.start(session, kind="upgrade", target_version="1.9.0", actor="admin", now=T0)
    for second in (1, 2):
        rolling.advance(session, now=_at(second), validate=_never)
    _report(session, "ext-a:cube", _at(3), version="1.9.0")
    return job


def test_试点失败_试点退回集群版本_换回来之前不能恢复分流(session: Session) -> None:

    job = _to_pilot_check(session)
    rolling.advance(session, now=_at(4), validate=_never)
    rolling.advance(session, now=_at(5), validate=lambda pilot, baseline: ["m：不一致"])
    assert _job(session, job.id).status == "failed"
    pilot = session.get(CubeInstance, "ext-a:cube")
    assert pilot.drained and pilot.target_version is None
    with pytest.raises(InvalidRequestError, match="1.9.0"):
        cluster.drain(session, "ext-a:cube", False)
    _report(session, "ext-a:cube", _at(10), version="1.7.8")
    assert not cluster.drain(session, "ext-a:cube", False).drained


def test_任务可取消_正在换的那台退回集群版本(session: Session) -> None:

    _node(session, "local", role="primary")
    job = rolling.start(session, kind="upgrade", target_version="1.9.0", actor="admin", now=T0)
    for second in (1, 2):
        rolling.advance(session, now=_at(second), validate=_never)
    assert cluster.target_version(session).version == "1.9.0"
    rolling.cancel(session, job.id, now=_at(3))
    cancelled = _job(session, job.id)
    assert cancelled.status == "failed" and "取消" in cancelled.error

    assert cluster.target_version(session).version == "1.7.8"
    cluster.drain(session, "local:cube", False)
    rolling.start(session, kind="restart", target_version=None, actor="admin", now=T0)
    with pytest.raises(InvalidRequestError):
        rolling.cancel(session, cancelled.id, now=_at(4))


def test_升级等换镜像给足时间_首次拉镜像要几分钟(session: Session) -> None:
    _node(session, "ext-a")
    job = rolling.start(session, kind="upgrade", target_version="1.9.0", actor="admin", now=T0)
    for second in (1, 2):
        rolling.advance(session, now=_at(second), validate=_never)
    rolling.advance(session, now=_at(2 + 121), validate=_never)
    assert _job(session, job.id).status == "running"
    rolling.advance(session, now=_at(2 + 601), validate=_never)
    failed = _job(session, job.id)
    assert failed.status == "failed" and "ext-a:cube" in failed.error
    assert session.get(CubeInstance, "ext-a:cube").target_version is None


def test_试点比对加一条非_UTC_时区的时间维度查询(monkeypatch) -> None:

    monkeypatch.setattr(rolling.cluster, "instance_version", lambda session, url: "1.7.8")
    meta = {
        "cubes": [
            {
                "name": "report",
                "type": "view",
                "measures": [{"name": "report.amount"}],
                "dimensions": [
                    {"name": "report.region", "type": "string"},
                    {"name": "report.day", "type": "time"},
                ],
            }
        ]
    }
    monkeypatch.setattr(rolling.registry, "published_contexts", lambda session: [("m", {})])
    loaded = []

    class Client:
        def __init__(self, urls, *args):
            self.url = urls[0]
            self.instance = self.url

        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def meta(self, context):
            return meta

        def load_response(self, query, context, **_):
            return {"data": self.load(query, context)}

        def load(self, query, context):
            loaded.append((self.url, query))
            if "timezone" in query and self.url == "http://new":
                return [{"report.day": "2026-01-01T00:00:00.000", "report.amount": "1"}]
            if "timezone" in query:
                return [{"report.day": "2026-01-01T16:00:00.000", "report.amount": "1"}]
            return [{"report.region": "CN", "report.amount": "1"}]

    monkeypatch.setattr(rolling, "CubeClient", Client)
    problems = rolling.compare(None, "http://new", "http://old")
    assert problems == ["m：新旧版本结果不一致（report.amount 按 report.day，时区 Asia/Shanghai）"]
    timed = [q for _, q in loaded if "timezone" in q]
    assert timed[0] == {
        "measures": ["report.amount"],
        "dimensions": ["report.day"],
        "order": [["report.day", "asc"]],
        "limit": 20,
        "timezone": "Asia/Shanghai",
    }


@pytest.mark.parametrize(
    "zone,new_raw,old_raw",
    [
        ("Asia/Shanghai", "2026-01-01T08:00:00.000", "2026-01-01T16:00:00.000"),
        ("America/New_York", "2025-12-31T19:00:00.000", "2025-12-31T14:00:00.000"),
        ("UTC", "2026-01-01T00:00:00.000", "2026-01-01T00:00:00.000"),
    ],
)
def test_试点按实例版本补偿普通时间维度_相同日期不能误拒绝(
    monkeypatch, zone: str, new_raw: str, old_raw: str
) -> None:

    meta = {
        "cubes": [
            {
                "name": "report",
                "type": "view",
                "measures": [{"name": "report.amount"}],
                "dimensions": [
                    {"name": "report.region", "type": "string"},
                    {"name": "report.day", "type": "time"},
                ],
            }
        ]
    }
    context = {"tenant_id": "default", "actor": "admin", "model_key": "a" * 64}
    monkeypatch.setattr(rolling.registry, "published_contexts", lambda session: [("m", context)])
    monkeypatch.setattr(rolling, "SAMPLE_TIMEZONE", zone)
    running = {"http://new": "1.7.50", "http://old": "1.7.8"}
    monkeypatch.setattr(rolling.cluster, "instance_version", lambda session, url: running[url])
    amounts = {"http://new": "1.000000", "http://old": "1.000000"}

    class Client:
        def __init__(self, urls, *args):
            self.url = urls[0]
            self.instance = self.url

        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def meta(self, received):
            assert received is context
            return meta

        def load_response(self, query, received, **_):
            return {"data": self.load(query, received)}

        def load(self, query, received):
            assert received is context
            if query["dimensions"] == ["report.day"]:
                return [
                    {
                        "report.day": new_raw if self.url == "http://new" else old_raw,
                        "report.amount": amounts[self.url],
                    }
                ]
            return [{"report.region": "CN", "report.amount": amounts[self.url]}]

    monkeypatch.setattr(rolling, "CubeClient", Client)
    assert rolling.compare(None, "http://new", "http://old") == []
    amounts["http://new"] = "2.000000"
    assert rolling.compare(None, "http://new", "http://old")


def test_试点比对ClickHouse出的普通时间维度不按版本撤时区(monkeypatch) -> None:

    meta = {
        "cubes": [
            {
                "name": "report",
                "type": "view",
                "measures": [{"name": "report.amount"}],
                "dimensions": [{"name": "report.day", "type": "time"}],
            }
        ]
    }
    monkeypatch.setattr(rolling.registry, "published_contexts", lambda session: [("m", {})])
    running = {"http://new": "1.8.31", "http://old": "1.7.8"}
    monkeypatch.setattr(rolling.cluster, "instance_version", lambda session, url: running[url])

    class Client:
        def __init__(self, urls, *args):
            self.instance = urls[0]

        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def meta(self, context):
            return meta

        def load_response(self, query, context, **_):
            row = {"report.day": "2026-12-25T00:00:00.000", "report.amount": "1"}
            return {"data": [row], "dbType": "clickhouse", "external": False}

    monkeypatch.setattr(rolling, "CubeClient", Client)
    assert rolling.compare(None, "http://new", "http://old") == []


def test_试点补偿不改变粒度时间维度(monkeypatch) -> None:
    meta = {
        "cubes": [
            {
                "name": "report",
                "type": "view",
                "measures": [{"name": "report.amount"}],
                "dimensions": [{"name": "report.day", "type": "time"}],
            }
        ]
    }
    query = {
        "measures": ["report.amount"],
        "dimensions": [],
        "timeDimensions": [{"dimension": "report.day", "granularity": "month"}],
        "timezone": "Asia/Shanghai",
    }
    monkeypatch.setattr(rolling.registry, "published_contexts", lambda session: [("m", {})])
    monkeypatch.setattr(rolling, "_sample_queries", lambda metadata: [query])
    running = {"http://new": "1.7.50", "http://old": "1.7.8"}
    monkeypatch.setattr(rolling.cluster, "instance_version", lambda session, url: running[url])

    class Client:
        def __init__(self, urls, *args):
            self.url = urls[0]
            self.instance = self.url

        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def meta(self, context):
            return meta

        def load_response(self, requested, context, **_):
            return {"data": self.load(requested, context)}

        def load(self, requested, context):
            assert requested is query
            return [
                {
                    "report.day": "2026-01-01T00:00:00.000",
                    "report.day.month": "2026-01-01T00:00:00.000",
                    "report.amount": "1.000000",
                }
            ]

    monkeypatch.setattr(rolling, "CubeClient", Client)
    assert rolling.compare(None, "http://new", "http://old") == []


@pytest.mark.parametrize("view", ["analysis", "analysis_archive"])
@pytest.mark.parametrize("zone", ["Asia/Shanghai", "UTC"])
def test_真实客户端移除默认视图前缀后仍按版本补偿日期(monkeypatch, view: str, zone: str) -> None:

    context = {"tenant_id": "default", "actor": "admin", "model_key": "a" * 64}
    monkeypatch.setattr(rolling.registry, "published_contexts", lambda session: [("m", context)])
    monkeypatch.setattr(rolling, "SAMPLE_TIMEZONE", zone)
    running = {"http://new": "1.7.50", "http://old": "1.7.8"}
    monkeypatch.setattr(rolling.cluster, "instance_version", lambda session, url: running[url])
    amounts = {"new": "1.000000", "old": "1.000000"}
    metadata = {
        "cubes": [
            {
                "name": view,
                "type": "view",
                "measures": [{"name": f"{view}.amount"}],
                "dimensions": [
                    {"name": f"{view}.region", "type": "string"},
                    {"name": f"{view}.day", "type": "time"},
                ],
            }
        ]
    }

    def response(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/meta"):
            return httpx.Response(200, json=metadata)
        assert request.url.path.endswith("/load") and request.method == "POST"
        query = json.loads(request.content)["query"]
        host = request.url.host
        if query.get("timeDimensions"):
            data = {
                f"{view}.region": "CN",
                f"{view}.day": "2026-01-01T00:00:00.000",
                f"{view}.day.month": "2026-01-01T00:00:00.000",
                f"{view}.amount": amounts[host],
            }
        elif query["dimensions"] == [f"{view}.day"]:
            assert query["timezone"] == zone
            raw = "2026-01-01T00:00:00.000"
            if zone != "UTC":
                raw = "2026-01-01T08:00:00.000" if host == "new" else "2026-01-01T16:00:00.000"
            data = {f"{view}.day": raw, f"{view}.amount": amounts[host]}
        else:
            assert query["dimensions"] == [f"{view}.region"]
            data = {f"{view}.region": "CN", f"{view}.amount": amounts[host]}
        return httpx.Response(200, json={"data": [data]})

    ordinary_samples = rolling._sample_queries

    def samples(meta):

        return [
            *ordinary_samples(meta),
            {
                "measures": [f"{view}.amount"],
                "dimensions": [f"{view}.region"],
                "timeDimensions": [{"dimension": f"{view}.day", "granularity": "month"}],
                "timezone": zone,
            },
        ]

    monkeypatch.setattr(rolling, "_sample_queries", samples)
    real_client = rolling.CubeClient

    def client(urls, secret, timeout):
        return real_client(urls, secret, timeout, transport=httpx.MockTransport(response))

    monkeypatch.setattr(rolling, "CubeClient", client)
    assert rolling.compare(None, "http://new", "http://old") == []
    amounts["new"] = "2.000000"
    differences = rolling.compare(None, "http://new", "http://old")
    assert differences and all("新旧版本结果不一致" in issue for issue in differences)


def _messages(job: CubeRollingJob, level: str | None = None) -> list[str]:
    return [e["message"] for e in job.log if level is None or e["level"] == level]


def test_运行日志_记下每一步_页面据此显示进度(session: Session) -> None:

    _node(session, "ext-a")
    _node(session, "ext-b")
    job = rolling.start(session, kind="upgrade", target_version="1.9.0", actor="admin", now=T0)
    assert (
        "升级到 Cube 1.9.0" in _messages(job)[0] and "ext-a:cube、ext-b:cube" in _messages(job)[0]
    )
    rolling.advance(session, now=_at(1), validate=_never)
    rolling.advance(session, now=_at(2), validate=_never)
    log = _messages(job)
    assert any("[1/2] 摘除 ext-a:cube" in m for m in log)
    assert any("请求把 ext-a:cube 换成 Cube 1.9.0" in m and "配置代理" in m for m in log)
    entry = job.log[-1]
    assert datetime.fromisoformat(entry["at"]) == _at(2) and entry["level"] == "info"

    before = len(job.log)
    rolling.advance(session, now=_at(10), validate=_never)
    assert len(job.log) == before
    rolling.advance(session, now=_at(40), validate=_never)
    assert "仍在等 ext-a:cube 恢复：已 38 秒" in _messages(job)[-1]

    session.get(CubeInstance, "ext-a:cube").error = "pull access denied"
    rolling.advance(session, now=_at(41), validate=_never)
    rolling.advance(session, now=_at(42), validate=_never)
    assert _messages(job, "error") == ["ext-a:cube 回报错误：pull access denied"]

    session.get(CubeInstance, "ext-a:cube").error = ""
    _report(session, "ext-a:cube", _at(50), version="1.9.0")
    rolling.advance(session, now=_at(51), validate=_never)
    assert any("开始试点比对" in m and "ext-b" not in m for m in _messages(job))
    assert _job(session, job.id).step == "validating"
    rolling.advance(session, now=_at(52), validate=lambda *_: [])
    assert "试点比对通过" in _messages(job) and "ext-a:cube 恢复分流" in _messages(job)


def test_运行日志_失败原因逐行记下_日志有上限且保留第一条(session: Session) -> None:
    _node(session, "ext-a")
    job = rolling.start(session, kind="upgrade", target_version="1.9.0", actor="admin", now=T0)
    for second in (1, 2):
        rolling.advance(session, now=_at(second), validate=_never)
    _report(session, "ext-a:cube", _at(3), version="1.9.0")
    rolling.advance(session, now=_at(4), validate=_never)
    rolling.advance(session, now=_at(5), validate=lambda *_: ["m1：不一致", "m2：编译失败"])
    errors = _messages(session.get(CubeRollingJob, job.id), "error")
    assert errors[0].startswith("任务停止：试点比对没通过") and errors[1:] == [
        "m1：不一致",
        "m2：编译失败",
    ]

    first = job.log[0]["message"]
    for number in range(rolling.job_log.LIMIT + 50):
        rolling.job_log.append(job, _at(100 + number), f"第 {number} 条")
    assert len(job.log) == rolling.job_log.LIMIT
    assert job.log[0]["message"] == first and job.log[-1]["message"].endswith(
        f"第 {rolling.job_log.LIMIT + 49} 条"
    )


def test_运行日志_不泄露密钥(session: Session) -> None:

    _node(session, "ext-a")
    job = rolling.start(session, kind="restart", target_version=None, actor="admin", now=T0)
    rolling.job_log.append(
        job,
        T0,
        "pull https://user:hunter2@registry.example/x failed, Authorization: Bearer abc.def password=hunter2",
    )
    text = job.log[-1]["message"]
    assert "hunter2" not in text and "abc.def" not in text


def test_只有一台_升级前先记结果_比对失败退回后恢复分流(session: Session) -> None:

    _node(session, "local", role="primary")
    job = rolling.start(session, kind="upgrade", target_version="1.9.0", actor="admin", now=T0)
    before = {"m": rolling.Sample([{"q": 1}], [[{"a": "1"}]], "", 0.5)}
    captured: list[str] = []

    def capture(url: str):
        captured.append(url)
        return before

    rolling.advance(session, now=_at(1), validate=_never, capture=capture)
    assert captured == ["http://local:4000"]
    rolling.advance(session, now=_at(2), validate=_never, capture=capture)
    _report(session, "local:cube", _at(3), version="1.9.0")
    rolling.advance(session, now=_at(4), validate=_never, capture=capture)
    seen = []

    def validate(pilot, baseline):
        seen.append(baseline)
        return rolling.Comparison(
            ["m：新旧版本结果不一致（q）"], ["m：新版本 30.0 秒，升级前 0.5 秒"]
        )

    rolling.advance(session, now=_at(5), validate=validate, capture=capture)
    assert seen == [before]
    failed = _job(session, job.id)
    assert failed.status == "failed"
    messages = [entry["message"] for entry in failed.log]
    assert "m：新版本 30.0 秒，升级前 0.5 秒" in messages
    row = session.get(CubeInstance, "local:cube")

    assert row.target_version is None and row.drained
    assert rolling._BEFORE == {}
    rolling.advance(session, now=_at(6), validate=_never)
    assert session.get(CubeInstance, "local:cube").drained
    _report(session, "local:cube", _at(7), version="1.7.8")
    rolling.advance(session, now=_at(8), validate=_never)
    assert not session.get(CubeInstance, "local:cube").drained

    cluster.drain(session, "local:cube", True)
    rolling.advance(session, now=_at(9), validate=_never)
    assert session.get(CubeInstance, "local:cube").drained


def test_试点比对_超时写明等了多久_升级前多快(monkeypatch) -> None:
    contexts = [("m", {"g": 1})]
    monkeypatch.setattr(rolling.registry, "published_contexts", lambda session: contexts)

    class Client:
        def __init__(self, urls, *args):
            self.url = urls[0]
            self.instance = self.url

        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def meta(self, context):
            return META

        def load_response(self, query, context, **_):
            return {"data": self.load(query, context)}

        def load(self, query, context):
            raise rolling.CubeTimeoutError("查询超时")

    monkeypatch.setattr(rolling, "CubeClient", Client)
    before = {"m": rolling.Sample([], [[]], "", 12.0)}
    [problem] = rolling.compare(None, "http://new", before)
    assert problem.startswith(
        "m：新版本上示例查询（report.amount 按 report.region）超时：等了 0 秒"
    )
    assert "Continue wait" in problem and problem.endswith("（升级前 12.0 秒跑完）")
