from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time
import uuid
from collections.abc import Iterable
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import quote_plus, urlparse

import httpx
from sqlalchemy import false, select
from sqlalchemy.orm import Session, sessionmaker

from contracts.alert import AlertChannel as AlertChannelOut
from contracts.alert import AlertChannelSave
from contracts.alert import AlertDelivery as AlertDeliveryOut
from contracts.errors import InvalidRequestError, NotFoundError, OutboundHostDeniedError
from core import mail
from core.crypto import get_cipher
from core.logging import get_logger
from core.settings import Settings
from db.alert_models import CHANNELS, DELIVERIES, AlertChannel, AlertDelivery
from db.models import AppUser
from db.task_models import TaskSchedule
from modules.data_platform import credentials as credential_store
from modules.data_platform import outbound_policy
from modules.data_platform.guard import check_outbound_url, outbound_denial_message, pinned
from modules.flow.alerts import BODIES

logger = get_logger(__name__)


ATTEMPTS = 3

BACKOFF = (30, 120)
TIMEOUT = 10.0

FAILING_STREAK = 3
REPEAT_EVERY = timedelta(hours=6)

BATCH = 50

PLATFORM_EVENTS = ("heartbeat", "heartbeat_ok", "delivery_failing", "test")
WEBHOOKS = ("feishu", "wecom", "dingtalk")
HIDDEN = "告警渠道不存在或不可访问"

DISABLED = "渠道已停用，没有发送"

REASON_CHARS = 500


class DeliveryError(Exception): ...


def email_status(settings: Settings) -> tuple[bool, str | None]:
    if mail.configured(settings):
        return True, None
    return False, (
        "没有配置发信服务：部署时设置环境变量 SMTP_HOST、SMTP_FROM（以及需要时 SMTP_USER / "
        "SMTP_PASSWORD / SMTP_PORT / SMTP_SECURITY）后才能建邮件渠道"
    )


def config_of(row: AlertChannel) -> dict[str, Any]:
    config: dict[str, Any] = json.loads(get_cipher().decrypt(row.config))
    return config


def _secrets(config: dict[str, Any]) -> list[str]:

    values: list[str] = []
    url = str(config.get("url") or "")
    if url:
        values.append(url)
        parsed = urlparse(url)
        values += [part for part in parsed.path.split("/") if len(part) >= 6]
        for pair in parsed.query.split("&"):
            if "=" in pair and len(pair.split("=", 1)[1]) >= 6:
                values.append(pair.split("=", 1)[1])
    if config.get("secret"):
        values.append(str(config["secret"]))

    return sorted(values, key=len, reverse=True)


def masked(text: str, config: dict[str, Any], limit: int = REASON_CHARS) -> str:

    return credential_store.mask(text, _secrets(config))[:limit]


def _hint(kind: str, config: dict[str, Any]) -> dict[str, Any]:
    if kind == "email":
        return {"recipients": list(config.get("recipients") or [])}
    url = str(config.get("url") or "")
    host = urlparse(url).hostname or ""
    tail = url.rstrip("/")[-4:] if len(url) >= 12 else ""
    return {
        "url_hint": f"{host} …{tail}" if url else None,
        "secret": bool(config.get("secret")),
    }


def _check_url(session: Session, url: str) -> None:
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise InvalidRequestError("Webhook 地址要以 http:// 或 https:// 开头")
    try:
        check_outbound_url(url, outbound_policy.rules(session))
    except OutboundHostDeniedError as exc:
        raise InvalidRequestError(
            "出站策略不允许访问这个地址：" + outbound_denial_message(url, exc).replace(url, "")
        ) from None


