from __future__ import annotations

import uuid
from datetime import date
from typing import Any

import yaml

from modules.demo import data
from modules.demo.definitions import AsCodeFile

VAL, TRD, NAV = "valuation_overview", "trading_overview", "nav_overview"
FOLDERS = {"valuation": "估值分析", "trading": "交易分析", "nav": "组合净值"}


def fid(view: str, member: str) -> str:
    return f"{view}_{member}"


def query(
    view: str,
    model: str,
    dims: list[str],
    metrics: list[str],
    *,
    sorts: list[tuple[str, bool]] | tuple[()] = (),
    limit: int = 500,
    filters: dict[str, Any] | None = None,
) -> dict[str, Any]:
    return {
        "exploreName": f"{model}__{view}",
        "dimensions": [fid(view, d) for d in dims],
        "metrics": [fid(view, m) for m in metrics],
        "filters": filters or {},
        "sorts": [{"fieldId": fid(view, f), "descending": desc} for f, desc in sorts],
        "limit": limit,
        "tableCalculations": [],
    }


def date_equals(view: str, member: str, day: date) -> dict[str, Any]:
    return {
        "dimensions": {
            "id": "f1",
            "and": [
                {
                    "id": "r1",
                    "target": {"fieldId": f"{fid(view, member)}_day"},
                    "operator": "equals",
                    "values": [day.isoformat()],
                }
            ],
        }
    }


def where(view: str, rules: list[tuple[str, str, str]]) -> dict[str, Any]:

    return {
        "dimensions": {
            "id": "f1",
            "and": [
                {
                    "id": f"r{index}",
                    "target": {"fieldId": fid(view, member)},
                    "operator": operator,
                    "values": [value],
                }
                for index, (member, operator, value) in enumerate(rules, 1)
            ],
        }
    }


def cartesian(
    view: str,
    x: str,
    ys: list[str],
    kind: str = "bar",
    *,
    flip: bool = False,
    pivot: bool = False,
    stack: bool = False,
    pivot_field: str | None = None,
    pivot_values: list[str] | None = None,
    y_min: str | None = None,
) -> dict[str, Any]:

    series: list[dict[str, Any]] = []
    if pivot and pivot_field and pivot_values:
        for y in ys:
            for value in pivot_values:
                series.append(
                    {
                        "type": kind,
                        "encode": {
                            "xRef": {"field": fid(view, x)},
                            "yRef": {
                                "field": fid(view, y),
                                "pivotValues": [{"field": fid(view, pivot_field), "value": value}],
                            },
                        },
                        **({"stack": "total"} if stack else {}),
                    }
                )
    elif not pivot:
        series = [
            {
                "type": kind,
                "encode": {"xRef": {"field": fid(view, x)}, "yRef": {"field": fid(view, y)}},
                **({"stack": "total"} if stack else {}),
            }
            for y in ys
        ]
    echarts: dict[str, Any] = {
        "series": series,
        "grid": {
            "containLabel": True,
            "top": "28px",
            "bottom": "20px",
            "left": "0px",
            "right": "20px",
        },
        "axisLabelFontSize": 13,
        "axisTitleFontSize": 13,
    }
    if y_min is not None:
        echarts["yAxis"] = [{"min": y_min}]
    return {
        "type": "cartesian",
        "config": {
            "layout": {
                "xField": fid(view, x),
                "yField": [fid(view, y) for y in ys],
                **({"flipAxes": True} if flip else {}),
            },
            "eChartsConfig": echarts,
        },
    }


_UNITS: dict[str, tuple[str, int]] = {
    "gla_total": ("平方米", 0),
    "leased_total": ("平方米", 0),
    "new_signed_total": ("平方米", 0),
    "renewed_total": ("平方米", 0),
    "expired_total": ("平方米", 0),
    "lease_area_total": ("平方米", 0),
    "lease_count": ("份", 0),
    "wale_years": ("年", 2),
    "avg_rent": ("元/平方米", 2),
    "dpi": ("倍", 2),
    "rvpi": ("倍", 2),
    "tvpi": ("倍", 2),
    "project_count": ("个", 0),
    "gfa_total": ("平方米", 0),
    "pre_leased_total": ("平方米", 0),
    "project_gfa_total": ("平方米", 0),
    "electricity_total": ("千瓦时", 0),
    "grid_total": ("千瓦时", 0),
    "solar_total": ("千瓦时", 0),
    "solar_self_total": ("千瓦时", 0),
    "water_total": ("立方米", 0),
    "carbon_total": ("吨", 1),
    "energy_intensity": ("千瓦时/平方米", 2),
    "carbon_intensity": ("千克/平方米", 2),
    "park_count": ("个", 0),
    "solar_kw_total": ("千瓦", 0),
    "certified_gla": ("平方米", 0),
    "avg_response_minutes": ("分钟", 1),
    "avg_resolve_hours": ("小时", 1),
    "satisfaction_avg": ("分", 2),
    "headcount_total": ("人", 0),
    "handled_total": ("单", 0),
    "per_head": ("单/人", 1),
}


