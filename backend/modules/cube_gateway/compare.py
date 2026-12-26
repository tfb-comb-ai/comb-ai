from __future__ import annotations

from collections.abc import Mapping
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation

from contracts.errors import InvalidRequestError
from contracts.query import (
    CompareRequest,
    CompareSpan,
    CubeLoadQuery,
    CubeTimeDimension,
    NativeQueryRequest,
    OverlayFilter,
    OverlayMeasure,
    PostCalculation,
    PostProcess,
    QueryOverlay,
)

AGGREGATIONS = {
    "sum": "sum",
    "count": "count",
    "countDistinct": "count_distinct",
    "avg": "avg",
    "min": "min",
    "max": "max",
}
_ADDITIVE = {"sum", "count"}


def _span(
    name: str, label: str, source: str, aggregation: str, time_dimension: str, span: CompareSpan
) -> OverlayMeasure:
    return OverlayMeasure(
        name=name,
        label=label,
        aggregation=aggregation,
        source=source,
        filters=[
            OverlayFilter(member=time_dimension, operator="gte", values=[span.start.isoformat()]),
            OverlayFilter(
                member=time_dimension,
                operator="lt",
                values=[(span.end + timedelta(days=1)).isoformat()],
            ),
        ],
    )


def _short(qualified: str) -> str:
    return qualified.split(".", 1)[1]


def compile_compare(
    req: CompareRequest,
    agg_type: str = "",
    *,
    agg_types: Mapping[str, str] | None = None,
    labels: Mapping[str, str] | None = None,
) -> tuple[NativeQueryRequest, list[str]]:

    named = labels or {}
    if req.ratio is not None:
        return _compile_ratio(req, agg_types or {}, named)
    assert req.measure is not None
    if agg_type == "number":
        raise InvalidRequestError(
            "This measure is calculated; it cannot be compared across periods"
        )
    aggregation = AGGREGATIONS.get(agg_type)
    if aggregation is None:
        raise InvalidRequestError(
            f"Measures with aggregation {agg_type} cannot be compared across periods yet"
        )
    view, source, time_dimension = req.view, _short(req.measure), _short(req.time_dimension)
    cur, prev = f"{view}.x_cur", f"{view}.x_prev"
    notes: list[str] = []

    calculations = [
        PostCalculation(
            name="x_c0",
            label="差值",
            sql=f'coalesce("{cur}", 0) - coalesce("{prev}", 0)',
            whole_column=False,
        ),
        PostCalculation(
            name="x_c1",
            label="变化率",
            sql=f'shuzi_div("x_c0", abs("{prev}"))',
            whole_column=False,
        ),
    ]
    if agg_type in _ADDITIVE:
        calculations.append(
            PostCalculation(
                name="x_c2",
                label="贡献占比",
                sql='shuzi_div("x_c0", SUM("x_c0") OVER ())',
                whole_column=True,
            )
        )
    else:
        notes.append(f"{source} is {agg_type} (not additive), so no contribution share")
    calculations.append(
        PostCalculation(name="x_c3", label="差值绝对值", sql='abs("x_c0")', whole_column=False)
    )
    overlay = [
        _span("x_cur", "本期", source, aggregation, time_dimension, req.current),
        _span("x_prev", "对比期", source, aggregation, time_dimension, req.previous),
    ]
    if req.factors:
        if agg_type not in _ADDITIVE:
            raise InvalidRequestError(
                f"因子拆解要可加的度量（sum / count），{req.measure} 是 {agg_type}"
            )
        names = [_label(named, _short(f)) for f in req.factors]
        for i, (factor, name) in enumerate(zip(req.factors, names, strict=True), start=1):
            factor_agg = _additive(factor, agg_types or {}, "因子拆解")
            short = _short(factor)
            overlay += [
                _span(
                    f"x_f{i}_cur", f"本期·{name}", short, factor_agg, time_dimension, req.current
                ),
                _span(
                    f"x_f{i}_prev",
                    f"对比期·{name}",
                    short,
                    factor_agg,
                    time_dimension,
                    req.previous,
                ),
            ]
        measure_name = _label(named, source)
        links = _chain(measure_name, names)
        calculations += _lmdi(view, links)
        chain = " × ".join(label for _, _, label in links)
        notes.append(
            f"因子拆解（LMDI 加法形式）：{measure_name} = {chain}。"
            "x_c4 是对数平均权重 L(本期, 对比期)，"
            "x_c5 起依次是各因子的贡献 = L·ln(本期因子 / 对比期因子)，各因子贡献之和 = 差值 x_c0。"
            "对数按浮点算，贡献是近似值；任一期任一因子 ≤0 或没有数据时这一行的因子贡献为空"
        )
    return _compiled(req, overlay, calculations, order="x_c3"), notes


