from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any, Literal

Choice = Literal["mine", "latest"]


IDENTITY_KEYS = ("uuid", "id")

_DISPLAY_PATHS = (
    ("properties", "chart"),
    ("properties", "title"),
    ("name",),
    ("label",),
    ("title",),
)


class _Missing:
    def __repr__(self) -> str:
        return "MISSING"


MISSING: Any = _Missing()


@dataclass
class Conflict:
    key: str
    label: str
    mine: Any
    latest: Any
    mine_missing: bool
    latest_missing: bool


def _escape(segment: str) -> str:
    return segment.replace("%", "%25").replace("/", "%2F").replace("[", "%5B")


def _display(item: dict[str, Any], identity: str) -> str:
    for path in _DISPLAY_PATHS:
        node: Any = item
        for part in path:
            node = node.get(part) if isinstance(node, dict) else None
        if isinstance(node, str) and node:
            return node
    return str(item[identity])


def _identity_key(*lists: Any) -> str | None:

    for key in IDENTITY_KEYS:
        ok = True
        for items in lists:
            if items is MISSING:
                continue
            if not isinstance(items, list) or not items:
                ok = ok and isinstance(items, list)
                continue
            if not all(isinstance(i, dict) and isinstance(i.get(key), (str, int)) for i in items):
                ok = False
                break
            values = [i[key] for i in items]
            if len(set(values)) != len(values):
                ok = False
                break
        if ok and any(isinstance(items, list) and items for items in lists):
            return key
    return None


class _Merger:
    def __init__(self, choices: Mapping[str, Choice]) -> None:
        self.choices = choices
        self.conflicts: list[Conflict] = []

    def merge(self, base: Any, mine: Any, latest: Any, key: list[str], label: list[str]) -> Any:
        if mine == latest:
            return mine
        if mine == base:
            return latest
        if latest == base:
            return mine
        if isinstance(mine, dict) and isinstance(latest, dict):
            return self._dicts(base if isinstance(base, dict) else {}, mine, latest, key, label)
        if isinstance(mine, list) and isinstance(latest, list):
            merged = self._lists(base, mine, latest, key, label)
            if merged is not MISSING:
                return merged
        return self._conflict(mine, latest, key, label)

    def _conflict(self, mine: Any, latest: Any, key: list[str], label: list[str]) -> Any:
        joined = "/".join(key)
        choice = self.choices.get(joined)
        if choice == "latest":
            return latest
        if choice == "mine":
            return mine
        self.conflicts.append(
            Conflict(
                key=joined,
                label=" › ".join(label),
                mine=None if mine is MISSING else mine,
                latest=None if latest is MISSING else latest,
                mine_missing=mine is MISSING,
                latest_missing=latest is MISSING,
            )
        )
        return mine

    def _dicts(
        self,
        base: dict[str, Any],
        mine: dict[str, Any],
        latest: dict[str, Any],
        key: list[str],
        label: list[str],
    ) -> dict[str, Any]:
        out: dict[str, Any] = {}
        names = [
            *mine,
            *(k for k in latest if k not in mine),
            *(k for k in base if k not in mine and k not in latest),
        ]
        for name in names:
            merged = self.merge(
                base.get(name, MISSING),
                mine.get(name, MISSING),
                latest.get(name, MISSING),
                [*key, _escape(str(name))],
                [*label, str(name)],
            )
            if merged is not MISSING:
                out[name] = merged
        return out

    def _lists(
        self, base: Any, mine: list[Any], latest: list[Any], key: list[str], label: list[str]
    ) -> Any:
        base_list = base if isinstance(base, list) else None
        identity = _identity_key(mine, latest, *([] if base_list is None else [base_list]))
        if identity is not None and base_list is not None:
            return self._by_identity(identity, base_list, mine, latest, key, label)
        if base_list is not None and all(
            not isinstance(i, (dict, list)) for i in (*base_list, *mine, *latest)
        ):
            return self._scalars(base_list, mine, latest)
        return MISSING

    def _by_identity(
        self,
        identity: str,
        base: list[dict[str, Any]],
        mine: list[dict[str, Any]],
        latest: list[dict[str, Any]],
        key: list[str],
        label: list[str],
    ) -> list[dict[str, Any]]:
        by_base = {i[identity]: i for i in base}
        by_mine = {i[identity]: i for i in mine}
        by_latest = {i[identity]: i for i in latest}
        out: list[dict[str, Any]] = []
        ids = [*by_mine, *(i for i in by_latest if i not in by_mine)]
        ids += [i for i in by_base if i not in by_mine and i not in by_latest]
        for ident in ids:
            item = next(
                i for i in (by_mine.get(ident), by_latest.get(ident), by_base.get(ident)) if i
            )
            merged = self.merge(
                by_base.get(ident, MISSING),
                by_mine.get(ident, MISSING),
                by_latest.get(ident, MISSING),
                [*key, f"[{identity}={_escape(str(ident))}]"],
                [*label, _display(item, identity)],
            )
            if merged is not MISSING:
                out.append(merged)
        return out

    @staticmethod
    def _scalars(base: list[Any], mine: list[Any], latest: list[Any]) -> Any:

        for items in (base, mine, latest):
            if len(set(map(repr, items))) != len(items):
                return MISSING

        def keeps_order(side: list[Any]) -> bool:
            return [x for x in side if x in base] == [x for x in base if x in side]

        if not (keeps_order(mine) and keeps_order(latest)):
            return MISSING

        if all(
            any(x not in base for x in side) and any(x not in side for x in base)
            for side in (mine, latest)
        ):
            return MISSING
        removed_by_latest = [x for x in base if x not in latest]
        out = [x for x in mine if x not in removed_by_latest]
        out += [x for x in latest if x not in base and x not in out]
        return out


def merge(
    base: Any, mine: Any, latest: Any, choices: Mapping[str, Choice] | None = None
) -> tuple[Any, list[Conflict]]:

    merger = _Merger(choices or {})
    value = merger.merge(base, mine, latest, [], [])
    return value, merger.conflicts
