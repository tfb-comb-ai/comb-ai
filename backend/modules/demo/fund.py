from __future__ import annotations

from datetime import date
from typing import Any
from uuid import NAMESPACE_URL, uuid5

from contracts.dataset import DatasetSpec
from contracts.semantic_model import CubeBinding, SemanticModelDraft
from modules.demo import leasing, realestate, reports
from modules.demo.data import month_ends
from modules.demo.definitions import AsCodeFile, DemoDataset, col, dim, measure, money

KEY = "fund"
SPACE_NAME = "演示 · 基金与资产管理"
DASHBOARD_NAMES = ("基金业绩总览", "资产经营与估值")
ASSETS = "fund_asset_overview"
VALUATION = "fund_valuation_overview"
PERFORMANCE = "fund_performance_overview"
CASHFLOW = "fund_cashflow_overview"
MODEL_IDS = {
    ASSETS: "demo_fund_assets",
    VALUATION: "demo_fund_valuation",
    PERFORMANCE: "demo_fund_performance",
    CASHFLOW: "demo_fund_cashflows",
}


def funds(today: date) -> list[dict[str, Any]]:
    return realestate.funds(today)


def parks(today: date) -> list[dict[str, Any]]:
    keep = ("park_id", "park_name", "city", "region", "park_type", "fund_id", "gla_sqm")
    return [{k: row[k] for k in keep} for row in realestate.parks(today)]


def park_months(today: date) -> list[dict[str, Any]]:

    return leasing.park_months(today)


def valuations(today: date) -> list[dict[str, Any]]:
    return [
        {"valuation_id": f"{row['park_id']}_{row['quarter_end']:%Y%m}", **row}
        for row in realestate.valuations(today)
    ]


def cashflows(today: date) -> list[dict[str, Any]]:
    return realestate.fund_cashflows(today)


def quarters(today: date) -> list[dict[str, Any]]:
    return [
        {"fund_quarter_id": f"{row['fund_id']}_{row['quarter_end']:%Y%m}", **row}
        for row in realestate.fund_quarters(today)
    ]


def _spec(id_: str, name: str, key: str, columns: list[dict[str, Any]]) -> DatasetSpec:
    return DatasetSpec(
        id=f"demo_fund_{id_}",
        name=f"演示 · {name}",
        description="基金与资产管理演示假数据；人民币。园区与经营数据和园区租赁、全面预算空间同源；"
        "IRR 由现金流与期末净值求解。",
        primary_key=[key],
        columns=columns,
        tags=["演示", "基金与资产管理"],
    )


DATASETS: list[DemoDataset] = [
    DemoDataset(
        _spec(
            "funds",
            "基金",
            "fund_id",
            [
                col("fund_id", "string", "基金编号", nullable=False),
                col("fund_name", "string", "基金", nullable=False),
                col("strategy", "string", "策略", nullable=False),
                col("vintage_year", "integer", "成立年份", nullable=False),
                money("commitment", "承诺出资"),
                money("ltv", "贷款价值比"),
            ],
        ),
        funds,
    ),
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
                col("fund_id", "string", "所属基金", nullable=False),
                money("gla_sqm", "可租面积（平方米）"),
            ],
        ),
        parks,
    ),
    DemoDataset(
        _spec(
            "park_months",
            "园区月度经营",
            "park_month_id",
            [
                col("park_month_id", "string", "园区月度编号", nullable=False),
                col("month_end", "date", "月末", nullable=False),
                col("park_id", "string", "园区编号", nullable=False),
                money("gla_sqm", "可租面积（平方米）"),
                money("leased_sqm", "已租面积（平方米）"),
                money("rental_income", "租金收入"),
                money("other_income", "其他收入"),
                money("operating_cost", "运营成本"),
                money("noi", "净营业收入 NOI"),
                money("new_signed_sqm", "新签面积（平方米）"),
                money("renewed_sqm", "续租面积（平方米）"),
                money("expired_sqm", "到期面积（平方米）"),
            ],
        ),
        park_months,
    ),
    DemoDataset(
        _spec(
            "valuations",
            "园区季末估值",
            "valuation_id",
            [
                col("valuation_id", "string", "估值编号", nullable=False),
                col("quarter_end", "date", "季末", nullable=False),
                col("park_id", "string", "园区编号", nullable=False),
                money("noi_annual", "年化 NOI"),
                money("cap_rate", "资本化率"),
                money("market_value", "市值"),
            ],
        ),
        valuations,
    ),
    DemoDataset(
        _spec(
            "cashflows",
            "基金现金流",
            "flow_id",
            [
                col("flow_id", "string", "现金流编号", nullable=False),
                col("fund_id", "string", "基金编号", nullable=False),
                col("flow_date", "date", "日期", nullable=False),
                col("flow_type", "string", "类型", nullable=False),
                money("amount", "金额"),
            ],
        ),
        cashflows,
    ),
    DemoDataset(
        _spec(
            "quarters",
            "基金季度业绩",
            "fund_quarter_id",
            [
                col("fund_quarter_id", "string", "基金季度编号", nullable=False),
                col("quarter_end", "date", "季末", nullable=False),
                col("fund_id", "string", "基金编号", nullable=False),
                money("nav", "净值"),
                money("paid_in", "累计实缴"),
                money("distributed", "累计分配"),
                money("dpi", "DPI"),
                money("rvpi", "RVPI"),
                money("tvpi", "TVPI"),
                money("irr", "IRR"),
            ],
        ),
        quarters,
    ),
]


