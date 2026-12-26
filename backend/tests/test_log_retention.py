from __future__ import annotations

from collections.abc import Iterator
from datetime import datetime, timedelta, timezone
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, delete, func, select
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import NullPool

from apps.api.deps import get_principal, get_session
from apps.api.main import create_app
from core.settings import get_settings
from db.models import CubeLog, QueryLog, SystemLogRetention, SystemTimezone
from modules.governance import log_retention
from modules.governance.tokens import Principal

ADMIN = Principal(actor_type="user", actor_id="admin", role="admin", display_name="管理员")
VIEWER = Principal(actor_type="user", actor_id="viewer", role="viewer", display_name="查看者")
pytestmark = pytest.mark.integration


@pytest.fixture
def engine() -> Iterator[Engine]:
    eng = create_engine(get_settings().database_url, poolclass=NullPool)
    with Session(eng) as s:
        s.execute(delete(SystemLogRetention))
        s.execute(delete(SystemTimezone))
        s.add(SystemTimezone(id=1, timezone="Asia/Shanghai", updated_by="t"))
        s.commit()
    yield eng
    with Session(eng) as s:
        s.execute(delete(SystemLogRetention))
        s.execute(delete(SystemTimezone))
        s.commit()
    eng.dispose()


def client_for(engine: Engine, principal: Principal) -> TestClient:
    app = create_app()

    def dep():  # noqa: ANN202
        with Session(engine, expire_on_commit=False) as session:
            yield session
            session.commit()

    app.dependency_overrides[get_session] = dep
    app.dependency_overrides[get_principal] = lambda: principal
    return TestClient(app, raise_server_exceptions=False)


def test_缺省值与_PUT_越界_非管理员(engine) -> None:
    admin = client_for(engine, ADMIN)
    assert admin.get("/api/v1/admin/log-retention").json()["query_log_days"] == 365

    assert admin.get("/api/v1/admin/log-retention").json()["cube_log_days"] == 180
    ok = admin.put(
        "/api/v1/admin/log-retention",
        json={"query_log_days": 400, "cube_log_days": 200, "cleanup_hour": 5},
    )
    assert ok.status_code == 200 and ok.json()["cube_log_days"] == 200
    for field in ("query_log_days", "cube_log_days", "perf_record_days", "task_run_days"):
        bad = admin.put("/api/v1/admin/log-retention", json={field: 179})
        assert bad.status_code == 422, field
    assert admin.put("/api/v1/admin/log-retention", json={"mcp_log_days": 30}).status_code == 422
    assert client_for(engine, VIEWER).get("/api/v1/admin/log-retention").status_code == 403


def _seed(engine: Engine, tag: str, days: int) -> None:
    at = datetime.now(timezone.utc) - timedelta(days=days)
    with Session(engine) as s:
        s.add(QueryLog(request_id=tag, actor_type="user", occurred_at=at, instance=tag))
        s.add(CubeLog(occurred_at=at, instance=tag, level="info", message="m"))
        s.commit()


def _count(engine: Engine, tag: str) -> tuple[int, int]:
    with Session(engine) as s:
        return (
            s.scalar(select(func.count()).select_from(QueryLog).where(QueryLog.instance == tag)),
            s.scalar(select(func.count()).select_from(CubeLog).where(CubeLog.instance == tag)),
        )


def test_到点才清_只删过期_一天一次_按系统时区(engine) -> None:
    tag = "ret-" + uuid4().hex[:8]
    _seed(engine, tag, 40)
    _seed(engine, tag, 10)
    _seed(engine, tag, 1)

    now = datetime(2026, 9, 26, 19, 0, tzinfo=timezone.utc)
    with Session(engine) as s:
        assert log_retention.maybe_cleanup(s, now - timedelta(hours=1)) is False
    assert _count(engine, tag) == (3, 3)
    with Session(engine) as s:
        assert log_retention.maybe_cleanup(s, now) is True

    with Session(engine) as s:
        assert log_retention.maybe_cleanup(s, now + timedelta(minutes=10)) is False


def test_按保留天数分批删_只删过期(engine) -> None:

    tag = "ret-" + uuid4().hex[:8]
    _seed(engine, tag, 400)
    _seed(engine, tag, 200)
    _seed(engine, tag, 10)
    with Session(engine) as s:
        s.add(
            SystemLogRetention(
                id=1, query_log_days=365, cube_log_days=7, cleanup_hour=3, updated_by="t"
            )
        )
        s.commit()
    shanghai_3am = datetime.now(timezone.utc).replace(hour=19, minute=0, second=0, microsecond=0)
    with Session(engine) as s:
        assert log_retention.maybe_cleanup(s, shanghai_3am) is True
    assert _count(engine, tag) == (2, 1)
    with Session(engine) as s:
        assert s.get(SystemLogRetention, 1).last_cleanup_at is not None


def test_scheduler_接线(engine, monkeypatch) -> None:
    from apps.scheduler.main import SchedulerApp

    called = []
    monkeypatch.setattr(log_retention, "maybe_cleanup", lambda s, now: called.append(now) or False)
    app = object.__new__(SchedulerApp)
    app.session_factory = lambda: Session(engine)
    app.cleanup_cube_logs()
    assert len(called) == 1


def test_分批删除_每批只删_BATCH_行(engine, monkeypatch) -> None:
    tag = "ret-" + uuid4().hex[:8]
    for _ in range(5):
        _seed(engine, tag, 400)
    monkeypatch.setattr(log_retention, "BATCH", 2)
    with Session(engine) as s:
        s.add(
            SystemLogRetention(
                id=1, query_log_days=30, cube_log_days=7, cleanup_hour=3, updated_by="t"
            )
        )
        s.commit()
    commits = []
    with Session(engine) as s:
        real = s.commit
        s.commit = lambda: (commits.append(1), real())[1]
        assert log_retention.maybe_cleanup(s, datetime.now(timezone.utc).replace(hour=19)) is True
    assert _count(engine, tag) == (0, 0)
    assert len(commits) >= 3 + 3
