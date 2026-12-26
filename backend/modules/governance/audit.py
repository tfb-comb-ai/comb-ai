from __future__ import annotations

from typing import Any

from sqlalchemy.orm import Session

from core.logging import get_logger
from db.models import AuditLog
from modules.governance.tokens import Principal

logger = get_logger(__name__)


def record(
    session: Session,
    *,
    actor: Principal,
    action: str,
    resource: str,
    detail: dict[str, Any] | None = None,
) -> None:

    session.add(
        AuditLog(
            actor_type=actor.actor_type,
            actor_id=actor.actor_id,
            action=action,
            resource=resource,
            detail=detail or {},
        )
    )
    logger.info("audit", action=action, resource=resource, actor=actor.actor_id)


_SECRET_KEYS = {"auth_secret_enc", "client_secret", "client_secret_enc", "password", "token"}


def redact(payload: dict[str, Any]) -> dict[str, Any]:

    cleaned: dict[str, Any] = {}
    for key, value in payload.items():
        if key in _SECRET_KEYS:
            cleaned[key] = "***"
        elif isinstance(value, dict):
            cleaned[key] = redact(value)
        else:
            cleaned[key] = value
    return cleaned