def _merged(
    session: Session, settings: Settings, body: AlertChannelSave, old: dict[str, Any] | None
) -> dict[str, Any]:
    if body.kind == "email":
        ok, reason = email_status(settings)
        if not ok:
            raise InvalidRequestError(reason or "没有配置发信服务")
        recipients = list(dict.fromkeys(r for r in body.recipients if r))
        bad = [r for r in recipients if "@" not in r or len(r) > 320 or " " in r]
        if bad:
            raise InvalidRequestError("这些收件人不是邮箱地址：" + "、".join(bad))
        if not recipients:
            raise InvalidRequestError("邮件渠道至少要一个收件人")
        return {"recipients": recipients}
    old = old or {}
    url = body.url if body.url else old.get("url")
    if not url:
        raise InvalidRequestError("请填写 Webhook 地址")
    if body.url:
        _check_url(session, url)
    secret = old.get("secret") if body.secret is None else body.secret
    if body.kind == "wecom":
        secret = None
    return {"url": url, "secret": secret or None}


def to_out(
    row: AlertChannel, last: AlertDelivery | None = None, *, reveal: bool = True
) -> AlertChannelOut:

    hint = row.hint or {}
    recipients = list(hint.get("recipients") or [])
    return AlertChannelOut(
        id=row.id,
        scope="global" if row.space_id is None else "space",
        space_id=row.space_id,
        kind=row.kind,
        name=row.name,
        enabled=row.enabled,
        only_platform=row.only_platform,
        url_configured=bool(hint.get("url_hint")),
        url_hint=hint.get("url_hint"),
        secret_configured=bool(hint.get("secret")),
        recipients=recipients if reveal else [],
        recipient_count=len(recipients),
        created_by=row.created_by,
        updated_by=row.updated_by,
        created_at=row.created_at,
        updated_at=row.updated_at,
        last_status=last.status if last else None,
        last_sent_at=(last.sent_at or last.created_at) if last else None,
    )


def _last(session: Session, ids: list[str]) -> dict[str, AlertDelivery]:
    if not ids:
        return {}
    rows = session.scalars(
        select(AlertDelivery)
        .where(AlertDelivery.channel_id.in_(ids), AlertDelivery.event != "test")
        .distinct(AlertDelivery.channel_id)
        .order_by(AlertDelivery.channel_id, AlertDelivery.created_at.desc())
    ).all()
    return {r.channel_id: r for r in rows}


def list_channels(
    session: Session,
    *,
    space_id: str | None,
    include_global: bool = False,
    reveal_global: bool = True,
) -> list[AlertChannelOut]:

    where = (
        AlertChannel.space_id.is_(None)
        if space_id is None
        else (
            (AlertChannel.space_id == space_id) | AlertChannel.space_id.is_(None)
            if include_global
            else AlertChannel.space_id == space_id
        )
    )
    rows = session.scalars(
        select(AlertChannel)
        .where(where)
        .order_by(AlertChannel.space_id.is_(None), AlertChannel.name)
    ).all()
    last = _last(session, [r.id for r in rows])
    return [to_out(r, last.get(r.id), reveal=reveal_global or r.space_id is not None) for r in rows]


def get(session: Session, channel_id: str, space_id: str | None) -> AlertChannel:
    row = session.get(AlertChannel, channel_id)
    if row is None or row.space_id != space_id:
        raise NotFoundError(HIDDEN)
    return row


def create(
    session: Session,
    settings: Settings,
    *,
    tenant_id: str,
    space_id: str | None,
    body: AlertChannelSave,
    actor_id: str,
) -> AlertChannel:
    config = _merged(session, settings, body, None)
    row = AlertChannel(
        id=str(uuid.uuid4()),
        tenant_id=tenant_id,
        space_id=space_id,
        kind=body.kind,
        name=body.name,
        config=get_cipher().encrypt(json.dumps(config, ensure_ascii=False)),
        hint=_hint(body.kind, config),
        enabled=body.enabled,
        only_platform=body.only_platform and space_id is None,
        created_by=actor_id,
        updated_by=actor_id,
    )
    session.add(row)
    session.flush()
    return row