def _sum(name: str, title: str, column: str, **extra: Any) -> dict[str, Any]:
    return measure(name, "sum", title, column, format="currency", **extra)


def _ratio(name: str, title: str, sql: str, *, percent: bool) -> dict[str, Any]:
    return measure(name, "number", title, sql=sql, format="percent" if percent else "number")


FUND_CUBE: dict[str, Any] = {
    "name": "fund_master",
    "title": "基金",
    "dimensions": [
        dim("fund_id", "string", "基金编号", key=True),
        dim("fund_name", "string", "基金"),
        dim("strategy", "string", "策略"),
        dim("vintage_year", "number", "成立年份"),
    ],
}
PARK_CUBE: dict[str, Any] = {
    "name": "fund_park",
    "title": "园区",
    "dimensions": [
        dim("park_id", "string", "园区编号", key=True),
        dim("park_name", "string", "园区"),
        dim("city", "string", "城市"),
        dim("region", "string", "区域"),
        dim("park_type", "string", "园区类型"),
    ],
    "joins": [
        {
            "name": "fund_master",
            "relationship": "many_to_one",
            "sql": '{CUBE}."fund_id" = {fund_master}."fund_id"',
        }
    ],
}
_FUND_FIELDS = ["fund_name", "strategy", "vintage_year"]
_PARK_FIELDS = ["park_name", "city", "region", "park_type"]

