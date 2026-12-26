from __future__ import annotations

import json
import re
from collections.abc import Iterable

MAX_LISTED = 5
MIN_SIGNIFICANT = 4
MIN_PREFIX_DIGITS = 6
YEARS = range(1900, 2101)


_NUMBER = re.compile(r"(?<![\w.#])(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?")
_CELL = re.compile(r"-?\d+(?:\.\d+)?")


def _normalize(token: str) -> str:

    text = token.replace(",", "").lstrip("-")
    if "." in text:
        text = text.rstrip("0").rstrip(".")
    return text


def _digits(normalized: str) -> str:
    return normalized.replace(".", "")


def _significant(normalized: str) -> int:
    return len(_digits(normalized).lstrip("0"))


def hardcoded_numbers(
    html: str, cells: Iterable[str], *, limit: int | None = MAX_LISTED
) -> list[str]:

    numbers: dict[str, str] = {}
    for cell in cells:
        text = str(cell).replace(",", "").strip()
        if _CELL.fullmatch(text) and _significant(_normalize(text)) >= MIN_SIGNIFICANT:
            numbers.setdefault(_normalize(text), text)
    if not numbers:
        return []
    found: list[str] = []
    for match in _NUMBER.finditer(html):
        token = match.group()
        normalized = _normalize(token)
        if token in found:
            continue
        if "." not in normalized and int(normalized) in YEARS:
            continue
        digits = _digits(normalized)
        copied = normalized in numbers or (
            len(digits) >= MIN_PREFIX_DIGITS
            and any(
                len(other) > len(digits) and other.startswith(digits)
                for other in (_digits(n) for n in numbers)
            )
        )
        if copied:
            found.append(token)
            if len(found) == limit:
                break
    return found


def new_hardcoded_numbers(html: str, baseline: str, cells: Iterable[str]) -> list[str]:

    cells = list(cells)
    already = set(hardcoded_numbers(baseline, cells, limit=None))
    fresh = [n for n in hardcoded_numbers(html, cells, limit=None) if n not in already]
    return fresh[:MAX_LISTED]


def cells_from_llm_text(text: str) -> set[str]:

    try:
        body = json.loads(text)
    except ValueError:
        return set()
    if not isinstance(body, dict):
        return set()

    rows = body.get("rows") if isinstance(body.get("rows"), list) else body.get("data")
    if not isinstance(rows, list):
        return set()
    cells: set[str] = set()
    for row in rows:
        if not isinstance(row, dict | list):
            continue
        for value in row.values() if isinstance(row, dict) else row:
            if isinstance(value, bool):
                continue
            if isinstance(value, int | float):
                cells.add(str(value))
            elif isinstance(value, str) and _CELL.fullmatch(value.strip()):
                cells.add(value.strip())
    return cells
