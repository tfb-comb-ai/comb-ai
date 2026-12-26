from __future__ import annotations

import re

_QUOTED = re.compile(r"""(?<![A-Za-z])'[^']*'|"[^"]*"|“[^”]*”|‘[^’]*’""")
_DIGITS = re.compile(r"\d{4,}")


def scrub(text: str | None, limit: int = 500) -> str | None:
    if not text:
        return None
    return _DIGITS.sub("?", _QUOTED.sub("?", text))[:limit]