def save(
    session: Session, settings: Settings, row: AlertChannel, body: AlertChannelSave, actor_id: str
) -> AlertChannel:
    if body.kind != row.kind:
        raise InvalidRequestError("渠道的种类不能改，请新建一个")
    config = _merged(session, settings, body, config_of(row))
    row.name, row.enabled = body.name, body.enabled
    row.only_platform = body.only_platform and row.space_id is None
    row.config = get_cipher().encrypt(json.dumps(config, ensure_ascii=False))
    row.hint = _hint(row.kind, config)
    row.updated_by, row.updated_at = actor_id, datetime.now(timezone.utc)
    session.flush()
    return row


def remove(session: Session, row: AlertChannel) -> None:

    for schedule in session.scalars(
        select(TaskSchedule).where(TaskSchedule.channel_ids.contains([row.id]))
    ):
        schedule.channel_ids = [c for c in schedule.channel_ids if c != row.id]
    session.delete(row)
    session.flush()


def signup_only(session: Session, actor_id: str | None) -> bool:

    user = session.get(AppUser, actor_id) if actor_id else None
    return bool(user is not None and user.self_signup and user.role != "admin")


def validate_choice(
    session: Session,
    *,
    tenant_id: str,
    space_id: str | None,
    ids: Iterable[str],
    actor_id: str | None = None,
) -> None:

    wanted = sorted(set(ids))
    if not wanted:
        return
    globals_ok = false() if signup_only(session, actor_id) else CHANNELS.c.space_id.is_(None)
    found = {
        r.id
        for r in session.execute(
            select(CHANNELS.c.id).where(
                CHANNELS.c.id.in_(wanted),
                CHANNELS.c.tenant_id == tenant_id,
                (CHANNELS.c.space_id == space_id) | globals_ok,
            )
        )
    }
    missing = [i for i in wanted if i not in found]
    if missing:
        raise InvalidRequestError("告警渠道不存在或不属于这个空间：" + "、".join(missing))


def _feishu_sign(secret: str, timestamp: int) -> str:

    key = f"{timestamp}\n{secret}".encode()
    return base64.b64encode(hmac.new(key, b"", hashlib.sha256).digest()).decode()


def _dingtalk_sign(secret: str, timestamp_ms: int) -> str:

    digest = hmac.new(secret.encode(), f"{timestamp_ms}\n{secret}".encode(), hashlib.sha256)
    return quote_plus(base64.b64encode(digest.digest()).decode())


def plain(markdown: str) -> str:

    out = []
    for line in markdown.split("\n"):
        if line.strip() == "```":
            continue
        out.append(line.replace("**", ""))
    return "\n".join(out)


_TEMPLATES = (("❌", "red"), ("✅", "green"), ("⚠", "orange"), ("【告警发不出去】", "red"))


def _feishu_card(title: str, markdown: str) -> dict[str, Any]:
    template = next((color for mark, color in _TEMPLATES if title.startswith(mark)), "blue")
    return {
        "msg_type": "interactive",
        "card": {
            "config": {"wide_screen_mode": True},
            "header": {"title": {"tag": "plain_text", "content": title}, "template": template},
            "elements": [{"tag": "markdown", "content": markdown}],
        },
    }