_ASSET_METRICS = [
    _sum("noi_total", "净营业收入 NOI", "noi"),
    _sum("rental_income_total", "租金收入", "rental_income"),
    measure(
        "revenue_total",
        "sum",
        "经营收入",
        sql='{CUBE}."rental_income" + {CUBE}."other_income"',
        format="currency",
    ),
    measure("gla_total", "sum", "可租面积", "gla_sqm", format="number"),
    measure("leased_total", "sum", "已租面积", "leased_sqm", format="number"),
    _ratio(
        "occupancy_rate",
        "出租率",
        "ROUND({leased_total} / NULLIF({gla_total}, 0), 4)",
        percent=True,
    ),
    _ratio(
        "noi_margin", "NOI 率", "ROUND({noi_total} / NULLIF({revenue_total}, 0), 4)", percent=True
    ),
]
_VALUATION_METRICS = [
    _sum("market_value_total", "市值", "market_value"),
    _sum("noi_annual_total", "年化 NOI", "noi_annual"),
    _ratio(
        "cap_rate_avg",
        "资本化率（市值加权）",
        "ROUND({noi_annual_total} / NULLIF({market_value_total}, 0), 4)",
        percent=True,
    ),
]
_PERFORMANCE_METRICS = [
    _sum("nav_total", "基金净值", "nav"),
    _sum("paid_in_total", "累计实缴", "paid_in"),
    _sum("distributed_total", "累计分配", "distributed"),
    _ratio(
        "dpi",
        "DPI（分配 / 实缴）",
        "ROUND({distributed_total} / NULLIF({paid_in_total}, 0), 4)",
        percent=False,
    ),
    _ratio(
        "rvpi",
        "RVPI（净值 / 实缴）",
        "ROUND({nav_total} / NULLIF({paid_in_total}, 0), 4)",
        percent=False,
    ),
    _ratio(
        "tvpi",
        "TVPI（（分配 + 净值）/ 实缴）",
        "ROUND(({distributed_total} + {nav_total}) / NULLIF({paid_in_total}, 0), 4)",
        percent=False,
    ),
    measure("irr_avg", "avg", "IRR（各基金平均）", "irr", format="percent"),
]
_CASHFLOW_METRICS = [
    _sum("contributed_total", "出资", "amount", filters=[{"sql": "{CUBE}.\"flow_type\" = '出资'"}]),
    _sum(
        "distribution_total", "分配", "amount", filters=[{"sql": "{CUBE}.\"flow_type\" = '分配'"}]
    ),
    _sum("fee_total", "管理费", "amount", filters=[{"sql": "{CUBE}.\"flow_type\" = '管理费'"}]),
]


def _model(
    view: str,
    title: str,
    fact: dict[str, Any],
    dataset: str,
    fields: list[str],
    via_park: bool,
    description: str,
) -> SemanticModelDraft:
    name = fact["name"]
    if via_park:
        fact = {
            **fact,
            "joins": [
                {
                    "name": "fund_park",
                    "relationship": "many_to_one",
                    "sql": '{CUBE}."park_id" = {fund_park}."park_id"',
                }
            ],
        }
        cubes = [fact, PARK_CUBE, FUND_CUBE]
        parts = [
            {"join_path": name, "includes": fields},
            {"join_path": f"{name}.fund_park", "includes": _PARK_FIELDS},
            {"join_path": f"{name}.fund_park.fund_master", "includes": _FUND_FIELDS},
        ]
        bindings = {
            name: CubeBinding(dataset_id=f"demo_fund_{dataset}"),
            "fund_park": CubeBinding(dataset_id="demo_fund_parks"),
            "fund_master": CubeBinding(dataset_id="demo_fund_funds"),
        }
    else:
        fact = {
            **fact,
            "joins": [
                {
                    "name": "fund_master",
                    "relationship": "many_to_one",
                    "sql": '{CUBE}."fund_id" = {fund_master}."fund_id"',
                }
            ],
        }
        cubes = [fact, FUND_CUBE]
        parts = [
            {"join_path": name, "includes": fields},
            {"join_path": f"{name}.fund_master", "includes": _FUND_FIELDS},
        ]
        bindings = {
            name: CubeBinding(dataset_id=f"demo_fund_{dataset}"),
            "fund_master": CubeBinding(dataset_id="demo_fund_funds"),
        }
    return SemanticModelDraft(
        id=MODEL_IDS[view],
        name=f"演示 · {title}",
        timezone="Asia/Shanghai",
        description=description,
        native={"cubes": cubes, "views": [{"name": view, "title": title, "cubes": parts}]},
        bindings=bindings,
    )


