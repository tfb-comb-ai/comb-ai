from __future__ import annotations

import hashlib
import json
import re
from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Any

from modules.codebase import impact, lineage

_REF = re.compile(r"\{([A-Za-z_][A-Za-z0-9_]*)(?:\.([A-Za-z_][A-Za-z0-9_]*))?\}")

_COLUMN = re.compile(r'\{([A-Za-z_][A-Za-z0-9_]*)\}\."?([A-Za-z_][A-Za-z0-9_]*)"?')
AGGREGATES = frozenset(
    {"sum", "count", "count_distinct", "count_distinct_approx"}
    | {"avg", "min", "max", "running_total"}
)


MEMBER_KEYS = (
    "type",
    "sql",
    "filters",
    "rolling_window",
    "time_shift",
    "multi_stage",
    "group_by",
    "reduce_by",
    "add_group_by",
    "order_by",
    "case",
    "sub_query",
    "propagate_filters_to_sub_query",
    "primary_key",
)
QUALIFIER_KEYS = {
    "rolling_window": "滚动窗口",
    "time_shift": "时间偏移",
    "group_by": "固定分组",
    "reduce_by": "固定分组",
    "add_group_by": "固定分组",
}
CUBE_KEYS = ("sql_table", "sql")
BINDING_KEYS = (
    "dataset_id",
    "collection_id",
    "table_id",
    "registration_id",
    "schema_name",
    "table",
    "sql",
)


@dataclass
class Measure:
    path: str
    lineage: str
    cube: str
    name: str
    title: str
    description: str
    unit: str
    format: str | None
    type: str
    sql: str
    kind: str
    filters: list[str] = field(default_factory=list)
    qualifiers: list[str] = field(default_factory=list)
    refs: list[str] = field(default_factory=list)
    parents: list[str] = field(default_factory=list)
    additivity: str | None = None


@dataclass
class Model:
    native: dict[str, Any]
    ids: dict[str, str]
    measures: dict[str, Measure]
    members: dict[str, dict[str, Any]]
    cubes: dict[str, dict[str, Any]]
    exposed: dict[str, list[tuple[str, str]]]
    bindings: dict[str, Any]

    def by_lineage(self, member_lineage: str) -> Measure | None:
        for measure in self.measures.values():
            if measure.lineage == member_lineage:
                return measure
        return None

    def children(self, path: str) -> list[Measure]:
        return [m for m in self.measures.values() if path in m.parents]


def _objects(value: Any) -> list[dict[str, Any]]:
    if not isinstance(value, list):
        return []
    return [v for v in value if isinstance(v, dict) and isinstance(v.get("name"), str)]


def _texts(value: Any) -> list[str]:

    if isinstance(value, str):
        return [value]
    if isinstance(value, list):
        return [t for item in value for t in _texts(item)]
    if isinstance(value, dict):
        return [t for item in value.values() for t in _texts(item)]
    return []


def _refs(
    text: str, cube: str, cubes: Mapping[str, dict[str, Any]], members: set[str]
) -> list[str]:

    out: list[str] = []
    for owner, member in _REF.findall(text):
        if member:
            path = f"{cube if owner == 'CUBE' else owner}.{member}"
        elif owner not in cubes and owner != "CUBE":
            path = f"{cube}.{owner}"
        else:
            continue
        if path in members and path not in out:
            out.append(path)
    return out


def _norm(text: str) -> str:
    return " ".join(text.split())


