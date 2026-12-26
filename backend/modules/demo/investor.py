from __future__ import annotations

from datetime import date
from typing import Any
from uuid import NAMESPACE_URL, uuid5

from contracts.dataset import DatasetSpec
from contracts.row_policy import RowPolicyChoice
from contracts.semantic_model import CubeBinding, SemanticModelDraft
from modules.demo import realestate, reports
from modules.demo.data import month_ends
from modules.demo.definitions import AsCodeFile, DemoDataset, col, dim, measure, money

KEY = "investor"
SPACE_NAME = "演示 · 投资人视角"
DASHBOARD_NAMES = ("组合概览", "ESG 披露")
PORTFOLIO = "investor_portfolio_overview"
VALUATION = "investor_valuation_overview"
FUNDS = "investor_fund_overview"
ESG = "investor_esg_overview"
MODEL_IDS = {
    PORTFOLIO: "demo_investor_portfolio",
    VALUATION: "demo_investor_valuation",
    FUNDS: "demo_investor_funds",
    ESG: "demo_investor_esg",
}


def parks(today: date) -> list[dict[str, Any]]:
    funds_ = {row["fund_id"]: row["fund_name"] for row in realestate.funds(today)}
    attrs = {row["park_id"]: row for row in realestate.park_esg(today)}
    keep = ("park_id", "park_name", "city", "region", "park_type", "fund_id", "gla_sqm")
    return [
        {
            **{k: row[k] for k in keep},
            "fund_name": funds_[row["fund_id"]],
            "green_cert": attrs[row["park_id"]]["green_cert"],
            "solar_kw": attrs[row["park_id"]]["solar_kw"],
        }
        for row in realestate.parks(today)
    ]


def park_months(today: date) -> list[dict[str, Any]]:
    keep = (
        "month_end",
        "park_id",
        "gla_sqm",
        "leased_sqm",
        "rental_income",
        "other_income",
        "operating_cost",
        "noi",
    )
    return [
        {"park_month_id": f"{row['park_id']}_{row['month_end']:%Y%m}", **{k: row[k] for k in keep}}
        for row in realestate.park_months(today)
    ]


def valuations(today: date) -> list[dict[str, Any]]:
    return [
        {"valuation_id": f"{row['park_id']}_{row['quarter_end']:%Y%m}", **row}
        for row in realestate.valuations(today)
    ]


def funds(today: date) -> list[dict[str, Any]]:
    keep = ("fund_id", "fund_name", "strategy", "vintage_year", "commitment")
    return [{k: row[k] for k in keep} for row in realestate.funds(today)]


def fund_quarters(today: date) -> list[dict[str, Any]]:
    return [
        {"fund_quarter_id": f"{row['fund_id']}_{row['quarter_end']:%Y%m}", **row}
        for row in realestate.fund_quarters(today)
    ]


def energy(today: date) -> list[dict[str, Any]]:
    return [
        {"energy_id": f"{row['park_id']}_{row['month_end']:%Y%m}", **row}
        for row in realestate.park_energy(today)
    ]


