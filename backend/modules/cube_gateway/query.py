from __future__ import annotations

import difflib
from collections.abc import Iterable
from typing import Any

from contracts.errors import InvalidQueryError
from contracts.query import CubeFilter, NativeQueryRequest


def closest(name: str, pool: Iterable[str], n: int = 3) -> list[str]:

    short = {p.split(".", 1)[-1]: p for p in pool}
    near = difflib.get_close_matches(name.split(".", 1)[-1], list(short), n=n, cutoff=0.5)
    return [short[n] for n in near]


def _unknown(
    label: str, name: str, same: set[str], kinds: dict[str, set[str]]
) -> tuple[str, list[str]]:

    for other, members in kinds.items():
        if name in members and other != label:
            place = {"度量": "measures", "维度": "dimensions", "分段": "segments"}[other]
            return f"{name} 是{other}，不是{label}：请放进 {place}", [name]
    near = closest(name, same)
    if near:
        return f"{name} 不存在或你看不到，最接近的{label}：{'、'.join(near)}", near
    return f"{name} 不存在或你看不到（不是这个视图里你能用的{label}）", []


def _filter_members(condition: CubeFilter) -> set[str]:
    if condition.member is not None:
        return {condition.member}
    return {
        member
        for group in (condition.and_, condition.or_)
        for child in group or []
        for member in _filter_members(child)
    }


def _leaves(condition: CubeFilter) -> list[CubeFilter]:
    if condition.member is not None:
        return [condition]
    return [
        leaf
        for group in (condition.and_, condition.or_)
        for c in group or []
        for leaf in _leaves(c)
    ]


def validated_query(request: NativeQueryRequest, metadata: dict[str, Any]) -> dict[str, Any]:
    view = next(
        (item for item in metadata.get("cubes", []) if item.get("name") == request.view), None
    )
    if view is None:
        raise InvalidQueryError("所选发布未暴露该 View")

    def visible(kind: str) -> set[str]:
        return {
            item["name"]
            for item in view.get(kind, [])
            if isinstance(item, dict)
            and isinstance(item.get("name"), str)
            and item.get("public", True)
            and item.get("isVisible", True)
            and not item["name"].endswith(".__shuzi_snapshot_id")
        }

    measures = visible("measures")
    dimensions = visible("dimensions")
    segments = visible("segments")
    query = request.query
    if any(item.compare_date_range for item in query.time_dimensions):
        raise InvalidQueryError(
            "compareDateRange 要先编译成每段一列的叠加度量"
            "（POST /query 和 MCP 的 cube_query 会做）；"
            "这里请改用 dateRange 分段查"
        )
    requested = {
        "度量": (set(query.measures), measures),
        "维度": (set(query.dimensions), dimensions),
        "分段": (set(query.segments), segments),
        "时间维度": ({item.dimension for item in query.time_dimensions}, dimensions),
    }
    kinds = {"度量": measures, "维度": dimensions, "分段": segments}
    for label, (members, allowed) in requested.items():
        if not members <= allowed:
            invalid = sorted(members - allowed)
            kind = "维度" if label == "时间维度" else label
            reasons, candidates = [], []
            for name in invalid:
                reason, near = _unknown(kind, name, allowed, kinds)
                reasons.append(reason)
                candidates += near
            raise InvalidQueryError(
                f"查询包含未授权或不属于 View 的{label}: {invalid}。" + "；".join(reasons),
                params={"candidates": candidates} if candidates else None,
            )

    if not (
        query.measures
        or query.dimensions
        or any(item.granularity for item in query.time_dimensions)
    ):
        raise InvalidQueryError(
            "查询里至少要有一个度量或维度，或给时间维度设上粒度（granularity）："
            "只带不设粒度的时间维度只是日期范围筛选，查不出结果列"
        )

    filter_members = {member for item in query.filters for member in _filter_members(item)}
    if not filter_members <= measures | dimensions:
        invalid = sorted(filter_members - measures - dimensions)
        near = [c for name in invalid for c in closest(name, measures | dimensions)]
        raise InvalidQueryError(
            f"过滤包含未授权或不属于 View 的成员: {invalid}"
            + (f"；最接近的：{'、'.join(near)}" if near else ""),
            params={"candidates": near} if near else None,
        )
    misplaced = sorted(
        str(leaf.member)
        for item in query.filters
        for leaf in _leaves(item)
        if leaf.operator == "measureFilter" and leaf.member not in measures
    )
    if misplaced:
        raise InvalidQueryError(f"measureFilter 只能用在度量上：{misplaced}")
    selected = (
        set(query.measures)
        | set(query.dimensions)
        | {item.dimension for item in query.time_dimensions}
    )
    if any(member not in selected for member, _ in query.order):
        raise InvalidQueryError("排序成员必须包含在查询结果中")

    return query.model_dump(
        mode="json",
        by_alias=True,
        exclude_none=True,
        exclude={"response_format", "compare_shape"},
    )


__all__ = ["closest", "validated_query"]
