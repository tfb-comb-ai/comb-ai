from __future__ import annotations

import base64
import hashlib
import hmac
import json
import threading
import time
import uuid
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest
from sqlalchemy import select, text

from contracts.outbound_policy import OutboundPolicyRules
from db.alert_models import AlertChannel, AlertDelivery
from db.models import DatasetCollection
from db.task_models import TaskRun, TaskRunEvent, TaskRunNode, TaskSchedule
from modules.tasks import alerting, alerts, records
from tests.editions import MULTI_TENANT
from tests.test_code_repository import default_env, env  # noqa: F401  pytest

pytestmark = pytest.mark.integration

UTC = timezone.utc
T0 = datetime(2026, 11, 24, 8, 0, tzinfo=UTC)
TOKEN = "tok-SECRET-0123456789abcdef"
SIGN_KEY = "SECsig-SECRET-abcdef0123456789"


class Hook:
    def __init__(self) -> None:
        self.received: list[dict] = []
        self.replies: list[tuple[int, str]] = []

        self.delay = 0.0
        self.got = threading.Event()
        hook = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self) -> None:  # noqa: N802
                length = int(self.headers.get("Content-Length") or 0)
                hook.received.append(
                    {"path": self.path, "body": json.loads(self.rfile.read(length) or b"{}")}
                )
                hook.got.set()
                if hook.delay:
                    time.sleep(hook.delay)
                status, body = hook.replies.pop(0) if hook.replies else (200, '{"code":0}')
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(body.encode())

            def log_message(self, *_args) -> None:
                return

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_port}/open-apis/bot/v2/hook/{TOKEN}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def close(self) -> None:
        self.server.shutdown()


@pytest.fixture
def hook(monkeypatch):
    server = Hook()

    monkeypatch.setattr(
        alerts.outbound_policy, "rules", lambda _s: OutboundPolicyRules(ip_rules=["127.0.0.1"])
    )
    yield server
    server.close()


@pytest.fixture
def world(env, hook):  # noqa: F811
    yield env, hook

    with env.factory.begin() as session:
        for table in ("alert_channel", "task_run", "task_schedule"):
            session.execute(text(f"DELETE FROM {table} WHERE tenant_id = :t"), {"t": env.tenant})


def api(env, method: str, path: str, user: str = "owner", **kwargs):  # noqa: F811
    return env.client.request(
        method, f"/api/v1/spaces/{env.sid}/tasks/channels{path}", headers=env.auth(user), **kwargs
    )


