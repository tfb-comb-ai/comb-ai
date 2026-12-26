from __future__ import annotations

import re

_NOISE = ("[SQL:", "[parameters:", "(Background on this error")
_URL_SECRET = re.compile(r"(://)[^/@\s:]+:[^/@\s]+@")
_KEY_SECRET = re.compile(
    r"((?:password|passwd|pwd|secret|token|api_key|apikey)\s*[=:]\s*)['\"]?[^\s'\",;&]+", re.I
)


def redact_secrets(text: str) -> str:

    return _KEY_SECRET.sub(r"\1***", _URL_SECRET.sub(r"\1***:***@", text))


redact = redact_secrets


def error_reason(exc: BaseException, limit: int = 1000) -> str:

    source = getattr(exc, "orig", None) or exc
    text = str(source)
    lines = [
        line.rstrip()
        for line in text.splitlines()
        if line.strip() and not line.lstrip().startswith(_NOISE)
    ]
    reason = redact_secrets("\n".join(lines) or type(source).__name__)
    return reason if len(reason) <= limit else reason[:limit] + "…"