def _webhook(
    session: Session,
    kind: str,
    config: dict[str, Any],
    text: str,
    now: float | None = None,
    title: str = "",
) -> None:

    url = str(config["url"])

    try:
        addresses = check_outbound_url(url, outbound_policy.rules(session))
    except OutboundHostDeniedError as exc:
        raise DeliveryError(
            masked("出站策略不允许：" + outbound_denial_message(url, exc), config)
        ) from None
    payload: dict[str, Any] = (
        _feishu_card(title or "梳子 AI", text)
        if kind == "feishu"
        else dict(BODIES[kind]((title + "\n" if title else "") + plain(text)))
    )
    secret = config.get("secret")
    stamp = now if now is not None else time.time()
    if kind == "feishu" and secret:
        seconds = int(stamp)
        payload = {"timestamp": str(seconds), "sign": _feishu_sign(secret, seconds), **payload}
    if kind == "dingtalk" and secret:
        ms = int(stamp * 1000)
        url += ("&" if "?" in url else "?") + f"timestamp={ms}&sign={_dingtalk_sign(secret, ms)}"

    target, host, extensions = pinned(url, addresses)
    try:
        with httpx.Client(timeout=TIMEOUT, follow_redirects=False, trust_env=False) as client:
            response = client.post(
                target,
                content=json.dumps(payload, ensure_ascii=False).encode(),
                headers={"Content-Type": "application/json", **host},
                extensions=extensions,
            )
    except httpx.HTTPError as exc:
        raise DeliveryError(masked(f"连不上：{type(exc).__name__}: {exc}", config)) from None
    if not 200 <= response.status_code < 300:
        raise DeliveryError(
            masked(f"对方返回 {response.status_code}：{response.text}", config, 260)
        )

    try:
        data = response.json()
    except ValueError:
        return
    if isinstance(data, dict):
        code = data.get("code", data.get("errcode", data.get("StatusCode", 0)))
        if code not in (0, None, "0"):
            message = data.get("msg") or data.get("errmsg") or data.get("StatusMessage") or ""
            raise DeliveryError(masked(f"对方拒收（{code}）：{message}", config, 260))


def _email(
    session: Session, settings: Settings, config: dict[str, Any], title: str, text: str
) -> None:
    ok, reason = email_status(settings)
    if not ok:
        raise DeliveryError(reason or "没有配置发信服务")
    password = credential_store.render_secrets(
        settings.smtp_password,
        credential_store.resolve(session, credential_store.referenced(settings.smtp_password)),
    )
    try:
        mail.send(
            settings,
            to=list(config.get("recipients") or []),
            subject=title,
            body=text,
            password=password,
        )
    except Exception as exc:  # noqa: BLE001
        raise DeliveryError(
            credential_store.mask(f"发信失败：{type(exc).__name__}: {exc}", [password])[
                :REASON_CHARS
            ]
        ) from None


def send(
    session: Session,
    settings: Settings,
    row: AlertChannel,
    title: str,
    text: str,
    config: dict[str, Any] | None = None,
) -> None:

    config = config if config is not None else config_of(row)
    if row.kind == "email":
        _email(session, settings, config, title, plain(text))
    else:
        _webhook(session, row.kind, config, text, title=title)


def enqueue(
    session: Session,
    *,
    tenant_id: str,
    channel_ids: Iterable[str],
    event: str,
    title: str,
    body: str,
    schedule_id: str | None = None,
    run_id: str | None = None,
    now: datetime,
) -> list[str]:

    ids = sorted(set(channel_ids))
    if not ids:
        return []
    live = [
        r.id
        for r in session.execute(
            select(CHANNELS.c.id).where(
                CHANNELS.c.id.in_(ids), CHANNELS.c.tenant_id == tenant_id, CHANNELS.c.enabled
            )
        )
    ]
    for channel_id in live:
        session.execute(
            DELIVERIES.insert().values(
                id=str(uuid.uuid4()),
                tenant_id=tenant_id,
                channel_id=channel_id,
                schedule_id=schedule_id,
                run_id=run_id,
                event=event,
                title=title[:300],
                body=body,
                status="pending",
                attempt=0,
                next_attempt_at=now,
                attempts=[],
                created_at=now,
            )
        )
    return live


def global_channels(
    session: Session, tenant_id: str | None, *, platform: bool, exclude: str | None = None
) -> list[str]:

    query = select(CHANNELS.c.id).where(CHANNELS.c.space_id.is_(None), CHANNELS.c.enabled)
    if tenant_id is not None:
        query = query.where(CHANNELS.c.tenant_id == tenant_id)
    if not platform:
        query = query.where(CHANNELS.c.only_platform.is_(False))
    return [r.id for r in session.execute(query) if r.id != exclude]


