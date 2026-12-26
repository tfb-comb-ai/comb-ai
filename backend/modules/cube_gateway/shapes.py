from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from sqlalchemy.orm import Session

from contracts.errors import InvalidRequestError
from contracts.query import ColumnarData, CompactData, NativeQueryRequest, NativeQueryResult
from modules.cube_gateway import compare

COMPARE_QUERY_TYPE = "compareDateRangeQuery"


@dataclass
class Expansion:
    original: NativeQueryRequest
    compiled: NativeQueryRequest
    periods: list[dict[str, Any]]
    notes: list[str] = field(default_factory=list)
    labels: dict[str, str] = field(default_factory=dict)

    measures: dict[str, Any] = field(default_factory=dict)


def expand(session: Session, service: Any, request: NativeQueryRequest) -> Expansion | None:

    if not any(t.compare_date_range for t in request.query.time_dimensions):
        return None
    metadata = service.native_metadata(session, request.model_id, view=request.view)
    view = next((v for v in metadata.members if v.name == request.view), None)
    if view is None:
        raise InvalidRequestError(f"视图不存在或无权查看：{request.view}")
    agg_types = {m.name: m.agg_type or "" for m in view.measures}
    compiled, periods, notes = compare.compile_date_ranges(request, agg_types)
    labels = {f"{view.name}.{m.name}": m.label for m in view.measures if m.label}
    asked = {f"{view.name}.{m.name}": m for m in view.measures}
    measures = {name: asked[name] for name in request.query.measures if name in asked}
    return Expansion(request, compiled, periods, notes, labels, measures)


def needs_shaping(request: NativeQueryRequest) -> bool:

    return request.query.response_format not in (None, "default") or any(
        t.compare_date_range for t in request.query.time_dimensions
    )


def _members(rows: list[dict[str, Any]]) -> list[str]:

    seen: dict[str, None] = {}
    for row in rows:
        for key in row:
            seen.setdefault(key, None)
    return list(seen)


def format_rows(rows: list[dict[str, Any]], response_format: str | None) -> Any:
    if response_format == "compact":
        members = _members(rows)
        return CompactData(
            members=members, dataset=[[row.get(m) for m in members] for row in rows]
        ).model_dump()
    if response_format == "columnar":
        members = _members(rows)
        return ColumnarData(
            members=members, columns=[[row.get(m) for row in rows] for m in members]
        ).model_dump()
    return rows


def rerunnable(request: NativeQueryRequest) -> dict[str, Any]:
    return request.model_dump(mode="json", by_alias=True, exclude_none=True)


def render(
    result: NativeQueryResult, request: NativeQueryRequest, expansion: Expansion | None = None
) -> dict[str, Any]:

    response_format = request.query.response_format
    if expansion is not None and request.query.compare_shape == "cube":
        return _cube_compare(result, expansion, response_format)
    out = result.model_dump(mode="json", by_alias=True)
    out["data"] = format_rows(result.data, response_format)
    if expansion is not None:
        out["periods"] = expansion.periods
        if expansion.notes:
            out["notes"] = expansion.notes
        out["request"] = rerunnable(expansion.compiled)
    return out


def _normalized(span: list[str]) -> list[str]:

    return [f"{span[0]}T00:00:00.000", f"{span[1]}T23:59:59.999"]


def _cube_compare(
    result: NativeQueryResult, expansion: Expansion, response_format: str | None
) -> dict[str, Any]:
    original = expansion.original
    asked = original.query.model_dump(mode="json", by_alias=True, exclude_none=True)
    asked.pop("compareShape", None)
    clock = next(i for i, t in enumerate(original.query.time_dimensions) if t.compare_date_range)
    every_column = {col for period in expansion.periods for col in period["columns"].values()}
    measures = result.annotation.get("measures", {})
    results: list[dict[str, Any]] = []
    for period in expansion.periods:
        columns: dict[str, str] = period["columns"]
        back = {col: name for name, col in columns.items()}
        date_range = _normalized(period["dateRange"])
        label = " - ".join(date_range)
        rows = []
        for row in result.data:
            if all(row.get(col) is None for col in columns.values()):
                continue
            item: dict[str, Any] = {}
            for key, value in row.items():
                if key in back:
                    item[back[key]] = value
                elif key not in every_column:
                    item[key] = value
            item["compareDateRange"] = label
            rows.append(item)
        query = {**asked, "timeDimensions": [dict(t) for t in asked["timeDimensions"]]}
        td = query["timeDimensions"][clock]
        td.pop("compareDateRange", None)
        td["dateRange"] = date_range
        annotation = {
            **result.annotation,
            "measures": {
                name: _retitled(measures.get(col), expansion.labels.get(name))
                for name, col in columns.items()
                if isinstance(measures, dict)
            },
        }
        results.append(
            {"query": query, "annotation": annotation, "data": format_rows(rows, response_format)}
        )
    pivot = {
        **results[0]["query"],
        "dimensions": ["compareDateRange", *results[0]["query"].get("dimensions", [])],
        "queryType": COMPARE_QUERY_TYPE,
    }
    out: dict[str, Any] = {
        "queryType": COMPARE_QUERY_TYPE,
        "results": results,
        "pivotQuery": pivot,
        "slowQuery": False,
        "release_id": result.release_id,
        "snapshot_set_id": result.snapshot_set_id,
        "next_cursor": result.next_cursor,
        "periods": expansion.periods,
        "request": rerunnable(expansion.compiled),
    }
    if result.total is not None:
        out["total"] = result.total
    if expansion.notes:
        out["notes"] = expansion.notes
    return out


def _retitled(item: Any, label: str | None) -> Any:

    if not isinstance(item, dict) or not label:
        return item
    view_title = (
        str(item.get("title", "")).rsplit(" ", 1)[0] if " " in str(item.get("title")) else ""
    )
    return {**item, "shortTitle": label, "title": f"{view_title} {label}".strip()}


__all__ = ["Expansion", "expand", "format_rows", "needs_shaping", "render", "rerunnable"]
