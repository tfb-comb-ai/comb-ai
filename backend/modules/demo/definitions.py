from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import date
from typing import Any

from contracts.dataset import DatasetSpec
from contracts.semantic_model import CubeBinding, CubeLayout, SemanticModelDraft
from modules.demo import data

PREFIX = "demo_"


def col(name: str, kind: str, label: str, *, nullable: bool = True, **extra: Any) -> dict[str, Any]:
    return {"column": name, "type": kind, "label": label, "nullable": nullable, **extra}


def money(name: str, label: str, *, nullable: bool = False) -> dict[str, Any]:
    return col(name, "decimal", label, nullable=nullable, precision=38, scale=6)


@dataclass(frozen=True)
class AsCodeFile:
    path: str
    content: str


@dataclass(frozen=True)
class DemoDataset:
    spec: DatasetSpec
    rows: Callable[[date], list[dict[str, Any]]]


def _spec(
    id_: str, name: str, key: list[str], columns: list[dict[str, Any]], description: str
) -> DatasetSpec:
    return DatasetSpec(
        id=id_,
        name=f"演示 · {name}",
        description=description,
        primary_key=key,
        columns=columns,
        tags=["演示"],
    )


DATASETS: list[DemoDataset] = [
    DemoDataset(
        _spec(
            "demo_asset",
            "资产主数据",
            ["asset_id"],
            [
                col("asset_id", "string", "资产编码", nullable=False),
                col("asset_name", "string", "资产名称", nullable=False),
                col("asset_class", "string", "资产类别", nullable=False),
                col("sector", "string", "行业"),
                col("rating", "string", "信用评级"),
                col("currency", "string", "币种", nullable=False),
                col("issuer", "string", "发行人"),
                col("portfolio", "string", "所属组合", nullable=False),
                col("maturity_date", "date", "到期日"),
                col("active", "boolean", "有效"),
            ],
            "60 只示例资产：债券、股票、基金、存款、信托",
        ),
        lambda today: data.assets(),
    ),
    DemoDataset(
        _spec(
            "demo_valuation",
            "月度估值",
            ["valuation_id"],
            [
                col("valuation_id", "string", "估值编号", nullable=False),
                col("asset_id", "string", "资产编码", nullable=False),
                col("valuation_date", "date", "估值日", nullable=False),
                col("quantity", "decimal", "持仓数量", nullable=False, precision=38, scale=6),
                money("cost", "成本"),
                money("book_value", "账面价值"),
                money("market_value", "市值"),
                money("unrealized_pnl", "浮动盈亏"),
                money("accrued_interest", "应计利息"),
                col("yield_rate", "decimal", "收益率", precision=18, scale=6),
            ],
            "每只资产 × 近 12 个月末的估值",
        ),
        data.valuations,
    ),
    DemoDataset(
        _spec(
            "demo_trade",
            "交易流水",
            ["trade_id"],
            [
                col("trade_id", "string", "成交编号", nullable=False),
                col("trade_date", "date", "成交日", nullable=False),
                col("asset_id", "string", "资产编码", nullable=False),
                col("side", "string", "方向", nullable=False),
                col("quantity", "decimal", "数量", nullable=False, precision=38, scale=6),
                money("price", "成交价"),
                money("amount", "成交金额"),
                money("fee", "手续费"),
                col("counterparty", "string", "交易对手", nullable=False),
                col("portfolio", "string", "组合", nullable=False),
            ],
            "近一年 1500 笔买卖流水",
        ),
        data.trades,
    ),
    DemoDataset(
        _spec(
            "demo_nav",
            "组合净值",
            ["nav_id"],
            [
                col("nav_id", "string", "编号", nullable=False),
                col("nav_date", "date", "净值日", nullable=False),
                col("portfolio", "string", "组合", nullable=False),
                money("nav", "单位净值"),
                col("daily_return", "decimal", "日收益率", nullable=False, precision=18, scale=8),
                col("aum", "decimal", "资产规模", nullable=False, precision=38, scale=2),
            ],
            "三个组合近半年的日度净值与规模",
        ),
        data.nav,
    ),
    DemoDataset(
        _spec(
            "demo_portfolio",
            "投资组合主数据",
            ["portfolio"],
            [
                col("portfolio", "string", "组合", nullable=False),
                col("manager_id", "string", "投资经理编码", nullable=False),
                col("region_id", "string", "授权地区编码", nullable=False),
                col("region_name", "string", "管理地区", nullable=False),
                col("custodian", "string", "托管机构", nullable=False),
                col("strategy", "string", "投资策略", nullable=False),
                col("benchmark", "string", "业绩比较基准", nullable=False),
                col("risk_budget", "decimal", "风险预算", nullable=False, precision=18, scale=6),
                col("inception_date", "date", "成立日", nullable=False),
            ],
            "组合归属、经理、托管与风险口径；三个管理地区用于验证行级数据权限",
        ),
        lambda today: data.portfolios(),
    ),
    DemoDataset(
        _spec(
            "demo_investment_manager",
            "投资经理组织",
            ["manager_id"],
            [
                col("manager_id", "string", "投资经理编码", nullable=False),
                col("manager_name", "string", "投资经理", nullable=False),
                col("team", "string", "投资部门", nullable=False),
                col("desk", "string", "投资中心", nullable=False),
            ],
            "投资经理与部门组织，通过组合主数据作多跳归因分析",
        ),
        lambda today: data.investment_managers(),
    ),
    DemoDataset(
        _spec(
            "demo_issuer",
            "发行人信用档案",
            ["issuer"],
            [
                col("issuer", "string", "发行人", nullable=False),
                col("issuer_type", "string", "发行人类型", nullable=False),
                col("issuer_region", "string", "发行人地区", nullable=False),
                col("issuer_rating", "string", "主体信用评级", nullable=False),
                col("issuer_group", "string", "主体分组", nullable=False),
            ],
            "每个发行人唯一一行，与资产关联分析主体集中度与信用风险",
        ),
        lambda today: data.issuers(),
    ),
    DemoDataset(
        _spec(
            "demo_counterparty",
            "交易对手档案",
            ["counterparty"],
            [
                col("counterparty", "string", "交易对手", nullable=False),
                col("counterparty_type", "string", "对手类型", nullable=False),
                col("counterparty_rating", "string", "对手信用评级", nullable=False),
                col("settlement_mode", "string", "结算方式", nullable=False),
            ],
            "八家交易对手的类型、信用评级与结算方式，用于交易执行与风险分析",
        ),
        lambda today: data.counterparties(),
    ),
]


