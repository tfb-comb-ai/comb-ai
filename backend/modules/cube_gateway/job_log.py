from __future__ import annotations

import re
from datetime import datetime
from typing import Any

from core.settings import get_settings

LIMIT = 300
MESSAGE_LIMIT = 400

_USERINFO = re.compile(r"(://)[^\s/]+@")
_BEARER = re.compile(r"(?i)\bBearer\s+[^\s,;]+")
_SECRET = re.compile(
    r"(?i)\b([\w-]*(?:password|passwd|pwd|token|secret|authorization|api[_-]?key|db_pass))"
    r"(\s*[=:]\s*|\s+)(?:\"[^\"]*\"|'[^']*'|[^\s,;]+)"
)


def redact(text: str) -> str:

    settings = get_settings()
    for secret in (settings.cube_agent_secret, settings.cube_api_secret):
        if secret:
            text = text.replace(secret, "?")
    text = _USERINFO.sub(r"\1?@", text)
    text = _BEARER.sub("Bearer ?", text)
    return _SECRET.sub(r"\1=?", text)


def append(job: Any, now: datetime, message: str, level: str = "info") -> None:

    entries = list(job.log or [])
    entries.append(
        {"at": now.isoformat(), "level": level, "message": redact(message)[:MESSAGE_LIMIT]}
    )
    if len(entries) > LIMIT:
        entries = [entries[0], *entries[-(LIMIT - 1) :]]
    job.log = entries


def quiet_for(job: Any, now: datetime, seconds: float) -> bool:

    entries = job.log or []
    if not entries:
        return True
    last = datetime.fromisoformat(entries[-1]["at"])
    return (now - last).total_seconds() >= seconds


def recent(job: Any, message: str, count: int = 5) -> bool:

    return any(
        item["message"] == redact(message)[:MESSAGE_LIMIT] for item in (job.log or [])[-count:]
    )