def _display_query(model: str, view: str, q: dict[str, Any]) -> dict[str, Any]:

    from modules.demo import (
        budget,
        definitions,
        develop,
        esg,
        finance,
        fund,
        investor,
        leasing,
        sales,
        service,
    )

    draft = next(
        (
            item
            for item in [
                *definitions.MODELS,
                *sales.MODELS,
                *finance.MODELS,
                *leasing.MODELS,
                *budget.MODELS,
                *fund.MODELS,
                *develop.MODELS,
                *esg.MODELS,
                *service.MODELS,
                *investor.MODELS,
            ]
            if item.id == model
        ),
        None,
    )
    if draft is None:
        return q
    cubes = {item["name"]: item for item in draft.native["cubes"]}
    view_spec = next(item for item in draft.native["views"] if item["name"] == view)
    members = {}
    for part in view_spec["cubes"]:
        cube = cubes[part["join_path"].split(".")[-1]]
        fields = {
            item["name"]: item for item in [*cube.get("dimensions", []), *cube.get("measures", [])]
        }
        for included in part["includes"]:
            name = included if isinstance(included, str) else included["name"]
            alias = name if isinstance(included, str) else included.get("alias", name)
            members[alias] = fields[name]

    metric_overrides = {}
    for field in q["metrics"]:
        name = field.removeprefix(f"{view}_")
        member = members[name]
        format_: dict[str, Any] = {"type": "number", "round": 2}
        if member.get("format") == "percent":
            format_ = {"type": "percent", "round": 2}
        elif member.get("format") == "currency":
            if name not in {"average_order_value", "avg_price"}:
                format_["compact"] = (
                    "wan" if model.startswith(("demo_sales_", "demo_finance_")) else "baiwan"
                )
            format_["suffix"] = "元"
        elif name in {"nav_avg", "nav_max"}:
            format_["round"] = 4
        elif name in _UNITS:
            unit, digits = _UNITS[name]
            format_ = {"type": "number", "round": digits, "suffix": unit}
        elif member["type"] in {"count", "count_distinct"} or name in {
            "items_sold",
            "items_returned",
        }:
            format_["round"] = 0
            suffix = {
                "order_count": "单",
                "trade_count": "笔",
                "holding_count": "笔",
                "asset_count": "只",
                "items_sold": "件",
                "items_returned": "件",
            }.get(name)
            if suffix:
                format_["suffix"] = suffix
        metric_overrides[field] = {"formatOptions": format_}

    dimension_overrides = {}
    for field in q["dimensions"]:
        name = field.removeprefix(f"{view}_")
        base, _, grain = name.rpartition("_")
        member = members.get(name, members.get(base, {}))
        if member.get("type") == "time":
            dimension_overrides[field] = {
                "formatOptions": {
                    "type": "date",
                    "timeInterval": (
                        grain.upper() if grain in {"month", "quarter", "year"} else "DAY"
                    ),
                }
            }
    return {
        **q,
        "metricOverrides": {**metric_overrides, **q.get("metricOverrides", {})},
        "dimensionOverrides": {**dimension_overrides, **q.get("dimensionOverrides", {})},
    }


def chart(
    name: str,
    folder: str,
    model: str,
    view: str,
    q: dict[str, Any],
    chart_config: dict[str, Any],
    *,
    pivot: str | None = None,
    description: str = "",
) -> AsCodeFile:
    q = _display_query(model, view, q)
    if chart_config["type"] == "big_number":
        chart_config = {
            **chart_config,
            "config": {
                **chart_config["config"],
                "showBigNumberLabel": False,
                "showTableNamesInLabel": False,
            },
        }
    config: dict[str, Any] = {
        "tableName": f"{model}__{view}",
        "metricQuery": q,
        "chartConfig": chart_config,
        "tableConfig": {"columnOrder": [*q["dimensions"], *q["metrics"]]},
    }
    if pivot:
        config["pivotConfig"] = {"columns": [fid(view, pivot)]}
    body = {
        "version": 1,
        "type": "chart",
        "name": name,
        **({"description": description} if description else {}),
        "model": model,
        "view": view,
        "config": config,
    }
    return AsCodeFile(
        path=f"{folder}/{name}.chart.yml",
        content=yaml.safe_dump(body, allow_unicode=True, sort_keys=False),
    )