def _label(labels: Mapping[str, str], short: str) -> str:

    return (labels.get(short) or short)[:80]


def _additive(member: str, agg_types: Mapping[str, str], purpose: str) -> str:
    agg = agg_types.get(_short(member))
    if agg is None:
        raise InvalidRequestError(f"度量不存在或无权查看：{member}")
    if agg not in _ADDITIVE:
        kind = "计算指标" if agg == "number" else agg
        raise InvalidRequestError(
            f"{purpose}要可加的度量（sum / count），{member} 是{kind}：改用它的组成度量"
        )
    return AGGREGATIONS[agg]


def _compiled(
    req: CompareRequest,
    overlay: list[OverlayMeasure],
    calculations: list[PostCalculation],
    *,
    order: str,
) -> NativeQueryRequest:
    first = min(req.current.start, req.previous.start)
    last = max(req.current.end, req.previous.end)
    return NativeQueryRequest(
        model_id=req.model_id,
        view=req.view,
        query=CubeLoadQuery(
            measures=[f"{req.view}.{m.name}" for m in overlay],
            dimensions=req.dimensions,
            filters=req.filters,
            time_dimensions=[
                CubeTimeDimension(
                    dimension=req.time_dimension, date_range=[first.isoformat(), last.isoformat()]
                )
            ],
            limit=req.limit,
        ),
        overlay=QueryOverlay(measures=overlay),
        post=PostProcess(calculations=calculations, order=[(order, "desc")]),
    )


def _chain(source: str, names: list[str]) -> list[tuple[str, str | None, str]]:

    links: list[tuple[str, str | None, str]] = [("x_f1", None, names[0])]
    for i in range(1, len(names)):
        links.append((f"x_f{i + 1}", f"x_f{i}", f"{names[i]}/{names[i - 1]}"))
    links.append(("x", f"x_f{len(names)}", f"{source}/{names[-1]}"))
    return links


def _lmdi(view: str, links: list[tuple[str, str | None, str]]) -> list[PostCalculation]:

    prefixes = [top for top, _, _ in links]
    cells = [f'"{view}.{p}_{period}"' for p in prefixes for period in ("cur", "prev")]

    valid = " AND ".join(f"coalesce({c} > 0, false)" for c in cells)

    def ln(column: str) -> str:
        return f'ln(CAST("{view}.{column}" AS DOUBLE))'

    def change(prefix: str) -> str:
        return f"({ln(prefix + '_cur')} - {ln(prefix + '_prev')})"

    v1, v0 = f'CAST("{view}.x_cur" AS DOUBLE)', f'CAST("{view}.x_prev" AS DOUBLE)'
    weight = (
        f"CASE WHEN NOT ({valid}) THEN NULL "
        f"WHEN {ln('x_cur')} = {ln('x_prev')} THEN {v1} "
        f"ELSE ({v1} - {v0}) / {change('x')} END"
    )
    calculations = [
        PostCalculation(name="x_c4", label="对数平均权重（LMDI）", sql=weight, whole_column=False)
    ]
    for j, (top, bottom, label) in enumerate(links):
        delta = change(top) if bottom is None else f"({change(top)} - {change(bottom)})"
        calculations.append(
            PostCalculation(
                name=f"x_c{5 + j}",
                label=f"{label}贡献",
                sql=f'CASE WHEN "x_c4" IS NULL THEN NULL ELSE "x_c4" * {delta} END',
                whole_column=False,
            )
        )
    return calculations