def dim(
    name: str, kind: str, title: str, *, key: bool = False, column: str | None = None
) -> dict[str, Any]:
    item: dict[str, Any] = {
        "name": name,
        "sql": f'{{CUBE}}."{column or name}"',
        "type": kind,
        "title": title,
    }
    if key:
        item["primary_key"] = True
    return item


def measure(
    name: str, kind: str, title: str, column: str | None = None, **extra: Any
) -> dict[str, Any]:
    item: dict[str, Any] = {"name": name, "type": kind, "title": title, **extra}
    if column:
        item["sql"] = f'{{CUBE}}."{column}"'
    return item


ASSET_CUBE: dict[str, Any] = {
    "name": "asset",
    "title": "资产",
    "dimensions": [
        dim("asset_id", "string", "资产编码", key=True),
        dim("asset_name", "string", "资产名称"),
        dim("asset_class", "string", "资产类别"),
        dim("sector", "string", "行业"),
        dim("rating", "string", "信用评级"),
        dim("currency", "string", "币种"),
        dim("issuer_name", "string", "发行人", column="issuer"),
        dim("portfolio_code", "string", "所属组合", column="portfolio"),
        dim("maturity_date", "time", "到期日"),
    ],
    "joins": [
        {
            "name": "portfolio",
            "relationship": "many_to_one",
            "sql": '{CUBE}."portfolio" = {portfolio}."portfolio"',
        },
        {
            "name": "issuer",
            "relationship": "many_to_one",
            "sql": '{CUBE}."issuer" = {issuer}."issuer"',
        },
    ],
}


