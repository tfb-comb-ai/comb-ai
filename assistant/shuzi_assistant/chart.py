from __future__ import annotations

import json
import re
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

_HEX = re.compile(r"^#[0-9a-fA-F]{6}$")


MAX_CATEGORIES = 200
MAX_SLICES = 30
MAX_CUSTOM_SPEC_CHARS = 20_000
_VEGA_SCHEMA_PREFIX = "https://vega.github.io/"
_FORBIDDEN_KEYS = {"url", "data", "datasets"}


class YSeries(BaseModel):
    model_config = ConfigDict(extra="forbid", title="ChartYSeries")

    member: str = Field(max_length=200, description="Measure member, `view.measure`")
    axis: Literal["left", "right"] = "left"
    kind: Literal["bar", "line"] | None = Field(
        default=None, description="combo only: draw this series as bar or line"
    )
    stack: str | None = Field(
        default=None, max_length=40, description="Series with the same stack name are stacked"
    )


class ChartStyle(BaseModel):
    model_config = ConfigDict(extra="forbid", title="ChartStyle")

    palette: list[str] | None = Field(
        default=None, max_length=12, description="#rrggbb colors in series order"
    )
    show_labels: bool | None = None
    legend: bool | None = None
    x_title: str | None = Field(default=None, max_length=60)
    y_title: str | None = Field(default=None, max_length=60)
    number_format: Literal["number", "currency", "percent", "compact_cn"] | None = None
    smooth: bool | None = None
    donut: bool | None = None

    @field_validator("palette")
    @classmethod
    def _hex_colors(cls, palette: list[str] | None) -> list[str] | None:
        if palette and not all(_HEX.match(c) for c in palette):
            raise ValueError("palette 的每一项都要是 #rrggbb")
        return palette


class StandardChart(BaseModel):
    """Standard chart: `column` = vertical bars, `bar` = horizontal bars."""

    model_config = ConfigDict(extra="forbid", title="StandardChart")

    version: Literal[1] = 1
    type: Literal[
        "column", "bar", "line", "area", "scatter", "combo", "pie", "funnel", "big_number", "table"
    ]
    x: str | None = Field(
        default=None, max_length=200, description="Dimension member for the category / time axis"
    )
    y: list[YSeries] = Field(default_factory=list, max_length=6)
    series_by: str | None = Field(
        default=None,
        max_length=200,
        description="Dimension member that splits the data into series",
    )
    title: str | None = Field(default=None, max_length=120)
    subtitle: str | None = Field(default=None, max_length=200)
    style: ChartStyle = Field(default_factory=ChartStyle)


class CustomChart(BaseModel):
    """Custom chart: `spec` is a Vega-Lite spec **without data**; styling goes in `spec.config`."""

    model_config = ConfigDict(extra="forbid", title="CustomChart")

    version: Literal[1] = 1
    type: Literal["custom"]
    spec: dict[str, Any]
    title: str | None = Field(default=None, max_length=120)


ChartSpec = Annotated[StandardChart | CustomChart, Field(discriminator="type")]


def _join(request: dict[str, Any]) -> dict[str, Any] | None:
    join = request.get("join")
    return join if isinstance(join, dict) and isinstance(join.get("table"), str) else None


JOINED_COLUMN_PROBLEM = (
    "「{name}」是关联带进来的数据表列，暂时不能画图（图只能用语义模型的维度和度量）："
    "要看它就直接用这次查询的结果表格，不用 make_chart；要画图就只用模型里的维度和度量"
)


def _members(request: dict[str, Any]) -> tuple[list[str], list[str], list[str]]:
    query = request.get("query") or {}
    dimensions = [str(d) for d in query.get("dimensions") or []]

    times = [
        str(t["dimension"])
        for t in query.get("timeDimensions") or []
        if isinstance(t, dict) and "dimension" in t and t.get("granularity")
    ]

    join = _join(request)
    group_by = {str(g) for g in (join or {}).get("group_by") or []}
    if group_by:
        grains = _granularities(request)
        dimensions = [d for d in dimensions if d in group_by]
        times = [t for t in times if t in group_by or f"{t}.{grains.get(t)}" in group_by]
    measures = [str(m) for m in query.get("measures") or []]

    post = request.get("post") or {}
    measures += [
        str(c["name"])
        for c in post.get("calculations") or []
        if isinstance(c, dict) and "name" in c
    ]
    return dimensions, times, measures


def _walk(node: Any, path: str, found: list[str]) -> None:
    if isinstance(node, dict):
        for key, value in node.items():
            here = f"{path}.{key}" if path else key
            if key in _FORBIDDEN_KEYS:
                found.append(
                    f"规格里不能有 `{key}`（{here}）：数据由查询结果提供，不许内联、不许外链"
                )
            if key == "usermeta" or (key == "bind" and isinstance(value, dict)):
                found.append(
                    f'规格里不能有 `{key}`（{here}）：图例点选写 "legend"，缩放写 "scales"'
                )
            if (
                key == "$schema"
                and isinstance(value, str)
                and value.startswith(_VEGA_SCHEMA_PREFIX)
            ):
                continue
            _walk(value, here, found)
    elif isinstance(node, list):
        for index, value in enumerate(node):
            _walk(value, f"{path}[{index}]", found)
    elif isinstance(node, str) and node.strip().lower().startswith(("http:", "https:", "//")):
        found.append(f"规格里不能出现外部地址（{path}）")


