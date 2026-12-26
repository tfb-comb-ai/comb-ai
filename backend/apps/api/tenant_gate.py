from __future__ import annotations

from collections.abc import Callable, Iterable
from dataclasses import dataclass


@dataclass(frozen=True)
class Family:
    name: str

    match: Callable[[list[str], str], bool]
    attacks: tuple[str, ...]


_families: tuple[Family, ...] = ()


def register(families: Iterable[Family]) -> None:

    global _families
    _families = tuple(families)


def families() -> tuple[Family, ...]:
    return _families


def family(path: str, method: str) -> Family | None:

    parts = path.removeprefix("/api/v1").strip("/").split("/")
    return next((f for f in _families if f.match(parts, method.upper())), None)
