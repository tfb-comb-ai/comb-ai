from __future__ import annotations

import random
from datetime import date
from decimal import Decimal
from typing import Any
from uuid import NAMESPACE_URL, uuid5

from contracts.dataset import DatasetSpec
from contracts.semantic_model import CubeBinding, SemanticModelDraft
from modules.demo import data, reports
from modules.demo.definitions import AsCodeFile, DemoDataset, col, dim, measure, money

KEY = "finance"
SPACE_NAME = "演示 · 财务报表"
DASHBOARD_NAMES = ("经营与预算总览", "财务三表总览")
MODEL_ID = "demo_finance_statements"
PROFIT, BALANCE, CASHFLOW = (
    "finance_profit_overview",
    "finance_balance_overview",
    "finance_cashflow_overview",
)
MODEL_IDS = {
    PROFIT: MODEL_ID,
    BALANCE: "demo_finance_balance",
    CASHFLOW: "demo_finance_cashflow",
}
CENT = Decimal("0.01")


def companies(today: date) -> list[dict[str, Any]]:
    del today
    return [
        {
            "company_id": f"demo_finance_company_{index + 1:02d}",
            "company_name": name,
            "industry": industry,
            "region": region,
            "group_id": f"demo_finance_group_{1 if index < 2 else 2:02d}",
            "opening_cash": Decimal(1_000_000 * (index + 1)),
        }
        for index, (name, industry, region) in enumerate(
            [
                ("梳子示例制造", "制造", "华东"),
                ("梳子示例服务", "服务", "华南"),
                ("梳子示例零售", "零售", "华北"),
            ]
        )
    ]


def groups(today: date) -> list[dict[str, Any]]:
    del today
    return [
        {
            "group_id": "demo_finance_group_01",
            "group_name": "梳子实业集团",
            "group_business": "制造与企业服务",
            "group_headquarters": "上海",
        },
        {
            "group_id": "demo_finance_group_02",
            "group_name": "梳子商贸集团",
            "group_business": "零售与渠道运营",
            "group_headquarters": "北京",
        },
    ]


def accounts(today: date) -> list[dict[str, Any]]:
    del today
    return [
        {
            "line_code": code,
            "account_name": name,
            "statement_type": statement,
            "account_category": category,
            "normal_balance": side,
        }
        for statement, code, name, category, side in (
            ("profit", "revenue", "营业收入", "主营业务收入", "贷方"),
            ("profit", "cogs", "营业成本", "主营业务成本", "借方"),
            ("profit", "selling_expense", "销售费用", "期间费用", "借方"),
            ("profit", "admin_expense", "管理费用", "期间费用", "借方"),
            ("profit", "tax", "所得税费用", "所得税", "借方"),
            ("balance", "cash", "货币资金", "流动资产", "借方"),
            ("balance", "receivables", "应收账款", "流动资产", "借方"),
            ("balance", "inventory", "存货", "流动资产", "借方"),
            ("balance", "fixed_assets", "固定资产", "非流动资产", "借方"),
            ("balance", "payables", "应付账款", "经营性负债", "贷方"),
            ("balance", "borrowings", "借款", "有息负债", "贷方"),
            ("balance", "capital", "实收资本", "投入资本", "贷方"),
            ("balance", "retained_earnings", "留存收益", "积累权益", "贷方"),
            ("cashflow", "customer_receipts", "销售回款", "经营现金流入", "流入"),
            ("cashflow", "supplier_payments", "采购付款", "经营现金流出", "流出"),
            ("cashflow", "operating_expenses", "经营费用支付", "经营现金流出", "流出"),
            ("cashflow", "income_tax", "所得税支付", "经营现金流出", "流出"),
            ("cashflow", "capital_expenditure", "购建固定资产", "投资现金流出", "流出"),
            ("cashflow", "new_borrowings", "取得借款", "筹资现金流入", "流入"),
            ("cashflow", "loan_repayments", "偿还借款", "筹资现金流出", "流出"),
            ("cashflow", "dividends", "支付股利", "筹资现金流出", "流出"),
        )
    ]


