from __future__ import annotations

from typing import Any

from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from contracts.report_library import LibraryReference
from db.report_models import LibraryEntry, ReportRevision, ReportShareGrant
from db.space_models import SpacePerson


def chart_type(kind: Any, series: Any) -> str | None:

    if not isinstance(kind, str) or not kind:
        return None
    if kind != "cartesian":
        return kind
    items = [s for s in series if isinstance(s, dict)] if isinstance(series, list) else []
    kinds = {s.get("type") for s in items} - {None}
    if len(kinds) > 1:
        return "mixed"
    only = next(iter(kinds), "bar")
    if only == "line" and any(s.get("areaStyle") is not None for s in items):
        return "area"
    return only if only in {"bar", "line", "scatter"} else "bar"


def _length(path: Any) -> Any:

    return case((func.jsonb_typeof(path) == "array", func.jsonb_array_length(path)))


def _chart_ids(tiles: Any) -> list[str]:

    seen: dict[str, None] = {}
    for tile in tiles if isinstance(tiles, list) else []:
        if isinstance(tile, dict) and tile.get("type") == "saved_chart":
            chart = (tile.get("properties") or {}).get("savedChartUuid")
            if isinstance(chart, str):
                seen.setdefault(chart)
    return list(seen)


def people(session: Session, tenant_id: str, user_ids: set[str]) -> dict[str, str]:
    if not user_ids:
        return {}
    rows = session.execute(
        select(SpacePerson.user_id, SpacePerson.display_name).where(
            SpacePerson.tenant_id == tenant_id, SpacePerson.user_id.in_(user_ids)
        )
    )
    return {user_id: name for user_id, name in rows}


def _document(can_draft: bool) -> Any:

    return LibraryEntry.document if can_draft else ReportRevision.document


def _base(space_id: str, ids: list[str], can_draft: bool) -> Any:
    query = select(LibraryEntry.id)
    if not can_draft:
        query = query.join(
            ReportRevision,
            (ReportRevision.file_id == LibraryEntry.id)
            & (ReportRevision.version == LibraryEntry.published_version),
        )
    return query.where(LibraryEntry.space_id == space_id, LibraryEntry.id.in_(ids))


def listing_details(
    session: Session,
    space_id: str,
    ids: list[str],
    *,
    can_draft: bool,
) -> dict[str, dict[str, Any]]:

    if not ids:
        return {}
    doc = _document(can_draft)
    config = doc["config"]
    query = _base(space_id, ids, can_draft).add_columns(
        doc["localizations"],
        config["chartConfig"]["type"].as_string(),
        config["chartConfig"]["config"]["eChartsConfig"]["series"],
        _length(config["metricQuery"]["metrics"]),
        _length(config["metricQuery"]["dimensions"]),
        config["tiles"],
    )
    details: dict[str, dict[str, Any]] = {}
    tiles_of: dict[str, list[str]] = {}
    for row in session.execute(query):
        file_id, labels, ctype, series, metrics, dimensions, tiles = row
        entry: dict[str, Any] = {
            "localizations": labels or {},
            "chart_type": chart_type(ctype, series),
            "metric_count": metrics,
            "dimension_count": dimensions,
            "tile_count": len(tiles) if isinstance(tiles, list) else None,
        }
        tiles_of[file_id] = _chart_ids(tiles)
        details[file_id] = entry
    _references(session, space_id, details, tiles_of, can_draft=can_draft)
    if can_draft:
        grants = session.execute(
            select(ReportShareGrant.file_id, func.count())
            .where(ReportShareGrant.file_id.in_(ids))
            .group_by(ReportShareGrant.file_id)
        )
        counts = {file_id: n for file_id, n in grants}
        for file_id, entry in details.items():
            entry["share_count"] = counts.get(file_id, 0)
    return details


def _references(
    session: Session,
    space_id: str,
    details: dict[str, dict[str, Any]],
    tiles_of: dict[str, list[str]],
    *,
    can_draft: bool,
) -> None:

    charts = [i for i, e in details.items() if e["chart_type"] is not None]
    dashboards = [i for i, e in details.items() if e["tile_count"] is not None]
    if not charts and not dashboards:
        return
    live = select(
        LibraryEntry.id, LibraryEntry.name, _document(can_draft)["config"]["tiles"]
    ).where(
        LibraryEntry.space_id == space_id,
        LibraryEntry.kind == "dashboard",
        LibraryEntry.deleted_at.is_(None),
        LibraryEntry.source_file_id.is_(None),
    )
    if not can_draft:
        live = live.join(
            ReportRevision,
            (ReportRevision.file_id == LibraryEntry.id)
            & (ReportRevision.version == LibraryEntry.published_version),
        )
    used_by: dict[str, list[LibraryReference]] = {}
    for dashboard_id, name, tiles in session.execute(live):
        for chart_id in _chart_ids(tiles):
            used_by.setdefault(chart_id, []).append(
                LibraryReference(kind="dashboard", id=dashboard_id, name=name)
            )
    wanted = {c for d in dashboards for c in tiles_of.get(d, [])}
    names: dict[str, str] = {}
    if wanted:
        visible = select(LibraryEntry.id, LibraryEntry.name).where(
            LibraryEntry.space_id == space_id,
            LibraryEntry.id.in_(wanted),
            LibraryEntry.kind == "chart",
            LibraryEntry.deleted_at.is_(None),
        )
        if not can_draft:
            visible = visible.where(LibraryEntry.published_version.is_not(None))
        names = {chart_id: name for chart_id, name in session.execute(visible)}
    for file_id in charts:
        details[file_id]["references"] = sorted(
            used_by.get(file_id, []), key=lambda r: r.name.lower()
        )
    for file_id in dashboards:
        details[file_id]["references"] = [
            LibraryReference(kind="chart", id=c, name=names[c])
            for c in tiles_of.get(file_id, [])
            if c in names
        ]