def tile(
    chart_path: str, x: int, y: int, w: int, h: int, tile_id: str, title: str = ""
) -> dict[str, Any]:
    return {
        "uuid": tile_id,
        "type": "saved_chart",
        "x": x,
        "y": y,
        "w": w,
        "h": h,
        "tabUuid": None,
        "properties": {"chartPath": chart_path, "title": title, "hideTitle": False},
    }


def markdown(text: str, x: int, y: int, w: int, h: int, tile_id: str) -> dict[str, Any]:
    return {
        "uuid": tile_id,
        "type": "markdown",
        "x": x,
        "y": y,
        "w": w,
        "h": h,
        "tabUuid": None,
        "properties": {"title": "说明", "content": text},
    }


def dashboard(
    name: str,
    tiles: list[dict[str, Any]],
    filters: list[dict[str, Any]] | None = None,
    *,
    description: str = "演示数据",
) -> AsCodeFile:
    body = {
        "version": 1,
        "type": "dashboard",
        "name": name,
        "tiles": tiles,
        "settings": {
            "filters": {"dimensions": filters or [], "metrics": [], "tableCalculations": []},
            "tabs": [],
            "description": description,
        },
    }
    return AsCodeFile(
        path=f"{name}.dashboard.yml",
        content=yaml.safe_dump(body, allow_unicode=True, sort_keys=False),
    )