def _financial_rows(today: date) -> dict[str, list[dict[str, Any]]]:

    rng = random.Random(2026100603)
    result: dict[str, list[dict[str, Any]]] = {"profit": [], "balance": [], "cashflow": []}
    for company_index, company in enumerate(companies(today)):
        factor = Decimal(company_index + 1)
        cash = company["opening_cash"]
        receivables, inventory, fixed_assets = (
            Decimal(value) * factor for value in (200_000, 300_000, 600_000)
        )
        payables, borrowings, capital = (
            Decimal(value) * factor for value in (250_000, 650_000, 1_200_000)
        )
        retained = Decimal("0")
        for month_index, month in enumerate(data.month_ends(today)):
            budget_revenue = (
                Decimal(500_000 + month_index * 21_000 + company_index * 40_000) * factor
            )
            revenue = (budget_revenue * Decimal(rng.randint(88, 113)) / 100).quantize(CENT)
            cogs = (revenue * Decimal(rng.randint(49, 63)) / 100).quantize(CENT)
            selling = (revenue * Decimal(rng.randint(8, 12)) / 100).quantize(CENT)
            admin = (revenue * Decimal(rng.randint(6, 9)) / 100).quantize(CENT)
            tax = ((revenue - cogs - selling - admin) * Decimal("0.25")).quantize(CENT)
            net_profit = revenue - cogs - selling - admin - tax
            budget_cost = (budget_revenue * Decimal("0.56")).quantize(CENT)
            budget_selling = (budget_revenue * Decimal("0.10")).quantize(CENT)
            budget_admin = (budget_revenue * Decimal("0.08")).quantize(CENT)
            budget_tax = (
                (budget_revenue - budget_cost - budget_selling - budget_admin) * Decimal("0.25")
            ).quantize(CENT)
            receipts = (revenue * Decimal("0.88") + receivables * Decimal("0.35")).quantize(CENT)
            closing_inventory = Decimal(rng.randint(250_000, 360_000)) * factor
            purchases = cogs + closing_inventory - inventory
            payments = (purchases * Decimal("0.82") + payables * Decimal("0.40")).quantize(CENT)
            capex = Decimal(rng.randint(12_000, 28_000)) * factor
            loans = Decimal(25_000) * factor if month_index % 4 == 0 else Decimal("0")
            repayment = Decimal(rng.randint(8_000, 14_000)) * factor
            dividends = (
                (net_profit * Decimal("0.15")).quantize(CENT)
                if month_index % 3 == 2
                else Decimal("0")
            )

            cash += (
                receipts - payments - selling - admin - tax - capex + loans - repayment - dividends
            )
            receivables += revenue - receipts
            inventory = closing_inventory
            fixed_assets += capex
            payables += purchases - payments
            borrowings += loans - repayment
            retained += net_profit - dividends

            def add(
                kind: str,
                code: str,
                name: str,
                section: str,
                order: int,
                amount: Decimal,
                budget: Decimal | None = None,
                *,
                company_id: str = company["company_id"],
                report_date: date = month,
            ) -> None:
                row = {
                    "line_id": f"{company_id}_{report_date:%Y%m}_{code}",
                    "company_id": company_id,
                    "report_date": report_date,
                    "line_code": code,
                    "line_name": name,
                    "section": section,
                    "line_order": order,
                    "amount": amount.quantize(CENT),
                }
                if budget is not None:
                    row["budget_amount"] = budget.quantize(CENT)
                result[kind].append(row)

            for order, (code, name, section, amount, budget) in enumerate(
                [
                    ("revenue", "营业收入", "收入", revenue, budget_revenue),
                    ("cogs", "营业成本", "成本", cogs, budget_cost),
                    ("selling_expense", "销售费用", "费用", selling, budget_selling),
                    ("admin_expense", "管理费用", "费用", admin, budget_admin),
                    ("tax", "所得税费用", "税费", tax, budget_tax),
                ],
                1,
            ):
                add("profit", code, name, section, order, amount, budget)
            for order, (code, name, section, amount) in enumerate(
                [
                    ("cash", "货币资金", "资产", cash),
                    ("receivables", "应收账款", "资产", receivables),
                    ("inventory", "存货", "资产", inventory),
                    ("fixed_assets", "固定资产", "资产", fixed_assets),
                    ("payables", "应付账款", "负债", payables),
                    ("borrowings", "借款", "负债", borrowings),
                    ("capital", "实收资本", "权益", capital),
                    ("retained_earnings", "留存收益", "权益", retained),
                ],
                1,
            ):
                add("balance", code, name, section, order, amount)
            for order, (code, name, section, amount) in enumerate(
                [
                    ("customer_receipts", "销售回款", "经营活动", receipts),
                    ("supplier_payments", "采购付款", "经营活动", -payments),
                    ("operating_expenses", "经营费用支付", "经营活动", -selling - admin),
                    ("income_tax", "所得税支付", "经营活动", -tax),
                    ("capital_expenditure", "购建固定资产", "投资活动", -capex),
                    ("new_borrowings", "取得借款", "筹资活动", loans),
                    ("loan_repayments", "偿还借款", "筹资活动", -repayment),
                    ("dividends", "支付股利", "筹资活动", -dividends),
                ],
                1,
            ):
                add("cashflow", code, name, section, order, amount)
    return result