def _attempt(
    session: Session,
    settings: Settings,
    row: AlertDelivery,
    channel: AlertChannel | None,
    now: datetime,
) -> bool:
    row.attempt += 1
    error: str | None = None
    disabled = channel is None or not channel.enabled
    if disabled:
        error = DISABLED
    else:
        assert channel is not None
        config: dict[str, Any] | None = None
        try:
            config = config_of(channel)
            send(session, settings, channel, row.title, row.body, config)
        except DeliveryError as exc:
            error = str(exc)
        except Exception as exc:  # noqa: BLE001
            error = (
                masked(f"意外错误：{type(exc).__name__}: {exc}", config)
                if config is not None
                else f"意外错误：{type(exc).__name__}（渠道配置解不开，请重新填写地址 / 密钥）"
            )
    row.attempts = [
        *(row.attempts or []),
        {"attempt": row.attempt, "at": now.isoformat(), "ok": error is None, "error": error},
    ]
    if error is None:
        row.status, row.sent_at, row.error, row.next_attempt_at = "ok", now, None, None
        if channel is not None and channel.failing_notified_at is not None:
            channel.failing_notified_at = None
        return True
    row.error = error
    logger.warning(
        "alert_delivery_failed",
        delivery=row.id,
        channel=row.channel_id,
        attempt=row.attempt,
        error=error,
    )
    if row.attempt >= ATTEMPTS or disabled:
        row.status, row.next_attempt_at = "failed", None

        if channel is not None and not disabled and row.event not in PLATFORM_EVENTS:
            _maybe_report_failing(session, channel, now)
    else:
        row.next_attempt_at = now + timedelta(seconds=BACKOFF[min(row.attempt, len(BACKOFF)) - 1])
    return False


def _maybe_report_failing(session: Session, channel: AlertChannel, now: datetime) -> None:

    session.flush()
    session.refresh(channel, with_for_update=True)
    recent = session.execute(
        select(DELIVERIES.c.status)
        .where(
            DELIVERIES.c.channel_id == channel.id,
            DELIVERIES.c.event != "test",
            DELIVERIES.c.status != "pending",
            DELIVERIES.c.error.is_distinct_from(DISABLED),
        )
        .order_by(DELIVERIES.c.created_at.desc())
        .limit(FAILING_STREAK)
    ).all()
    if len(recent) < FAILING_STREAK or any(r.status != "failed" for r in recent):
        return
    last = channel.failing_notified_at
    if last is not None and now - last < REPEAT_EVERY:
        return
    targets = global_channels(session, channel.tenant_id, platform=True, exclude=channel.id)
    channel.failing_notified_at = now
    if not targets:
        return
    where = "全局渠道" if channel.space_id is None else f"空间 {channel.space_id} 的渠道"
    enqueue(
        session,
        tenant_id=channel.tenant_id,
        channel_ids=targets,
        event="delivery_failing",
        title=f"【告警发不出去】{channel.name}",
        body=(
            f"⚠️ 告警渠道「{channel.name}」（{where}）最近 {FAILING_STREAK} 条告警都没发出去。\n"
            "请到任务中心「告警渠道」看发送记录里的原因（地址失效、签名密钥不对、出站策略不允许……）。"
        ),
        now=now,
    )


def deliver(
    factory: sessionmaker[Session],
    settings: Settings,
    now: datetime | None = None,
    *,
    only: set[str] | None = None,
) -> int:

    moment = now or datetime.now(timezone.utc)
    query = (
        select(DELIVERIES.c.id, DELIVERIES.c.tenant_id)
        .where(DELIVERIES.c.status == "pending", DELIVERIES.c.next_attempt_at <= moment)
        .order_by(DELIVERIES.c.next_attempt_at)
        .limit(BATCH)
    )
    if only is not None:
        query = query.where(DELIVERIES.c.id.in_(sorted(only)))
    with factory() as session:
        due = [(r.id, r.tenant_id) for r in session.execute(query)]
    sent = 0
    for delivery_id, tenant in due:
        try:
            with factory() as session:
                session.info["tenant_id"] = tenant
                row = session.scalar(
                    select(AlertDelivery)
                    .where(AlertDelivery.id == delivery_id, AlertDelivery.status == "pending")
                    .with_for_update(skip_locked=True)
                )
                if row is None:
                    continue
                channel = session.get(AlertChannel, row.channel_id)
                if _attempt(session, settings, row, channel, moment):
                    sent += 1
                session.commit()
        except Exception as exc:  # noqa: BLE001
            logger.exception("alert_delivery_crashed", delivery=delivery_id)
            _crashed(factory, delivery_id, tenant, moment, exc)
    return sent