def analyze(
    native: Mapping[str, Any] | None,
    recorded: Mapping[str, str] | None = None,
    bindings: Mapping[str, Any] | None = None,
) -> Model:
    native = dict(native or {})
    ids = lineage.model_ids(native, recorded or {})
    cubes = {c["name"]: c for c in _objects(native.get("cubes"))}
    members: dict[str, dict[str, Any]] = {}
    for cube in cubes.values():
        for kind in ("dimensions", "measures"):
            for member in _objects(cube.get(kind)):
                members[f"{cube['name']}.{member['name']}"] = {"_kind": kind, **member}
    exposed: dict[str, list[tuple[str, str]]] = {}
    for view, fields in impact.exposed(native).items():
        for public, (_kind, _type, source) in fields.items():
            exposed.setdefault(source, []).append((view, public))
    names = set(members)
    measures: dict[str, Measure] = {}
    for path, member in members.items():
        if member["_kind"] != "measures":
            continue
        owner = path.split(".", 1)[0]
        type_ = str(member.get("type") or "")
        texts = _texts(member.get("sql")) + _texts(member.get("filters"))
        refs = []
        for text in texts:
            refs += [r for r in _refs(text, owner, cubes, names) if r not in refs and r != path]
        measure_refs = [r for r in refs if members[r]["_kind"] == "measures"]
        filters = [_norm(t) for t in _texts(member.get("filters"))]
        qualifiers = ["固定筛选"] if filters else []
        for key, label in QUALIFIER_KEYS.items():
            if member.get(key) not in (None, [], {}, "") and label not in qualifiers:
                qualifiers.append(label)
        raw_meta = member.get("meta")
        meta: dict[str, Any] = raw_meta if isinstance(raw_meta, dict) else {}
        measures[path] = Measure(
            path=path,
            lineage=ids.get(path, path),
            cube=owner,
            name=str(member["name"]),
            title=str(member.get("title") or member["name"]),
            description=str(member.get("description") or ""),
            unit=str(meta.get("unit") or ""),
            format=member.get("format") if isinstance(member.get("format"), str) else None,
            type=type_,
            sql=_norm(str(member.get("sql") or "")),
            kind="custom",
            filters=filters,
            qualifiers=qualifiers,
            refs=refs,
            parents=measure_refs,
        )
    for measure in measures.values():
        if measure.type in AGGREGATES:
            if measure.qualifiers:
                measure.kind = "derived"
                if not measure.parents:
                    measure.parents = [
                        other.path
                        for other in measures.values()
                        if other.cube == measure.cube
                        and other.path != measure.path
                        and other.type == measure.type
                        and other.sql == measure.sql
                        and not other.qualifiers
                    ][:1]
            else:
                measure.kind = "atomic"
                measure.parents = []
            measure.additivity = (
                "additive"
                if measure.type in {"sum", "count"} and "滚动窗口" not in measure.qualifiers
                else "semi"
                if measure.type in {"sum", "count", "running_total"}
                else "non"
            )
        else:
            measure.kind = "composite" if measure.parents else "custom"
            measure.additivity = "non"
    return Model(
        native=native,
        ids=ids,
        measures=measures,
        members=members,
        cubes=cubes,
        exposed=exposed,
        bindings=dict(bindings or {}),
    )


def _stable(model: Model, value: Any, cube: str) -> Any:

    if isinstance(value, str):

        def swap(match: re.Match[str]) -> str:
            owner, member = match.groups()
            if member:
                path = f"{cube if owner == 'CUBE' else owner}.{member}"
                return "{" + model.ids.get(path, path) + "}"
            if owner == "CUBE":
                return "{CUBE}"
            if owner in model.cubes:
                return "{" + model.ids.get(owner, owner) + "}"
            path = f"{cube}.{owner}"
            return "{" + model.ids.get(path, path) + "}"

        return _norm(_REF.sub(swap, value))
    if isinstance(value, list):
        return [_stable(model, v, cube) for v in value]
    if isinstance(value, dict):
        return {k: _stable(model, v, cube) for k, v in sorted(value.items())}
    return value