MODELS: list[SemanticModelDraft] = [
    _model(
        ASSETS,
        "资产经营",
        {
            "name": "fund_park_month",
            "title": "园区月度经营",
            "dimensions": [
                dim("park_month_id", "string", "园区月度编号", key=True),
                dim("month_end", "time", "月末"),
            ],
            "measures": _ASSET_METRICS,
        },
        "park_months",
        ["month_end", *[m["name"] for m in _ASSET_METRICS]],
        True,
        "园区月度经营经园区关联到所属基金：NOI、经营收入、出租率、NOI 率。"
        "出租率是月末存量，跨月不能相加。",
    ),
    _model(
        VALUATION,
        "资产估值",
        {
            "name": "fund_valuation",
            "title": "园区季末估值",
            "dimensions": [
                dim("valuation_id", "string", "估值编号", key=True),
                dim("quarter_end", "time", "季末"),
            ],
            "measures": _VALUATION_METRICS,
        },
        "valuations",
        ["quarter_end", *[m["name"] for m in _VALUATION_METRICS]],
        True,
        "园区季末估值：市值 = 年化 NOI / 资本化率；"
        "组合资本化率按市值加权（年化 NOI 合计 / 市值合计）。市值是季末存量，跨季不能相加。",
    ),
    _model(
        PERFORMANCE,
        "基金业绩",
        {
            "name": "fund_quarter",
            "title": "基金季度业绩",
            "dimensions": [
                dim("fund_quarter_id", "string", "基金季度编号", key=True),
                dim("quarter_end", "time", "季末"),
            ],
            "measures": _PERFORMANCE_METRICS,
        },
        "quarters",
        ["quarter_end", *[m["name"] for m in _PERFORMANCE_METRICS]],
        False,
        "基金季度业绩：净值 = 名下园区市值 ×（1 − 贷款价值比）；"
        "DPI / RVPI / TVPI 由合计重算，多只基金合在一起也正确；"
        "IRR 由生成器按现金流和期末净值求解，合在一起时只给各基金平均。"
        "都是季末存量，跨季不能相加。",
    ),
    _model(
        CASHFLOW,
        "基金现金流",
        {
            "name": "fund_cashflow",
            "title": "基金现金流",
            "dimensions": [
                dim("flow_id", "string", "现金流编号", key=True),
                dim("flow_date", "time", "日期"),
                dim("flow_type", "string", "类型"),
            ],
            "measures": _CASHFLOW_METRICS,
        },
        "cashflows",
        ["flow_date", "flow_type", *[m["name"] for m in _CASHFLOW_METRICS]],
        False,
        "基金出资、分配与管理费（金额为正数，方向看类型）。",
    ),
]