PORTFOLIO_CUBE: dict[str, Any] = {
    "name": "portfolio",
    "title": "投资组合",
    "dimensions": [
        dim("portfolio", "string", "组合", key=True),
        dim("region_id", "string", "授权地区编码"),
        dim("region_name", "string", "管理地区"),
        dim("custodian", "string", "托管机构"),
        dim("strategy", "string", "投资策略"),
        dim("benchmark", "string", "业绩比较基准"),
        {**dim("risk_budget", "number", "风险预算"), "format": "percent"},
        dim("inception_date", "time", "成立日"),
    ],
    "joins": [
        {
            "name": "investment_manager",
            "relationship": "many_to_one",
            "sql": '{CUBE}."manager_id" = {investment_manager}."manager_id"',
        }
    ],
}

MANAGER_CUBE: dict[str, Any] = {
    "name": "investment_manager",
    "title": "投资经理组织",
    "dimensions": [
        dim("manager_id", "string", "投资经理编码", key=True),
        dim("manager_name", "string", "投资经理"),
        dim("team", "string", "投资部门"),
        dim("desk", "string", "投资中心"),
    ],
}

ISSUER_CUBE: dict[str, Any] = {
    "name": "issuer",
    "title": "发行人信用档案",
    "dimensions": [
        dim("issuer", "string", "发行人", key=True),
        dim("issuer_type", "string", "发行人类型"),
        dim("issuer_region", "string", "发行人地区"),
        dim("issuer_rating", "string", "主体信用评级"),
        dim("issuer_group", "string", "主体分组"),
    ],
}

COUNTERPARTY_CUBE: dict[str, Any] = {
    "name": "counterparty",
    "title": "交易对手档案",
    "dimensions": [
        dim("counterparty", "string", "交易对手", key=True),
        dim("counterparty_type", "string", "对手类型"),
        dim("counterparty_rating", "string", "对手信用评级"),
        dim("settlement_mode", "string", "结算方式"),
    ],
}


def _asset_join() -> dict[str, Any]:
    return {
        "name": "asset",
        "relationship": "many_to_one",
        "sql": '{CUBE}."asset_id" = {asset}."asset_id"',
    }


def _portfolio_join() -> dict[str, Any]:
    return {
        "name": "portfolio",
        "relationship": "many_to_one",
        "sql": '{CUBE}."portfolio" = {portfolio}."portfolio"',
    }


ASSET_FIELDS = [
    "asset_name",
    "asset_class",
    "sector",
    "rating",
    "currency",
    {"name": "issuer_name", "alias": "issuer"},
    {"name": "portfolio_code", "alias": "portfolio"},
]
PORTFOLIO_FIELDS = [
    "region_id",
    "region_name",
    "custodian",
    "strategy",
    "benchmark",
    "risk_budget",
    "inception_date",
]
MANAGER_FIELDS = ["manager_name", "team", "desk"]
ISSUER_FIELDS = ["issuer_type", "issuer_region", "issuer_rating", "issuer_group"]

