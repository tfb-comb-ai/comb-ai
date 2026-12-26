from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from apps.api.main import create_app
from core.settings import get_settings
from db.models import CubeLog

CUBE_JS = Path(__file__).resolve().parents[2] / "cube" / "cube.js"
SECRET = "engine-log-secret-that-is-at-least-32-bytes"
TENANT = "tenant_a"
MODEL = "c" * 64


def _redact(message: str, params: dict) -> dict:
    script = (
        f"const c = require({json.dumps(str(CUBE_JS))});"
        f"process.stdout.write(JSON.stringify(c._redact({json.dumps(message)}, "
        f"{json.dumps(params)})));"
    )
    out = subprocess.run(["node", "-e", script], capture_output=True, text=True, check=True)
    return json.loads(out.stdout)


@pytest.mark.skipif(shutil.which("node") is None, reason="需要 node 跑 cube.js")
def test_钩子只留白名单字段_不带筛选值_SQL_安全上下文() -> None:
    secret_value = "身份证号-110101199001011234"
    params = {
        "requestId": "req-1",
        "duration": 12.6,
        "timeInQueue": 1200.4,
        "queueSize": 3,
        "apiType": "rest",
        "securityContext": {
            "kind": "cube-query",
            "tenant": TENANT,
            "model": MODEL,
            "groups": ["viewer"],
            "snapshots": {"fact": "d" * 64},
        },
        "query": {
            "measures": ["v.amount"],
            "dimensions": ["v.name"],
            "timeDimensions": [
                {
                    "dimension": "v.day",
                    "granularity": "month",
                    "dateRange": ["2026-01-01", "2026-02-01"],
                }
            ],
            "filters": [
                {"member": "v.name", "operator": "equals", "values": [secret_value]},
                {"or": [{"member": "v.code", "operator": "contains", "values": [secret_value]}]},
            ],
            "limit": 10,
        },
        "values": [secret_value],
        "error": "boom",
    }
    event = _redact("Load Request Success", params)
    text = json.dumps(event, ensure_ascii=False)
    for leaked in (secret_value, "securityContext", "snapshots", "groups", "2026-01-01", "values"):
        assert leaked not in text, leaked
    assert event["tenant"] == TENANT and event["model"] == MODEL
    assert (event["level"], event["request_id"], event["duration_ms"]) == ("error", "req-1", 13)
    assert event["queue_ms"] == 1200 and event["queue_size"] == 3
    assert event["query"]["filters"] == [
        {"member": "v.name", "operator": "equals"},
        {"or": [{"member": "v.code", "operator": "contains"}]},
    ]
    assert event["query"]["time_dimensions"] == [{"dimension": "v.day", "granularity": "month"}]

    sql = _redact("Error while querying", {"query": f"SELECT 1 WHERE x = '{secret_value}'"})
    assert "query" not in sql and secret_value not in json.dumps(sql, ensure_ascii=False)

    err = _redact(
        "User Error",
        {
            "error": "Can't parse date: '2026-13-45' invalid input syntax for type numeric: \"华东\" 123456"
        },
    )
    assert "2026-13-45" not in err["error"] and "华东" not in err["error"]
    assert "123456" not in err["error"] and "Can't parse date" in err["error"]

    bad = _redact("Performing query completed", {"timeInQueue": -1, "queueSize": "x"})
    assert "queue_ms" not in bad and "queue_size" not in bad

    odd = _redact("User Error", {"securityContext": {"tenant": "a b", "model": "xyz"}})
    assert "tenant" not in odd and "model" not in odd