def _crashed(
    factory: sessionmaker[Session],
    delivery_id: str,
    tenant: str,
    now: datetime,
    exc: Exception,
) -> None:

    error = f"意外错误：{type(exc).__name__}"
    try:
        with factory() as session:
            session.info["tenant_id"] = tenant
            row = session.scalar(
                select(AlertDelivery)
                .where(AlertDelivery.id == delivery_id, AlertDelivery.status == "pending")
                .with_for_update(skip_locked=True)
            )
            if row is None:
                return
            row.attempt += 1
            row.error = error
            row.attempts = [
                *(row.attempts or []),
                {"attempt": row.attempt, "at": now.isoformat(), "ok": False, "error": error},
            ]
            if row.attempt >= ATTEMPTS:
                row.status, row.next_attempt_at = "failed", None
            else:
                row.next_attempt_at = now + timedelta(
                    seconds=BACKOFF[min(row.attempt, len(BACKOFF)) - 1]
                )
            session.commit()
    except Exception:  # noqa: BLE001
        logger.exception("alert_delivery_crash_not_recorded", delivery=delivery_id)


def send_test(
    session: Session, settings: Settings, row: AlertChannel, actor_id: str
) -> tuple[bool, str | None]:

    now = datetime.now(timezone.utc)
    title = f"【测试】告警渠道「{row.name}」"
    body = (
        f"🔔 这是一条测试消息，由 {actor_id} 在任务中心的「告警渠道」里发出。\n"
        "看到它说明渠道通了；定时任务失败、恢复、数据过期时，消息会发到这里。"
    )
    delivery = AlertDelivery(
        id=str(uuid.uuid4()),
        tenant_id=row.tenant_id,
        channel_id=row.id,
        event="test",
        title=title,
        body=body,
        status="pending",
        attempt=ATTEMPTS - 1,
        attempts=[],
        created_at=now,
    )

    ok = _attempt(session, settings, delivery, row, now)
    delivery.attempt = 1
    delivery.attempts = [{**a, "attempt": 1} for a in delivery.attempts]
    session.add(delivery)
    session.flush()
    return ok, delivery.error


def deliveries(
    session: Session, *, space_id: str | None, channel_id: str | None = None, limit: int = 50
) -> list[AlertDeliveryOut]:
    channels = {
        c.id: c.name
        for c in session.scalars(
            select(AlertChannel).where(
                AlertChannel.space_id.is_(None)
                if space_id is None
                else AlertChannel.space_id == space_id
            )
        )
    }
    ids = [channel_id] if channel_id else list(channels)
    ids = [i for i in ids if i in channels]
    if not ids:
        return []
    rows = session.scalars(
        select(AlertDelivery)
        .where(AlertDelivery.channel_id.in_(ids))
        .order_by(AlertDelivery.created_at.desc(), AlertDelivery.id)
        .limit(limit)
    ).all()
    return [
        AlertDeliveryOut(
            id=r.id,
            channel_id=r.channel_id,
            channel_name=channels.get(r.channel_id, r.channel_id),
            event=r.event,
            title=r.title,
            status=r.status,
            attempt=r.attempt,
            error=r.error,
            schedule_id=r.schedule_id,
            run_id=r.run_id,
            created_at=r.created_at,
            sent_at=r.sent_at,
        )
        for r in rows
    ]


__all__ = [
    "ATTEMPTS",
    "DeliveryError",
    "create",
    "deliver",
    "deliveries",
    "email_status",
    "enqueue",
    "get",
    "global_channels",
    "list_channels",
    "remove",
    "save",
    "send",
    "send_test",
    "to_out",
    "validate_choice",
]
