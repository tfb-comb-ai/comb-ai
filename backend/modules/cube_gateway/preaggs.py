from __future__ import annotations

import hashlib
import re
from typing import Any

from modules.cube_gateway import registry
from modules.cube_gateway.cubestore import StoreTable

_HEX64 = re.compile(r"^[a-f0-9]{64}$")
_VERSIONS = r"_(?P<content>[a-z0-9]+)_(?P<structure>[a-z0-9]+)_(?P<built>[a-z0-9]+)$"
_PLATFORM = "__shuzi"


def store_schema(tenant: str, artifact: registry.Artifact) -> str:

    tenant_key = hashlib.sha256(tenant.encode()).hexdigest()[:16]
    base = artifact.definition.get("base_model")
    key = base if isinstance(base, str) and _HEX64.match(base) else artifact.compilation_key
    orchestrator = f"shuzi_{tenant_key}_{key}"
    return "p_" + hashlib.sha256(orchestrator.encode()).hexdigest()[:32]


def table_base(cube: str, name: str) -> str:

    text = f"{cube}_{name}".replace("-", "_")
    text = re.sub(r"([A-Z]+)([A-Z][a-z])", r"\1_\2", text)
    text = re.sub(r"([a-z\d])([A-Z])", r"\1_\2", text)
    return text.lower()


def _views_of(model: dict[str, Any], visible: set[str]) -> dict[str, list[str]]:

    out: dict[str, list[str]] = {}
    for view in model.get("views", []):
        if view.get("name") not in visible:
            continue
        for item in view.get("cubes", []):
            path = item.get("join_path")
            if isinstance(path, str) and path:
                cube = path.split(".")[-1]
                if view["name"] not in out.setdefault(cube, []):
                    out[cube].append(view["name"])
    return out


def declared(model: dict[str, Any]) -> list[tuple[str, dict[str, Any]]]:
    return [
        (cube["name"], rollup)
        for cube in model.get("cubes", [])
        for rollup in cube.get("pre_aggregations", []) or []
        if isinstance(rollup, dict) and isinstance(rollup.get("name"), str)
    ]


def _status(base: str, found: list[StoreTable]) -> dict[str, Any]:
    pattern = re.compile(rf"^{re.escape(base)}(?P<part>\d{{4,10}})?{_VERSIONS}")
    hits = [(m, t) for t in found if (m := pattern.match(t.name))]
    if not hits:
        return {"status": "not_built", "last_built_at": None, "partitions": 0, "rows": None}
    latest = max(hits, key=lambda h: h[1].created_at or "")
    structure = latest[0]["structure"]
    newest: dict[str, StoreTable] = {}
    for match, table in hits:
        if match["structure"] != structure:
            continue
        part = match["part"] or ""
        if part not in newest or (table.created_at or "") > (newest[part].created_at or ""):
            newest[part] = table
    tables = list(newest.values())
    rows = [t.rows for t in tables]
    ready = all(t.ready and t.has_data for t in tables)
    return {
        "status": "built" if ready else "building",
        "last_built_at": latest[1].created_at,
        "partitions": len(tables),
        "rows": None if any(r is None for r in rows) else sum(r for r in rows if r is not None),
        "build_range_end": max((t.build_range_end or "" for t in tables), default="") or None,
    }


DISABLED_HINT = (
    "预聚合目前在平台上停用，定义保留但不生效，所有查询直接读源表。查询慢不是因为预聚合没建好。"
)


def describe(
    model_id: str,
    artifact: registry.Artifact,
    visible_views: list[str],
    *,
    reveal: bool,
) -> dict[str, Any]:

    rollups = declared(artifact.model)
    views = _views_of(artifact.model, set(visible_views))
    shown: list[tuple[str, str, dict[str, Any]]] = []
    hidden = 0
    for cube, rollup in rollups:
        used_by = views.get(cube, [])
        if reveal:
            shown.append((f"{cube}.{rollup['name']}", cube, rollup))
        elif used_by:
            shown.append((f"{used_by[0]}.{rollup['name']}", cube, rollup))
        else:
            hidden += 1
    out: dict[str, Any] = {"model_id": model_id, "pre_aggregations": [], "hidden": hidden}
    if not shown:
        out["notes"] = ["这个模型没有你能看到的预聚合"] if hidden else ["这个模型没有定义预聚合"]
        return out
    for name, cube, rollup in shown:
        item: dict[str, Any] = {
            "name": name,
            "type": rollup.get("type", "rollup"),
            "granularity": rollup.get("granularity"),
            "partition_granularity": rollup.get("partition_granularity"),
            "refresh_every": (rollup.get("refresh_key") or {}).get("every"),
            "views": views.get(cube, []),
            "status": "disabled",
        }
        if reveal:
            item["cube"] = cube
            item["measures"] = list(rollup.get("measures") or [])
            item["dimensions"] = [
                d for d in rollup.get("dimensions") or [] if not str(d).startswith(_PLATFORM)
            ]
            item["time_dimension"] = rollup.get("time_dimension")
        out["pre_aggregations"].append({k: v for k, v in item.items() if v is not None})
    out["notes"] = [DISABLED_HINT]
    return out