def _compile_ratio(
    req: CompareRequest, agg_types: Mapping[str, str], labels: Mapping[str, str]
) -> tuple[NativeQueryRequest, list[str]]:
    assert req.ratio is not None
    view, time_dimension = req.view, _short(req.time_dimension)
    num, den = _short(req.ratio.numerator), _short(req.ratio.denominator)
    numerator, denominator = _label(labels, num), _label(labels, den)
    num_agg = _additive(req.ratio.numerator, agg_types, "比率拆解")
    den_agg = _additive(req.ratio.denominator, agg_types, "比率拆解")
    overlay = [
        _span("x_n1", f"本期·{numerator}", num, num_agg, time_dimension, req.current),
        _span("x_n0", f"对比期·{numerator}", num, num_agg, time_dimension, req.previous),
        _span("x_d1", f"本期·{denominator}", den, den_agg, time_dimension, req.current),
        _span("x_d0", f"对比期·{denominator}", den, den_agg, time_dimension, req.previous),
    ]
    n1, n0, d1, d0 = (f'coalesce("{view}.{n}", 0)' for n in ("x_n1", "x_n0", "x_d1", "x_d0"))

    def calc(name: str, label: str, sql: str, whole: bool = False) -> PostCalculation:
        return PostCalculation(name=name, label=label, sql=sql, whole_column=whole)

    calculations = [
        calc("x_c10", "本期比率", f"shuzi_div({n1}, {d1})"),
        calc("x_c11", "对比期比率", f"shuzi_div({n0}, {d0})"),
        calc("x_c12", "比率差值", '"x_c10" - "x_c11"'),
    ]
    notes = [
        f"比率 = {numerator} / {denominator}（平台按十进制算，截断到 12 位小数）；"
        "分母为 0 或没有数据时比率为空"
    ]
    if not req.dimensions:
        return _compiled(req, overlay, calculations, order="x_c12"), notes

    def dbl(column: str) -> str:
        return f"CAST({column} AS DOUBLE)"

    def total(column: str) -> str:
        return f"SUM({dbl(column)}) OVER ()"

    r1 = (
        f"(CASE WHEN {d1} <> 0 THEN {dbl(n1)} / {dbl(d1)} "
        f"WHEN {d0} <> 0 THEN {dbl(n0)} / {dbl(d0)} ELSE 0 END)"
    )
    r0 = (
        f"(CASE WHEN {d0} <> 0 THEN {dbl(n0)} / {dbl(d0)} "
        f"WHEN {d1} <> 0 THEN {dbl(n1)} / {dbl(d1)} ELSE 0 END)"
    )
    w1, w0 = f"({dbl(d1)} / {total(d1)})", f"({dbl(d0)} / {total(d0)})"
    big_r1 = f"({total(n1)} / {total(d1)})"

    undefined = (
        f"SUM({d1}) OVER () = 0 OR SUM({d0}) OVER () = 0 OR {total(d1)} = 0 OR {total(d0)} = 0"
    )

    def effect(expr: str) -> str:
        value = f"(CASE WHEN {undefined} THEN NULL ELSE {expr} END)"
        return (
            f"CASE WHEN abs({value}) >= 1e25 THEN error('{_TOO_BIG}') "
            f"ELSE CAST({value} AS DECIMAL(38,12)) END"
        )

    calculations += [
        calc("x_c13", "本期分母占比", f"shuzi_div({d1}, SUM({d1}) OVER ())", True),
        calc("x_c14", "对比期分母占比", f"shuzi_div({d0}, SUM({d0}) OVER ())", True),
        calc("x_c15", "结构效应", effect(f"({w1} - {w0}) * ({r1} - {big_r1})"), True),
        calc("x_c16", "比率效应", effect(f"{w0} * ({r1} - {r0})"), True),
        calc("x_c17", "合计效应", '"x_c15" + "x_c16"', True),
        calc("x_c18", "整体本期比率", f"shuzi_div(SUM({n1}) OVER (), SUM({d1}) OVER ())", True),
        calc("x_c19", "整体对比期比率", f"shuzi_div(SUM({n0}) OVER (), SUM({d0}) OVER ())", True),
        calc("x_c20", "整体比率变化", '"x_c18" - "x_c19"', True),
        calc("x_c21", "合计效应绝对值", 'abs("x_c17")', True),
    ]
    notes.append(
        "比率拆解：w = 该组分母 / 全部分母（各期各自算），R1 = 整体本期比率。结构效应 x_c15 = "
        "(本期 w − 对比期 w)·(本期比率 − R1)：份额变大且比率高于整体的组为正、低于整体的组为负；"
        "比率效应 x_c16 = 对比期 w·(本期比率 − 对比期比率)。所有组的两种效应加起来 = 整体比率"
        "变化 x_c20。效应按浮点算再落回 12 位小数，合计与 x_c20 的差约为比率大小的 1e-15 倍"
        "（再加 1e-12 的截断）。某组某期分母为 0 或没有数据时那一期的权重是 0，缺的比率用另一期的"
        "代替；某期分母合计为 0 时整体比率和两种效应都为空"
    )
    return _compiled(req, overlay, calculations, order="x_c21"), notes


_TOO_BIG = "比率拆解的效应超过 1e25，十进制放不下：比率太大，请换更大的分母单位或缩小范围"