def profit_rows(today: date) -> list[dict[str, Any]]:
    return _financial_rows(today)["profit"]


def balance_rows(today: date) -> list[dict[str, Any]]:
    return _financial_rows(today)["balance"]


def cashflow_rows(today: date) -> list[dict[str, Any]]:
    return _financial_rows(today)["cashflow"]


def _spec(id_: str, name: str, columns: list[dict[str, Any]], key: str = "line_id") -> DatasetSpec:
    return DatasetSpec(
        id=f"demo_finance_{id_}",
        name=f"演示 · {name}",
        description="财务报表演示假数据；人民币；仅包含叶子科目，不存重复小计。",
        primary_key=[key],
        columns=columns,
        tags=["演示", "财务报表"],
    )


_LINE_COLUMNS = [
    col("line_id", "string", "行编号", nullable=False),
    col("company_id", "string", "公司编号", nullable=False),
    col("report_date", "date", "报告月末", nullable=False),
    col("line_code", "string", "科目编码", nullable=False),
    col("line_name", "string", "科目名称", nullable=False),
    col("section", "string", "报表分类", nullable=False),
    col("line_order", "integer", "展示顺序", nullable=False),
    money("amount", "金额"),
]
DATASETS: list[DemoDataset] = [
    DemoDataset(
        _spec(
            "companies",
            "公司主数据",
            [
                col("company_id", "string", "公司编号", nullable=False),
                col("company_name", "string", "公司名称", nullable=False),
                col("industry", "string", "行业", nullable=False),
                col("region", "string", "区域", nullable=False),
                col("group_id", "string", "集团编号", nullable=False),
                money("opening_cash", "期初现金"),
            ],
            "company_id",
        ),
        companies,
    ),
    DemoDataset(
        _spec("profit", "月度损益与预算", [*_LINE_COLUMNS, money("budget_amount", "预算金额")]),
        profit_rows,
    ),
    DemoDataset(_spec("balance", "月末资产负债余额", _LINE_COLUMNS), balance_rows),
    DemoDataset(_spec("cashflow", "月度现金收支", _LINE_COLUMNS), cashflow_rows),
    DemoDataset(
        _spec(
            "groups",
            "经营集团",
            [
                col("group_id", "string", "集团编号", nullable=False),
                col("group_name", "string", "经营集团", nullable=False),
                col("group_business", "string", "集团主营业务", nullable=False),
                col("group_headquarters", "string", "集团总部", nullable=False),
            ],
            "group_id",
        ),
        groups,
    ),
    DemoDataset(
        _spec(
            "accounts",
            "会计科目目录",
            [
                col("line_code", "string", "科目编码", nullable=False),
                col("account_name", "string", "科目名称", nullable=False),
                col("statement_type", "string", "报表类型", nullable=False),
                col("account_category", "string", "科目类别", nullable=False),
                col("normal_balance", "string", "正常余额方向", nullable=False),
            ],
            "line_code",
        ),
        accounts,
    ),
]


