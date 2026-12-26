from __future__ import annotations

from collections.abc import Callable, Iterable, Mapping, Sequence
from typing import Any

MEMBER_KINDS = ("dimensions", "measures", "segments")


def _free(wanted: str, claimed: set[str]) -> str:

    if wanted not in claimed:
        return wanted
    n = 2
    while f"{wanted}~{n}" in claimed:
        n += 1
    return f"{wanted}~{n}"


def _objects(value: Any) -> list[dict[str, Any]]:
    if not isinstance(value, list):
        return []
    return [item for item in value if isinstance(item, dict) and isinstance(item.get("name"), str)]


def _model_shape(native: Mapping[str, Any]) -> tuple[list[str], list[tuple[str, str, str]]]:

    tops: list[str] = []
    members: list[tuple[str, str, str]] = []
    for cube in _objects(native.get("cubes")):
        tops.append(cube["name"])
        for kind in MEMBER_KINDS:
            for member in _objects(cube.get(kind)):
                members.append((f"{cube['name']}.{member['name']}", cube["name"], member["name"]))
    for view in _objects(native.get("views")):
        tops.append(view["name"])
    return tops, members


def model_ids(native: Mapping[str, Any], lineage: Mapping[str, str]) -> dict[str, str]:

    tops, members = _model_shape(native)
    ids = {name: lineage.get(name) or name for name in tops}
    for path, cube, member in members:
        ids[path] = lineage.get(path) or f"{ids[cube]}.{member}"
    return ids


def normalize_model(native: Mapping[str, Any], lineage: Mapping[str, str]) -> dict[str, str]:

    tops, members = _model_shape(native)
    claimed: set[str] = set()
    final: dict[str, str] = {}

    def settle(paths: Iterable[str], default: Callable[[str], str]) -> None:
        paths = list(paths)

        for path in paths:
            if path in lineage:
                wanted = lineage[path]
                final[path] = _free(wanted, claimed)
                claimed.add(final[path])
        for path in paths:
            if path not in lineage:
                wanted = default(path)
                final[path] = _free(wanted, claimed)
                claimed.add(final[path])

    settle(tops, lambda name: name)
    owner = {path: (cube, member) for path, cube, member in members}
    settle(owner, lambda path: f"{final[owner[path][0]]}.{owner[path][1]}")

    out: dict[str, str] = {}
    for name in tops:
        if final[name] != name:
            out[name] = final[name]
    for path, (cube, member) in owner.items():
        if final[path] != f"{final[cube]}.{member}":
            out[path] = final[path]
    return out


def _table_columns(table: Mapping[str, Any], output_columns: Mapping[str, list[str]]) -> list[str]:

    names = [
        str(c.get("column"))
        for c in table.get("columns") or []
        if isinstance(c, dict) and c.get("column")
    ]
    for name in output_columns.get(str(table.get("id")), []):
        if name not in names:
            names.append(name)
    return names


def _recorded_columns(table: Mapping[str, Any]) -> dict[str, str]:
    raw = table.get("lineage") or {}
    return {str(k): str(v) for k, v in (raw.get("columns") or {}).items() if v}


def dataset_ids(
    tables: Sequence[Mapping[str, Any]], output_columns: Mapping[str, list[str]] | None = None
) -> dict[str, str]:

    outputs = output_columns or {}
    ids: dict[str, str] = {}
    for table in tables:
        code = str(table["id"])
        recorded = _recorded_columns(table)
        for column in _table_columns(table, outputs):
            ids[f"{code}.{column}"] = recorded.get(column) or f"{code}.{column}"
    return ids


def normalize_dataset(
    tables: Sequence[Mapping[str, Any]],
    output_columns: Mapping[str, list[str]] | None = None,
) -> dict[str, dict[str, Any] | None]:

    outputs = output_columns or {}
    claimed: set[str] = set()
    out: dict[str, dict[str, Any] | None] = {}
    for table in tables:
        code = str(table["id"])
        known = _table_columns(table, outputs)
        recorded = _recorded_columns(table)
        kept = {c: v for c, v in recorded.items() if not known or c in known}
        order = [c for c in known if c in kept] + [c for c in kept if c not in known]
        final: dict[str, str] = {}
        for column in order:
            final[column] = _free(kept[column], claimed)
            claimed.add(final[column])
        for column in known:
            if column not in final:
                final[column] = _free(f"{code}.{column}", claimed)
                claimed.add(final[column])
        explicit = {c: v for c, v in final.items() if v != f"{code}.{c}"}
        out[code] = {"columns": explicit} if explicit else None
    return out
