from __future__ import annotations

import random
from datetime import date
from decimal import Decimal
from functools import lru_cache
from typing import Any
from uuid import NAMESPACE_URL, uuid5

from contracts.dataset import DatasetSpec
from contracts.semantic_model import CubeBinding, SemanticModelDraft
from modules.demo import realestate, reports
from modules.demo.data import month_ends
from modules.demo.definitions import AsCodeFile, DemoDataset, col, dim, measure, money

KEY = "service"
SPACE_NAME = "演示 · 物业服务工单"
DASHBOARD_NAMES = ("服务效率总览", "SLA 与满意度")
ORDERS, STAFFING = "order_overview", "staffing_overview"
MODEL_IDS = {ORDERS: "demo_service_orders", STAFFING: "demo_service_staffing"}
HOURS = Decimal("0.1")

_CATEGORIES = {
    "设备维修": ("工程", Decimal(8)),
    "水电": ("工程", Decimal(4)),
    "消防": ("工程", Decimal(6)),
    "保洁": ("综合服务", Decimal(2)),
    "安保": ("综合服务", Decimal("1.5")),
    "绿化": ("综合服务", Decimal(6)),
    "其他": ("综合服务", Decimal(3)),
}
_WEIGHTS = (24, 18, 6, 18, 10, 8, 16)

_PRIORITIES = {
    "紧急": (15, Decimal("0.35"), Decimal(4)),
    "高": (40, Decimal("0.6"), Decimal(12)),
    "普通": (90, Decimal(1), Decimal(48)),
}

_CHANNEL_SPEED = {
    "小程序": Decimal("0.45"),
    "电话": Decimal("1.0"),
    "现场": Decimal("0.8"),
    "巡检": Decimal("1.1"),
}
_TEAM_TYPES = ("工程", "综合服务")

_TEAM_SHARE = {"工程": Decimal("0.48"), "综合服务": Decimal("0.52")}