def feishu(env, hook, *, secret: str | None = SIGN_KEY, name: str = "数据群") -> str:  # noqa: F811
    response = api(
        env, "POST", "", json={"kind": "feishu", "name": name, "url": hook.url, "secret": secret}
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def wecom(env, hook) -> str:  # noqa: F811
    response = api(env, "POST", "", json={"kind": "wecom", "name": "企业微信群", "url": hook.url})
    assert response.status_code == 201, response.text
    return response.json()["id"]


def global_channel(env, url: str, *, only_platform: bool = False) -> str:  # noqa: F811
    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        row = alerts.create(
            session,
            _settings(),
            tenant_id=env.tenant,
            space_id=None,
            body=alerts.AlertChannelSave(
                kind="wecom", name="运维群", url=url, only_platform=only_platform
            ),
            actor_id="admin",
        )
        return row.id


def _settings():
    from core.settings import get_settings

    return get_settings()


def schedule(
    env,  # noqa: F811
    channels: list[str],
    *,
    stale: int | None = None,
    created: datetime = T0,
    target: str | None = None,
) -> str:
    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        row = TaskSchedule(
            id=str(uuid.uuid4()),
            tenant_id=env.tenant,
            space_id=env.sid,
            kind="dataset",
            target_id=target or "ds_" + uuid.uuid4().hex[:8],
            tables=[],
            cron="0 * * * *",
            timezone="UTC",
            enabled=True,
            retry_max=2,
            retry_interval_seconds=300,
            timeout_seconds=3600,
            with_upstream=True,
            after=[],
            channel_ids=channels,
            stale_after_hours=stale,
            consecutive_skips=0,
            created_at=created,
        )
        session.add(row)
        return row.id


def ftext(body: dict) -> str:

    assert body["msg_type"] == "interactive", body
    card = body["card"]
    return (
        card["header"]["title"]["content"]
        + "\n"
        + "\n".join(e["content"] for e in card["elements"] if e.get("tag") == "markdown")
    )


def finish(
    env,  # noqa: F811
    schedule_id: str,
    status: str,
    at: datetime,
    *,
    error: str = "",
    created: datetime | None = None,
    run_id: str | None = None,
    plan: dict | None = None,
) -> str:

    run_id = run_id or str(uuid.uuid4())
    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        target = session.get(TaskSchedule, schedule_id).target_id
        session.add(
            TaskRun(
                id=run_id,
                tenant_id=env.tenant,
                space_id=env.sid,
                schedule_id=schedule_id,
                kind="dataset",
                target_id=target,
                scheduled_for=at,
                trigger="schedule",
                status=status,
                reason=error or None,
                plan=plan or {},
                created_at=created or at,
                started_at=created or at,
                finished_at=created or at,
            )
        )
        session.flush()
        if status == "failed":
            session.add(
                TaskRunNode(
                    run_id=run_id,
                    key=f"dataset:{target}",
                    tenant_id=env.tenant,
                    kind="dataset",
                    target_id=target,
                    status="failed",
                    error=error,
                )
            )
    return run_id


def collect(env, *runs: str, now: datetime) -> None:  # noqa: F811
    alerting.collect(env.factory, _settings(), now, only=set(runs))


def pending(env) -> set[str]:  # noqa: F811
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        return set(
            session.scalars(
                select(AlertDelivery.id).where(
                    AlertDelivery.tenant_id == env.tenant, AlertDelivery.status == "pending"
                )
            )
        )


def deliver(env, now: datetime) -> int:  # noqa: F811
    return alerts.deliver(env.factory, _settings(), now, only=pending(env))


def sent(env, event: str | None = None) -> list[AlertDelivery]:  # noqa: F811
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        query = select(AlertDelivery).where(AlertDelivery.tenant_id == env.tenant)
        if event:
            query = query.where(AlertDelivery.event == event)
        return list(session.scalars(query.order_by(AlertDelivery.created_at, AlertDelivery.id)))


def test_飞书渠道_地址和密钥只进不出_发送带签名_消息体是飞书的(world) -> None:
    env, hook = world  # noqa: F811
    channel = feishu(env, hook)
    listing = api(env, "GET", "")
    assert listing.status_code == 200
    raw = listing.text
    assert TOKEN not in raw and SIGN_KEY not in raw and hook.url not in raw
    item = next(i for i in listing.json()["items"] if i["id"] == channel)
    assert item["secret_configured"] and item["url_configured"]
    assert item["url_hint"].startswith("127.0.0.1 …")

    result = api(env, "POST", f"/{channel}/test")
    assert result.status_code == 200 and result.json() == {"ok": True, "error": None}
    (request,) = hook.received
    body = request["body"]
    assert request["path"].endswith(TOKEN)
    assert "测试消息" in ftext(body)

    key = f"{body['timestamp']}\n{SIGN_KEY}".encode()
    expected = base64.b64encode(hmac.new(key, b"", hashlib.sha256).digest()).decode()
    assert body["sign"] == expected
    deliveries = api(env, "GET", "/deliveries").json()
    assert deliveries[0]["event"] == "test" and deliveries[0]["status"] == "ok"


def test_修改时不填地址和密钥就保留原值_填空串去掉签名(world) -> None:
    env, hook = world  # noqa: F811
    channel = feishu(env, hook)
    saved = api(env, "PUT", f"/{channel}", json={"kind": "feishu", "name": "改名了"})
    assert saved.status_code == 200, saved.text
    assert saved.json()["secret_configured"] and saved.json()["name"] == "改名了"
    api(env, "POST", f"/{channel}/test")
    assert "sign" in hook.received[-1]["body"]
    cleared = api(
        env, "PUT", f"/{channel}", json={"kind": "feishu", "name": "改名了", "secret": ""}
    )
    assert not cleared.json()["secret_configured"]
    api(env, "POST", f"/{channel}/test")
    assert "sign" not in hook.received[-1]["body"]


def test_出站策略不放行_建不了渠道_已有渠道发送失败且一个请求都没发出去(world, monkeypatch) -> None:
    env, hook = world  # noqa: F811
    channel = feishu(env, hook)
    monkeypatch.setattr(alerts.outbound_policy, "rules", lambda _s: OutboundPolicyRules())
    created = api(env, "POST", "", json={"kind": "feishu", "name": "x", "url": hook.url})
    assert created.status_code == 400 and "出站策略" in created.text
    assert TOKEN not in created.text
    result = api(env, "POST", f"/{channel}/test").json()
    assert result["ok"] is False and "出站策略" in result["error"]
    assert TOKEN not in result["error"]
    assert hook.received == []


def test_对方报错回显整个地址_记下的原因和日志里没有令牌和密钥(world, monkeypatch) -> None:
    env, hook = world  # noqa: F811
    channel = feishu(env, hook)
    logged: list[dict] = []
    monkeypatch.setattr(alerts.logger, "warning", lambda _e, **kw: logged.append(kw))
    hook.replies = [(400, json.dumps({"error": f"bad hook {hook.url} sign {SIGN_KEY}"}))]
    result = api(env, "POST", f"/{channel}/test").json()
    assert result["ok"] is False and "400" in result["error"]
    blob = (
        json.dumps(result) + json.dumps(logged, default=str) + api(env, "GET", "/deliveries").text
    )
    assert TOKEN not in blob and SIGN_KEY not in blob


def test_权限_成员能看_维护要告警渠道权限_外人看不到(world) -> None:
    env, hook = world  # noqa: F811
    channel = feishu(env, hook)
    assert api(env, "GET", "", "writer").status_code == 200
    assert api(env, "GET", "", "writer").json()["can_edit"] is False
    assert (
        api(
            env, "POST", "", "writer", json={"kind": "feishu", "name": "x", "url": hook.url}
        ).status_code
        == 403
    )
    assert api(env, "DELETE", f"/{channel}", "writer").status_code == 403
    assert api(env, "GET", "/deliveries", "writer").status_code == 403
    assert api(env, "GET", "", "stranger").status_code == 404

    role = env.client.post(
        f"/api/v1/spaces/{env.sid}/roles",
        headers=env.auth(),
        json={"name": "告警维护", "actions": ["alerts.edit"]},
    ).json()["id"]
    env.client.put(
        f"/api/v1/spaces/{env.sid}/members/writer",
        headers=env.auth(),
        json={"actions": [], "role_ids": [role]},
    )
    assert api(env, "GET", "", "writer").json()["can_edit"] is True
    assert api(env, "POST", f"/{channel}/test", "writer").status_code == 200

    other = env.client.get(
        f"/api/v1/spaces/{env.sid}/tasks/channels", headers=env.auth(other_tenant=True)
    )
    assert other.status_code == 404


def test_没配发信服务_建不了邮件渠道_列表里写明原因(world) -> None:
    env, _hook = world  # noqa: F811
    listing = api(env, "GET", "").json()
    assert (
        listing["email_available"] is False and "SMTP_HOST" in listing["email_unavailable_reason"]
    )
    created = api(env, "POST", "", json={"kind": "email", "name": "邮件", "recipients": ["a@b.c"]})
    assert created.status_code == 400 and "SMTP_HOST" in created.text


def test_计划只能选本空间或全局的渠道_别的空间的被拒_删渠道从计划里去掉(world) -> None:
    env, hook = world  # noqa: F811
    mine = feishu(env, hook)
    glob = global_channel(env, hook.url)
    other_space = env.client.post(
        "/api/v1/spaces",
        json={"kind": "team", "name": "别的空间"},
        headers=env.auth(scopes=("spaces.create",)),
    ).json()["id"]
    theirs = env.client.post(
        f"/api/v1/spaces/{other_space}/tasks/channels",
        headers=env.auth(),
        json={"kind": "feishu", "name": "别人的", "url": hook.url},
    ).json()["id"]
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        alerts.validate_choice(session, tenant_id=env.tenant, space_id=env.sid, ids=[mine, glob])
        with pytest.raises(alerts.InvalidRequestError, match=theirs):
            alerts.validate_choice(
                session, tenant_id=env.tenant, space_id=env.sid, ids=[mine, theirs]
            )
        with pytest.raises(alerts.InvalidRequestError):
            alerts.validate_choice(
                session, tenant_id=env.tenant + "_x", space_id=env.sid, ids=[mine]
            )
    sid = schedule(env, [mine, glob])
    assert api(env, "DELETE", f"/{mine}").status_code == 204
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        assert session.get(TaskSchedule, sid).channel_ids == [glob]


def test_环境计划保存时校验渠道(world) -> None:
    env, hook = world  # noqa: F811
    from contracts.task import TaskScheduleSave
    from modules.tasks import schedules

    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        with pytest.raises(alerts.InvalidRequestError, match="告警渠道"):
            schedules.save(
                session,
                kind="environment",
                target_id="env-x",
                tenant_id=env.tenant,
                space_id=env.sid,
                body=TaskScheduleSave(cron="0 * * * *", channel_ids=["nope"]),
                actor_id="owner",
            )
        session.rollback()


def test_连续失败_第一次发_6小时内不重复_过了6小时再发_恢复发一条(world) -> None:
    env, hook = world  # noqa: F811
    channel = feishu(env, hook)
    sid = schedule(env, [channel])
    r1 = finish(env, sid, "failed", T0, error="SQL 写错了 password=hunter2 " + "x" * 800)
    collect(env, r1, now=T0)
    assert deliver(env, T0) == 1
    text_ = ftext(hook.received[0]["body"])
    assert "执行失败" in text_ and "dataset:" in text_ and "SQL 写错了" in text_
    assert "hunter2" not in text_
    assert f"/tasks?run={r1}" in text_
    error_block = text_.split("**报错**：\n```\n", 1)[1].split("\n```", 1)[0]
    assert len(error_block) <= alerting.NODE_ERROR_CHARS

    r2 = finish(env, sid, "failed", T0 + timedelta(hours=1), error="又错了")
    collect(env, r2, now=T0 + timedelta(hours=1))
    assert pending(env) == set()
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        notes = session.scalars(select(TaskRunEvent.message).where(TaskRunEvent.run_id == r2)).all()
    assert any("不再重复" in n for n in notes)

    r3 = finish(env, sid, "failed", T0 + timedelta(hours=7), error="还在错")
    collect(env, r3, now=T0 + timedelta(hours=7))
    assert deliver(env, T0 + timedelta(hours=7)) == 1

    r4 = finish(env, sid, "succeeded", T0 + timedelta(hours=8))
    r5 = finish(env, sid, "succeeded", T0 + timedelta(hours=9))
    collect(env, r4, r5, now=T0 + timedelta(hours=9))
    deliver(env, T0 + timedelta(hours=9))
    assert [d.event for d in sent(env)] == ["failure", "failure", "recovery"]
    assert "恢复" in ftext(hook.received[-1]["body"])


def test_计划指向还在的数据集_正文写数据集的名字_告警照常发出(world) -> None:

    env, hook = world  # noqa: F811
    code = "ds_" + uuid.uuid4().hex[:8]
    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        session.add(
            DatasetCollection(
                id=code, tenant_id=env.tenant, space_id=env.sid, draft={"name": "销售明细"}
            )
        )
    try:
        sid = schedule(env, [feishu(env, hook)], target=code)
        collect(env, finish(env, sid, "failed", T0, error="坏了"), now=T0)
        assert deliver(env, T0) == 1
        assert "数据集「销售明细」" in ftext(hook.received[0]["body"])
    finally:
        with env.factory.begin() as session:
            session.execute(text("DELETE FROM dataset_collection WHERE id = :id"), {"id": code})


def test_发送失败重试3次_每次都记下_执行结论不变(world) -> None:
    env, hook = world  # noqa: F811
    channel = feishu(env, hook)
    sid = schedule(env, [channel])
    run = finish(env, sid, "failed", T0, error="坏了")
    collect(env, run, now=T0)
    hook.replies = [(500, "boom"), (200, '{"code":19021,"msg":"sign match fail"}')]
    assert deliver(env, T0) == 0
    assert deliver(env, T0 + timedelta(seconds=10)) == 0
    assert deliver(env, T0 + timedelta(seconds=31)) == 0
    assert deliver(env, T0 + timedelta(seconds=31 + 121)) == 1
    (row,) = sent(env, "failure")
    assert row.status == "ok" and row.attempt == 3
    assert [a["ok"] for a in row.attempts] == [False, False, True]
    assert "19021" in row.attempts[1]["error"]
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        assert session.get(TaskRun, run).status == "failed"


def test_一个渠道连续发不出去_报到全局渠道(world) -> None:
    env, hook = world  # noqa: F811
    broken = api(
        env,
        "POST",
        "",
        json={"kind": "feishu", "name": "坏的", "url": hook.url.replace("hook/", "gone/")},
    ).json()["id"]
    ops = global_channel(env, hook.url + "-ops", only_platform=True)
    hook.replies = [(404, "no")] * 9
    for i in range(3):
        sid = schedule(env, [broken])
        at = T0 + timedelta(minutes=i)
        collect(env, finish(env, sid, "failed", at, error="错"), now=at)
        for step in (0, 31, 31 + 121):
            deliver(env, at + timedelta(seconds=step))
    failing = sent(env, "delivery_failing")
    assert [d.channel_id for d in failing] == [ops]
    deliver(env, T0 + timedelta(minutes=10))
    assert "坏的" in hook.received[-1]["body"]["text"]["content"]


def test_全局渠道收空间的失败_只要平台级的不收(world) -> None:
    env, hook = world  # noqa: F811
    everything = global_channel(env, hook.url + "-all")
    global_channel(env, hook.url + "-platform", only_platform=True)
    sid = schedule(env, [])
    collect(env, finish(env, sid, "failed", T0, error="错"), now=T0)
    assert [d.channel_id for d in sent(env)] == [everything]


def test_连续跳过两次才发(world) -> None:
    env, hook = world  # noqa: F811
    channel = feishu(env, hook)
    sid = schedule(env, [channel])
    r1 = finish(env, sid, "skipped", T0, error="上一次仍在运行")
    collect(env, r1, now=T0)
    assert sent(env) == []
    r2 = finish(env, sid, "skipped", T0 + timedelta(hours=1), error="上一次仍在运行")
    collect(env, r2, now=T0 + timedelta(hours=1))
    assert [d.event for d in sent(env)] == ["skipping"]


def test_错过不算连续跳过_只有上一次还在跑的跳过才算(world) -> None:

    env, hook = world  # noqa: F811
    sid = schedule(env, [feishu(env, hook)])
    r1 = finish(env, sid, "missed", T0, error="错过")
    r2 = finish(env, sid, "skipped", T0 + timedelta(hours=1), error="上一次仍在运行")
    with env.factory.begin() as session:
        session.execute(text("UPDATE task_run SET alert_checked = true WHERE id = :r"), {"r": r1})
    collect(env, r2, now=T0 + timedelta(hours=1))
    assert sent(env) == []
    finish(env, sid, "missed", T0 + timedelta(hours=2), error="错过")
    r4 = finish(env, sid, "skipped", T0 + timedelta(hours=3), error="上一次仍在运行")
    collect(env, r4, now=T0 + timedelta(hours=3))
    assert [d.event for d in sent(env)] == ["skipping"]


def test_调度器停过_错过的几次和补跑同一刻建_之后跳过一次不算连续跳过(world) -> None:

    env, hook = world  # noqa: F811
    sid = schedule(env, [feishu(env, hook)])
    back = T0 + timedelta(hours=3)
    for hour in (0, 1):
        finish(
            env,
            sid,
            "missed",
            T0 + timedelta(hours=hour),
            created=back,
            run_id=f"ffff{hour}" + uuid.uuid4().hex[:8],
        )
    catchup = finish(
        env,
        sid,
        "succeeded",
        T0 + timedelta(hours=2),
        created=back,
        run_id="0000" + uuid.uuid4().hex[:8],
    )
    with env.factory.begin() as session:
        session.execute(
            text("UPDATE task_run SET alert_checked = true WHERE schedule_id = :s"), {"s": sid}
        )
    later = finish(env, sid, "skipped", T0 + timedelta(hours=4), error="上一次仍在运行")
    collect(env, later, now=T0 + timedelta(hours=4))
    assert sent(env) == [], f"补跑 {catchup} 成功之后只跳过一次"


def test_没执行_过期后恢复_不发给全局渠道_全局只收失败之后的恢复(world) -> None:

    env, hook = world  # noqa: F811
    channel = feishu(env, hook)
    everything = global_channel(env, hook.url + "-all")
    sid = schedule(env, [channel], stale=2, created=T0)
    assert alerting.check_stale(env.factory, _settings(), T0 + timedelta(hours=3), only={sid}) == 1
    ok = finish(env, sid, "succeeded", T0 + timedelta(hours=4))
    collect(env, ok, now=T0 + timedelta(hours=4))
    assert [(d.event, d.channel_id) for d in sent(env)] == [
        ("stale", channel),
        ("recovery", channel),
    ]
    bad = finish(env, sid, "failed", T0 + timedelta(hours=5), error="坏了")
    good = finish(env, sid, "succeeded", T0 + timedelta(hours=6))
    collect(env, bad, good, now=T0 + timedelta(hours=6))
    assert sorted((d.event, d.channel_id) for d in sent(env)[2:]) == sorted(
        [
            ("failure", channel),
            ("failure", everything),
            ("recovery", channel),
            ("recovery", everything),
        ]
    )


def test_没有计划的执行不发(world) -> None:
    env, hook = world  # noqa: F811
    feishu(env, hook)
    sid = schedule(env, [])
    run = finish(env, sid, "failed", T0, error="错")
    with env.factory.begin() as session:
        session.execute(text("UPDATE task_run SET schedule_id = NULL WHERE id = :r"), {"r": run})
    collect(env, run, now=T0)
    assert sent(env) == []
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        assert session.get(TaskRun, run).alert_checked is True


def test_数据过期_超过N小时没有成功就报_不重复_成功后恢复(world) -> None:
    env, hook = world  # noqa: F811
    channel = feishu(env, hook)
    sid = schedule(env, [channel], stale=2, created=T0)
    settings = _settings()
    assert alerting.check_stale(env.factory, settings, T0 + timedelta(hours=1), only={sid}) == 0
    assert alerting.check_stale(env.factory, settings, T0 + timedelta(hours=3), only={sid}) == 1
    assert alerting.check_stale(env.factory, settings, T0 + timedelta(hours=4), only={sid}) == 0
    ok = finish(env, sid, "succeeded", T0 + timedelta(hours=5))
    collect(env, ok, now=T0 + timedelta(hours=5))
    assert alerting.check_stale(env.factory, settings, T0 + timedelta(hours=6), only={sid}) == 0
    assert [d.event for d in sent(env)] == ["stale", "recovery"]
    deliver(env, T0 + timedelta(hours=6))
    assert "2 小时没有成功" in ftext(hook.received[0]["body"])


def test_环境里没有要生成数据的_跳过算没过期_不每6小时报一次数据过期(world) -> None:

    env, hook = world  # noqa: F811
    channel = feishu(env, hook)
    sid = schedule(env, [channel], stale=2, created=T0)
    finish(env, sid, "skipped", T0 + timedelta(hours=1), plan={"nothing_to_do": True})
    settings = _settings()
    assert alerting.check_stale(env.factory, settings, T0 + timedelta(hours=2.5), only={sid}) == 0

    other = schedule(env, [channel], stale=2, created=T0)
    finish(env, other, "skipped", T0 + timedelta(hours=1))
    assert alerting.check_stale(env.factory, settings, T0 + timedelta(hours=2.5), only={other}) == 1


def test_调度器心跳停了报一次_恢复报一条_从没跳过不报(world) -> None:
    env, hook = world  # noqa: F811
    ops = global_channel(env, hook.url + "-ops", only_platform=True)
    service = "test-" + uuid.uuid4().hex[:8]
    settings = _settings()
    try:
        assert alerting.check_heartbeat(env.factory, settings, T0, service) is None
        with env.factory.begin() as session:
            alerting.beat(session, T0, service)
        assert (
            alerting.check_heartbeat(env.factory, settings, T0 + timedelta(minutes=1), service)
            is None
        )
        assert (
            alerting.check_heartbeat(env.factory, settings, T0 + timedelta(minutes=4), service)
            == "heartbeat"
        )
        assert (
            alerting.check_heartbeat(env.factory, settings, T0 + timedelta(minutes=9), service)
            is None
        )
        with env.factory.begin() as session:
            alerting.beat(session, T0 + timedelta(minutes=10), service)
        assert (
            alerting.check_heartbeat(env.factory, settings, T0 + timedelta(minutes=10), service)
            == "heartbeat_ok"
        )
        mine = [d for d in sent(env) if d.channel_id == ops]
        assert [d.event for d in mine] == ["heartbeat", "heartbeat_ok"]
    finally:
        with env.factory.begin() as session:
            session.execute(
                text("DELETE FROM service_heartbeat WHERE service = :s"), {"s": service}
            )


def test_发件箱同一条只发一次_两个进程同时发(world) -> None:
    env, hook = world  # noqa: F811
    channel = feishu(env, hook)
    sid = schedule(env, [channel])
    collect(env, finish(env, sid, "failed", T0, error="错"), now=T0)
    ids = pending(env)
    threads = [
        threading.Thread(
            target=alerts.deliver, args=(env.factory, _settings(), T0), kwargs={"only": ids}
        )
        for _ in range(4)
    ]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert len(hook.received) == 1


def test_渠道表不在别的租户里出现(world) -> None:
    env, hook = world  # noqa: F811
    feishu(env, hook)
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant + "_other"
        assert session.scalars(select(AlertChannel)).all() == []


def test_全局渠道只有平台管理员能管_普通用户和非默认租户都进不来(default_env, hook, env) -> None:  # noqa: F811
    base = "/api/v1/system/alert-channels"
    body = {"kind": "feishu", "name": "平台群", "url": hook.url, "only_platform": True}
    client = default_env.client

    plain = "plain_" + uuid.uuid4().hex[:8]
    assert client.get(base, headers=default_env.auth(plain)).status_code == 403
    assert client.post(base, json=body, headers=default_env.auth(plain)).status_code == 403

    if MULTI_TENANT:
        assert env.client.get(base, headers=env.auth(admin=True)).status_code in (403, 404)
    created = client.post(base, json=body, headers=default_env.auth(admin=True))
    assert created.status_code == 201, created.text
    channel = created.json()
    try:
        assert channel["scope"] == "global" and channel["only_platform"] is True
        assert TOKEN not in created.text
        listing = client.get(base, headers=default_env.auth(admin=True)).json()
        assert channel["id"] in [i["id"] for i in listing["items"]]

        space = client.get(
            f"/api/v1/spaces/{default_env.sid}/tasks/channels", headers=default_env.auth()
        ).json()
        assert channel["id"] in [i["id"] for i in space["items"]]
        assert (
            client.delete(
                f"/api/v1/spaces/{default_env.sid}/tasks/channels/{channel['id']}",
                headers=default_env.auth(),
            ).status_code
            == 404
        )
        tested = client.post(f"{base}/{channel['id']}/test", headers=default_env.auth(admin=True))
        assert tested.json()["ok"] is True
    finally:
        client.delete(f"{base}/{channel['id']}", headers=default_env.auth(admin=True))


def test_发送测试等对方回复时_不拿着空间行锁_归档的空间也能看发送记录(world) -> None:

    env, hook = world  # noqa: F811
    channel = feishu(env, hook)
    hook.delay = 1.5
    result: dict = {}
    worker = threading.Thread(
        target=lambda: result.setdefault("r", api(env, "POST", f"/{channel}/test"))
    )
    worker.start()
    try:
        assert hook.got.wait(10), "测试消息没发出去"
        with env.factory() as session:
            locked = session.execute(
                text("SELECT id FROM workspace WHERE id = :s FOR UPDATE NOWAIT"), {"s": env.sid}
            ).all()
            session.rollback()
        assert locked, "空间行拿得到锁"
    finally:
        worker.join()
    assert result["r"].status_code == 200 and result["r"].json()["ok"] is True
    hook.delay = 0.0
    with env.factory.begin() as session:
        session.execute(text("UPDATE workspace SET archived = true WHERE id = :s"), {"s": env.sid})
    try:
        assert api(env, "GET", "/deliveries").status_code == 200, "看发送记录不是写"
        assert api(env, "POST", f"/{channel}/test").status_code == 409, "归档的空间不能再发"
    finally:
        with env.factory.begin() as session:
            session.execute(
                text("UPDATE workspace SET archived = false WHERE id = :s"), {"s": env.sid}
            )


def test_执行卡住_没执行和数据过期不轮流发_几轮下来只升级一次(world) -> None:

    env, hook = world  # noqa: F811
    channel = feishu(env, hook)
    sid = schedule(env, [channel], stale=2, created=T0)
    settings = _settings()
    for hour in range(1, 6):
        at = T0 + timedelta(hours=hour)
        collect(env, finish(env, sid, "skipped", at, error="上一次仍在运行"), now=at)
        alerting.check_stale(env.factory, settings, at + timedelta(minutes=1), only={sid})
    assert [d.event for d in sent(env)] == ["skipping", "stale"]
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        assert session.get(TaskSchedule, sid).alert_state == "stale"


def test_没东西可做的跳过不算连续跳过_也不发告警(world) -> None:

    env, hook = world  # noqa: F811
    channel = feishu(env, hook)
    sid = schedule(env, [channel])
    runs = [finish(env, sid, "skipped", T0 + timedelta(hours=h), error="没东西") for h in (1, 2)]
    with env.factory.begin() as session:
        session.execute(
            text("""UPDATE task_run SET plan = '{"nothing_to_do": true}' WHERE id = ANY(:r)"""),
            {"r": runs},
        )
    real = finish(env, sid, "skipped", T0 + timedelta(hours=3), error="上一次仍在运行")
    collect(env, *runs, real, now=T0 + timedelta(hours=3))
    assert sent(env) == []


def test_截断前先遮蔽_截口落在令牌中间也不漏半截(world) -> None:

    env, hook = world  # noqa: F811
    channel = feishu(env, hook)
    cut = 200 - len(hook.url) + 12
    hook.replies = [(400, "x" * cut + hook.url + " 后面还有")]
    result = api(env, "POST", f"/{channel}/test").json()
    assert result["ok"] is False
    blob = result["error"] + api(env, "GET", "/deliveries").text
    assert TOKEN[:10] not in blob, blob


def test_重定向不算送达(world) -> None:
    env, hook = world  # noqa: F811
    channel = feishu(env, hook)
    hook.replies = [(302, "")]
    result = api(env, "POST", f"/{channel}/test").json()
    assert result["ok"] is False and "302" in result["error"]


def test_渠道配置解不开_照样记失败按次数收尾_不永远停在待发(world) -> None:

    env, hook = world  # noqa: F811
    channel = feishu(env, hook)
    sid = schedule(env, [channel])
    collect(env, finish(env, sid, "failed", T0, error="错"), now=T0)
    with env.factory.begin() as session:
        session.execute(
            text("UPDATE alert_channel SET config = 'not-a-token' WHERE id = :c"), {"c": channel}
        )
    for step in (0, 31, 31 + 121):
        deliver(env, T0 + timedelta(seconds=step))
    (row,) = sent(env, "failure")
    assert row.status == "failed" and row.attempt == 3, (row.status, row.attempt)
    assert "解不开" in (row.error or "")
    assert hook.received == []


def test_发送整个出了意外_另记一次尝试_到次数记失败(world, monkeypatch) -> None:
    env, hook = world  # noqa: F811
    channel = feishu(env, hook)
    sid = schedule(env, [channel])
    collect(env, finish(env, sid, "failed", T0, error="错"), now=T0)
    ids = pending(env)

    def boom(*_a, **_k):
        raise RuntimeError("模拟")

    monkeypatch.setattr(alerts, "_attempt", boom)
    alerts.deliver(env.factory, _settings(), T0, only=ids)
    (row,) = sent(env, "failure")
    assert (row.status, row.attempt) == ("pending", 1)
    assert row.next_attempt_at > T0, "按退避排到后面，不堵在最前面"
    for step in (31, 31 + 121):
        alerts.deliver(env.factory, _settings(), T0 + timedelta(seconds=step), only=ids)
    (row,) = sent(env, "failure")
    assert (row.status, row.attempt) == ("failed", 3)


def test_停用渠道时排着的消息失败_不报告警发不出去(world) -> None:

    env, hook = world  # noqa: F811
    channel = feishu(env, hook)
    ops = global_channel(env, hook.url + "-ops", only_platform=True)
    for i in range(3):
        sid = schedule(env, [channel])
        at = T0 + timedelta(minutes=i)
        collect(env, finish(env, sid, "failed", at, error="错"), now=at)
    off = api(
        env, "PUT", f"/{channel}", json={"kind": "feishu", "name": "数据群", "enabled": False}
    )
    assert off.status_code == 200, off.text
    deliver(env, T0 + timedelta(minutes=5))
    assert {d.status for d in sent(env, "failure") if d.channel_id == channel} == {"failed"}
    on = api(env, "PUT", f"/{channel}", json={"kind": "feishu", "name": "数据群", "enabled": True})
    assert on.status_code == 200
    hook.replies = [(404, "no")] * 3
    sid = schedule(env, [channel])
    at = T0 + timedelta(minutes=10)
    collect(env, finish(env, sid, "failed", at, error="错"), now=at)
    for step in (0, 31, 31 + 121):
        deliver(env, at + timedelta(seconds=step))
    assert [d for d in sent(env, "delivery_failing") if d.channel_id == ops] == []


def test_两个进程同时认定渠道发不出去_只报一次(world) -> None:

    env, hook = world  # noqa: F811
    channel = feishu(env, hook)
    ops = global_channel(env, hook.url + "-ops", only_platform=True)
    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        for i in range(3):
            session.add(
                AlertDelivery(
                    id=str(uuid.uuid4()),
                    tenant_id=env.tenant,
                    channel_id=channel,
                    event="failure",
                    title="t",
                    body="b",
                    status="failed",
                    attempt=3,
                    attempts=[],
                    error="对方返回 404",
                    created_at=T0 + timedelta(seconds=i),
                )
            )

    def report(session) -> None:
        session.info["tenant_id"] = env.tenant
        alerts._maybe_report_failing(session, session.get(AlertChannel, channel), T0)

    first = env.factory()
    report(first)
    errors: list[BaseException] = []

    def second() -> None:
        try:
            with env.factory() as session:
                report(session)
                session.commit()
        except BaseException as exc:  # noqa: BLE001
            errors.append(exc)

    worker = threading.Thread(target=second)
    worker.start()
    time.sleep(0.5)
    first.commit()
    first.close()
    worker.join(10)
    assert not errors, errors
    assert len([d for d in sent(env, "delivery_failing") if d.channel_id == ops]) == 1


def test_空间成员看全局邮件渠道_只给收件人个数(world, monkeypatch) -> None:
    env, _hook = world  # noqa: F811
    monkeypatch.setattr(alerts, "email_status", lambda _s: (True, None))
    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        alerts.create(
            session,
            _settings(),
            tenant_id=env.tenant,
            space_id=None,
            body=alerts.AlertChannelSave(
                kind="email", name="平台邮件", recipients=["ops@corp.example", "b@corp.example"]
            ),
            actor_id="admin",
        )

    member = "member_" + uuid.uuid4().hex[:8]
    env.client.get("/api/v1/spaces", headers=env.auth(member))
    added = env.client.put(
        f"/api/v1/spaces/{env.sid}/members/{member}",
        headers=env.auth(),
        json={"actions": [], "role_ids": []},
    )
    assert added.status_code in (200, 201), added.text
    listing = api(env, "GET", "", member)
    assert listing.status_code == 200, listing.text
    assert "ops@corp.example" not in listing.text
    item = next(i for i in listing.json()["items"] if i["name"] == "平台邮件")
    assert item["recipients"] == [] and item["recipient_count"] == 2


BACK = T0 + timedelta(hours=3, seconds=30)


def due(env, channels: list[str], *, tenant: str | None = None) -> str:  # noqa: F811

    tenant = tenant or env.tenant
    schedule_id = str(uuid.uuid4())
    target = "ds_" + uuid.uuid4().hex[:8]
    with env.factory.begin() as session:
        session.info["tenant_id"] = tenant
        session.add(
            TaskSchedule(
                id=schedule_id,
                tenant_id=tenant,
                space_id=env.sid if tenant == env.tenant else None,
                kind="dataset",
                target_id=target,
                tables=[],
                cron="0 * * * *",
                timezone="UTC",
                enabled=True,
                next_fire_at=T0,
                retry_max=0,
                retry_interval_seconds=300,
                timeout_seconds=3600,
                with_upstream=False,
                after=[],
                channel_ids=channels,
                consecutive_skips=0,
                created_by="alice",
                updated_by="alice",
                created_at=T0 - timedelta(days=1),
            )
        )
        session.add(
            TaskRun(
                id=str(uuid.uuid4()),
                tenant_id=tenant,
                schedule_id=None,
                kind="dataset",
                target_id=target,
                trigger="manual",
                status="running",
                plan={},
                created_at=T0 - timedelta(hours=1),
            )
        )
    return schedule_id


def tick(env, now: datetime, *, tenants: set[str] | None = None) -> None:  # noqa: F811

    from modules.tasks import firing

    with env.factory() as session:
        firing.fire_due(session, now)
        session.commit()
    alerting.report_outages(env.factory, _settings(), now, tenants=tenants or {env.tenant})
    runs = TaskRun.__table__
    with env.factory() as session:
        ids = set(
            session.scalars(
                select(runs.c.id).where(
                    runs.c.tenant_id.in_(sorted(tenants or {env.tenant})), ~runs.c.alert_checked
                )
            )
        )
    assert ids or now != BACK, "这一轮应该有要看的执行"
    alerting.collect(env.factory, _settings(), now, only=ids)


def test_调度器停过_每个计划错过好几次_不各发连续没有执行_全局渠道只收一条汇总(world) -> None:

    env, hook = world  # noqa: F811
    space_channel = feishu(env, hook)
    everything = global_channel(env, hook.url + "-all")
    a, b, c = (due(env, [space_channel]) for _ in range(3))
    holder = env.factory()
    holder.info["tenant_id"] = env.tenant
    assert holder.execute(
        select(TaskSchedule.id).where(TaskSchedule.id == b).with_for_update()
    ).all() == [(b,)]
    try:
        tick(env, BACK)
        assert sent(env, "heartbeat") == []
    finally:
        holder.rollback()
        holder.close()
    tick(env, BACK + timedelta(seconds=5))
    tick(env, BACK + timedelta(seconds=10))
    assert sent(env, "skipping") == []
    outage = sent(env, "heartbeat")
    assert [d.channel_id for d in outage] == [everything], "空间渠道不收停机，全局渠道一条"
    assert "3 个计划错过了 9 次执行" in outage[0].body, outage[0].body
    assert "不会自动补跑" in outage[0].body
    assert "2026-11-24 08:00" in outage[0].body
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        for sid in (a, b, c):
            assert session.get(TaskSchedule, sid).alert_state in (None, "ok")


def test_调度器停过_没告过警的计划补跑成功也不发恢复(world) -> None:
    env, hook = world  # noqa: F811
    channel = feishu(env, hook)
    sid = due(env, [channel])
    tick(env, BACK)
    ok = finish(env, sid, "succeeded", BACK + timedelta(hours=1))
    collect(env, ok, now=BACK + timedelta(hours=1))
    assert [d for d in sent(env) if d.channel_id == channel] == []


def test_停机两次_各一条汇总(world) -> None:
    env, hook = world  # noqa: F811
    everything = global_channel(env, hook.url + "-all")
    due(env, [])
    tick(env, BACK)

    tick(env, T0 + timedelta(hours=4, seconds=10))
    tick(env, T0 + timedelta(hours=5, seconds=10))
    tick(env, T0 + timedelta(hours=9, seconds=30))
    outages = sent(env, "heartbeat")
    assert [d.channel_id for d in outages] == [everything, everything]
    assert "错过了 3 次执行" in outages[0].body and "2026-11-24 08:00" in outages[0].body
    assert "错过了 3 次执行" in outages[1].body and "2026-11-24 14:00" in outages[1].body


def test_停机汇总是平台级事件_只要平台级的全局渠道也收(world) -> None:
    env, hook = world  # noqa: F811
    everything = global_channel(env, hook.url + "-all")
    platform = global_channel(env, hook.url + "-platform", only_platform=True)
    due(env, [feishu(env, hook)])
    tick(env, BACK)
    assert sorted(d.channel_id for d in sent(env, "heartbeat")) == sorted([everything, platform])


def test_停机汇总按租户_各发各的全局渠道_不带别的租户的计划(world) -> None:
    env, hook = world  # noqa: F811
    other = env.tenant + "_o"
    mine = global_channel(env, hook.url + "-mine")
    with env.factory.begin() as session:
        session.info["tenant_id"] = other
        theirs = alerts.create(
            session,
            _settings(),
            tenant_id=other,
            space_id=None,
            body=alerts.AlertChannelSave(kind="wecom", name="别人的群", url=hook.url + "-theirs"),
            actor_id="admin",
        ).id
    try:
        due(env, [])
        due(env, [])
        due(env, [], tenant=other)
        tick(env, BACK, tenants={env.tenant, other})
        assert [(d.channel_id, "2 个计划" in d.body) for d in sent(env, "heartbeat")] == [
            (mine, True)
        ]
        with env.factory() as session:
            session.info["tenant_id"] = other
            rows = list(
                session.scalars(select(AlertDelivery).where(AlertDelivery.tenant_id == other))
            )
        assert [(d.channel_id, "1 个计划" in d.body) for d in rows] == [(theirs, True)]
    finally:
        with env.factory.begin() as session:
            for table in ("alert_channel", "task_run", "task_schedule"):
                session.execute(text(f"DELETE FROM {table} WHERE tenant_id = :t"), {"t": other})


def test_补跑迟迟做不完_先发了汇总_之后补出的错过不再发第二条(world) -> None:

    env, hook = world  # noqa: F811
    everything = global_channel(env, hook.url + "-all")
    due(env, [])
    late = due(env, [])
    holder = env.factory()
    holder.info["tenant_id"] = env.tenant
    assert holder.execute(
        select(TaskSchedule.id).where(TaskSchedule.id == late).with_for_update()
    ).all() == [(late,)]
    try:
        tick(env, BACK)
        assert sent(env, "heartbeat") == []
        tick(env, BACK + alerting.OUTAGE_SETTLE + timedelta(seconds=1))
        assert len(sent(env, "heartbeat")) == 1
    finally:
        holder.rollback()
        holder.close()
    tick(env, BACK + alerting.OUTAGE_SETTLE + timedelta(seconds=10))
    outage = sent(env, "heartbeat")
    assert [d.channel_id for d in outage] == [everything]
    assert "1 个计划错过了 3 次执行" in outage[0].body
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        assert not session.scalar(
            select(TaskRun.id)
            .where(TaskRun.schedule_id == late, TaskRun.alert_checked.is_(False))
            .limit(1)
        ), "补出来的错过也记成看过了"


def test_停机汇总_几个进程同时看_只发一条(world, monkeypatch) -> None:
    env, hook = world  # noqa: F811
    global_channel(env, hook.url + "-all")
    due(env, [])
    from modules.tasks import firing

    with env.factory() as session:
        firing.fire_due(session, BACK)
        session.commit()
    real = alerts.global_channels

    def slow(*args, **kwargs):
        time.sleep(0.5)
        return real(*args, **kwargs)

    monkeypatch.setattr(alerts, "global_channels", slow)
    threads = [
        threading.Thread(
            target=alerting.report_outages,
            args=(env.factory, _settings(), BACK),
            kwargs={"tenants": {env.tenant}},
        )
        for _ in range(3)
    ]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert len(sent(env, "heartbeat")) == 1


def test_看执行的那一路先跑_错过照样留给停机汇总(world) -> None:

    env, hook = world  # noqa: F811
    everything = global_channel(env, hook.url + "-all")
    due(env, [])
    from modules.tasks import firing

    with env.factory() as session:
        firing.fire_due(session, BACK)
        session.commit()
    alerting.collect(env.factory, _settings(), BACK)
    alerting.report_outages(env.factory, _settings(), BACK, tenants={env.tenant})
    assert [d.channel_id for d in sent(env, "heartbeat")] == [everything]


def test_失败告警带完整报错和这次执行的步骤日志_飞书是带颜色标题的Markdown卡片(world) -> None:

    env, hook = world  # noqa: F811
    sid = schedule(env, [feishu(env, hook)])
    long_error = "Traceback: 第一行\n" + "y" * 1200 + "\nCAUSE_AT_END password=hunter2 ```注入```"
    run = finish(env, sid, "failed", T0, error=long_error)
    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        for level, message in (
            ("info", "开始刷新"),
            ("warning", "第 1 次失败，5 分钟后重试"),
            ("error", "重试用尽：连接超时 token=abc123"),
        ):
            records.event(session, run, None, level, message, tenant_id=env.tenant)
    collect(env, run, now=T0)
    assert deliver(env, T0) == 1
    body = hook.received[0]["body"]
    assert body["card"]["header"]["template"] == "red"
    text_ = ftext(body)
    assert "CAUSE_AT_END" in text_
    assert "hunter2" not in text_ and "abc123" not in text_
    assert "```注入```" not in text_
    assert "第 1 次失败，5 分钟后重试" in text_ and "重试用尽" in text_
    assert "**空间**" in text_


def test_企业微信和邮件收到的是去掉Markdown记号的纯文本(world) -> None:
    env, hook = world  # noqa: F811
    channel = wecom(env, hook)
    sid = schedule(env, [channel])
    collect(env, finish(env, sid, "failed", T0, error="坏了"), now=T0)
    assert deliver(env, T0) == 1
    content = hook.received[0]["body"]["text"]["content"]
    assert "坏了" in content and "**" not in content and "```" not in content