def _spec(id_: str, name: str, key: str, columns: list[dict[str, Any]]) -> DatasetSpec:
    return DatasetSpec(
        id=f"demo_investor_{id_}",
        name=f"演示 · {name}",
        description="投资人视角演示假数据；人民币。和园区租赁、基金与资产管理、ESG 与能源空间"
        "同一套数据（同一生成器、同一基准日），不另造口径。",
        primary_key=[key],
        columns=columns,
        tags=["演示", "投资人"],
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
                col("fund_id", "string", "所属基金编号", nullable=False),
                money("gla_sqm", "可租面积（平方米）"),
                col("fund_name", "string", "所属基金", nullable=False),
                col("green_cert", "string", "绿色建筑认证", nullable=False),
                money("solar_kw", "屋顶光伏装机（千瓦）"),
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
            "funds",
            "基金",
            "fund_id",
            [
                col("fund_id", "string", "基金编号", nullable=False),
                col("fund_name", "string", "基金", nullable=False),
                col("strategy", "string", "策略", nullable=False),
                col("vintage_year", "integer", "成立年份", nullable=False),
                money("commitment", "承诺出资"),
            ],
        ),
        funds,
    ),
    DemoDataset(
        _spec(
            "fund_quarters",
            "基金季度业绩",
            "fund_quarter_id",
            [
                col("fund_quarter_id", "string", "基金季度编号", nullable=False),
                col("quarter_end", "date", "季末", nullable=False),
                col("fund_id", "string", "基金编号", nullable=False),
                money("nav", "基金净值"),
                money("paid_in", "累计实缴"),
                money("distributed", "累计分配"),
                money("dpi", "DPI"),
                money("rvpi", "RVPI"),
                money("tvpi", "TVPI"),
                money("irr", "IRR"),
            ],
        ),
        fund_quarters,
    ),
    DemoDataset(
        _spec(
            "energy",
            "园区月度能耗",
            "energy_id",
            [
                col("energy_id", "string", "能耗编号", nullable=False),
                col("month_end", "date", "月末", nullable=False),
                col("year", "string", "年份", nullable=False),
                col("park_id", "string", "园区编号", nullable=False),
                money("gla_sqm", "可租面积（平方米）"),
                money("electricity_kwh", "用电量（千瓦时）"),
                money("solar_kwh", "光伏发电（千瓦时）"),
                money("solar_self_kwh", "光伏自用（千瓦时）"),
                money("grid_kwh", "网购电量（千瓦时）"),
                money("water_m3", "用水（立方米）"),
                money("carbon_t", "碳排（吨二氧化碳）"),
            ],
        ),
        energy,
    ),
]


def _sum(name: str, title: str, column: str, *, money_: bool = True) -> dict[str, Any]:
    return measure(name, "sum", title, column, format="currency" if money_ else "number")


def _ratio(name: str, title: str, sql: str, *, percent: bool = True) -> dict[str, Any]:
    return measure(name, "number", title, sql=sql, format="percent" if percent else "number")


PARK_CUBE: dict[str, Any] = {
    "name": "investor_park",
    "title": "园区",
    "dimensions": [
        dim("park_id", "string", "园区编号", key=True),
        dim("park_name", "string", "园区"),
        dim("city", "string", "城市"),
        dim("region", "string", "区域"),
        dim("park_type", "string", "园区类型"),
        dim("fund_name", "string", "所属基金"),
        dim("green_cert", "string", "绿色建筑认证"),
    ],
}
FUND_CUBE: dict[str, Any] = {
    "name": "investor_fund",
    "title": "基金",
    "dimensions": [
        dim("fund_id", "string", "基金编号", key=True),
        dim("fund_name", "string", "基金"),
        dim("strategy", "string", "策略"),
        dim("vintage_year", "number", "成立年份"),
    ],
}
_PARK_FIELDS = ["park_name", "city", "region", "park_type", "fund_name", "green_cert"]
_FUND_FIELDS = ["fund_name", "strategy", "vintage_year"]
_PORTFOLIO_METRICS = [
    _sum("gla_total", "可租面积", "gla_sqm", money_=False),
    _sum("leased_total", "已租面积", "leased_sqm", money_=False),
    _ratio("occupancy_rate", "出租率", "ROUND({leased_total} / NULLIF({gla_total}, 0), 4)"),
    _sum("rental_income_total", "租金收入", "rental_income"),
    measure(
        "revenue_total",
        "sum",
        "总收入（租金 + 其他）",
        sql='{CUBE}."rental_income" + {CUBE}."other_income"',
        format="currency",
    ),
    _sum("noi_total", "净营业收入 NOI", "noi"),
    _ratio("noi_margin", "NOI 率", "ROUND({noi_total} / NULLIF({revenue_total}, 0), 4)"),
]
_VALUATION_METRICS = [
    _sum("market_value_total", "组合市值", "market_value"),
    _sum("noi_annual_total", "年化 NOI", "noi_annual"),
    _ratio(
        "cap_rate_avg",
        "资本化率（市值加权）",
        "ROUND({noi_annual_total} / NULLIF({market_value_total}, 0), 4)",
    ),
]
_FUND_METRICS = [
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
        "tvpi",
        "TVPI（（分配 + 净值）/ 实缴）",
        "ROUND(({distributed_total} + {nav_total}) / NULLIF({paid_in_total}, 0), 4)",
        percent=False,
    ),
    measure("irr_avg", "avg", "IRR（各基金平均）", "irr", format="percent"),
]
_ESG_METRICS = [
    _sum("electricity_total", "用电量（千瓦时）", "electricity_kwh", money_=False),
    _sum("solar_self_total", "光伏自用（千瓦时）", "solar_self_kwh", money_=False),
    _sum("carbon_total", "碳排（吨）", "carbon_t", money_=False),
    _sum("area_months", "面积月（平方米 × 月）", "gla_sqm", money_=False),
    _ratio(
        "green_share",
        "绿电占比（光伏自用 / 用电）",
        "ROUND({solar_self_total} / NULLIF({electricity_total}, 0), 4)",
    ),
    _ratio(
        "energy_intensity",
        "月均单位面积用电（千瓦时/平方米）",
        "ROUND({electricity_total} / NULLIF({area_months}, 0), 2)",
        percent=False,
    ),
    _ratio(
        "carbon_intensity",
        "月均单位面积碳排（千克/平方米）",
        "ROUND({carbon_total} * 1000 / NULLIF({area_months}, 0), 3)",
        percent=False,
    ),
]
_HIDDEN = {"area_months"}
UNRESTRICTED = RowPolicyChoice(unrestricted=True)


