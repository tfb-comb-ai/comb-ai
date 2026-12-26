from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import Mock
from uuid import uuid4

import httpx
import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from core.settings import get_settings
from db.models import QueryLog
from modules.cube_gateway import execution, query_log
from modules.cube_gateway.client import (
    CubeProtocolError,
    CubeTimeoutError,
    CubeTransportError,
    CubeUnreachableError,
)
from modules.governance.tokens import Principal
from tests.test_cube_gateway_execution import _artifact, _request


@pytest.fixture
def engine():
    engine = create_engine(get_settings().database_url)
    yield engine
    engine.dispose()


def _bound(engine, tenant: str) -> Session:
    session = Session(engine)
    session.info["principal"] = Principal(
        actor_type="user", actor_id="analyst", role="viewer", tenant_id=tenant
    )
    session.info["cube_identity"] = {
        "tenant": tenant,
        "actor": "analyst",
        "groups": ["viewer"],
        "spaces": [],
    }
    return session


def _rows(engine, tenant: str) -> list[QueryLog]:
    with Session(engine) as s:
        return list(s.scalars(select(QueryLog).where(QueryLog.tenant_id == tenant)))


@pytest.mark.integration
def test_成功写一行_成员名行数实例耗时租户(engine) -> None:
    tenant = "t_" + uuid4().hex[:10]
    with (
        _bound(engine, tenant) as session,
        query_log.logged(session, "query", model_id="valuation", version_id="rel1") as rec,
    ):
        rec.instance = "http://cube-a:4000"
        rec.row_count = 3
        rec.metrics = ["report.revenue"]
        rec.dimensions = ["report.region"]
    [row] = _rows(engine, tenant)
    assert (row.kind, row.status, row.error) == ("query", "ok", None)
    assert (row.model_id, row.version_id, row.instance) == (
        "valuation",
        "rel1",
        "http://cube-a:4000",
    )
    assert (row.actor_type, row.actor_id, row.row_count) == ("user", "analyst", 3)
    assert row.metrics == ["report.revenue"] and row.dimensions == ["report.region"]
    assert row.duration_ms >= 0 and len(row.request_id) > 0


@pytest.mark.integration
@pytest.mark.parametrize(
    ("error", "status"),
    [
        (CubeTimeoutError("Cube 查询超时"), "timeout"),
        (CubeUnreachableError("无法连接 Cube"), "unreachable"),
        (CubeProtocolError("Cube 查询或模型编译失败"), "error"),
    ],
)
def test_失败也留一行_请求事务回滚后还在(engine, error, status) -> None:
    tenant = "t_" + uuid4().hex[:10]
    session = _bound(engine, tenant)
    session.begin()
    with pytest.raises(type(error)), query_log.logged(session, "query", model_id="valuation"):
        raise error
    session.rollback()
    session.close()
    [row] = _rows(engine, tenant)
    assert row.status == status
    assert row.error == str(error)


def test_写不进去不影响取数() -> None:

    session = SimpleNamespace(info={"cube_identity": {"tenant": "t", "actor": "a"}})
    with query_log.logged(session, "query") as rec:
        rec.row_count = 1