@pytest.fixture
def api(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("CUBEJS_API_SECRET", SECRET)
    get_settings.cache_clear()
    try:
        yield TestClient(create_app())
    finally:
        get_settings.cache_clear()


def _event(**extra) -> dict:
    return {
        "at": "2026-09-26T01:02:03Z",
        "level": "info",
        "message": "Load Request Success",
        "request_id": "req-1",
        "duration_ms": 12,
        "tenant": TENANT,
        "model": MODEL,
        "query": {
            "measures": ["v.amount"],
            "filters": [{"member": "v.name", "operator": "equals"}],
        },
        **extra,
    }


def _post(api, body, secret=SECRET):
    return api.post(
        "/api/v1/internal/cube/logs",
        json=body,
        headers={"X-Cube-Model-Secret": secret} if secret else {},
    )


def _rows(instance: str) -> list[CubeLog]:
    engine = create_engine(get_settings().database_url)
    try:
        with Session(engine) as s:
            return list(
                s.scalars(select(CubeLog).where(CubeLog.instance == instance).order_by(CubeLog.id))
            )
    finally:
        engine.dispose()


def test_回传接口要服务身份(api) -> None:
    body = {"instance": "cube-a", "dropped": 0, "events": [_event()]}
    assert _post(api, body, secret=None).status_code == 401
    assert _post(api, body, secret="x" * 40).status_code == 401


@pytest.mark.integration
def test_回传入库_租户格式不对置空_溢出另记一条(api) -> None:
    instance = "cube-" + uuid4().hex[:8]
    body = {
        "instance": instance,
        "dropped": 7,
        "events": [
            _event(queue_ms=1200, queue_size=3),
            _event(request_id="r2", tenant="bad tenant", model="nothex", level="error", error="x"),
        ],
    }
    assert _post(api, body).status_code == 204
    first, second, overflow = _rows(instance)
    assert (first.tenant_id, first.model_key, first.duration_ms) == (TENANT, MODEL, 12)
    assert first.detail["query"]["filters"] == [{"member": "v.name", "operator": "equals"}]
    assert first.detail["queue_ms"] == 1200 and first.detail["queue_size"] == 3
    assert (second.tenant_id, second.model_key, second.level) == (None, None, "error")
    assert overflow.level == "warn" and "7" in overflow.message


@pytest.mark.parametrize(
    "body",
    [
        {"instance": "cube-a", "dropped": 0, "events": [_event(values=["x"])]},
        {"instance": "cube-a", "dropped": 0, "events": [_event(securityContext={})]},
        {"instance": "cube-a", "dropped": 0, "events": [_event(message="m" * 101)]},
        {"instance": "cube-a", "dropped": 0, "events": [_event(queue_ms=-1)]},
        {"instance": "cube-a", "dropped": 0, "events": [_event(queue_size=-1)]},
        {"instance": "cube-a", "dropped": 0, "events": [_event(error="e" * 501)]},
        {"instance": "cube-a", "dropped": 0, "events": [_event()] * 501},
        {
            "instance": "cube-a",
            "dropped": 0,
            "events": [_event(query={"filters": [{"member": "v", "values": ["x"]}]})],
        },
    ],
    ids=[
        "values",
        "securityContext",
        "事件名过长",
        "排队时长为负",
        "队列长度为负",
        "错误过长",
        "一批过多",
        "筛选带值",
    ],
)
def test_白名单外字段与超长拒收(api, body) -> None:
    assert _post(api, body).status_code == 422


@pytest.mark.integration
def test_无租户事件按同批_request_id_回填租户_错误文字再洗一遍(api) -> None:

    instance = "cube-" + uuid4().hex[:8]
    rid = "req-" + uuid4().hex[:8]
    body = {
        "instance": instance,
        "dropped": 0,
        "events": [
            _event(request_id=rid),
            _event(
                request_id=rid,
                tenant=None,
                model=None,
                level="error",
                message="Error while querying",
                error='invalid input syntax for type numeric: "华东-机密" at 12345678',
            ),
            _event(request_id="other", tenant=None, model=None),
        ],
    }
    assert _post(api, body).status_code == 204
    first, queued, orphan = _rows(instance)
    assert queued.tenant_id == TENANT and orphan.tenant_id is None
    assert "华东-机密" not in queued.detail["error"] and "12345678" not in queued.detail["error"]


@pytest.mark.skipif(shutil.which("node") is None, reason="需要 node 跑 cube.js")
def test_queue_storage_error_is_forwarded_immediately_with_remembered_tenant() -> None:

    script = f"""
process.env.SHUZI_MODEL_API_URL = "http://platform.local/api/v1";
process.env.CUBEJS_API_SECRET = {json.dumps(SECRET)};
const sent = [];
global.fetch = async (url, init) => {{
  sent.push({{ url, body: JSON.parse(init.body) }});
  return {{ ok: true, status: 204 }};
}};
const c = require({json.dumps(str(CUBE_JS))});
c.logger("Load Request", {{
  requestId: "req-big-1",
  securityContext: {{ tenant: {json.dumps(TENANT)}, model: {json.dumps(MODEL)} }},
}});
if (sent.length !== 0) throw new Error("Load Request should not flush");
c.logger("Queue storage error", {{
  requestId: "req-big-1",
  error: new Error(
    "QueryError: Request of 89123456 bytes exceeds the maximum message size of 67108864 bytes. " +
    "Reduce the size of the query, e.g. by sending fewer or smaller inline tables, or raise " +
    "CUBESTORE_TRANSPORT_MAX_MESSAGE_SIZE."
  ),
}});
setImmediate(() => process.stdout.write("\\n" + JSON.stringify(sent) + "\\n"));
"""
    out = subprocess.run(["node", "-e", script], capture_output=True, text=True, check=True)
    batches = json.loads(out.stdout.strip().splitlines()[-1])
    assert len(batches) == 1
    assert batches[0]["url"].endswith("/internal/cube/logs")
    events = batches[0]["body"]["events"]
    assert len(events) == 1
    ev = events[0]
    assert ev["message"] == "Queue storage error"
    assert ev["level"] == "error"
    assert ev["request_id"] == "req-big-1"
    assert ev["tenant"] == TENANT
    assert "exceeds the maximum message size" in ev["error"]
    assert "CUBESTORE_TRANSPORT_MAX_MESSAGE_SIZE" in ev["error"]
    assert "89123456" not in ev["error"] and "67108864" not in ev["error"]


@pytest.mark.integration
def test_has_queue_size_error_respects_tenant_request_id_window_and_error_kind() -> None:

    from datetime import datetime, timedelta, timezone

    from sqlalchemy import delete

    from core.logging import request_id_var
    from modules.cube_gateway import engine_log

    tenant_a = "t_" + uuid4().hex[:10]
    tenant_b = "t_" + uuid4().hex[:10]
    instance = "cube-" + uuid4().hex[:8]
    rid_hit = "req-" + uuid4().hex[:8]
    rid_other_err = "req-" + uuid4().hex[:8]
    rid_old = "req-" + uuid4().hex[:8]
    rid_no_tenant = "req-" + uuid4().hex[:8]
    now = datetime.now(timezone.utc)
    size_msg = (
        "QueryError: Request of ? bytes exceeds the maximum message size of ? bytes. "
        "Reduce the size of the query, or raise CUBESTORE_TRANSPORT_MAX_MESSAGE_SIZE."
    )

    engine = create_engine(get_settings().database_url)
    try:
        with Session(engine) as s, s.begin():
            s.add_all(
                [
                    CubeLog(
                        occurred_at=now,
                        instance=instance,
                        level="error",
                        message="Queue storage error",
                        request_id=rid_hit,
                        tenant_id=tenant_a,
                        detail={"error": size_msg},
                    ),
                    CubeLog(
                        occurred_at=now,
                        instance=instance,
                        level="error",
                        message="Queue storage error",
                        request_id=rid_other_err,
                        tenant_id=tenant_a,
                        detail={"error": "ECONNREFUSED 127.0.0.1:3030"},
                    ),
                    CubeLog(
                        occurred_at=now - timedelta(minutes=20),
                        instance=instance,
                        level="error",
                        message="Queue storage error",
                        request_id=rid_old,
                        tenant_id=tenant_a,
                        detail={"error": size_msg},
                    ),
                    CubeLog(
                        occurred_at=now,
                        instance=instance,
                        level="error",
                        message="Queue storage error",
                        request_id=rid_no_tenant,
                        tenant_id=None,
                        detail={"error": size_msg},
                    ),
                ]
            )

        with Session(engine) as sess_a, Session(engine) as sess_b:
            sess_a.info["cube_identity"] = {"tenant": tenant_a}
            sess_b.info["cube_identity"] = {"tenant": tenant_b}

            token = request_id_var.set(rid_hit)
            try:
                assert engine_log.has_queue_size_error(sess_a) is True

                assert engine_log.has_queue_size_error(sess_b) is False
            finally:
                request_id_var.reset(token)

            assert engine_log.has_queue_size_error(sess_a, rid_other_err) is False
            assert engine_log.has_queue_size_error(sess_a, rid_old) is False
            assert engine_log.has_queue_size_error(sess_a, rid_no_tenant) is False
            assert engine_log.has_queue_size_error(sess_a, "req-missing") is False
            assert engine_log.has_queue_size_error(object(), rid_hit) is False
    finally:
        with Session(engine) as s, s.begin():
            s.execute(delete(CubeLog).where(CubeLog.instance == instance))
        engine.dispose()


@pytest.mark.skipif(shutil.which("node") is None, reason="需要 node 跑 cube.js")
def test_waiting_for_query_forwarded_once_with_owner_and_tenant() -> None:

    script = f"""
process.env.SHUZI_MODEL_API_URL = "http://platform.local/api/v1";
process.env.CUBEJS_API_SECRET = {json.dumps(SECRET)};
const sent = [];
global.fetch = async (url, init) => {{
  sent.push(JSON.parse(init.body));
  return {{ ok: true, status: 204 }};
}};
const c = require({json.dumps(str(CUBE_JS))});
c.logger("Load Request", {{
  requestId: "req-2",
  securityContext: {{ tenant: {json.dumps(TENANT)}, model: {json.dumps(MODEL)} }},
}});
c.logger("Waiting for query", {{ requestId: "req-2", waitingForRequestId: "req-1" }});
c.logger("Waiting for query", {{ requestId: "req-2", waitingForRequestId: "req-1" }});
c.logger("Waiting for query", {{ requestId: "req-3", waitingForRequestId: "req-3" }});
c.logger("Waiting for query", {{ requestId: "req-4" }});
c.logger("Waiting for query", {{ requestId: "req-5", waitingForRequestId: 5 }});
c.logger("Waiting for query", {{ requestId: "req-2", waitingForRequestId: "req-9" }});
setTimeout(() => process.stdout.write("\\n" + JSON.stringify(sent) + "\\n"), 2500);
"""
    out = subprocess.run(["node", "-e", script], capture_output=True, text=True, check=True)
    batches = json.loads(out.stdout.strip().splitlines()[-1])
    events = [ev for batch in batches for ev in batch["events"]]

    assert [(ev["request_id"], ev["waiting_for"]) for ev in events] == [
        ("req-2", "req-1"),
        ("req-2", "req-9"),
    ]
    assert all(ev["message"] == "Waiting for query" for ev in events)
    assert all(ev["tenant"] == TENANT for ev in events)


@pytest.mark.integration
def test_has_queue_size_error_follows_waiting_for_to_owner() -> None:

    from datetime import datetime, timedelta, timezone

    from sqlalchemy import delete

    from modules.cube_gateway import engine_log

    tenant_a = "t_" + uuid4().hex[:10]
    tenant_b = "t_" + uuid4().hex[:10]
    instance = "cube-" + uuid4().hex[:8]
    now = datetime.now(timezone.utc)
    size_msg = "QueryError: Request of ? bytes exceeds the maximum message size of ? bytes."
    rid = {k: f"req-{k}-" + uuid4().hex[:8] for k in ("owner", "foreign", "other", "old")}

    def log(request_id: str, tenant: str, detail: dict, *, level: str = "error", ago: int = 0):
        return CubeLog(
            occurred_at=now - timedelta(minutes=ago),
            instance=instance,
            level=level,
            message="Queue storage error" if level == "error" else "Waiting for query",
            request_id=request_id,
            tenant_id=tenant,
            detail=detail,
        )

    rows = [
        log(rid["owner"], tenant_a, {"error": size_msg}),
        log(rid["foreign"], tenant_b, {"error": size_msg}),
        log(rid["other"], tenant_a, {"error": "ECONNREFUSED 127.0.0.1:3030"}),
        log(rid["old"], tenant_a, {"error": size_msg}, ago=20),
    ]
    waiters = {}
    for key in rid:
        waiters[key] = "req-wait-" + uuid4().hex[:8]
        rows.append(log(waiters[key], tenant_a, {"waiting_for": rid[key]}, level="info", ago=0))

    engine = create_engine(get_settings().database_url)
    try:
        with Session(engine) as s, s.begin():
            s.add_all(rows)
        with Session(engine) as sess:
            sess.info["cube_identity"] = {"tenant": tenant_a}
            assert engine_log.has_queue_size_error(sess, waiters["owner"]) is True
            assert engine_log.has_queue_size_error(sess, waiters["foreign"]) is False
            assert engine_log.has_queue_size_error(sess, waiters["other"]) is False
            assert engine_log.has_queue_size_error(sess, waiters["old"]) is False
    finally:
        with Session(engine) as s, s.begin():
            s.execute(delete(CubeLog).where(CubeLog.instance == instance))
        engine.dispose()