def result_notes(req: CompareRequest, rows: list[dict[str, object]]) -> list[str]:

    notes: list[str] = []
    if req.factors:
        empty = sum(1 for row in rows if row.get("x_c4") is None)
        if empty:
            scope = "整体" if not req.dimensions else f"有 {empty} 行"
            notes.append(
                f"{scope}的因子贡献为空：某一期的度量或因子 ≤0 或没有数据，对数（LMDI）没有定义，"
                "这些行只看差值 x_c0"
            )
    if req.ratio is not None and req.dimensions:
        view = req.view
        leaked = sum(
            1
            for row in rows
            for n, d in (("x_n1", "x_d1"), ("x_n0", "x_d0"))
            if _nonzero(row.get(f"{view}.{n}")) and not _nonzero(row.get(f"{view}.{d}"))
        )
        overall = rows[0] if rows else {}
        if any(key in overall and overall[key] is None for key in ("x_c18", "x_c19")):
            notes.append(
                "有一期分母合计为 0 或没有数据：整体比率没有定义，结构效应、比率效应都为空，"
                "只看各组自己的比率 x_c10 / x_c11"
            )
        if leaked:
            notes.append(
                f"有 {leaked} 处分母为 0 或没有数据、分子却不为 0：这部分分子算进了整体比率，"
                "却进不了结构 / 比率效应，两种效应之和与整体比率变化会差这一部分"
            )
    return notes


def _nonzero(value: object) -> bool:
    if value is None:
        return False
    try:
        return Decimal(str(value)) != 0
    except InvalidOperation:
        return False


def compile_date_ranges(
    request: NativeQueryRequest, agg_types: dict[str, str]
) -> tuple[NativeQueryRequest, list[dict[str, object]], list[str]]:

    query = request.query
    compared = [t for t in query.time_dimensions if t.compare_date_range]
    if len(compared) != 1:
        raise InvalidRequestError("compareDateRange 只能写在一个时间维度上")
    clock = compared[0]
    if clock.granularity is not None:
        raise InvalidRequestError(
            "compareDateRange 不能同时带 granularity：各段的日期不同，按粒度分行会对不齐。"
            "去掉 granularity 比各段合计；要按月逐段对比用 cube_compare 或分段各查一次"
        )
    if request.overlay is not None or request.post is not None:
        raise InvalidRequestError("compareDateRange 不能和 overlay / post 一起用")
    if not query.measures:
        raise InvalidRequestError("compareDateRange 至少要一个度量")
    view = request.view
    time_dimension = _short(clock.dimension)
    spans = [
        CompareSpan(start=date.fromisoformat(a), end=date.fromisoformat(b))
        for a, b in clock.compare_date_range or []
    ]
    overlay: list[OverlayMeasure] = []
    columns: list[dict[str, str]] = [{} for _ in spans]
    renamed: dict[str, str] = {}
    for j, measure in enumerate(query.measures):
        source = _short(measure)
        agg_type = agg_types.get(source)
        if agg_type is None:
            raise InvalidRequestError(f"度量不存在或无权查看：{measure}")
        aggregation = AGGREGATIONS.get(agg_type)
        if aggregation is None:
            kind = "计算指标" if agg_type == "number" else f"聚合方式 {agg_type}"
            raise InvalidRequestError(f"{measure} 是{kind}，不能分段对比：改为对比它的组成度量")
        for i, span in enumerate(spans):
            name = f"x_p{i + 1}_{source}" if len(source) <= 90 else f"x_p{i + 1}_m{j}"
            overlay.append(
                _span(
                    name,
                    f"{span.start.isoformat()}~{span.end.isoformat()}",
                    source,
                    aggregation,
                    time_dimension,
                    span,
                )
            )
            columns[i][measure] = f"{view}.{name}"
            if i == 0:
                renamed[measure] = f"{view}.{name}"
    notes: list[str] = []
    order = []
    for member, direction in query.order:
        if member in renamed:
            order.append((renamed[member], direction))
            notes.append(f"按 {member} 排序换成了按第 1 段（{renamed[member]}）排序")
        else:
            order.append((member, direction))
    first = min(span.start for span in spans)
    last = max(span.end for span in spans)
    compiled = request.model_copy(
        update={
            "query": query.model_copy(
                update={
                    "measures": [f"{view}.{m.name}" for m in overlay],
                    "time_dimensions": [
                        CubeTimeDimension(
                            dimension=clock.dimension,
                            date_range=[first.isoformat(), last.isoformat()],
                        )
                        if t is clock
                        else t
                        for t in query.time_dimensions
                    ],
                    "order": order,
                    "compare_shape": None,
                }
            ),
            "overlay": QueryOverlay(measures=overlay),
            "cursor": None,
        }
    )
    periods: list[dict[str, object]] = [
        {"dateRange": [span.start.isoformat(), span.end.isoformat()], "columns": columns[i]}
        for i, span in enumerate(spans)
    ]

    return NativeQueryRequest.model_validate(compiled.model_dump(by_alias=True)), periods, notes


__all__ = ["compile_compare", "compile_date_ranges", "result_notes"]
