from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from sqlalchemy import Select, literal, literal_column, select, union
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.orm import Session
from sqlalchemy.types import String

from contracts.semantic_model import (
    PublishedSemanticMember,
    PublishedSemanticModel,
    PublishedSemanticView,
)
from db.report_models import LibraryEntry
from db.space_models import Space
from db.tenancy import every_environment

OWN_MODEL = "(workspace_file.document -> 'binding' -> 'model' ->> 'id')"
EMBEDDED_MODELS = (
    "jsonb_path_query_array(workspace_file.document, '$.config.charts.*.binding.model.id')"
)


@dataclass(frozen=True)
class UsedChart:
    key: str | None
    model_id: str
    document: dict[str, Any]


@dataclass(frozen=True)
class ReportUse:
    id: str
    space_id: str
    environment_id: str | None
    kind: str
    name: str
    charts: list[UsedChart] = field(default_factory=list)


def using_query(tenant_id: str, ids: list[str]) -> Select[tuple[LibraryEntry]]:

    own = literal_column(OWN_MODEL, String)
    embedded = literal_column(EMBEDDED_MODELS, JSONB)

    alive = LibraryEntry.deleted_at.is_(None)
    charts = select(LibraryEntry.id).where(alive, own.in_(ids))
    dashboards = select(LibraryEntry.id).where(
        alive,
        LibraryEntry.kind == "dashboard",
        embedded.op("?|")(literal(ids, ARRAY(String))),
    )
    return (
        select(LibraryEntry)
        .join(Space, Space.id == LibraryEntry.space_id)
        .where(Space.tenant_id == tenant_id, LibraryEntry.id.in_(union(charts, dashboards)))
        .order_by(LibraryEntry.space_id, LibraryEntry.name, LibraryEntry.id)
    )


def reports_using(session: Session, tenant_id: str, model_ids: list[str]) -> list[ReportUse]:

    ids = sorted(set(model_ids))
    if not ids:
        return []
    query = using_query(tenant_id, ids)
    wanted = set(ids)
    out: list[ReportUse] = []
    with every_environment(session):
        rows = list(session.scalars(query))
    for row in rows:
        document = row.document or {}
        charts: list[UsedChart] = []
        binding = document.get("binding") or {}
        model_id = (binding.get("model") or {}).get("id")
        if model_id in wanted:
            charts.append(UsedChart(None, model_id, document))
        if row.kind == "dashboard":
            for key, chart in ((document.get("config") or {}).get("charts") or {}).items():
                inner = ((chart or {}).get("binding") or {}).get("model") or {}
                if inner.get("id") in wanted:
                    charts.append(UsedChart(key, inner["id"], chart))
        out.append(
            ReportUse(
                id=row.id,
                space_id=row.space_id,
                environment_id=row.environment_id,
                kind=row.kind,
                name=row.name,
                charts=charts,
            )
        )
    return out


def _members(native: dict[str, Any]) -> dict[str, dict[str, dict[str, Any]]]:
    out: dict[str, dict[str, dict[str, Any]]] = {}
    for cube in native.get("cubes") or []:
        if not isinstance(cube, dict) or not isinstance(cube.get("name"), str):
            continue
        kinds: dict[str, dict[str, Any]] = {}
        for kind in ("dimensions", "measures", "segments"):
            for member in cube.get(kind) or []:
                if isinstance(member, dict) and isinstance(member.get("name"), str):
                    kinds[member["name"]] = {"kind": kind, **member}
        out[cube["name"]] = kinds
    return out


def exposed(native: dict[str, Any] | None) -> dict[str, dict[str, tuple[str, str, str]]]:

    if not isinstance(native, dict):
        return {}
    members = _members(native)
    out: dict[str, dict[str, tuple[str, str, str]]] = {}
    for view in native.get("views") or []:
        if not isinstance(view, dict) or not isinstance(view.get("name"), str):
            continue
        if view.get("public", True) is False:
            continue
        fields: dict[str, tuple[str, str, str]] = {}
        for inclusion in view.get("cubes") or []:
            if not isinstance(inclusion, dict) or not isinstance(inclusion.get("join_path"), str):
                continue
            last = inclusion["join_path"].split(".")[-1]
            own = members.get(last, {})
            includes = inclusion.get("includes")
            excludes = inclusion.get("excludes")
            skip = (
                {e for e in excludes if isinstance(e, str)} if isinstance(excludes, list) else set()
            )
            chosen: list[tuple[str, str | None]]
            if includes == "*":
                chosen = [(name, None) for name in own]
            elif isinstance(includes, list):
                chosen = []
                for include in includes:
                    name = include.get("name") if isinstance(include, dict) else include
                    alias = include.get("alias") if isinstance(include, dict) else None
                    if isinstance(name, str):
                        chosen.append((name, alias if isinstance(alias, str) else None))
            else:
                continue
            label = inclusion.get("alias") if isinstance(inclusion.get("alias"), str) else last
            for name, alias in chosen:
                member = own.get(name)
                if member is None or name in skip or member["kind"] == "segments":
                    continue
                if member.get("public", member.get("shown", True)) is False:
                    continue
                public = alias or name
                if inclusion.get("prefix") is True:
                    public = f"{label}_{public}"
                fields[public] = (member["kind"], str(member.get("type") or ""), f"{last}.{name}")
        out[view["name"]] = fields
    return out


