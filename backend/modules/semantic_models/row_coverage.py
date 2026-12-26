from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Literal

from contracts.errors import InvalidQueryError
from contracts.row_policy import NO_ACCESS
from modules.cube_gateway import overlay
from modules.cube_gateway.client import CubeTransportError

_SNAPSHOT = "__shuzi_snapshot_id"

Outcome = Literal["ok", "unreachable", "error"]


@dataclass(frozen=True)
class GroupCoverage:
    join_path: str
    table: str
    outcome: Outcome
    message: str = ""


@dataclass(frozen=True)
class ViewCoverage:
    view: str
    groups: tuple[GroupCoverage, ...]

    @property
    def unreachable(self) -> bool:
        return any(g.outcome == "unreachable" for g in self.groups)

    @property
    def unreachable_tables(self) -> list[str]:
        tables: list[str] = []
        for g in self.groups:
            if g.outcome == "unreachable" and g.table and g.table not in tables:
                tables.append(g.table)
        return tables

    @property
    def error(self) -> str | None:

        return next((g.message for g in self.groups if g.outcome == "error"), None)

    @property
    def first_unreachable_message(self) -> str:
        return next((g.message for g in self.groups if g.outcome == "unreachable"), "")


def _public_name(view: str, full: str) -> str:
    prefix = f"{view}."
    return full[len(prefix) :] if full.startswith(prefix) else full


def _members_by_group(
    model: dict[str, Any], view: str, entry: dict[str, Any]
) -> dict[str, tuple[list[str], list[str]]]:

    try:
        exposed = overlay.exposed_members(model, view)
    except InvalidQueryError:
        exposed = {}
    definition: dict[str, Any] = next(
        (v for v in model.get("views", []) if v.get("name") == view), {}
    )
    groups: dict[str, tuple[list[str], list[str]]] = {
        str(item.get("join_path")): ([], [])
        for item in definition.get("cubes", [])
        if isinstance(item, dict) and isinstance(item.get("join_path"), str)
    }
    unmapped: tuple[list[str], list[str]] = ([], [])
    for slot, kind in ((0, "measures"), (1, "dimensions")):
        for item in entry.get(kind, []):
            full = str(item.get("name", ""))
            if kind == "dimensions" and full.endswith(_SNAPSHOT):
                continue
            found = exposed.get(_public_name(view, full))
            target = groups[found[0]] if found and found[0] in groups else unmapped
            target[slot].append(full)
    populated = {path: lists for path, lists in groups.items() if lists[0] or lists[1]}
    if unmapped[0] or unmapped[1]:
        populated[""] = unmapped
    return populated


def probe_views(
    client: Any,
    context: dict[str, Any],
    member: str,
    metadata: dict[str, Any],
    model: dict[str, Any],
    views: list[str],
    *,
    public: frozenset[str] = frozenset(),
) -> list[ViewCoverage]:

    entries = {item.get("name"): item for item in metadata.get("cubes", [])}
    out: list[ViewCoverage] = []
    for view in views:
        entry = entries.get(view) or {}
        results: list[GroupCoverage] = []
        for join_path, (measures, dimensions) in _members_by_group(model, view, entry).items():
            if join_path and set(join_path.split(".")) <= public:
                continue

            query = {
                "measures" if measures else "dimensions": measures or dimensions[:1],
                "filters": [{"member": member, "operator": "equals", "values": [NO_ACCESS]}],
                "limit": 1,
            }
            table = join_path.split(".")[-1]
            try:
                client.compile_sql(query, context, detail=True)
            except CubeTransportError as exc:
                outcome: Outcome = "unreachable" if "join path" in str(exc) else "error"
                results.append(GroupCoverage(join_path, table, outcome, str(exc)))
            else:
                results.append(GroupCoverage(join_path, table, "ok"))
        out.append(ViewCoverage(view, tuple(results)))
    return out


def ambiguous_paths(
    model: dict[str, Any], view: str, member: str, *, depth: int = 6
) -> dict[str, list[list[str]]]:

    target = member.split(".", 1)[0]
    joins = {
        str(cube.get("name")): [str(j.get("name")) for j in cube.get("joins") or []]
        for cube in model.get("cubes") or []
    }
    definition: dict[str, Any] = next(
        (v for v in model.get("views") or [] if v.get("name") == view), {}
    )
    tables = {
        str(item.get("join_path")).split(".")[-1]
        for item in definition.get("cubes") or []
        if isinstance(item, dict) and isinstance(item.get("join_path"), str)
    }

    def walk(node: str, path: list[str], paths: list[list[str]]) -> None:
        if len(paths) > 10:
            return
        if node == target:
            paths.append(path)
            return
        if len(path) > depth:
            return
        for nxt in joins.get(node, []):
            if nxt not in path:
                walk(nxt, [*path, nxt], paths)

    out: dict[str, list[list[str]]] = {}
    for start in sorted(tables - {target}):
        found: list[list[str]] = []
        walk(start, [start], found)
        if len(found) > 1:
            out[start] = sorted(found, key=len)
    return out