@lru_cache(maxsize=8)
def _world(today: date) -> tuple[list[dict[str, Any]], ...]:
    months = month_ends(today, realestate.MONTHS)
    teams, orders, team_months = [], [], []
    for p_index, park in enumerate(realestate.parks(today)):
        crew = {}
        for t_index, kind in enumerate(_TEAM_TYPES, 1):
            team_id = f"sv_team_{p_index + 1:02d}{t_index}"
            crew[kind] = team_id
            teams.append(
                {
                    "team_id": team_id,
                    "team_name": f"{park['park_name']}{kind}班组",
                    "team_type": kind,
                    "park_id": park["park_id"],
                }
            )

        volume = int(park["gla_sqm"] / 1500)
        efficiency = (
            Decimal(random.Random(f"{realestate.SEED}/service-park/{p_index}").randint(85, 125))
            / 100
        )

        staff = {kind: max(2, round(volume * share / 20)) for kind, share in _TEAM_SHARE.items()}
        for step, month in enumerate(months):
            rng = random.Random(f"{realestate.SEED}/service/{park['park_id']}/{month}")
            progress = Decimal(step) / (len(months) - 1)
            online = Decimal("0.25") + Decimal("0.5") * progress

            pace = efficiency * (Decimal("2.2") - Decimal("1.0") * progress)
            handled = {kind: 0 for kind in _TEAM_TYPES}
            for number in range(1, volume + rng.randint(-3, 4) + 1):
                category = rng.choices(list(_CATEGORIES), _WEIGHTS)[0]
                kind, base_hours = _CATEGORIES[category]
                priority = rng.choices(list(_PRIORITIES), (1, 3, 8))[0]
                minutes, factor, sla = _PRIORITIES[priority]
                channel = (
                    "小程序"
                    if rng.random() < float(online)
                    else rng.choices(("电话", "现场", "巡检"), (40, 35, 25))[0]
                )
                response = int(
                    minutes
                    * _CHANNEL_SPEED[channel]
                    * (1 - Decimal("0.01") * step)
                    * Decimal(rng.randint(50, 160))
                    / 100
                )
                resolve = (
                    base_hours * factor * pace * Decimal(rng.randint(40, 260)) / 100
                ).quantize(HOURS)
                met = resolve <= sla
                rated = rng.random() < (0.7 if channel == "小程序" else 0.3)
                score = (
                    rng.choices((5, 4, 3), (60, 30, 10))[0]
                    if met
                    else rng.choices((4, 3, 2, 1), (20, 40, 30, 10))[0]
                )
                day = date(month.year, month.month, rng.randint(1, month.day))
                handled[kind] += 1
                orders.append(
                    {
                        "order_id": f"sv_{p_index + 1:02d}{month:%Y%m}{number:03d}",
                        "park_id": park["park_id"],
                        "team_id": crew[kind],
                        "created_date": day,
                        "order_month": f"{month:%Y-%m}",
                        "year": str(month.year),
                        "category": category,
                        "priority": priority,
                        "channel": channel,
                        "response_minutes": response,
                        "resolve_hours": resolve,
                        "sla_hours": sla,
                        "sla_met": "是" if met else "否",
                        "first_fix": "是" if rng.random() < 0.85 else "否",
                        "rated": "是" if rated else "否",
                        "satisfaction": score if rated else None,
                    }
                )
            for t_index, kind in enumerate(_TEAM_TYPES):
                cut_from = 6 + (p_index * 2 + t_index) % 12
                cut = max(1, staff[kind] // 4) if step >= cut_from else 0
                team_months.append(
                    {
                        "team_month_id": f"{crew[kind]}_{month:%Y%m}",
                        "month_end": month,
                        "team_id": crew[kind],
                        "park_id": park["park_id"],
                        "headcount": staff[kind] - cut,
                        "handled": handled[kind],
                    }
                )
    return teams, orders, team_months


def parks(today: date) -> list[dict[str, Any]]:
    keep = ("park_id", "park_name", "city", "region", "park_type", "gla_sqm")
    return [{k: row[k] for k in keep} for row in realestate.parks(today)]


def teams(today: date) -> list[dict[str, Any]]:
    return [dict(row) for row in _world(today)[0]]


def orders(today: date) -> list[dict[str, Any]]:
    return [dict(row) for row in _world(today)[1]]


def team_months(today: date) -> list[dict[str, Any]]:
    return [dict(row) for row in _world(today)[2]]


def _spec(id_: str, name: str, key: str, columns: list[dict[str, Any]]) -> DatasetSpec:
    return DatasetSpec(
        id=f"demo_service_{id_}",
        name=f"演示 · {name}",
        description="物业服务工单演示假数据：报修渠道、响应与处理时长、SLA、满意度、班组人数。"
        "园区和其他物流地产演示空间同源。",
        primary_key=[key],
        columns=columns,
        tags=["演示", "物业服务"],
    )


DATASETS: list[DemoDataset] = [
    DemoDataset(
        _spec(
            "parks",
            "园区",
            "park_id",
            [
                col("park_id", "string", "园区编号", nullable=False),
                col("park_name", "string", "园区", nullable=False),
                col("city", "string", "城市", nullable=False),
                col("region", "string", "区域", nullable=False),
                col("park_type", "string", "园区类型", nullable=False),
                money("gla_sqm", "可租面积（平方米）"),
            ],
        ),
        parks,
    ),
    DemoDataset(
        _spec(
            "teams",
            "服务班组",
            "team_id",
            [
                col("team_id", "string", "班组编号", nullable=False),
                col("team_name", "string", "班组", nullable=False),
                col("team_type", "string", "班组类型", nullable=False),
                col("park_id", "string", "园区编号", nullable=False),
            ],
        ),
        teams,
    ),
    DemoDataset(
        _spec(
            "orders",
            "服务工单",
            "order_id",
            [
                col("order_id", "string", "工单编号", nullable=False),
                col("park_id", "string", "园区编号", nullable=False),
                col("team_id", "string", "班组编号", nullable=False),
                col("created_date", "date", "报修日期", nullable=False),
                col("order_month", "string", "报修月份", nullable=False),
                col("year", "string", "年份", nullable=False),
                col("category", "string", "类别", nullable=False),
                col("priority", "string", "优先级", nullable=False),
                col("channel", "string", "报修渠道", nullable=False),
                col("response_minutes", "integer", "首次响应（分钟）", nullable=False),
                money("resolve_hours", "处理时长（小时）"),
                money("sla_hours", "SLA 时限（小时）"),
                col("sla_met", "string", "SLA 达成", nullable=False),
                col("first_fix", "string", "一次修复", nullable=False),
                col("rated", "string", "已评价", nullable=False),
                col("satisfaction", "integer", "满意度（1–5）"),
            ],
        ),
        orders,
    ),
    DemoDataset(
        _spec(
            "team_months",
            "班组月度人数与处理量",
            "team_month_id",
            [
                col("team_month_id", "string", "班组月度编号", nullable=False),
                col("month_end", "date", "月末", nullable=False),
                col("team_id", "string", "班组编号", nullable=False),
                col("park_id", "string", "园区编号", nullable=False),
                col("headcount", "integer", "班组人数", nullable=False),
                col("handled", "integer", "当月处理工单", nullable=False),
            ],
        ),
        team_months,
    ),
]


def _count(name: str, title: str, condition: str | None = None) -> dict[str, Any]:
    if condition is None:
        return measure(name, "count", title)
    return measure(name, "count", title, filters=[{"sql": condition}])


def _ratio(name: str, title: str, sql: str, *, percent: bool = True) -> dict[str, Any]:
    return measure(name, "number", title, sql=sql, format="percent" if percent else "number")


PARK_CUBE: dict[str, Any] = {
    "name": "service_park",
    "title": "园区",
    "dimensions": [
        dim("park_id", "string", "园区编号", key=True),
        dim("park_name", "string", "园区"),
        dim("city", "string", "城市"),
        dim("region", "string", "区域"),
        dim("park_type", "string", "园区类型"),
    ],
}
TEAM_CUBE: dict[str, Any] = {
    "name": "service_team",
    "title": "服务班组",
    "dimensions": [
        dim("team_id", "string", "班组编号", key=True),
        dim("team_name", "string", "班组"),
        dim("team_type", "string", "班组类型"),
    ],
}
_PARK_FIELDS = ["park_name", "city", "region", "park_type"]
_TEAM_FIELDS = ["team_name", "team_type"]
_ORDER_METRICS = [
    _count("order_count", "工单量"),
    measure(
        "avg_response_minutes", "avg", "平均首次响应（分钟）", "response_minutes", format="number"
    ),
    measure("avg_resolve_hours", "avg", "平均处理时长（小时）", "resolve_hours", format="number"),
    _count("sla_met_count", "SLA 达成工单", "{CUBE}.\"sla_met\" = '是'"),
    _ratio(
        "sla_rate",
        "SLA 达成率",
        "ROUND(CAST({sla_met_count} AS NUMERIC) / NULLIF({order_count}, 0), 4)",
    ),
    _count("first_fix_count", "一次修复工单", "{CUBE}.\"first_fix\" = '是'"),
    _ratio(
        "first_fix_rate",
        "一次修复率",
        "ROUND(CAST({first_fix_count} AS NUMERIC) / NULLIF({order_count}, 0), 4)",
    ),
    measure(
        "satisfaction_avg",
        "avg",
        "平均满意度（已评价）",
        "satisfaction",
        format="number",
        filters=[{"sql": "{CUBE}.\"rated\" = '是'"}],
    ),
    _count("online_count", "小程序报修工单", "{CUBE}.\"channel\" = '小程序'"),
    _ratio(
        "online_share",
        "线上报修占比",
        "ROUND(CAST({online_count} AS NUMERIC) / NULLIF({order_count}, 0), 4)",
    ),
]
_STAFFING_METRICS = [
    measure("headcount_total", "sum", "班组人数", "headcount", format="number"),
    measure("handled_total", "sum", "处理工单", "handled", format="number"),
    _ratio(
        "per_head",
        "月人均处理量（单/人）",
        "ROUND({handled_total} / NULLIF({headcount_total}, 0), 2)",
        percent=False,
    ),
]
_HIDDEN = {"sla_met_count", "first_fix_count", "online_count"}


def _join(cube: str) -> dict[str, Any]:
    key = "park_id" if cube == "service_park" else "team_id"
    return {
        "name": cube,
        "relationship": "many_to_one",
        "sql": f'{{CUBE}}."{key}" = {{{cube}}}."{key}"',
    }


def _model(
    view: str, title: str, fact: dict[str, Any], fields: list[str], description: str
) -> SemanticModelDraft:
    native_fact = {k: v for k, v in fact.items() if k != "dataset"}
    return SemanticModelDraft(
        id=MODEL_IDS[view],
        name=f"演示 · {title}",
        timezone="Asia/Shanghai",
        description=description,
        native={
            "cubes": [native_fact, PARK_CUBE, TEAM_CUBE],
            "views": [
                {
                    "name": view,
                    "title": title,
                    "cubes": [
                        {"join_path": fact["name"], "includes": fields},
                        {"join_path": f"{fact['name']}.service_park", "includes": _PARK_FIELDS},
                        {"join_path": f"{fact['name']}.service_team", "includes": _TEAM_FIELDS},
                    ],
                }
            ],
        },
        bindings={
            fact["name"]: CubeBinding(dataset_id=f"demo_service_{fact['dataset']}"),
            "service_park": CubeBinding(dataset_id="demo_service_parks"),
            "service_team": CubeBinding(dataset_id="demo_service_teams"),
        },
    )


MODELS: list[SemanticModelDraft] = [
    _model(
        ORDERS,
        "服务工单",
        {
            "name": "service_order",
            "dataset": "orders",
            "title": "服务工单",
            "dimensions": [
                dim("order_id", "string", "工单编号", key=True),
                dim("created_date", "time", "报修日期"),
                dim("order_month", "string", "报修月份"),
                dim("year", "string", "年份"),
                dim("category", "string", "类别"),
                dim("priority", "string", "优先级"),
                dim("channel", "string", "报修渠道"),
                dim("sla_met", "string", "SLA 达成"),
                dim("first_fix", "string", "一次修复"),
            ],
            "measures": _ORDER_METRICS,
            "joins": [_join("service_park"), _join("service_team")],
        },
        [
            "created_date",
            "order_month",
            "year",
            "category",
            "priority",
            "channel",
            "sla_met",
            "first_fix",
            *[m["name"] for m in _ORDER_METRICS if m["name"] not in _HIDDEN],
        ],
        "服务工单关联园区与班组：工单量、首次响应、处理时长、SLA 达成率、一次修复率、"
        "满意度（只算已评价的）、线上（小程序）报修占比。",
    ),
    _model(
        STAFFING,
        "班组人效",
        {
            "name": "service_team_month",
            "dataset": "team_months",
            "title": "班组月度",
            "dimensions": [
                dim("team_month_id", "string", "班组月度编号", key=True),
                dim("month_end", "time", "月末"),
            ],
            "measures": _STAFFING_METRICS,
            "joins": [_join("service_park"), _join("service_team")],
        },
        ["month_end", *[m["name"] for m in _STAFFING_METRICS]],
        "班组月度人数与处理量：人数是月末存量，跨月不能相加；月人均处理量 = 处理工单 ÷ 人月，"
        "选几个月就是这几个月的月均。",
    ),
]


def files(today: date) -> list[AsCodeFile]:
    last = month_ends(today, realestate.MONTHS)[-1]
    month, year = f"{last:%Y-%m}", str(last.year)

    main, quality = "服务效率", "服务质量"
    od, st = MODEL_IDS[ORDERS], MODEL_IDS[STAFFING]

    def card(name: str, view: str, metric: str, filters: Any) -> AsCodeFile:
        return reports.chart(
            name,
            main,
            MODEL_IDS[view],
            view,
            reports.query(view, MODEL_IDS[view], [], [metric], filters=filters),
            {
                "type": "big_number",
                "config": {"label": name, "selectedField": reports.fid(view, metric)},
            },
        )

    this_month = reports.where(ORDERS, [("order_month", "equals", month)])
    this_year = reports.where(ORDERS, [("year", "equals", year)])
    table = {"type": "table", "config": {"showTableNames": False, "showColumnCalculation": False}}
    by_day = [("created_date_month", False)]
    charts = [
        card("当月工单量", ORDERS, "order_count", this_month),
        card("当月平均响应", ORDERS, "avg_response_minutes", this_month),
        card("当月 SLA 达成率", ORDERS, "sla_rate", this_month),
        card(
            "当月人均处理量",
            STAFFING,
            "per_head",
            reports.date_equals(STAFFING, "month_end", last),
        ),
        reports.chart(
            "线上报修占比趋势",
            main,
            od,
            ORDERS,
            reports.query(ORDERS, od, ["created_date_month"], ["online_share"], sorts=by_day),
            reports.cartesian(ORDERS, "created_date_month", ["online_share"], "line"),
            description="小程序报修工单占全部工单的比例，近 24 个月。",
        ),
        reports.chart(
            "平均响应时长趋势",
            main,
            od,
            ORDERS,
            reports.query(
                ORDERS, od, ["created_date_month"], ["avg_response_minutes"], sorts=by_day
            ),
            reports.cartesian(ORDERS, "created_date_month", ["avg_response_minutes"], "line"),
        ),
        reports.chart(
            "人均处理量趋势",
            main,
            st,
            STAFFING,
            reports.query(
                STAFFING, st, ["month_end_month"], ["per_head"], sorts=[("month_end_month", False)]
            ),
            reports.cartesian(STAFFING, "month_end_month", ["per_head"], "line"),
        ),
        reports.chart(
            "工单类别结构",
            main,
            od,
            ORDERS,
            reports.query(
                ORDERS,
                od,
                ["category"],
                ["order_count"],
                filters=this_year,
                sorts=[("order_count", True)],
            ),
            reports.cartesian(ORDERS, "category", ["order_count"]),
        ),
        reports.chart(
            "各优先级 SLA 达成率",
            quality,
            od,
            ORDERS,
            reports.query(ORDERS, od, ["priority"], ["sla_rate", "order_count"], filters=this_year),
            reports.cartesian(ORDERS, "priority", ["sla_rate"]),
        ),
        reports.chart(
            "满意度趋势",
            quality,
            od,
            ORDERS,
            reports.query(ORDERS, od, ["created_date_month"], ["satisfaction_avg"], sorts=by_day),
            reports.cartesian(ORDERS, "created_date_month", ["satisfaction_avg"], "line"),
            description="已评价工单的平均满意度（1–5 分）。",
        ),
        reports.chart(
            "各类别一次修复率",
            quality,
            od,
            ORDERS,
            reports.query(
                ORDERS,
                od,
                ["category"],
                ["first_fix_rate"],
                filters=this_year,
                sorts=[("first_fix_rate", False)],
            ),
            reports.cartesian(ORDERS, "category", ["first_fix_rate"], flip=True),
        ),
        reports.chart(
            "园区服务排行",
            quality,
            od,
            ORDERS,
            reports.query(
                ORDERS,
                od,
                ["region", "park_name"],
                ["order_count", "avg_response_minutes", "sla_rate", "satisfaction_avg"],
                filters=this_year,
                sorts=[("sla_rate", True)],
            ),
            table,
        ),
    ]
    view_by_chart = {
        "当月工单量": ORDERS,
        "当月平均响应": ORDERS,
        "当月 SLA 达成率": ORDERS,
        "当月人均处理量": STAFFING,
        "线上报修占比趋势": ORDERS,
        "平均响应时长趋势": ORDERS,
        "人均处理量趋势": STAFFING,
        "工单类别结构": ORDERS,
        "各优先级 SLA 达成率": ORDERS,
        "满意度趋势": ORDERS,
        "各类别一次修复率": ORDERS,
        "园区服务排行": ORDERS,
    }

    def build(
        name: str, layout: list[tuple[str, str, int, int, int, int]], note: str
    ) -> AsCodeFile:
        tiles, targets = [], {}
        for folder, title, x, y, w, h in layout:
            tile_id = str(uuid5(NAMESPACE_URL, f"shuzi-demo/service/{name}/{title}"))
            tiles.append(reports.tile(f"{folder}/{title}", x, y, w, h, tile_id))
            view = view_by_chart[title]
            targets[tile_id] = {"fieldId": reports.fid(view, "region"), "tableName": view}
        region = {
            "id": str(uuid5(NAMESPACE_URL, f"shuzi-demo/service/{name}/region")),
            "label": "区域",
            "target": {"fieldId": reports.fid(ORDERS, "region"), "tableName": ORDERS},
            "operator": "equals",
            "values": [],
            "tileTargets": targets,
        }
        return reports.dashboard(name, tiles, [region], description=note)

    dashboards = [
        build(
            DASHBOARD_NAMES[0],
            [
                (main, "当月工单量", 0, 0, 9, 2),
                (main, "当月平均响应", 9, 0, 9, 2),
                (main, "当月 SLA 达成率", 18, 0, 9, 2),
                (main, "当月人均处理量", 27, 0, 9, 2),
                (main, "线上报修占比趋势", 0, 2, 18, 3),
                (main, "平均响应时长趋势", 18, 2, 18, 3),
                (main, "人均处理量趋势", 0, 5, 18, 4),
                (main, "工单类别结构", 18, 5, 18, 4),
            ],
            f"**物业服务演示假数据** · 当月 = {month}，趋势覆盖近 24 个完整月。"
            "响应时长从报修到首次响应；人均处理量 = 处理工单 ÷ 人月。可按区域筛选。",
        ),
        build(
            DASHBOARD_NAMES[1],
            [
                (quality, "各优先级 SLA 达成率", 0, 0, 12, 3),
                (quality, "满意度趋势", 12, 0, 24, 3),
                (quality, "各类别一次修复率", 0, 3, 12, 4),
                (quality, "园区服务排行", 12, 3, 24, 4),
            ],
            f"**物业服务演示假数据** · {year} 年 · SLA 时限：紧急 4 小时、高 12 小时、"
            "普通 48 小时；满意度只算已评价的工单。",
        ),
    ]
    return [*charts, *dashboards]