def _model(
    view: str,
    title: str,
    fact: dict[str, Any],
    metrics: list[dict[str, Any]],
    description: str,
    *,
    by_fund: bool = False,
) -> SemanticModelDraft:
    side = FUND_CUBE if by_fund else PARK_CUBE
    key = "fund_id" if by_fund else "park_id"
    fields = _FUND_FIELDS if by_fund else _PARK_FIELDS
    native_fact = {
        **{k: v for k, v in fact.items() if k != "dataset"},
        "measures": metrics,
        "joins": [
            {
                "name": side["name"],
                "relationship": "many_to_one",
                "sql": f'{{CUBE}}."{key}" = {{{side["name"]}}}."{key}"',
            }
        ],
    }
    time = next(d["name"] for d in fact["dimensions"] if d["type"] == "time")
    extra = [d["name"] for d in fact["dimensions"] if d["name"] == "year"]
    return SemanticModelDraft(
        id=MODEL_IDS[view],
        name=f"演示 · {title}",
        timezone="Asia/Shanghai",
        description=description,
        native={
            "cubes": [native_fact, side],
            "views": [
                {
                    "name": view,
                    "title": title,
                    "cubes": [
                        {
                            "join_path": fact["name"],
                            "includes": [
                                time,
                                *extra,
                                *[m["name"] for m in metrics if m["name"] not in _HIDDEN],
                            ],
                        },
                        {"join_path": f"{fact['name']}.{side['name']}", "includes": fields},
                    ],
                }
            ],
        },
        bindings={
            fact["name"]: CubeBinding(dataset_id=f"demo_investor_{fact['dataset']}"),
            side["name"]: CubeBinding(
                dataset_id="demo_investor_funds" if by_fund else "demo_investor_parks"
            ),
        },
        row_policy=UNRESTRICTED,
    )


