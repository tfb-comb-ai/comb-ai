from __future__ import annotations

from collections.abc import Iterable, Mapping
from decimal import Decimal
from typing import Any

_MILLION = Decimal(1_000_000)
_QUANTUM = Decimal("0.000001")


Row = tuple[Any, Any, str, Mapping[str, Any] | None]


def cost_of(
    input_tokens: int, output_tokens: int, price: Mapping[str, Any] | None
) -> tuple[str, str] | None:

    if not price:
        return None
    amount = (
        Decimal(input_tokens) * Decimal(str(price["input"]))
        + Decimal(output_tokens) * Decimal(str(price["output"]))
    ) / _MILLION
    return str(amount.quantize(_QUANTUM)), str(price.get("currency") or "")


def total(rows: Iterable[Row]) -> dict[str, Any]:

    rows = list(rows)
    roles = {row_id: role for row_id, _, role, _ in rows}
    turns = [
        usage
        for _, parent, role, usage in rows
        if role == "assistant" and usage and roles.get(parent) != "assistant"
    ]
    currencies = {u.get("currency") for u in turns}
    priced = bool(turns) and all(u.get("cost") is not None for u in turns) and len(currencies) == 1
    return {
        "input_tokens": sum(int(u.get("input_tokens") or 0) for u in turns),
        "output_tokens": sum(int(u.get("output_tokens") or 0) for u in turns),
        "cost": str(sum((Decimal(u["cost"]) for u in turns), Decimal(0))) if priced else None,
        "currency": currencies.pop() if priced else None,
    }