def files(today: date) -> list[AsCodeFile]:
    last_quarter = max(row["quarter_end"] for row in realestate.fund_quarters(today))
    last_month = month_ends(today, realestate.MONTHS)[-1]
    perf, asset = "基金业绩", "资产经营"
    table = {"type": "table", "config": {"showTableNames": False, "showColumnCalculation": False}}

    def card(name: str, folder: str, view: str, metric: str, member: str) -> AsCodeFile:
        return reports.chart(
            name,
            folder,
            MODEL_IDS[view],
            view,
            reports.query(
                view,
                MODEL_IDS[view],
                [],
                [metric],
                filters=reports.date_equals(view, member, last_quarter),
            ),
            {
                "type": "big_number",
                "config": {"label": name, "selectedField": reports.fid(view, metric)},
            },
        )

    pf, vm, am = MODEL_IDS[PERFORMANCE], MODEL_IDS[VALUATION], MODEL_IDS[ASSETS]
    charts = [
        card("基金净值", perf, PERFORMANCE, "nav_total", "quarter_end"),
        card("DPI", perf, PERFORMANCE, "dpi", "quarter_end"),
        card("TVPI", perf, PERFORMANCE, "tvpi", "quarter_end"),
        card("IRR（各基金平均）", perf, PERFORMANCE, "irr_avg", "quarter_end"),
        reports.chart(
            "基金季度净值趋势",
            perf,
            pf,
            PERFORMANCE,
            reports.query(
                PERFORMANCE,
                pf,
                ["quarter_end_quarter"],
                ["nav_total", "distributed_total"],
                sorts=[("quarter_end_quarter", False)],
            ),
            reports.cartesian(
                PERFORMANCE, "quarter_end_quarter", ["nav_total", "distributed_total"]
            ),
            description="近两年各季末的基金净值与累计分配（季末存量）。",
        ),
        reports.chart(
            "各基金对比",
            perf,
            pf,
            PERFORMANCE,
            reports.query(
                PERFORMANCE,
                pf,
                ["fund_name", "strategy", "vintage_year"],
                ["nav_total", "paid_in_total", "distributed_total", "dpi", "tvpi", "irr_avg"],
                filters=reports.date_equals(PERFORMANCE, "quarter_end", last_quarter),
                sorts=[("nav_total", True)],
            ),
            table,
        ),
        card("组合市值", asset, VALUATION, "market_value_total", "quarter_end"),
        card("市值加权资本化率", asset, VALUATION, "cap_rate_avg", "quarter_end"),
        reports.chart(
            "NOI 月度趋势",
            asset,
            am,
            ASSETS,
            reports.query(
                ASSETS, am, ["month_end_month"], ["noi_total"], sorts=[("month_end_month", False)]
            ),
            reports.cartesian(ASSETS, "month_end_month", ["noi_total"]),
            description=f"近 24 个完整月（截至 {last_month:%Y-%m}）名下园区的 NOI 合计。",
        ),
        reports.chart(
            "园区估值表",
            asset,
            vm,
            VALUATION,
            reports.query(
                VALUATION,
                vm,
                ["fund_name", "region", "park_name"],
                ["market_value_total", "noi_annual_total", "cap_rate_avg"],
                filters=reports.date_equals(VALUATION, "quarter_end", last_quarter),
                sorts=[("market_value_total", True)],
            ),
            table,
        ),
    ]
    view_by_chart = {
        "基金净值": PERFORMANCE,
        "DPI": PERFORMANCE,
        "TVPI": PERFORMANCE,
        "IRR（各基金平均）": PERFORMANCE,
        "基金季度净值趋势": PERFORMANCE,
        "各基金对比": PERFORMANCE,
        "组合市值": VALUATION,
        "市值加权资本化率": VALUATION,
        "NOI 月度趋势": ASSETS,
        "园区估值表": VALUATION,
    }

    def build(
        name: str, layout: list[tuple[str, str, int, int, int, int]], note: str
    ) -> AsCodeFile:
        tiles, targets = [], {}
        for folder, title, x, y, w, h in layout:
            tile_id = str(uuid5(NAMESPACE_URL, f"shuzi-demo/fund/{name}/{title}"))
            tiles.append(reports.tile(f"{folder}/{title}", x, y, w, h, tile_id))
            view = view_by_chart[title]
            targets[tile_id] = {"fieldId": reports.fid(view, "fund_name"), "tableName": view}
        chosen = {
            "id": str(uuid5(NAMESPACE_URL, f"shuzi-demo/fund/{name}/fund")),
            "label": "基金",
            "target": dict(next(iter(targets.values()))),
            "operator": "equals",
            "values": [],
            "tileTargets": targets,
        }
        return reports.dashboard(name, tiles, [chosen], description=note)

    dashboards = [
        build(
            DASHBOARD_NAMES[0],
            [
                (perf, "基金净值", 0, 0, 9, 2),
                (perf, "DPI", 9, 0, 9, 2),
                (perf, "TVPI", 18, 0, 9, 2),
                (perf, "IRR（各基金平均）", 27, 0, 9, 2),
                (perf, "基金季度净值趋势", 0, 2, 36, 3),
                (perf, "各基金对比", 0, 5, 36, 4),
            ],
            f"**基金演示假数据** · 人民币 · 截至 {last_quarter:%Y-%m} 季末。DPI / TVPI 由合计重算；"
            "IRR 按现金流与期末净值求解，多只基金合在一起时显示平均。可按基金筛选。",
        ),
        build(
            DASHBOARD_NAMES[1],
            [
                (asset, "组合市值", 0, 0, 10, 2),
                (asset, "市值加权资本化率", 0, 2, 10, 2),
                (asset, "NOI 月度趋势", 10, 0, 26, 4),
                (asset, "园区估值表", 0, 4, 36, 5),
            ],
            f"**资产经营与估值演示假数据** · 估值截至 {last_quarter:%Y-%m} 季末。"
            "市值 = 年化 NOI / 资本化率；组合资本化率按市值加权。",
        ),
    ]
    return [*charts, *dashboards]