MODELS: list[SemanticModelDraft] = [
    _model(
        PORTFOLIO,
        "资产组合经营",
        {
            "name": "investor_park_month",
            "dataset": "park_months",
            "title": "园区月度经营",
            "dimensions": [
                dim("park_month_id", "string", "园区月度编号", key=True),
                dim("month_end", "time", "月末"),
            ],
        },
        _PORTFOLIO_METRICS,
        "园区月度经营：出租率、租金收入、NOI、NOI 率。面积和出租率是月末存量，跨月不能相加。"
        "和「园区租赁运营」空间同一套数据。",
    ),
    _model(
        VALUATION,
        "资产估值",
        {
            "name": "investor_valuation",
            "dataset": "valuations",
            "title": "园区季末估值",
            "dimensions": [
                dim("valuation_id", "string", "估值编号", key=True),
                dim("quarter_end", "time", "季末"),
            ],
        },
        _VALUATION_METRICS,
        "园区季末估值：市值 = 年化 NOI ÷ 资本化率，组合资本化率按市值加权。市值是季末存量，"
        "跨季不能相加。",
    ),
    _model(
        FUNDS,
        "基金业绩",
        {
            "name": "investor_fund_quarter",
            "dataset": "fund_quarters",
            "title": "基金季度业绩",
            "dimensions": [
                dim("fund_quarter_id", "string", "基金季度编号", key=True),
                dim("quarter_end", "time", "季末"),
            ],
        },
        _FUND_METRICS,
        "基金季末业绩：净值、DPI、TVPI 由合计重算，IRR 按现金流与期末净值求解（多只基金合在一起"
        "时显示平均）。都是季末存量，跨季不能相加。",
        by_fund=True,
    ),
    _model(
        ESG,
        "ESG 披露",
        {
            "name": "investor_energy",
            "dataset": "energy",
            "title": "园区月度能耗",
            "dimensions": [
                dim("energy_id", "string", "能耗编号", key=True),
                dim("month_end", "time", "月末"),
                dim("year", "string", "年份"),
            ],
        },
        _ESG_METRICS,
        "园区月度能耗：用电、光伏自用、碳排可以按月相加；单位面积指标是“合计 ÷ 面积月”。"
        "和「ESG 与能源」空间同一套数据。",
    ),
]