VALUATION_MODEL = SemanticModelDraft(
    id="demo_valuation",
    name="演示 · 估值分析",
    description=(
        "估值关联资产、组合与投资经理组织，并关联发行人信用档案分析地区归属、主体风险与持仓损益"
    ),
    native={
        "cubes": [
            {
                "name": "valuation",
                "title": "估值",
                "dimensions": [
                    dim("valuation_id", "string", "估值编号", key=True),
                    dim("valuation_date", "time", "估值日"),
                ],
                "measures": [
                    measure("book_value_total", "sum", "账面价值", "book_value", format="currency"),
                    measure("market_value_total", "sum", "市值", "market_value", format="currency"),
                    measure("cost_total", "sum", "成本", "cost", format="currency"),
                    measure(
                        "unrealized_pnl_total",
                        "sum",
                        "浮动盈亏",
                        "unrealized_pnl",
                        format="currency",
                    ),
                    measure(
                        "accrued_interest_total",
                        "sum",
                        "应计利息",
                        "accrued_interest",
                        format="currency",
                    ),
                    measure("holding_count", "count", "持仓笔数"),
                    measure("asset_count", "count_distinct", "资产数", "asset_id"),
                    measure("avg_yield", "avg", "平均收益率", "yield_rate", format="percent"),
                    measure(
                        "pnl_ratio",
                        "number",
                        "浮盈率",
                        format="percent",
                        sql="ROUND({unrealized_pnl_total} / NULLIF({cost_total}, 0), 4)",
                    ),
                ],
                "joins": [_asset_join()],
            },
            ASSET_CUBE,
            PORTFOLIO_CUBE,
            MANAGER_CUBE,
            ISSUER_CUBE,
        ],
        "views": [
            {
                "name": "valuation_overview",
                "title": "估值总览",
                "cubes": [
                    {
                        "join_path": "valuation",
                        "includes": [
                            "valuation_date",
                            "book_value_total",
                            "market_value_total",
                            "cost_total",
                            "unrealized_pnl_total",
                            "accrued_interest_total",
                            "holding_count",
                            "asset_count",
                            "avg_yield",
                            "pnl_ratio",
                        ],
                    },
                    {"join_path": "valuation.asset", "includes": ASSET_FIELDS},
                    {"join_path": "valuation.asset.portfolio", "includes": PORTFOLIO_FIELDS},
                    {
                        "join_path": "valuation.asset.portfolio.investment_manager",
                        "includes": MANAGER_FIELDS,
                    },
                    {"join_path": "valuation.asset.issuer", "includes": ISSUER_FIELDS},
                ],
            }
        ],
    },
    bindings={
        "valuation": CubeBinding(dataset_id="demo_valuation"),
        "asset": CubeBinding(dataset_id="demo_asset"),
        "portfolio": CubeBinding(dataset_id="demo_portfolio"),
        "investment_manager": CubeBinding(dataset_id="demo_investment_manager"),
        "issuer": CubeBinding(dataset_id="demo_issuer"),
    },
    layout={
        "valuation": CubeLayout(x=0, y=0),
        "asset": CubeLayout(x=360, y=0),
        "portfolio": CubeLayout(x=720, y=0),
        "investment_manager": CubeLayout(x=1080, y=0),
        "issuer": CubeLayout(x=720, y=380),
    },
)