def _sum(
    name: str, title: str, column: str = "amount", *, predicate: str | None = None
) -> dict[str, Any]:
    return measure(
        name,
        "sum",
        title,
        column,
        format="currency",
        **({"filters": [{"sql": predicate}]} if predicate else {}),
    )


def _line(code: str) -> str:
    return f"{{CUBE}}.\"line_code\" = '{code}'"


_PROFIT_METRICS = [
    _sum("amount_total", "实际金额"),
    _sum("budget_total", "预算金额", "budget_amount"),
    _sum("revenue_total", "营业收入", predicate=_line("revenue")),
    _sum("cost_total", "营业成本", predicate=_line("cogs")),
    _sum("expense_total", "期间费用", predicate="{CUBE}.\"section\" = '费用'"),
    _sum("tax_total", "所得税", predicate=_line("tax")),
    measure(
        "net_profit",
        "number",
        "净利润",
        sql="{revenue_total} - {cost_total} - {expense_total} - {tax_total}",
        format="currency",
    ),
    measure(
        "profit_margin",
        "number",
        "净利率",
        sql="ROUND({net_profit} / NULLIF({revenue_total}, 0), 4)",
        format="percent",
    ),
    _sum("budget_revenue", "预算收入", "budget_amount", predicate=_line("revenue")),
    _sum("budget_cost", "预算成本", "budget_amount", predicate=_line("cogs")),
    _sum("budget_expense", "预算费用", "budget_amount", predicate="{CUBE}.\"section\" = '费用'"),
    _sum("budget_tax", "预算所得税", "budget_amount", predicate=_line("tax")),
    measure(
        "budget_net_profit",
        "number",
        "预算净利润",
        sql="{budget_revenue} - {budget_cost} - {budget_expense} - {budget_tax}",
        format="currency",
    ),
    measure(
        "budget_achievement",
        "number",
        "收入预算达成率",
        sql="ROUND({revenue_total} / NULLIF({budget_revenue}, 0), 4)",
        format="percent",
    ),
    measure(
        "gross_profit",
        "number",
        "营业毛利",
        sql="{revenue_total} - {cost_total}",
        format="currency",
    ),
    measure(
        "gross_margin",
        "number",
        "营业毛利率",
        sql="ROUND({gross_profit} / NULLIF({revenue_total}, 0), 4)",
        format="percent",
    ),
    measure(
        "revenue_budget_variance",
        "number",
        "收入预算差额",
        sql="{revenue_total} - {budget_revenue}",
        format="currency",
    ),
]
_BALANCE_METRICS = [
    _sum("balance_total", "期末余额"),
    _sum("assets_total", "资产总额", predicate="{CUBE}.\"section\" = '资产'"),
    _sum("liabilities_total", "负债总额", predicate="{CUBE}.\"section\" = '负债'"),
    _sum("equity_total", "权益总额", predicate="{CUBE}.\"section\" = '权益'"),
    _sum("cash_total", "期末现金", predicate=_line("cash")),
    _sum("receivables_total", "应收账款", predicate=_line("receivables")),
    measure(
        "debt_ratio",
        "number",
        "资产负债率",
        sql="ROUND({liabilities_total} / NULLIF({assets_total}, 0), 4)",
        format="percent",
    ),
]
_CASHFLOW_METRICS = [
    _sum("cashflow_total", "现金流量"),
    _sum("operating_cashflow", "经营现金流", predicate="{CUBE}.\"section\" = '经营活动'"),
    _sum("investing_cashflow", "投资现金流", predicate="{CUBE}.\"section\" = '投资活动'"),
    _sum("financing_cashflow", "筹资现金流", predicate="{CUBE}.\"section\" = '筹资活动'"),
]
_FIELDS = ["report_date", "line_code", "line_name", "section", "line_order"]
_COMPANY_FIELDS = ["company_name", "industry", "region"]
_GROUP_FIELDS = ["group_name", "group_business", "group_headquarters"]
_ACCOUNT_FIELDS = ["account_name", "statement_type", "account_category", "normal_balance"]


