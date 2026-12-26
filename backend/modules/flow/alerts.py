from __future__ import annotations

import json

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from contracts.flow import ErrorHandler, FlowRunResult
from core import mail
from core.logging import get_logger
from core.settings import get_settings
from db.models import AppUser, Workflow, WorkflowRun, WorkflowVersion
from modules.data_platform import credentials as credential_store
from modules.data_platform import outbound_policy
from modules.data_platform.guard import check_outbound_url, pinned

logger = get_logger(__name__)


_BODY = {
    "wecom": lambda text: {"msgtype": "text", "text": {"content": text}},
    "dingtalk": lambda text: {"msgtype": "text", "text": {"content": text}},
    "feishu": lambda text: {"msg_type": "text", "content": {"text": text}},
}

BODIES = _BODY


def compose(run: WorkflowRun, workflow: Workflow | None, result: FlowRunResult | None) -> str:

    failed = [s for s in (result.steps if result else []) if s.status == "failed"]
    base = get_settings().console_base_url.rstrip("/")
    lines = [
        f"❌【{workflow.name if workflow else run.workflow_id}】执行失败",
        f"实例 ID：{run.id}",
        f"开始时间：{run.started_at.strftime('%Y-%m-%d %H:%M:%S') if run.started_at else '—'}",
    ]
    if failed:
        lines.append("异常节点：" + "、".join(s.label for s in failed))
        lines.append("异常信息：" + "；".join((s.error or "")[:200] for s in failed))
    elif run.error:
        lines.append(f"错误：{run.error[:400]}")
    if base:
        lines.append(f"查看这次运行：{base}/workflows/runs?run={run.id}")
    return "\n".join(lines)


def notify_failure(session: Session, run: WorkflowRun, result: FlowRunResult | None = None) -> int:

    workflow = session.get(Workflow, run.workflow_id)
    handlers = [
        ErrorHandler.model_validate(h) for h in (workflow.error_handlers if workflow else [])
    ]
    if not handlers:
        return 0

    text = compose(run, workflow, result)
    sent = 0
    for handler in handlers:
        try:
            sent += _post(session, handler, text, run.workflow_id)
        except Exception as exc:  # noqa: BLE001
            logger.error(
                "alert_failed",
                workflow_id=run.workflow_id,
                run_id=run.id,
                handler=handler.name or handler.channel,
                error=credential_store.mask(str(exc)[:300], _secret_values(session, handler)),
            )
    return sent


def _secret_values(session: Session, handler: ErrorHandler) -> list[str]:
    names = credential_store.referenced(handler.url)
    return list(credential_store.resolve(session, names).values())


def _recipients(session: Session, workflow_id: str, handler: ErrorHandler) -> list[str]:

    people = [addr.strip() for addr in handler.recipients if addr.strip()]
    if not handler.notify_publisher:
        return people
    workflow = session.get(Workflow, workflow_id)
    version = (
        session.scalars(
            select(WorkflowVersion)
            .where(
                WorkflowVersion.workflow_id == workflow_id,
                WorkflowVersion.version == workflow.published_version,
            )
            .limit(1)
        ).first()
        if workflow and workflow.published_version
        else None
    )
    if version and version.actor_id:
        user = session.scalars(
            select(AppUser).where(AppUser.id == version.actor_id, AppUser.email_verified.is_(True))
        ).first()
        if user and user.email and user.email not in people:
            people.append(user.email)
    return people


def _send_email(session: Session, workflow_id: str, handler: ErrorHandler, text: str) -> int:
    settings = get_settings()
    if not mail.configured(settings):
        raise RuntimeError("没有配置发信服务（SMTP_HOST / SMTP_FROM）")
    password = credential_store.render_secrets(
        settings.smtp_password,
        credential_store.resolve(session, credential_store.referenced(settings.smtp_password)),
    )
    subject = text.splitlines()[0] if text else "数据流执行失败"
    return (
        1
        if mail.send(
            settings,
            to=_recipients(session, workflow_id, handler),
            subject=subject,
            body=text,
            password=password,
        )
        else 0
    )


def _post(
    session: Session,
    handler: ErrorHandler,
    text: str,
    workflow_id: str = "",
) -> int:
    if handler.channel == "email":
        return _send_email(session, workflow_id, handler, text)
    url = credential_store.render_secrets(
        handler.url, credential_store.resolve(session, credential_store.referenced(handler.url))
    )
    if not url.strip():
        return 0

    addresses = check_outbound_url(url, outbound_policy.rules(session))
    builder = _BODY.get(handler.channel)
    body = json.dumps(builder(text), ensure_ascii=False) if builder else text

    target, host, extensions = pinned(url, addresses)
    with httpx.Client(timeout=15.0, follow_redirects=False) as client:
        response = client.post(
            target,
            content=body.encode(),
            headers={"Content-Type": "application/json", **host},
            extensions=extensions,
        )
    if response.status_code >= 400:
        raise RuntimeError(f"上游返回 {response.status_code}：{response.text[:200]}")
    return 1


__all__ = ["BODIES", "compose", "notify_failure", "send_test"]


def send_test(session: Session, workflow_id: str, handler: ErrorHandler) -> int:

    text = (
        f"🔔 这是一条测试消息，来自工作流【{workflow_id}】的全局异常处理器"
        f"「{handler.name or handler.channel}」。\n"
        "看到它说明 webhook 通了；真的执行失败时，这里会是失败的实例和异常节点。"
    )
    return _post(session, handler, text, workflow_id)