TRADING_MODEL = SemanticModelDraft(
    id="demo_trading",
    name="演示 · 交易分析",
    description="交易关联资产及发行人、组合及投资经理、交易对手，分析地区交易归属、费用、主体与对手风险",
    native={
        "cubes": [
            {
                "name": "trade",
                "title": "交易",
                "dimensions": [
                    dim("trade_id", "string", "成交编号", key=True),
                    dim("trade_date", "time", "成交日"),
                    dim("side", "string", "方向"),
                    dim("counterparty_name", "string", "交易对手", column="counterparty"),
                    dim("portfolio_code", "string", "组合", column="portfolio"),
                ],
                "measures": [
                    measure("trade_amount_total", "sum", "成交金额", "amount", format="currency"),
                    measure("trade_count", "count", "成交笔数"),
                    measure("quantity_total", "sum", "成交数量", "quantity", format="number"),
                    measure("fee_total", "sum", "手续费", "fee", format="currency"),
                    measure("avg_price", "avg", "平均成交价", "price", format="currency"),
                ],
                "joins": [
                    _asset_join(),
                    _portfolio_join(),
                    {
                        "name": "counterparty",
                        "relationship": "many_to_one",
                        "sql": '{CUBE}."counterparty" = {counterparty}."counterparty"',
                    },
                ],
            },
            ASSET_CUBE,
            PORTFOLIO_CUBE,
            MANAGER_CUBE,
            ISSUER_CUBE,
            COUNTERPARTY_CUBE,
        ],
        "views": [
            {
                "name": "trading_overview",
                "title": "交易总览",
                "cubes": [
                    {
                        "join_path": "trade",
                        "includes": [
                            "trade_date",
                            "side",
                            {"name": "counterparty_name", "alias": "counterparty"},
                            {"name": "portfolio_code", "alias": "portfolio"},
                            "trade_amount_total",
                            "trade_count",
                            "quantity_total",
                            "fee_total",
                            "avg_price",
                        ],
                    },
                    {
                        "join_path": "trade.asset",
                        "includes": ["asset_name", "asset_class", "sector"],
                    },
                    {"join_path": "trade.portfolio", "includes": PORTFOLIO_FIELDS},
                    {
                        "join_path": "trade.portfolio.investment_manager",
                        "includes": MANAGER_FIELDS,
                    },
                    {"join_path": "trade.asset.issuer", "includes": ISSUER_FIELDS},
                    {
                        "join_path": "trade.counterparty",
                        "includes": ["counterparty_type", "counterparty_rating", "settlement_mode"],
                    },
                ],
            }
        ],
    },
    bindings={
        "trade": CubeBinding(dataset_id="demo_trade"),
        "asset": CubeBinding(dataset_id="demo_asset"),
        "portfolio": CubeBinding(dataset_id="demo_portfolio"),
        "investment_manager": CubeBinding(dataset_id="demo_investment_manager"),
        "issuer": CubeBinding(dataset_id="demo_issuer"),
        "counterparty": CubeBinding(dataset_id="demo_counterparty"),
    },
    layout={
        "trade": CubeLayout(x=0, y=300),
        "asset": CubeLayout(x=360, y=0),
        "issuer": CubeLayout(x=720, y=0),
        "portfolio": CubeLayout(x=360, y=380),
        "investment_manager": CubeLayout(x=720, y=380),
        "counterparty": CubeLayout(x=360, y=760),
    },
)

NAV_MODEL = SemanticModelDraft(
    id="demo_nav",
    name="演示 · 组合净值",
    description=(
        "日度净值关联组合与投资经理组织，按管理地区、投资策略、托管机构与部门分析净值和规模"
    ),
    native={
        "cubes": [
            {
                "name": "nav",
                "title": "净值",
                "dimensions": [
                    dim("nav_id", "string", "编号", key=True),
                    dim("nav_date", "time", "净值日"),
                    dim("portfolio_code", "string", "组合", column="portfolio"),
                ],
                "measures": [
                    measure("nav_avg", "avg", "单位净值", "nav", format="number"),
                    measure("return_avg", "avg", "平均日收益率", "daily_return", format="percent"),
                    measure("aum_avg", "avg", "平均资产规模", "aum", format="currency"),
                    measure("nav_max", "max", "最高净值", "nav", format="number"),
                ],
                "joins": [_portfolio_join()],
            },
            PORTFOLIO_CUBE,
            MANAGER_CUBE,
        ],
        "views": [
            {
                "name": "nav_overview",
                "title": "净值总览",
                "cubes": [
                    {
                        "join_path": "nav",
                        "includes": [
                            "nav_date",
                            {"name": "portfolio_code", "alias": "portfolio"},
                            "nav_avg",
                            "return_avg",
                            "aum_avg",
                            "nav_max",
                        ],
                    },
                    {"join_path": "nav.portfolio", "includes": PORTFOLIO_FIELDS},
                    {
                        "join_path": "nav.portfolio.investment_manager",
                        "includes": MANAGER_FIELDS,
                    },
                ],
            }
        ],
    },
    bindings={
        "nav": CubeBinding(dataset_id="demo_nav"),
        "portfolio": CubeBinding(dataset_id="demo_portfolio"),
        "investment_manager": CubeBinding(dataset_id="demo_investment_manager"),
    },
    layout={
        "nav": CubeLayout(x=0, y=0),
        "portfolio": CubeLayout(x=360, y=0),
        "investment_manager": CubeLayout(x=720, y=0),
    },
)

MODELS = [VALUATION_MODEL, TRADING_MODEL, NAV_MODEL]