def files(today: date) -> list[AsCodeFile]:
    last = data.month_ends(today)[-1]
    vm, tm, nm = "demo_valuation", "demo_trading", "demo_nav"
    f_val, f_trd, f_nav = (FOLDERS[k] for k in ("valuation", "trading", "nav"))
    at_last = date_equals(VAL, "valuation_date", last)
    charts = [
        chart(
            "总市值",
            f_val,
            vm,
            VAL,
            query(VAL, vm, [], ["market_value_total"], filters=at_last),
            {
                "type": "big_number",
                "config": {
                    "label": f"{last.isoformat()} 总市值",
                    "selectedField": fid(VAL, "market_value_total"),
                },
            },
            description="最近一个月末的全部持仓市值",
        ),
        chart(
            "总浮动盈亏",
            f_val,
            vm,
            VAL,
            query(VAL, vm, [], ["unrealized_pnl_total"], filters=at_last),
            {
                "type": "big_number",
                "config": {"label": "浮动盈亏", "selectedField": fid(VAL, "unrealized_pnl_total")},
            },
        ),
        chart(
            "资产类别市值",
            f_val,
            vm,
            VAL,
            query(
                VAL,
                vm,
                ["asset_class"],
                ["market_value_total", "cost_total"],
                filters=at_last,
                sorts=[("market_value_total", True)],
            ),
            cartesian(VAL, "asset_class", ["market_value_total", "cost_total"]),
            description="各类资产的市值与成本对比",
        ),
        chart(
            "市值与成本趋势",
            f_val,
            vm,
            VAL,
            query(
                VAL,
                vm,
                ["valuation_date_month"],
                ["market_value_total", "cost_total", "unrealized_pnl_total"],
                sorts=[("valuation_date_month", False)],
            ),
            cartesian(
                VAL,
                "valuation_date_month",
                ["market_value_total", "cost_total", "unrealized_pnl_total"],
                "line",
            ),
        ),
        chart(
            "信用评级分布",
            f_val,
            vm,
            VAL,
            query(
                VAL,
                vm,
                ["rating"],
                ["market_value_total"],
                filters=at_last,
                sorts=[("market_value_total", True)],
            ),
            {
                "type": "pie",
                "config": {
                    "groupFieldIds": [fid(VAL, "rating")],
                    "metricId": fid(VAL, "market_value_total"),
                    "isDonut": True,
                    "showPercentage": True,
                },
            },
        ),
        chart(
            "行业市值",
            f_val,
            vm,
            VAL,
            query(
                VAL,
                vm,
                ["sector"],
                ["market_value_total"],
                filters=at_last,
                sorts=[("market_value_total", True)],
            ),
            cartesian(VAL, "sector", ["market_value_total"], flip=True),
        ),
        chart(
            "组合持仓盈亏",
            f_val,
            vm,
            VAL,
            query(
                VAL,
                vm,
                ["region_name", "manager_name", "portfolio"],
                ["market_value_total", "unrealized_pnl_total", "pnl_ratio", "asset_count"],
                filters=at_last,
                sorts=[("region_name", False), ("market_value_total", True)],
            ),
            {"type": "table", "config": {"showColumnCalculation": True, "showTableNames": False}},
            description="持仓 → 资产 → 组合 → 管理人 → 区域；"
            "按区域、管理人和组合查看持仓规模与盈亏。",
        ),
        chart(
            "月度成交金额",
            f_trd,
            tm,
            TRD,
            query(
                TRD,
                tm,
                ["trade_date_month", "side"],
                ["trade_amount_total"],
                sorts=[("trade_date_month", False)],
            ),
            cartesian(TRD, "trade_date_month", ["trade_amount_total"], pivot=True, stack=True),
            pivot="side",
        ),
        chart(
            "券商成交排名",
            f_trd,
            tm,
            TRD,
            query(
                TRD,
                tm,
                ["counterparty"],
                ["trade_amount_total", "trade_count"],
                limit=10,
                sorts=[("trade_amount_total", True)],
            ),
            cartesian(TRD, "counterparty", ["trade_amount_total"], flip=True),
        ),
        chart(
            "资产类别成交明细",
            f_trd,
            tm,
            TRD,
            query(
                TRD,
                tm,
                ["asset_class", "side"],
                ["trade_amount_total", "trade_count", "fee_total"],
                sorts=[("asset_class", False)],
            ),
            {"type": "table", "config": {"showColumnCalculation": True}},
        ),
        chart(
            "组合净值走势",
            f_nav,
            nm,
            NAV,
            query(
                NAV, nm, ["nav_date_day", "portfolio"], ["nav_avg"], sorts=[("nav_date_day", False)]
            ),
            cartesian(
                NAV,
                "nav_date_day",
                ["nav_avg"],
                "line",
                pivot=True,
                pivot_field="portfolio",
                pivot_values=data.PORTFOLIOS,
                y_min="0.95",
            ),
            pivot="portfolio",
        ),
        chart(
            "组合资产规模",
            f_nav,
            nm,
            NAV,
            query(
                NAV,
                nm,
                ["nav_date_month", "portfolio"],
                ["aum_avg"],
                sorts=[("nav_date_month", False)],
            ),
            cartesian(
                NAV,
                "nav_date_month",
                ["aum_avg"],
                "line",
                pivot=True,
                pivot_field="portfolio",
                pivot_values=data.PORTFOLIOS,
            ),
            pivot="portfolio",
        ),
    ]
    p = lambda folder, name: f"{folder}/{name}"  # noqa: E731
    ids = {
        n: str(uuid.uuid5(uuid.NAMESPACE_URL, f"shuzi-demo/tile/{n}"))
        for n in [
            "note1",
            "mv",
            "pnl",
            "cls",
            "trend",
            "pie",
            "sector",
            "table",
            "amt",
            "rank",
            "detail",
            "navline",
            "aum",
            "note2",
            "note3",
        ]
    }
    portfolio_filter = {
        "id": str(uuid.uuid5(uuid.NAMESPACE_URL, "shuzi-demo/filter/portfolio")),
        "label": "组合",
        "target": {"fieldId": fid(VAL, "portfolio"), "tableName": VAL},
        "operator": "equals",
        "values": [],
        "tileTargets": {
            ids[k]: {"fieldId": fid(VAL, "portfolio"), "tableName": VAL}
            for k in ("cls", "pie", "sector", "table", "mv", "pnl", "trend")
        },
    }
    dashboards = [
        dashboard(
            "估值总览",
            [
                tile(p(f_val, "总市值"), 0, 0, 12, 2, ids["mv"]),
                tile(p(f_val, "总浮动盈亏"), 12, 0, 12, 2, ids["pnl"]),
                tile(p(f_val, "资产类别市值"), 0, 2, 12, 3, ids["cls"]),
                tile(p(f_val, "信用评级分布"), 12, 2, 12, 3, ids["pie"]),
                tile(p(f_val, "市值与成本趋势"), 24, 0, 12, 5, ids["trend"]),
                tile(p(f_val, "行业市值"), 0, 5, 12, 4, ids["sector"]),
                tile(p(f_val, "组合持仓盈亏"), 12, 5, 24, 4, ids["table"]),
            ],
            [portfolio_filter],
            description=f"演示数据 · {last:%Y-%m}月末持仓，金额单位为百万元；趋势覆盖近12个月。",
        ),
        dashboard(
            "交易总览",
            [
                tile(p(f_trd, "月度成交金额"), 0, 0, 24, 4, ids["amt"]),
                tile(p(f_trd, "券商成交排名"), 24, 0, 12, 4, ids["rank"]),
                tile(p(f_trd, "资产类别成交明细"), 0, 4, 36, 5, ids["detail"]),
            ],
            description="近一年1500笔示例买卖流水，成交金额与手续费单位为百万元。",
        ),
        dashboard(
            "净值总览",
            [
                tile(p(f_nav, "组合净值走势"), 0, 0, 18, 8, ids["navline"]),
                tile(p(f_nav, "组合资产规模"), 18, 0, 18, 8, ids["aum"]),
            ],
            description="三个组合近半年的日度净值与规模；单位净值保留4位小数，规模单位为百万元。",
        ),
    ]
    return [*charts, *dashboards]
