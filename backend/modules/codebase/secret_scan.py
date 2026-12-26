from __future__ import annotations

import re
from dataclasses import dataclass

_NOT_REFERENCE = r"(?!\{\{|\$\{)"


_SECRET_WORDS = frozenset({"password", "passwd", "pwd", "secret", "token", "apikey"})
_SECRET_PAIRS = frozenset(
    {("api", "key"), ("access", "key"), ("private", "key"), ("secret", "key"), ("app", "key")}
)
_SEGMENT = re.compile(r"[A-Z]?[a-z0-9]+|[A-Z]+(?![a-z])")


def secret_key(name: str) -> bool:

    parts = [p.lower() for p in _SEGMENT.findall(name)]
    if not parts:
        return False
    if parts[-1] in _SECRET_WORDS:
        return True
    return len(parts) >= 2 and (parts[-2], parts[-1]) in _SECRET_PAIRS


_YAML_SCALARS = frozenset({"true", "false", "yes", "no", "on", "off", "null", "none", "~"})
_PLACEHOLDER = re.compile(
    r"^(?:\{\{|\$\{|\$[A-Za-z_]|<|\[|%\(|your[-_ ]?|example|changeme|placeholder|replace)", re.I
)


def is_reference(value: str) -> bool:

    v = value.strip().strip("'\"").strip()
    if not v or v.lower() in _YAML_SCALARS:
        return True
    if _PLACEHOLDER.match(v) or "…" in v or "..." in v:
        return True

    return re.fullmatch(r"[xX*#._-]+", v) is not None


_KEY = r"(?<![A-Za-z0-9_\-])['\"]?([A-Za-z][A-Za-z0-9_\-]*)['\"]?"
_SEP = r"\s*(?:(?<![!<>=]):(?![:=])|(?<![!<>=:])=(?!=))\s*"


_ASSIGN = re.compile(
    _KEY + _SEP + r"(?:(['\"])([^'\"\s]*)\2|([^\s'\"#,;}\])(\[{]+)\s*(?:#.*)?$)",
)

_STRONG = re.compile(r"[0-9!@#%^&*+/=~]")

_PATH_LIKE = re.compile(r"^(?:/|\./|~/|[a-z][a-z0-9+.-]*://)", re.I)


def _assigned(line: str) -> bool:
    for match in _ASSIGN.finditer(line):
        key, _quote, quoted, bare = match.groups()
        if not secret_key(key):
            continue
        value = quoted if quoted is not None else bare
        if value is None or len(value) < 8 or is_reference(value):
            continue
        if not (_STRONG.search(value) and re.search("[A-Za-z0-9]", value)):
            continue
        if quoted is None and _PATH_LIKE.match(value):
            continue
        return True
    return False


_BEARER = re.compile(r"\bBearer\s+([A-Za-z0-9._~+/=\-]{20,})")


def _bearer(line: str) -> bool:
    for match in _BEARER.finditer(line):
        value = match.group(1)
        end = match.end(1)

        if line[end : end + 1] == "…" or line[end : end + 3] == "...":
            continue
        if is_reference(value) or not re.search(r"\d", value):
            continue
        return True
    return False


def _with_digit(prefix: str, body: str) -> re.Pattern[str]:
    return re.compile(prefix + r"(?=[A-Za-z0-9_\-]*\d)" + body)


_RULES: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("private_key", re.compile(r"-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----")),
    ("access_key", re.compile(r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b")),
    ("platform_token", re.compile(r"\bpat_[A-Za-z0-9_-]{40,}")),
    ("embed_token", _with_digit(r"\bemb_", r"[A-Za-z0-9_\-]{40,}")),
    ("openai_key", _with_digit(r"(?<![A-Za-z0-9_\-])sk-", r"[A-Za-z0-9_\-]{20,}")),
    (
        "github_token",
        re.compile(r"\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})"),
    ),
    ("jwt", re.compile(r"\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}")),
    (
        "credential_url",
        re.compile(
            r"\b[a-z][a-z0-9+.-]*://[^\s/:@'\"]+:" + _NOT_REFERENCE + r"[^\s/@'\"]{3,}@", re.I
        ),
    ),
)
_CHECKS = (("bearer_token", _bearer), ("assigned_secret", _assigned))
KINDS = tuple(kind for kind, _ in _RULES) + tuple(kind for kind, _ in _CHECKS)


@dataclass(frozen=True)
class SecretHit:
    line: int
    kind: str


def scan(text: str) -> list[SecretHit]:
    hits: list[SecretHit] = []
    for number, line in enumerate(text.splitlines(), start=1):
        for kind, pattern in _RULES:
            if pattern.search(line):
                hits.append(SecretHit(number, kind))
        for kind, check in _CHECKS:
            if check(line):
                hits.append(SecretHit(number, kind))
    return hits