def after_change(
    published: PublishedSemanticModel | None,
    old_native: dict[str, Any] | None,
    new_native: dict[str, Any] | None,
    *,
    drop: set[str] = frozenset(),  # type: ignore[assignment]
    views: dict[str, str] | None = None,
    fields: dict[str, dict[str, str]] | None = None,
) -> PublishedSemanticModel | None:

    if published is None or new_native is None:
        return None
    old, new = exposed(old_native), exposed(new_native)
    renamed_views, renamed_fields = views or {}, fields or {}
    out = []
    for view in published.members:
        name = renamed_views.get(view.name, view.name)
        if view.name in old and name not in new:
            continue
        before, after = old.get(view.name, {}), new.get(name, {})
        moved = renamed_fields.get(name, {})

        def keep(member: str, before=before, after=after, moved=moved) -> bool:  # type: ignore[no-untyped-def]
            target = moved.get(member, member)
            if target in after:
                return after[target][2] not in drop
            return member not in before

        def renamed(member: PublishedSemanticMember, moved=moved) -> PublishedSemanticMember:  # type: ignore[no-untyped-def]
            target = moved.get(member.name)
            return member.model_copy(update={"name": target}) if target else member

        dimensions = []
        for member in view.dimensions:
            if not keep(member.name):
                continue
            was = before.get(member.name, ("", member.type, ""))[1]
            member = renamed(member)
            if member.name in after and after[member.name][1] and after[member.name][1] != was:
                member = member.model_copy(update={"type": after[member.name][1]})
            dimensions.append(member)
        measures = [renamed(m) for m in view.measures if keep(m.name)]

        have = {m.name for m in [*dimensions, *measures]}
        for added_name, (kind, type_, _source) in after.items():
            if added_name in have or added_name in before or kind.startswith("segment"):
                continue
            added = PublishedSemanticMember(
                name=added_name, label=added_name, type=type_ or "string"
            )
            (measures if kind.startswith("measure") else dimensions).append(added)
        out.append(
            view.model_copy(update={"name": name, "dimensions": dimensions, "measures": measures})
        )

    for view_name, members in new.items():
        if any(v.name == view_name for v in out):
            continue
        made = {
            kind: [
                PublishedSemanticMember(name=n, label=n, type=t or "string")
                for n, (k, t, _src) in members.items()
                if k.startswith(kind[:-1])
            ]
            for kind in ("measures", "dimensions")
        }
        out.append(PublishedSemanticView(name=view_name, **made))
    return published.model_copy(update={"members": out, "views": [v.name for v in out]})


def recreated_fields(native: dict[str, Any] | None, sources: list[str]) -> set[str]:

    wanted = set(sources)
    return {
        f"{view}_{public}"
        for view, fields in exposed(native).items()
        for public, (_kind, _type, source) in fields.items()
        if source in wanted
    }


def both(
    a: PublishedSemanticModel | None, b: PublishedSemanticModel | None
) -> PublishedSemanticModel | None:

    if a is None or b is None:
        return None
    other = {v.name: v for v in b.members}
    views = []
    for view in a.members:
        twin = other.get(view.name)
        if twin is None:
            continue
        dims = {m.name for m in twin.dimensions}
        measures = {m.name for m in twin.measures}
        views.append(
            view.model_copy(
                update={
                    "dimensions": [m for m in view.dimensions if m.name in dims],
                    "measures": [m for m in view.measures if m.name in measures],
                }
            )
        )
    return a.model_copy(update={"members": views, "views": [v.name for v in views]})
