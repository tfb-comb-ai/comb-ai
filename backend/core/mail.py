from __future__ import annotations

import contextlib
import smtplib
from email.message import EmailMessage
from email.utils import formataddr

from contracts.errors import ErrorCode, InvalidRequestError
from core.logging import get_logger
from core.settings import Settings

logger = get_logger(__name__)


def configured(settings: Settings) -> bool:
    return bool(settings.smtp_host and settings.smtp_from)


def send(
    settings: Settings,
    *,
    to: list[str],
    subject: str,
    body: str,
    password: str = "",
    sender: str = "数据流告警",
) -> int:

    if not configured(settings):
        raise InvalidRequestError(
            "没有配置发信服务（SMTP_HOST / SMTP_FROM），邮件通知发不出去",
            code=ErrorCode.INVALID_CONFIG,
        )
    recipients = [addr.strip() for addr in to if addr.strip()]
    if not recipients:
        return 0

    message = EmailMessage()
    message["Subject"] = subject
    message["From"] = formataddr((sender, settings.smtp_from))
    message["To"] = ", ".join(recipients)
    message.set_content(body)

    security = settings.smtp_security.lower()
    if security == "ssl":
        client: smtplib.SMTP = smtplib.SMTP_SSL(settings.smtp_host, settings.smtp_port, timeout=20)
    else:
        client = smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=20)
    try:
        if security == "starttls":
            client.starttls()

        if settings.smtp_user:
            client.login(settings.smtp_user, password)
        client.send_message(message)
    finally:
        with contextlib.suppress(Exception):
            client.quit()
    return len(recipients)


__all__ = ["configured", "send"]