def _cube(name: str, title: str, metrics: list[dict[str, Any]]) -> dict[str, Any]:
    return {
        "name": name,
        "title": title,
        "dimensions": [
            dim("line_id", "string", "行编号", key=True),
            dim("report_date", "time", "报告月末"),
            dim("line_code", "string", "科目编码"),
            dim("line_name", "string", "科目"),
            dim("section", "string", "报表分类"),
            dim("line_order", "number", "展示顺序"),
        ],
        "measures": metrics,
        "joins": [
            {
                "name": "finance_company",
                "relationship": "many_to_one",
                "sql": '{CUBE}."company_id" = {finance_company}."company_id"',
            },
            {
                "name": "finance_account",
                "relationship": "many_to_one",
                "sql": '{CUBE}."line_code" = {finance_account}."line_code"',
            },
        ],
    }


MODELS: list[SemanticModelDraft] = [
    SemanticModelDraft(
        id=MODEL_IDS[view],
        name=f"演示 · {title}",
        timezone="Asia/Shanghai",
        description="报表事实关联公司与会计科目，公司再关联经营集团，支持集团、公司、科目类别分析。"
        "损益与现金流为期间发生额，资产负债为月末存量；三表分别取数，避免跨事实重复金额。",
        native={
            "cubes": [
                _cube(cube, title, metrics),
                {
                    "name": "finance_company",
                    "title": "公司",
                    "dimensions": [
                        dim("company_id", "string", "公司编号", key=True),
                        dim("company_name", "string", "公司"),
                        dim("industry", "string", "行业"),
                        dim("region", "string", "区域"),
                    ],
                    "joins": [
                        {
                            "name": "finance_group",
                            "relationship": "many_to_one",
                            "sql": '{CUBE}."group_id" = {finance_group}."group_id"',
                        }
                    ],
                },
                {
                    "name": "finance_group",
                    "title": "经营集团",
                    "dimensions": [
                        dim("group_id", "string", "集团编号", key=True),
                        dim("group_name", "string", "经营集团"),
                        dim("group_business", "string", "集团主营业务"),
                        dim("group_headquarters", "string", "集团总部"),
                    ],
                },
                {
                    "name": "finance_account",
                    "title": "会计科目",
                    "dimensions": [
                        dim("line_code", "string", "科目编码", key=True),
                        dim("account_name", "string", "科目名称"),
                        dim("statement_type", "string", "报表类型"),
                        dim("account_category", "string", "科目类别"),
                        dim("normal_balance", "string", "正常余额方向"),
                    ],
                },
            ],
            "views": [
                {
                    "name": view,
                    "title": title,
                    "cubes": [
                        {
                            "join_path": cube,
                            "includes": [*_FIELDS, *[item["name"] for item in metrics]],
                        },
                        {"join_path": f"{cube}.finance_company", "includes": _COMPANY_FIELDS},
                        {
                            "join_path": f"{cube}.finance_company.finance_group",
                            "includes": _GROUP_FIELDS,
                        },
                        {"join_path": f"{cube}.finance_account", "includes": _ACCOUNT_FIELDS},
                    ],
                }
            ],
        },
        bindings={
            cube: CubeBinding(dataset_id=f"demo_{cube}"),
            "finance_company": CubeBinding(dataset_id="demo_finance_companies"),
            "finance_group": CubeBinding(dataset_id="demo_finance_groups"),
            "finance_account": CubeBinding(dataset_id="demo_finance_accounts"),
        },
    )
    for cube, view, title, metrics in (
        ("finance_profit", PROFIT, "损益与预算", _PROFIT_METRICS),
        ("finance_balance", BALANCE, "资产负债", _BALANCE_METRICS),
        ("finance_cashflow", CASHFLOW, "现金流量", _CASHFLOW_METRICS),
    )
]