def _custom_problems(chart: CustomChart) -> list[str]:
    if not chart.spec:
        return ["自定义图的 spec 是空的"]
    if len(json.dumps(chart.spec, ensure_ascii=False)) > MAX_CUSTOM_SPEC_CHARS:
        return [f"自定义图的 spec 太大（上限 {MAX_CUSTOM_SPEC_CHARS} 字符），请精简"]
    found: list[str] = []
    _walk(chart.spec, "", found)
    return found


def _granularities(request: dict[str, Any]) -> dict[str, str]:

    query = request.get("query") or {}
    return {
        str(t["dimension"]): str(t["granularity"])
        for t in query.get("timeDimensions") or []
        if isinstance(t, dict) and t.get("dimension") and t.get("granularity")
    }


def normalize_chart(
    spec: StandardChart | CustomChart, request: dict[str, Any]
) -> tuple[StandardChart | CustomChart, list[str]]:

    if isinstance(spec, CustomChart):
        return spec, []
    notes: list[str] = []
    update: dict[str, Any] = {}
    if spec.x and "." in spec.x:
        base, _, suffix = spec.x.rpartition(".")
        if _granularities(request).get(base) == suffix:
            update["x"] = base
            notes.append(
                f"x 已按「{base}」理解（你写的是「{spec.x}」：带粒度的时间维度直接写维度名）"
            )
    _, _, measures = _members(request)
    post = {m for m in measures if "." not in m}
    series = []
    for item in spec.y:
        bare = item.member.rpartition(".")[2]

        prefixed = (
            [m for m in measures if "." in m and m.rpartition(".")[2] == item.member]
            if item.member not in measures and "." not in item.member
            else []
        )
        if item.member not in measures and "." in item.member and bare in post:
            series.append(item.model_copy(update={"member": bare}))
            notes.append(
                f"y 已按「{bare}」理解（你写的是「{item.member}」：对比计算列没有视图前缀）"
            )
        elif len(prefixed) == 1:
            series.append(item.model_copy(update={"member": prefixed[0]}))
            notes.append(
                f"y 已按「{prefixed[0]}」理解"
                f"（你写的是「{item.member}」：这次查询的度量带视图前缀）"
            )
        else:
            series.append(item)
    if series != spec.y:
        update["y"] = series
    return (spec.model_copy(update=update) if update else spec), notes


def lift_title(args: dict[str, Any]) -> tuple[dict[str, Any], str | None]:

    chart = args.get("chart")
    if "title" not in args or not isinstance(chart, dict) or chart.get("title") is not None:
        return args, None
    fixed = {k: v for k, v in args.items() if k != "title"}
    fixed["chart"] = {**chart, "title": args["title"]}
    return fixed, "title 已挪进 chart.title（它是图的属性，写在 chart 里面）"


def validate_chart(
    spec: StandardChart | CustomChart, request: dict[str, Any], row_count: int
) -> list[str]:

    if isinstance(spec, CustomChart):
        return _custom_problems(spec)

    dimensions, times, measures = _members(request)
    categories = dimensions + times
    out: list[str] = []
    kind = spec.type
    join = _join(request)

    joined = f"{join['table']}." if join else None

    def is_joined(name: str | None) -> bool:
        return bool(joined and name and name.startswith(joined))

    if kind == "table":
        if spec.x or spec.y or spec.series_by:
            out.append("table 不需要 x / y / series_by：它显示查询的全部列")
        if join and join.get("columns"):
            out.append(
                "这次查询关联了数据表：table 图只显示语义模型的列，不带关联进来的表列——"
                "直接用这次查询的结果表格（对话里查询下面就有），不用 make_chart"
            )
        return out
    joined_names = [
        name
        for name in (spec.x, spec.series_by, *(item.member for item in spec.y))
        if is_joined(name)
    ]
    if joined_names:
        return [JOINED_COLUMN_PROBLEM.format(name=name) for name in dict.fromkeys(joined_names)]

    if kind == "big_number":
        if spec.x or spec.series_by:
            out.append("big_number 不要 x 和 series_by，只要一个度量放在 y 里")
    else:
        allowed_x = categories + (measures if kind == "scatter" else [])
        if not spec.x:
            out.append("需要 x（类目轴或时间轴的维度）")
        elif spec.x not in allowed_x:
            out.append(
                f"x「{spec.x}」不在这次查询里；可用的维度：{'、'.join(categories) or '（无）'}"
                "（带粒度的时间维度直接写 `视图.维度`，不要加 .粒度）"
            )
    if not spec.y:
        out.append("y 里至少要一个度量")
    for item in spec.y:
        if item.member not in measures:
            choices = "、".join(measures) or "（无）"
            out.append(f"y「{item.member}」不是这次查询的度量；可用的度量：{choices}")
    if spec.series_by is not None:
        if kind in ("pie", "funnel", "big_number"):
            out.append(f"{kind} 不支持 series_by")
        elif spec.series_by not in dimensions:
            out.append(f"series_by「{spec.series_by}」须是这次查询的维度（不含时间维度）")
        elif spec.series_by == spec.x:
            out.append("series_by 不能和 x 是同一个维度")
    if kind == "combo":
        missing = [item.member for item in spec.y if item.kind is None]
        if missing:
            out.append(f"combo 里每个度量都要指定 kind（bar 或 line）：{'、'.join(missing)}")
    if kind in ("pie", "funnel", "big_number") and len(spec.y) != 1:
        out.append(f"{kind} 的 y 里只能有一个度量")

    limit = MAX_SLICES if kind in ("pie", "funnel") else MAX_CATEGORIES
    if kind != "big_number" and row_count > limit:
        out.append(
            f"这次查询有 {row_count} 行，{kind} 最多画 {limit} 个类目：请先收窄筛选或汇总再画"
        )
    return out
