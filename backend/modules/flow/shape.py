from __future__ import annotations

import re
from typing import Any, Literal

from contracts.flow import ShapeEntry

MAX_DEPTH = 4

MAX_KEYS = 40

MAX_SAMPLE = 40

MAX_ENTRIES = 300


_PLAIN_KEY = re.compile(r"^[A-Za-z_][A-Za-z0-9_\-]*$")


def _join(parent: str, key: str) -> str:
    return f"{parent}.{key}" if _PLAIN_KEY.match(key) else f"{parent}['{key}']"


ShapeKind = Literal["object", "array", "string", "number", "boolean", "null"]


def _kind(value: Any) -> ShapeKind:
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "boolean"
    if isinstance(value, dict):
        return "object"
    if isinstance(value, list):
        return "array"
    if isinstance(value, (int, float)):
        return "number"
    return "string"


def _sample(value: Any, kind: ShapeKind) -> str:
    if kind == "object":
        keys = list(value)[:3]
        more = "…" if len(value) > 3 else ""
        return "{" + "、".join(str(k) for k in keys) + more + "}" if keys else "{}"
    if kind == "array":
        return f"{len(value)} 条"
    if kind == "null":
        return "null"
    text = str(value)
    return text[:MAX_SAMPLE] + "…" if len(text) > MAX_SAMPLE else text


def describe(payload: Any) -> list[ShapeEntry]:

    out: list[ShapeEntry] = []

    def walk(value: Any, path: str, name: str, depth: int) -> None:
        if len(out) >= MAX_ENTRIES:
            return
        kind = _kind(value)
        entry = ShapeEntry(
            path=path,
            name=name,
            depth=depth,
            kind=kind,
            count=len(value) if kind == "array" else None,
            sample=_sample(value, kind),
        )
        out.append(entry)

        if depth >= MAX_DEPTH:
            entry.truncated = kind in ("object", "array") and bool(value)
            return

        if kind == "object":
            keys = list(value)
            entry.truncated = len(keys) > MAX_KEYS
            for key in keys[:MAX_KEYS]:
                walk(value[key], _join(path, str(key)), str(key), depth + 1)
        elif kind == "array" and value:
            walk(value[0], f"{path}[0]", "[0]", depth + 1)

    walk(payload, "$", "$", 0)
    return out


__all__ = ["describe"]