def files(today: date) -> list[AsCodeFile]:
    last = data.month_ends(today)[-1]
    main, statements = "经营与预算", "财务报表"

    def latest(view: str) -> dict[str, Any]:
        return reports.date_equals(view, "report_date", last)

    def card(name: str, folder: str, view: str, metric: str) -> AsCodeFile:
        return reports.chart(
            name,
            folder,
            MODEL_IDS[view],
            view,
            reports.query(view, MODEL_IDS[view], [], [metric], filters=latest(view)),
            {
                "type": "big_number",
                "config": {"label": name, "selectedField": reports.fid(view, metric)},
            },
        )

    table_config = {
        "type": "table",
        "config": {"showTableNames": False, "showColumnCalculation": False},
    }
    asset_filter = latest(BALANCE)
    asset_filter["dimensions"]["and"].append(
        {
            "id": "assets_only",
            "target": {"fieldId": reports.fid(BALANCE, "section")},
            "operator": "equals",
            "values": ["资产"],
        }
    )
    charts = [
        card("本月营业收入", main, PROFIT, "revenue_total"),
        card("本月净利润", main, PROFIT, "net_profit"),
        card("本月净利率", main, PROFIT, "profit_margin"),
        reports.chart(
            "收入与预算趋势",
            main,
            MODEL_ID,
            PROFIT,
            reports.query(
                PROFIT,
                MODEL_ID,
                ["report_date_month"],
                ["revenue_total", "budget_revenue"],
                sorts=[("report_date_month", False)],
            ),
            reports.cartesian(
                PROFIT, "report_date_month", ["revenue_total", "budget_revenue"], "line"
            ),
        ),
        reports.chart(
            "净利润与预算趋势",
            main,
            MODEL_ID,
            PROFIT,
            reports.query(
                PROFIT,
                MODEL_ID,
                ["report_date_month"],
                ["net_profit", "budget_net_profit"],
                sorts=[("report_date_month", False)],
            ),
            reports.cartesian(
                PROFIT, "report_date_month", ["net_profit", "budget_net_profit"], "line"
            ),
        ),
        reports.chart(
            "公司经营表现",
            main,
            MODEL_ID,
            PROFIT,
            reports.query(
                PROFIT,
                MODEL_ID,
                ["group_name", "company_name"],
                ["revenue_total", "net_profit", "profit_margin", "budget_achievement"],
                filters=latest(PROFIT),
                sorts=[("revenue_total", True)],
            ),
            table_config,
        ),
        reports.chart(
            "利润表",
            statements,
            MODEL_ID,
            PROFIT,
            reports.query(
                PROFIT,
                MODEL_ID,
                ["line_order", "line_name"],
                ["amount_total", "budget_total"],
                filters=latest(PROFIT),
                sorts=[("line_order", False)],
            ),
            table_config,
            description="叶子科目的实际与预算；费用为正数，净利润在独立指标中按收入减成本费用税费计算。",
        ),
        reports.chart(
            "资产负债表",
            statements,
            MODEL_IDS[BALANCE],
            BALANCE,
            reports.query(
                BALANCE,
                MODEL_IDS[BALANCE],
                ["line_order", "section", "line_name"],
                ["balance_total"],
                filters=latest(BALANCE),
                sorts=[("line_order", False)],
            ),
            table_config,
            description="最近完整月末余额，资产=负债+权益；不跨期间累计，不对两侧做重复合计。",
        ),
        reports.chart(
            "现金流量表",
            statements,
            MODEL_IDS[CASHFLOW],
            CASHFLOW,
            reports.query(
                CASHFLOW,
                MODEL_IDS[CASHFLOW],
                ["line_order", "section", "line_name"],
                ["cashflow_total"],
                filters=latest(CASHFLOW),
                sorts=[("line_order", False)],
            ),
            table_config,
        ),
        card("期末现金余额", statements, BALANCE, "cash_total"),
        reports.chart(
            "经营现金流趋势",
            statements,
            MODEL_IDS[CASHFLOW],
            CASHFLOW,
            reports.query(
                CASHFLOW,
                MODEL_IDS[CASHFLOW],
                ["report_date_month"],
                ["operating_cashflow", "cashflow_total"],
                sorts=[("report_date_month", False)],
            ),
            reports.cartesian(
                CASHFLOW, "report_date_month", ["operating_cashflow", "cashflow_total"], "bar"
            ),
        ),
        reports.chart(
            "期末资产结构",
            statements,
            MODEL_IDS[BALANCE],
            BALANCE,
            reports.query(
                BALANCE,
                MODEL_IDS[BALANCE],
                ["line_name"],
                ["balance_total"],
                filters=asset_filter,
                sorts=[("balance_total", True)],
            ),
            reports.cartesian(BALANCE, "line_name", ["balance_total"]),
        ),
    ]
    view_by_chart = {
        "本月营业收入": PROFIT,
        "本月净利润": PROFIT,
        "本月净利率": PROFIT,
        "收入与预算趋势": PROFIT,
        "净利润与预算趋势": PROFIT,
        "公司经营表现": PROFIT,
        "利润表": PROFIT,
        "资产负债表": BALANCE,
        "现金流量表": CASHFLOW,
        "期末现金余额": BALANCE,
        "经营现金流趋势": CASHFLOW,
        "期末资产结构": BALANCE,
    }

    def build(
        name: str, layout: list[tuple[str, str, int, int, int, int]], note: str
    ) -> AsCodeFile:
        tiles = []
        targets = {}
        for folder, title, x, y, w, h in layout:
            tile_id = str(uuid5(NAMESPACE_URL, f"shuzi-demo/finance/{name}/{title}"))
            tiles.append(reports.tile(f"{folder}/{title}", x, y, w, h, tile_id))
            view = view_by_chart[title]
            targets[tile_id] = {"fieldId": reports.fid(view, "company_name"), "tableName": view}
        company_filter = {
            "id": str(uuid5(NAMESPACE_URL, f"shuzi-demo/finance/{name}/company")),
            "label": "公司",
            "target": {"fieldId": reports.fid(PROFIT, "company_name"), "tableName": PROFIT},
            "operator": "equals",
            "values": [],
            "tileTargets": targets,
        }
        return reports.dashboard(name, tiles, [company_filter], description=note)

    dashboards = [
        build(
            DASHBOARD_NAMES[0],
            [
                (main, "本月营业收入", 0, 0, 12, 2),
                (main, "本月净利润", 12, 0, 12, 2),
                (main, "本月净利率", 24, 0, 12, 2),
                (main, "收入与预算趋势", 0, 2, 18, 3),
                (main, "净利润与预算趋势", 18, 2, 18, 3),
                (main, "公司经营表现", 0, 5, 36, 4),
            ],
            f"**财务演示假数据** · 人民币 · 指标为 {last:%Y-%m}，趋势覆盖近12个完整月。"
            "收入预算达成率按合计金额计算；可按公司筛选。",
        ),
        build(
            DASHBOARD_NAMES[1],
            [
                (statements, "期末现金余额", 0, 0, 8, 3),
                (statements, "期末资产结构", 8, 0, 14, 3),
                (statements, "经营现金流趋势", 22, 0, 14, 3),
                (statements, "利润表", 0, 3, 12, 6),
                (statements, "资产负债表", 12, 3, 12, 6),
                (statements, "现金流量表", 24, 3, 12, 6),
            ],
            f"**财务三表演示假数据** · {last:%Y-%m} · 人民币。资产负债为月末余额；"
            "现金流正数为流入、负数为流出。资产=负债+权益，现金变动与现金流勾稽。",
        ),
    ]
    return [*charts, *dashboards]
