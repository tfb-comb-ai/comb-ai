from __future__ import annotations

import threading
import time
import uuid

import pytest
from sqlalchemy import select, text

from contracts.outbound_policy import OutboundPolicyRules
from core.settings import get_settings
from db.code_models import CodeEnvironment
from db.task_models import TaskSchedule
from modules.tasks import alerts
from tests.test_code_repository import env  # noqa: F401  pytest

URL = "http://127.0.0.1:9/hook/secret-token"


@pytest.fixture
def world(env, monkeypatch):  # noqa: F811

    monkeypatch.setattr(
        alerts.outbound_policy, "rules", lambda _s: OutboundPolicyRules(ip_rules=["127.0.0.1"])
    )
    yield env
    with env.factory.begin() as session:
        session.execute(text("DELETE FROM alert_channel WHERE tenant_id = :t"), {"t": env.tenant})


def _person(env, actions: list[str]) -> str:  # noqa: F811

    user = "u_" + uuid.uuid4().hex[:10]
    env.client.get("/api/v1/spaces", headers=env.auth(user))
    roles = []
    if actions:
        role = env.client.post(
            f"/api/v1/spaces/{env.sid}/roles",
            headers=env.auth(),
            json={"name": "角色" + user, "actions": actions},
        )
        assert role.status_code == 201, role.text
        roles = [role.json()["id"]]
    put = env.client.put(
        f"/api/v1/spaces/{env.sid}/members/{user}",
        headers=env.auth(),
        json={"actions": [], "role_ids": roles},
    )
    assert put.status_code == 200, put.text
    return user


def _channel(env, space_id: str | None) -> str:  # noqa: F811
    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        row = alerts.create(
            session,
            get_settings(),
            tenant_id=env.tenant,
            space_id=space_id,
            body=alerts.AlertChannelSave(kind="wecom", name="群", url=URL),
            actor_id="setup",
        )
        return row.id


def _path(env, environment_id: str, sid: str | None = None) -> str:  # noqa: F811
    return f"/api/v1/spaces/{sid or env.sid}/tasks/environments/{environment_id}/schedule"


def _row(env, environment_id: str) -> TaskSchedule | None:  # noqa: F811
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        from modules.tasks import schedules

        return schedules.find(session, "environment", environment_id)


BODY = {
    "cron": "30 1 * * 1",
    "timezone": "Asia/Shanghai",
    "retry_max": 4,
    "retry_interval_seconds": 600,
    "timeout_seconds": 7200,
    "stale_after_hours": 30,
}


def test_环境计划_能选告警渠道和过期小时数_要定时权限_不管的几项保留原值(world) -> None:
    env = world  # noqa: F811
    production = env.ok("GET", "/environments")[0]
    environment_id = production["id"]

    env.ok(
        "PUT",
        "/environments/production/refresh-schedule",
        json={"refresh_cron": "0 2 * * *", "expected_revision": production["revision"]},
    )
    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        from modules.tasks import schedules

        row = schedules.find(session, "environment", environment_id)
        assert row is not None
        row.with_upstream, row.after = False, ["sched-upstream"]
        revision = session.get(CodeEnvironment, environment_id).revision

    mine, glob = _channel(env, env.sid), _channel(env, None)
    other_space = env.client.post(
        "/api/v1/spaces",
        json={"kind": "team", "name": "别的空间"},
        headers=env.auth(scopes=("spaces.create",)),
    ).json()["id"]
    theirs = _channel(env, other_space)
    path = _path(env, environment_id)

    stranger = "u_" + uuid.uuid4().hex[:10]
    body = BODY | {"channel_ids": [mine, glob]}
    assert env.client.put(path, headers=env.auth(stranger), json=body).status_code == 404
    viewer = _person(env, ["code.view", "datasets.view"])
    assert env.client.put(path, headers=env.auth(viewer), json=body).status_code == 403
    scheduler = _person(env, ["code.view", "datasets.view", "datasets.schedule"])

    bad = env.client.put(path, headers=env.auth(scheduler), json=BODY | {"channel_ids": [theirs]})
    assert bad.status_code == 400 and theirs in bad.text

    tables = env.client.put(path, headers=env.auth(scheduler), json=BODY | {"tables": ["a"]})
    assert tables.status_code == 400

    assert (
        env.client.put(
            _path(env, environment_id, other_space), headers=env.auth(), json=body
        ).status_code
        == 404
    )

    saved = env.client.put(
        path,
        headers=env.auth(scheduler),
        json=body | {"with_upstream": True, "after": [], "enabled": False},
    )
    assert saved.status_code == 200, saved.text
    out = saved.json()
    assert out["kind"] == "environment" and out["target_id"] == environment_id
    assert sorted(out["channel_ids"]) == sorted([mine, glob])
    assert (out["cron"], out["timezone"], out["stale_after_hours"]) == (
        "30 1 * * 1",
        "Asia/Shanghai",
        30,
    )
    assert (out["retry_max"], out["retry_interval_seconds"], out["timeout_seconds"]) == (
        4,
        600,
        7200,
    )
    assert out["enabled"] is False

    assert out["with_upstream"] is False and out["after"] == ["sched-upstream"]
    row = _row(env, environment_id)
    assert row is not None and row.owner and row.owner["actor_id"] == scheduler

    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        assert session.get(CodeEnvironment, environment_id).revision == revision + 1

    assert env.client.delete(path, headers=env.auth(viewer)).status_code == 403
    assert env.client.delete(path, headers=env.auth(scheduler)).status_code == 204
    assert _row(env, environment_id) is None


def test_环境计划_和先锁空间行再锁环境的保存并发_不死锁(world) -> None:

    env = world  # noqa: F811
    environment_id = env.ok("GET", "/environments")[0]["id"]
    assert _row(env, environment_id) is None
    saver = env.factory()
    saver.info["tenant_id"] = env.tenant
    saver_pid = saver.scalar(text("SELECT pg_backend_pid()"))
    saver.execute(text("SELECT id FROM workspace WHERE id = :sid FOR UPDATE"), {"sid": env.sid})
    result: dict[str, object] = {}

    def put() -> None:
        try:
            result["response"] = env.client.put(
                _path(env, environment_id), headers=env.auth(), json=BODY
            )
        except Exception as error:  # noqa: BLE001
            result["error"] = error

    worker = threading.Thread(target=put)
    worker.start()
    with env.factory() as probe:
        for _ in range(300):
            if probe.scalar(
                text(
                    "SELECT count(*) FROM pg_stat_activity WHERE :pid = ANY(pg_blocking_pids(pid))"
                ),
                {"pid": saver_pid},
            ):
                break
            probe.rollback()
            time.sleep(0.1)
        else:
            raise AssertionError("设计划没有等空间行")
    saver.execute(text("SET LOCAL lock_timeout = '20s'"))
    saver.execute(
        select(CodeEnvironment.id).where(CodeEnvironment.id == environment_id).with_for_update()
    )
    saver.commit()
    saver.close()
    worker.join(timeout=60)
    assert not worker.is_alive()
    assert "error" not in result, result.get("error")
    response = result["response"]
    assert response.status_code == 200, response.text  # type: ignore[attr-defined]
    assert _row(env, environment_id) is not None