def test_取数与编译都记日志_失败照常抛出(monkeypatch) -> None:
    written: list[tuple[query_log.Record, str, str | None]] = []
    monkeypatch.setattr(
        query_log,
        "_write",
        lambda session, rec, status, error, ms: written.append((rec, status, error)),
    )
    artifact = _artifact()
    metadata = {
        "cubes": [
            {
                "name": "report",
                "measures": [{"name": "report.revenue"}],
                "dimensions": [{"name": "report.region"}],
            }
        ]
    }
    monkeypatch.setattr(
        execution,
        "resolve",
        Mock(return_value=(artifact, metadata, "rel1", artifact.snapshot_set_id, "UTC")),
    )
    monkeypatch.setattr(execution.version_references, "renew", Mock())
    monkeypatch.setattr(execution, "_context", lambda session, artifact: {"model": "b" * 64})

    monkeypatch.setattr(execution, "_urls", lambda service, session: service.settings.cube_urls)
    fail = {"load": False}

    class Client:
        instance = "http://cube-b:4000"

        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def meta(self, context):
            return metadata

        def load_response(self, query, context):
            if fail["load"]:
                raise CubeProtocolError("Cube 查询或模型编译失败")
            return {"data": [{"report.revenue": "1", "report.region": "华东"}], "annotation": {}}

        def compile_sql(self, query, context):
            return "SELECT 1", []

    monkeypatch.setattr(execution, "CubeClient", Client)
    service = SimpleNamespace(
        settings=SimpleNamespace(
            cube_urls=["http://cube"], cube_api_secret="s" * 40, cube_timeout_seconds=10
        )
    )
    session = SimpleNamespace(info={}, get=lambda *args, **kwargs: None)
    execution.run(service, session, _request())
    execution.compile(service, session, _request())
    fail["load"] = True
    with pytest.raises(CubeProtocolError):
        execution.run(service, session, _request())
    assert [(r.kind, s) for r, s, _ in written] == [
        ("query", "ok"),
        ("compile", "ok"),
        ("query", "error"),
    ]
    ok = written[0][0]
    assert (ok.model_id, ok.version_id, ok.instance, ok.row_count) == (
        "valuation",
        "rel1",
        "http://cube-b:4000",
        1,
    )
    assert ok.metrics == ["report.revenue"] and ok.dimensions == ["report.region"]


@pytest.mark.integration
def test_连接池被请求占满时日志照样在_1_秒内写进去(engine) -> None:

    import time

    small = create_engine(get_settings().database_url, pool_size=1, max_overflow=0, pool_timeout=2)
    tenant = "t_" + uuid4().hex[:10]
    session = Session(small)
    session.info["cube_identity"] = {"tenant": tenant, "actor": "a"}
    session.execute(select(1))
    started = time.monotonic()
    with query_log.logged(session, "query"):
        pass
    assert time.monotonic() - started < 1.0
    session.close()
    small.dispose()
    assert len(_rows(engine, tenant)) == 1


@pytest.mark.integration
def test_过长的_request_id_不能让日志行丢失(engine) -> None:

    from core.logging import request_id_var

    tenant = "t_" + uuid4().hex[:10]
    token = request_id_var.set("x" * 200)
    try:
        with (
            _bound(engine, tenant) as session,
            query_log.logged(session, "query", model_id="m" * 100),
        ):
            pass
    finally:
        request_id_var.reset(token)
    [row] = _rows(engine, tenant)
    assert len(row.request_id) <= 36 and len(row.model_id) <= 64


@pytest.mark.integration
def test_错误文字里的筛选值与长数字被洗掉(engine) -> None:

    from contracts.errors import InvalidQueryError

    tenant = "t_" + uuid4().hex[:10]
    message = (
        "invalid input syntax for type numeric: \"华东-机密\"; 数值必须是十进制数：'12345678901234'"
    )
    with (
        pytest.raises(InvalidQueryError),
        _bound(engine, tenant) as session,
        query_log.logged(session, "query"),
    ):
        raise InvalidQueryError(message)
    [row] = _rows(engine, tenant)
    assert "华东-机密" not in row.error and "12345678901234" not in row.error
    assert "invalid input syntax" in row.error


def test_失败时也记下尝试过的实例() -> None:

    from modules.cube_gateway.client import CubeClient

    class Boom(CubeClient):
        pass

    def handler(request):
        return httpx.Response(500)

    client = CubeClient(["http://cube-a:4000"], "s" * 40, transport=httpx.MockTransport(handler))
    with pytest.raises(CubeTransportError):
        client.meta({"model": "a" * 64})
    assert client.instance == "http://cube-a:4000"