def definition(model: Model, path: str) -> dict[str, Any] | None:

    if path not in model.measures:
        return None
    members: dict[str, Any] = {}
    cubes: dict[str, Any] = {}
    todo = [path]
    while todo:
        current = todo.pop()
        member = model.members.get(current)
        if member is None:
            continue
        key = model.ids.get(current, current)
        if key in members:
            continue
        cube = current.split(".", 1)[0]
        members[key] = {
            k: _stable(model, member[k], cube) for k in MEMBER_KEYS if member.get(k) is not None
        }
        names = set(model.members)
        for text in _texts(member.get("sql")) + _texts(member.get("filters")):
            todo += [r for r in _refs(text, cube, model.cubes, names) if r != current]
        cube_key = model.ids.get(cube, cube)
        if cube_key not in cubes:
            source = model.cubes.get(cube, {})
            binding = model.bindings.get(cube) or {}
            cubes[cube_key] = {
                **{k: _stable(model, source[k], cube) for k in CUBE_KEYS if source.get(k)},
                "binding": {
                    k: binding[k]
                    for k in BINDING_KEYS
                    if isinstance(binding, dict) and binding.get(k) not in (None, "")
                },
            }
    return {"measure": model.ids.get(path, path), "members": members, "cubes": cubes}


def fingerprint(model: Model, path: str | None) -> str | None:

    found = definition(model, path) if path else None
    if found is None:
        return None
    text = json.dumps(found, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(text.encode()).hexdigest()


def formula(model: Model, measure: Measure, names: Mapping[str, str]) -> str:

    def label(path: str) -> str:
        found = model.measures.get(path)
        member = model.members.get(path, {})
        lineage_id = found.lineage if found else model.ids.get(path, path)
        return names.get(lineage_id) or str(member.get("title") or path.split(".", 1)[1])

    def column(match: re.Match[str]) -> str:
        owner, name = match.groups()
        return name if owner == "CUBE" or owner in model.cubes else match.group(0)

    def swap(match: re.Match[str]) -> str:
        owner, member = match.groups()
        if member:
            path = f"{measure.cube if owner == 'CUBE' else owner}.{member}"
        else:
            path = f"{measure.cube}.{owner}"
        return f"[{label(path)}]" if path in model.members else match.group(0)

    def readable(text: str) -> str:
        return _REF.sub(swap, _COLUMN.sub(column, text))

    body = readable(measure.sql)
    if measure.type in AGGREGATES:
        body = f"{measure.type}({body or '*'})"
    if measure.filters:
        where = " 且 ".join(readable(f) for f in measure.filters)
        body += f"，筛选：{where}"
    return body


TO_ONE = frozenset({"many_to_one", "belongs_to", "one_to_one", "has_one"})
TO_ONE_REVERSED = frozenset({"one_to_many", "has_many", "one_to_one", "has_one"})


@dataclass
class Dimension:
    field: str
    title: str
    group: str
    available: bool


def _to_one(model: Model, cube: str) -> set[str]:

    edges: dict[str, set[str]] = {}
    for name, source in model.cubes.items():
        for join in _objects(source.get("joins")):
            relation = str(join.get("relationship") or "")
            if relation in TO_ONE:
                edges.setdefault(name, set()).add(join["name"])
            if relation in TO_ONE_REVERSED:
                edges.setdefault(join["name"], set()).add(name)
    seen, todo = {cube}, [cube]
    while todo:
        for nxt in edges.get(todo.pop(), ()):
            if nxt not in seen:
                seen.add(nxt)
                todo.append(nxt)
    return seen


def dimensions(model: Model, path: str) -> list[Dimension]:

    measure = model.measures.get(path)
    views = model.exposed.get(path)
    if measure is None or not views:
        return []
    seen, todo = {path}, [path]
    while todo:
        found = model.measures.get(todo.pop())
        for parent in found.parents if found else []:
            if parent not in seen:
                seen.add(parent)
                todo.append(parent)
    bases = {model.measures[p].cube for p in seen if p in model.measures}
    reach = set.intersection(*(_to_one(model, c) for c in bases))
    out: list[Dimension] = []
    for public, (kind, _type, source) in impact.exposed(model.native)[views[0][0]].items():
        if kind != "dimensions":
            continue
        cube, name = source.split(".", 1)
        member = model.members.get(source, {})
        out.append(
            Dimension(
                field=public,
                title=str(member.get("title") or name),
                group=str(model.cubes.get(cube, {}).get("title") or cube),
                available=cube in reach,
            )
        )
    return out