def files(today: date) -> list[AsCodeFile]:
    months = month_ends(today, realestate.MONTHS)
    last = months[-1]
    quarter = max(row["quarter_end"] for row in realestate.valuations(today))
    year = str(last.year)
    main, green = "组合", "ESG"

    def card(name: str, folder: str, view: str, metric: str, filters: Any) -> AsCodeFile:
        return reports.chart(
            name,
            folder,
            MODEL_IDS[view],
            view,
            reports.query(view, MODEL_IDS[view], [], [metric], filters=filters),
            {
                "type": "big_number",
                "config": {"label": name, "selectedField": reports.fid(view, metric)},
            },
        )

    at_quarter = reports.date_equals(VALUATION, "quarter_end", quarter)
    this_year = reports.where(ESG, [("year", "equals", year)])
    table = {"type": "table", "config": {"showTableNames": False, "showColumnCalculation": False}}
    pf, vl, fd, eg = (MODEL_IDS[v] for v in (PORTFOLIO, VALUATION, FUNDS, ESG))
    charts = [
        card("组合市值", main, VALUATION, "market_value_total", at_quarter),
        card(
            "当月出租率",
            main,
            PORTFOLIO,
            "occupancy_rate",
            reports.date_equals(PORTFOLIO, "month_end", last),
        ),
        card("年化 NOI", main, VALUATION, "noi_annual_total", at_quarter),
        card("加权资本化率", main, VALUATION, "cap_rate_avg", at_quarter),
        reports.chart(
            "NOI 与租金收入趋势",
            main,
            pf,
            PORTFOLIO,
            reports.query(
                PORTFOLIO,
                pf,
                ["month_end_month"],
                ["rental_income_total", "noi_total"],
                sorts=[("month_end_month", False)],
            ),
            reports.cartesian(PORTFOLIO, "month_end_month", ["rental_income_total", "noi_total"]),
            description="近 24 个完整月，组合全部园区。",
        ),
        reports.chart(
            "组合市值季度走势",
            main,
            vl,
            VALUATION,
            reports.query(
                VALUATION,
                vl,
                ["quarter_end_quarter"],
                ["market_value_total"],
                sorts=[("quarter_end_quarter", False)],
            ),
            reports.cartesian(VALUATION, "quarter_end_quarter", ["market_value_total"], "line"),
        ),
        reports.chart(
            "各区域市值",
            main,
            vl,
            VALUATION,
            reports.query(
                VALUATION,
                vl,
                ["region"],
                ["market_value_total", "cap_rate_avg"],
                filters=at_quarter,
                sorts=[("market_value_total", True)],
            ),
            reports.cartesian(VALUATION, "region", ["market_value_total"], flip=True),
        ),
        reports.chart(
            "各基金业绩",
            main,
            fd,
            FUNDS,
            reports.query(
                FUNDS,
                fd,
                ["fund_name", "strategy", "vintage_year"],
                ["nav_total", "dpi", "tvpi", "irr_avg"],
                filters=reports.date_equals(FUNDS, "quarter_end", quarter),
                sorts=[("nav_total", True)],
            ),
            table,
        ),
        card("本年绿电占比", green, ESG, "green_share", this_year),
        card("本年碳排", green, ESG, "carbon_total", this_year),
        reports.chart(
            "单位面积碳排趋势",
            green,
            eg,
            ESG,
            reports.query(
                ESG,
                eg,
                ["month_end_month"],
                ["carbon_intensity"],
                sorts=[("month_end_month", False)],
            ),
            reports.cartesian(ESG, "month_end_month", ["carbon_intensity"], "line"),
            description="每月碳排 ÷ 可租面积（千克 / 平方米），逐年下降主要来自节能改造。",
        ),
        reports.chart(
            "各区域单位面积用电",
            green,
            eg,
            ESG,
            reports.query(
                ESG,
                eg,
                ["region"],
                ["energy_intensity", "green_share"],
                filters=this_year,
                sorts=[("energy_intensity", True)],
            ),
            reports.cartesian(ESG, "region", ["energy_intensity"], flip=True),
        ),
    ]

    def build(
        name: str, layout: list[tuple[str, str, int, int, int, int]], note: str
    ) -> AsCodeFile:
        tiles = [
            reports.tile(
                f"{folder}/{title}",
                x,
                y,
                w,
                h,
                str(uuid5(NAMESPACE_URL, f"shuzi-demo/investor/{name}/{title}")),
            )
            for folder, title, x, y, w, h in layout
        ]

        return reports.dashboard(name, tiles, [], description=note)

    dashboards = [
        build(
            DASHBOARD_NAMES[0],
            [
                (main, "组合市值", 0, 0, 9, 2),
                (main, "当月出租率", 9, 0, 9, 2),
                (main, "年化 NOI", 18, 0, 9, 2),
                (main, "加权资本化率", 27, 0, 9, 2),
                (main, "NOI 与租金收入趋势", 0, 2, 24, 3),
                (main, "组合市值季度走势", 24, 2, 12, 3),
                (main, "各区域市值", 0, 5, 12, 4),
                (main, "各基金业绩", 12, 5, 24, 4),
            ],
            f"**投资人披露演示假数据** · 人民币 · 估值与基金业绩截至 {quarter:%Y-%m} 季末，"
            f"经营截至 {last:%Y-%m}。和内部运营空间同一套数据。",
        ),
        build(
            DASHBOARD_NAMES[1],
            [
                (green, "本年绿电占比", 0, 0, 18, 2),
                (green, "本年碳排", 18, 0, 18, 2),
                (green, "单位面积碳排趋势", 0, 2, 24, 4),
                (green, "各区域单位面积用电", 24, 2, 12, 4),
            ],
            f"**投资人披露演示假数据** · 本年 = {year} 年（截至 {last:%Y-%m}）· "
            "碳排按网购电量 × 演示口径排放因子。",
        ),
    ]
    return [*charts, *dashboards]
