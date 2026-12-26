from __future__ import annotations

import random
from datetime import date
from decimal import Decimal
from typing import Any
from uuid import NAMESPACE_URL, uuid5

from contracts.dataset import DatasetSpec
from contracts.semantic_model import CubeBinding, SemanticModelDraft
from modules.demo import realestate, reports
from modules.demo.data import month_ends
from modules.demo.definitions import AsCodeFile, DemoDataset, col, dim, measure, money

KEY = "budget"
SPACE_NAME = "演示 · 全面预算管理"
DASHBOARD_NAMES = ("预算执行总览", "差异与资本性支出")
EXECUTION, DRIVERS, CAPEX = "budget_overview", "rent_driver_overview", "capex_overview"
MODEL_IDS = {
    EXECUTION: "demo_budget_execution",
    DRIVERS: "demo_budget_drivers",
    CAPEX: "demo_budget_capex",
}
CENT = Decimal("0.01")
VERSIONS = ("年度预算", "最新预测", "实际")
ACCOUNTS = [
    ("4001", "租金收入", "收入", "租赁收入"),
    ("4002", "物业管理费", "收入", "服务收入"),
    ("4003", "停车及其他", "收入", "服务收入"),
    ("5001", "能耗", "成本", "运营成本"),
    ("5002", "维修维护", "成本", "运营成本"),
    ("5003", "保洁安保", "成本", "运营成本"),
    ("5004", "园区人工", "成本", "运营成本"),
    ("6001", "销售费用", "费用", "期间费用"),
    ("6002", "管理费用", "费用", "期间费用"),
    ("6003", "财务费用", "费用", "期间费用"),
]
_LEVEL1 = {code: level1 for code, _, level1, _ in ACCOUNTS}
_COST_SPLIT = (("5001", Decimal("0.35")), ("5002", Decimal("0.25")), ("5003", Decimal("0.25")))

_DEPARTMENTS = [
    ("cc_group_ops", "运营管理部", "6001", 900_000),
    ("cc_group_inv", "投资部", "6002", 2_400_000),
    ("cc_group_fin", "财务部", "6003", 1_600_000),
]


def cost_centers(today: date) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = [
        {
            "cost_center_id": "cc_group",
            "cost_center_name": "集团本部",
            "level": "集团",
            "parent_id": None,
            "region": "集团",
            "park_id": None,
        }
    ]
    rows += [
        {
            "cost_center_id": cc,
            "cost_center_name": name,
            "level": "部门",
            "parent_id": "cc_group",
            "region": "集团",
            "park_id": None,
        }
        for cc, name, _, _ in _DEPARTMENTS
    ]
    rows += [
        {
            "cost_center_id": f"cc_region_{index + 1}",
            "cost_center_name": f"{region}区域",
            "level": "区域",
            "parent_id": "cc_group",
            "region": region,
            "park_id": None,
        }
        for index, region in enumerate(realestate.REGIONS)
    ]
    region_cc = {region: f"cc_region_{i + 1}" for i, region in enumerate(realestate.REGIONS)}
    rows += [
        {
            "cost_center_id": f"cc_{park['park_id']}",
            "cost_center_name": park["park_name"],
            "level": "园区",
            "parent_id": region_cc[park["region"]],
            "region": park["region"],
            "park_id": park["park_id"],
        }
        for park in realestate.parks(today)
    ]
    return rows


def accounts(today: date) -> list[dict[str, Any]]:
    del today
    return [
        {"account_code": code, "account_name": name, "level1": level1, "level2": level2}
        for code, name, level1, level2 in ACCOUNTS
    ]


def _actuals(today: date) -> dict[tuple[str, date, str], Decimal]:

    out: dict[tuple[str, date, str], Decimal] = {}
    for row in realestate.park_months(today):
        cc, month = f"cc_{row['park_id']}", row["month_end"]
        out[(cc, month, "4001")] = row["rental_income"]
        fee = (row["other_income"] * Decimal("0.7")).quantize(CENT)
        out[(cc, month, "4002")] = fee
        out[(cc, month, "4003")] = row["other_income"] - fee
        left = row["operating_cost"]
        for code, share in _COST_SPLIT:
            part = (row["operating_cost"] * share).quantize(CENT)
            out[(cc, month, code)] = part
            left -= part
        out[(cc, month, "5004")] = left
    for month in month_ends(today, realestate.MONTHS):
        for cc, _, code, base in _DEPARTMENTS:
            rng = random.Random(f"{realestate.SEED}/dept/{cc}/{month}")
            out[(cc, month, code)] = (Decimal(base) * Decimal(rng.randint(85, 118)) / 100).quantize(
                CENT
            )
    return out


def _year_months(latest: date) -> list[date]:

    months = month_ends(date(latest.year + 1, 1, 1), 12)
    assert months[0].year == latest.year
    return months


def lines(today: date) -> list[dict[str, Any]]:
    actual = _actuals(today)
    latest = month_ends(today, 1)[-1]
    year = _year_months(latest)
    rows: list[dict[str, Any]] = []

    def add(version: str, cc: str, month: date, code: str, amount: Decimal) -> None:
        rows.append(
            {
                "line_id": f"{version}_{cc}_{month:%Y%m}_{code}",
                "version": version,
                "fiscal_year": str(month.year),
                "month_end": month,
                "closed": "是" if month <= latest else "否",
                "cost_center_id": cc,
                "account_code": code,
                "level1": _LEVEL1[code],
                "amount": amount,
            }
        )

    for (cc, month, code), amount in sorted(
        actual.items(), key=lambda item: (item[0][0], item[0][1], item[0][2])
    ):
        add("实际", cc, month, code, amount)
    rent_plan = _rent_plan(today)
    centers = sorted({cc for cc, _, _ in actual})
    for cc in centers:
        codes = sorted({code for c, _, code in actual if c == cc})
        for code in codes:
            rng = random.Random(f"{realestate.SEED}/budget/{cc}/{code}/{latest.year}")
            growth = Decimal(rng.randint(102, 108)) / 100
            for month in year:
                driver = rent_plan.get((cc.removeprefix("cc_"), month)) if code == "4001" else None
                if driver:
                    plan = driver[0] * driver[1]
                else:
                    base = actual[(cc, _same_month_last_year(month), code)]
                    plan = (base * growth).quantize(CENT)
                add("年度预算", cc, month, code, plan)
                if month <= latest:
                    add("最新预测", cc, month, code, actual[(cc, month, code)])
                else:
                    tweak = (
                        Decimal(
                            random.Random(f"{realestate.SEED}/fc/{cc}/{code}/{month}").randint(
                                97, 103
                            )
                        )
                        / 100
                    )
                    add("最新预测", cc, month, code, (plan * tweak).quantize(CENT))
    return rows


def _same_month_last_year(month: date) -> date:
    return _month_end(month.year - 1, month.month)


def _month_end(year: int, month: int) -> date:
    return month_ends(date(year + (month == 12), month % 12 + 1, 1), 1)[-1]


def _rent_plan(today: date) -> dict[tuple[str, date], tuple[Decimal, Decimal]]:

    latest = month_ends(today, 1)[-1]
    months = {(r["park_id"], r["month_end"]): r for r in realestate.park_months(today)}
    out = {}
    for park in realestate.parks(today):
        rng = random.Random(f"{realestate.SEED}/driver/{park['park_id']}/{latest.year}")
        area_growth = Decimal(rng.randint(100, 104)) / 100
        price_growth = Decimal(rng.randint(102, 106)) / 100
        for month in _year_months(latest):
            last_year = months[(park["park_id"], _same_month_last_year(month))]
            price = last_year["rental_income"] / last_year["leased_sqm"]
            area = min(
                park["gla_sqm"], (last_year["leased_sqm"] * area_growth).quantize(Decimal(1))
            )
            out[(park["park_id"], month)] = (area, (price * price_growth).quantize(CENT))
    return out


def rent_drivers(today: date) -> list[dict[str, Any]]:

    latest = month_ends(today, 1)[-1]
    plan = _rent_plan(today)
    months = {(r["park_id"], r["month_end"]): r for r in realestate.park_months(today)}
    rows = []
    for park in realestate.parks(today):
        for month in [m for m in _year_months(latest) if m <= latest]:
            now = months[(park["park_id"], month)]
            area, price = plan[(park["park_id"], month)]
            rows.append(
                {
                    "driver_id": f"{park['park_id']}_{month:%Y%m}",
                    "month_end": month,
                    "fiscal_year": str(month.year),
                    "closed": "是",
                    "cost_center_id": f"cc_{park['park_id']}",
                    "budget_area": area,
                    "budget_price": price,
                    "actual_area": now["leased_sqm"],
                    "actual_rent": now["rental_income"],
                }
            )
    return rows


_CATEGORIES = ("改造升级", "屋顶光伏", "冷链设备", "消防安全")


def capex(today: date) -> list[dict[str, Any]]:
    latest = month_ends(today, 1)[-1]
    rows = []
    for index, park in enumerate(realestate.parks(today)):
        if index % 3 == 2:
            continue
        rng = random.Random(f"{realestate.SEED}/capex/{park['park_id']}/{latest.year}")
        category = _CATEGORIES[index % 4]
        planned = Decimal(rng.randint(80, 600)) * 100_000
        committed = (planned * Decimal(rng.randint(60, 100)) / 100).quantize(CENT)
        spent = (committed * Decimal(rng.randint(30, 95)) / 100).quantize(CENT)
        start = date(latest.year, rng.randint(1, max(1, latest.month)), 1)
        rows.append(
            {
                "project_id": f"capex_{park['park_id']}",
                "project_name": f"{park['park_name']}{category}项目",
                "cost_center_id": f"cc_{park['park_id']}",
                "category": category,
                "budget_amount": planned,
                "committed_amount": committed,
                "actual_amount": spent,
                "start_date": start,
                "planned_end": _month_end(latest.year + 1, start.month),
            }
        )
    return rows


def _spec(id_: str, name: str, key: str, columns: list[dict[str, Any]]) -> DatasetSpec:
    return DatasetSpec(
        id=f"demo_budget_{id_}",
        name=f"演示 · {name}",
        description="全面预算演示假数据；人民币。园区的实际经营数据和园区租赁、基金与资产管理空间同源。",
        primary_key=[key],
        columns=columns,
        tags=["演示", "全面预算"],
    )


DATASETS: list[DemoDataset] = [
    DemoDataset(
        _spec(
            "cost_centers",
            "成本中心",
            "cost_center_id",
            [
                col("cost_center_id", "string", "成本中心编号", nullable=False),
                col("cost_center_name", "string", "成本中心", nullable=False),
                col("level", "string", "层级", nullable=False),
                col("parent_id", "string", "上级成本中心"),
                col("region", "string", "区域", nullable=False),
                col("park_id", "string", "园区编号"),
            ],
        ),
        cost_centers,
    ),
    DemoDataset(
        _spec(
            "accounts",
            "预算科目",
            "account_code",
            [
                col("account_code", "string", "科目编码", nullable=False),
                col("account_name", "string", "科目", nullable=False),
                col("level1", "string", "一级科目", nullable=False),
                col("level2", "string", "二级科目", nullable=False),
            ],
        ),
        accounts,
    ),
    DemoDataset(
        _spec(
            "lines",
            "预算与实际",
            "line_id",
            [
                col("line_id", "string", "行编号", nullable=False),
                col("version", "string", "版本", nullable=False),
                col("fiscal_year", "string", "年度", nullable=False),
                col("month_end", "date", "月末", nullable=False),
                col("closed", "string", "已结账", nullable=False),
                col("cost_center_id", "string", "成本中心编号", nullable=False),
                col("account_code", "string", "科目编码", nullable=False),
                col("level1", "string", "一级科目", nullable=False),
                money("amount", "金额"),
            ],
        ),
        lines,
    ),
    DemoDataset(
        _spec(
            "rent_drivers",
            "租金量价驱动",
            "driver_id",
            [
                col("driver_id", "string", "驱动编号", nullable=False),
                col("month_end", "date", "月末", nullable=False),
                col("fiscal_year", "string", "年度", nullable=False),
                col("closed", "string", "已结账", nullable=False),
                col("cost_center_id", "string", "成本中心编号", nullable=False),
                money("budget_area", "预算出租面积（平方米）"),
                money("budget_price", "预算月租金单价（元/平方米）"),
                money("actual_area", "实际出租面积（平方米）"),
                money("actual_rent", "实际租金收入"),
            ],
        ),
        rent_drivers,
    ),
    DemoDataset(
        _spec(
            "capex",
            "资本性支出项目",
            "project_id",
            [
                col("project_id", "string", "项目编号", nullable=False),
                col("project_name", "string", "项目", nullable=False),
                col("cost_center_id", "string", "成本中心编号", nullable=False),
                col("category", "string", "类别", nullable=False),
                money("budget_amount", "预算金额"),
                money("committed_amount", "已承诺金额"),
                money("actual_amount", "已发生金额"),
                col("start_date", "date", "开工日期", nullable=False),
                col("planned_end", "date", "计划完工", nullable=False),
            ],
        ),
        capex,
    ),
]


def _version(name: str, title: str, version: str, level1: str | None = None) -> dict[str, Any]:
    predicate = f"{{CUBE}}.\"version\" = '{version}'"
    if level1:
        predicate += f" AND {{CUBE}}.\"level1\" = '{level1}'"
    return measure(name, "sum", title, "amount", format="currency", filters=[{"sql": predicate}])


def _number(name: str, title: str, sql: str, *, percent: bool = False) -> dict[str, Any]:
    return measure(name, "number", title, sql=sql, format="percent" if percent else "currency")


_EXECUTION_METRICS = [
    _version("actual_total", "实际", "实际"),
    _version("budget_total", "预算", "年度预算"),
    _version("outlook_total", "全年预计（最新预测）", "最新预测"),
    _number("variance_total", "差异（实际 − 预算）", "{actual_total} - {budget_total}"),
    _number(
        "achievement",
        "达成率",
        "ROUND({actual_total} / NULLIF({budget_total}, 0), 4)",
        percent=True,
    ),
    _version("revenue_actual", "收入实际", "实际", "收入"),
    _version("revenue_budget", "收入预算", "年度预算", "收入"),
    _version("revenue_outlook", "收入全年预计", "最新预测", "收入"),
    _version("cost_actual", "成本实际", "实际", "成本"),
    _version("cost_budget", "成本预算", "年度预算", "成本"),
    _version("cost_outlook", "成本全年预计", "最新预测", "成本"),
    _version("expense_actual", "费用实际", "实际", "费用"),
    _version("expense_budget", "费用预算", "年度预算", "费用"),
    _version("expense_outlook", "费用全年预计", "最新预测", "费用"),
    _number(
        "revenue_achievement",
        "收入达成率",
        "ROUND({revenue_actual} / NULLIF({revenue_budget}, 0), 4)",
        percent=True,
    ),
    _number("profit_actual", "利润实际", "{revenue_actual} - {cost_actual} - {expense_actual}"),
    _number("profit_budget", "利润预算", "{revenue_budget} - {cost_budget} - {expense_budget}"),
    _number(
        "profit_outlook", "利润全年预计", "{revenue_outlook} - {cost_outlook} - {expense_outlook}"
    ),
]
_DRIVER_METRICS = [
    measure(
        "budget_rent",
        "sum",
        "预算租金",
        sql='{CUBE}."budget_area" * {CUBE}."budget_price"',
        format="currency",
    ),
    measure("actual_rent_total", "sum", "实际租金", "actual_rent", format="currency"),
    measure(
        "volume_effect",
        "sum",
        "数量影响（出租面积）",
        sql='({CUBE}."actual_area" - {CUBE}."budget_area") * {CUBE}."budget_price"',
        format="currency",
    ),
    measure(
        "price_effect",
        "sum",
        "价格影响（单价）",
        sql='{CUBE}."actual_rent" - {CUBE}."budget_price" * {CUBE}."actual_area"',
        format="currency",
    ),
    _number("rent_variance", "租金差异", "{actual_rent_total} - {budget_rent}"),
]
_CAPEX_METRICS = [
    measure("capex_budget", "sum", "资本性支出预算", "budget_amount", format="currency"),
    measure("capex_committed", "sum", "已承诺", "committed_amount", format="currency"),
    measure("capex_actual", "sum", "已发生", "actual_amount", format="currency"),
    _number(
        "execution_rate",
        "执行率（已发生 / 预算）",
        "ROUND({capex_actual} / NULLIF({capex_budget}, 0), 4)",
        percent=True,
    ),
    _number(
        "commitment_rate",
        "承诺率（已承诺 / 预算）",
        "ROUND({capex_committed} / NULLIF({capex_budget}, 0), 4)",
        percent=True,
    ),
]
COST_CENTER_CUBE: dict[str, Any] = {
    "name": "budget_cost_center",
    "title": "成本中心",
    "dimensions": [
        dim("cost_center_id", "string", "成本中心编号", key=True),
        dim("cost_center_name", "string", "成本中心"),
        dim("level", "string", "层级"),
        dim("region", "string", "区域"),
    ],
}
ACCOUNT_CUBE: dict[str, Any] = {
    "name": "budget_account",
    "title": "预算科目",
    "dimensions": [
        dim("account_code", "string", "科目编码", key=True),
        dim("account_name", "string", "科目"),
        dim("level2", "string", "二级科目"),
    ],
}
_CC_FIELDS = ["cost_center_name", "level", "region"]


def _join(cube: str, key: str) -> dict[str, Any]:
    return {
        "name": cube,
        "relationship": "many_to_one",
        "sql": f'{{CUBE}}."{key}" = {{{cube}}}."{key}"',
    }


def _model(
    view: str,
    title: str,
    fact: dict[str, Any],
    dataset: str,
    fields: list[str],
    description: str,
    with_account: bool = False,
) -> SemanticModelDraft:
    parts = [
        {"join_path": fact["name"], "includes": fields},
        {"join_path": f"{fact['name']}.budget_cost_center", "includes": _CC_FIELDS},
    ]
    bindings = {
        fact["name"]: CubeBinding(dataset_id=f"demo_budget_{dataset}"),
        "budget_cost_center": CubeBinding(dataset_id="demo_budget_cost_centers"),
    }
    cubes = [fact, COST_CENTER_CUBE]
    if with_account:
        parts.append(
            {
                "join_path": f"{fact['name']}.budget_account",
                "includes": ["account_name", "level2"],
            }
        )
        bindings["budget_account"] = CubeBinding(dataset_id="demo_budget_accounts")
        cubes.append(ACCOUNT_CUBE)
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
        EXECUTION,
        "预算执行",
        {
            "name": "budget_line",
            "title": "预算与实际",
            "dimensions": [
                dim("line_id", "string", "行编号", key=True),
                dim("version", "string", "版本"),
                dim("fiscal_year", "string", "年度"),
                dim("month_end", "time", "月末"),
                dim("closed", "string", "已结账"),
                dim("level1", "string", "一级科目"),
            ],
            "measures": _EXECUTION_METRICS,
            "joins": [
                _join("budget_cost_center", "cost_center_id"),
                _join("budget_account", "account_code"),
            ],
        },
        "lines",
        [
            "version",
            "fiscal_year",
            "month_end",
            "closed",
            "level1",
            *[m["name"] for m in _EXECUTION_METRICS],
        ],
        "预算、最新预测、实际三个版本放在一张事实里，按版本筛选的度量直接对比；"
        "成本中心层级 集团 → 区域 → 园区，集团下另有部门；本年累计按“年度 + 已结账”筛选，"
        "全年预计取最新预测（已结束月即实际）。",
        with_account=True,
    ),
    _model(
        DRIVERS,
        "租金量价分解",
        {
            "name": "rent_driver",
            "title": "租金量价驱动",
            "dimensions": [
                dim("driver_id", "string", "驱动编号", key=True),
                dim("month_end", "time", "月末"),
                dim("fiscal_year", "string", "年度"),
                dim("closed", "string", "已结账"),
            ],
            "measures": _DRIVER_METRICS,
            "joins": [_join("budget_cost_center", "cost_center_id")],
        },
        "rent_drivers",
        ["month_end", "fiscal_year", "closed", *[m["name"] for m in _DRIVER_METRICS]],
        "租金差异 = 数量影响（实际面积 − 预算面积）× 预算单价 "
        "+ 价格影响（实际租金 − 预算单价 × 实际面积），两者之和恰好等于实际租金减预算租金。",
    ),
    _model(
        CAPEX,
        "资本性支出",
        {
            "name": "capex_project",
            "title": "资本性支出项目",
            "dimensions": [
                dim("project_id", "string", "项目编号", key=True),
                dim("project_name", "string", "项目"),
                dim("category", "string", "类别"),
                dim("start_date", "time", "开工日期"),
                dim("planned_end", "time", "计划完工"),
            ],
            "measures": _CAPEX_METRICS,
            "joins": [_join("budget_cost_center", "cost_center_id")],
        },
        "capex",
        [
            "project_name",
            "category",
            "start_date",
            "planned_end",
            *[m["name"] for m in _CAPEX_METRICS],
        ],
        "园区资本性支出项目：预算、已承诺、已发生，执行率与承诺率。",
    ),
]


def _where(view: str, rules: list[tuple[str, str]]) -> dict[str, Any]:
    return reports.where(view, [(member, "equals", value) for member, value in rules])


def files(today: date) -> list[AsCodeFile]:
    latest = month_ends(today, 1)[-1]
    year = str(latest.year)
    main, variance = "预算执行", "差异分析"
    ex = MODEL_IDS[EXECUTION]
    ytd = _where(EXECUTION, [("fiscal_year", year), ("closed", "是")])
    whole_year = _where(EXECUTION, [("fiscal_year", year)])
    table = {"type": "table", "config": {"showTableNames": False, "showColumnCalculation": False}}

    def card(name: str, metric: str, filters: dict[str, Any]) -> AsCodeFile:
        return reports.chart(
            name,
            main,
            ex,
            EXECUTION,
            reports.query(EXECUTION, ex, [], [metric], filters=filters),
            {
                "type": "big_number",
                "config": {"label": name, "selectedField": reports.fid(EXECUTION, metric)},
            },
        )

    charts = [
        card("本年累计收入达成率", "revenue_achievement", ytd),
        card("本年累计利润", "profit_actual", ytd),
        card("全年预计利润", "profit_outlook", whole_year),
        reports.chart(
            "收入实际与预算按月",
            main,
            ex,
            EXECUTION,
            reports.query(
                EXECUTION,
                ex,
                ["month_end_month"],
                ["revenue_actual", "revenue_budget"],
                filters=whole_year,
                sorts=[("month_end_month", False)],
            ),
            reports.cartesian(EXECUTION, "month_end_month", ["revenue_actual", "revenue_budget"]),
            description="当年 12 个月：实际只到最新完整月，预算全年。",
        ),
        reports.chart(
            "区域收入达成率",
            main,
            ex,
            EXECUTION,
            reports.query(
                EXECUTION,
                ex,
                ["region"],
                ["revenue_achievement"],
                filters=reports.where(
                    EXECUTION,
                    [
                        ("fiscal_year", "equals", year),
                        ("closed", "equals", "是"),
                        ("region", "notEquals", "集团"),
                    ],
                ),
                sorts=[("revenue_achievement", True)],
            ),
            reports.cartesian(EXECUTION, "region", ["revenue_achievement"], flip=True),
        ),
        reports.chart(
            "科目差异表",
            main,
            ex,
            EXECUTION,
            reports.query(
                EXECUTION,
                ex,
                ["level1", "account_name"],
                ["actual_total", "budget_total", "variance_total", "achievement"],
                filters=ytd,
                sorts=[("level1", False)],
            ),
            table,
            description="本年累计（已结账月份）的实际、预算与差异。",
        ),
        reports.chart(
            "租金量价分解",
            variance,
            MODEL_IDS[DRIVERS],
            DRIVERS,
            reports.query(
                DRIVERS,
                MODEL_IDS[DRIVERS],
                ["region"],
                ["volume_effect", "price_effect"],
                filters=_where(DRIVERS, [("fiscal_year", year)]),
                sorts=[("region", False)],
            ),
            reports.cartesian(DRIVERS, "region", ["volume_effect", "price_effect"], stack=True),
            description="本年累计租金差异按区域拆成数量影响与价格影响。",
        ),
        reports.chart(
            "资本性支出执行",
            variance,
            MODEL_IDS[CAPEX],
            CAPEX,
            reports.query(
                CAPEX,
                MODEL_IDS[CAPEX],
                ["category"],
                ["capex_budget", "capex_committed", "capex_actual"],
                sorts=[("category", False)],
            ),
            reports.cartesian(
                CAPEX, "category", ["capex_budget", "capex_committed", "capex_actual"]
            ),
        ),
        reports.chart(
            "项目进度表",
            variance,
            MODEL_IDS[CAPEX],
            CAPEX,
            reports.query(
                CAPEX,
                MODEL_IDS[CAPEX],
                ["project_name", "category", "region"],
                ["capex_budget", "capex_committed", "capex_actual", "execution_rate"],
                sorts=[("capex_budget", True)],
            ),
            table,
        ),
        reports.chart(
            "园区运营成本排行",
            variance,
            ex,
            EXECUTION,
            reports.query(
                EXECUTION,
                ex,
                ["cost_center_name", "region"],
                ["cost_actual", "cost_budget"],
                filters=_where(
                    EXECUTION, [("fiscal_year", year), ("closed", "是"), ("level", "园区")]
                ),
                sorts=[("cost_actual", True)],
                limit=10,
            ),
            reports.cartesian(
                EXECUTION, "cost_center_name", ["cost_actual", "cost_budget"], flip=True
            ),
        ),
    ]
    view_by_chart = {
        "本年累计收入达成率": EXECUTION,
        "本年累计利润": EXECUTION,
        "全年预计利润": EXECUTION,
        "收入实际与预算按月": EXECUTION,
        "区域收入达成率": EXECUTION,
        "科目差异表": EXECUTION,
        "租金量价分解": DRIVERS,
        "资本性支出执行": CAPEX,
        "项目进度表": CAPEX,
        "园区运营成本排行": EXECUTION,
    }

    def build(
        name: str, layout: list[tuple[str, str, int, int, int, int]], note: str
    ) -> AsCodeFile:
        tiles, targets = [], {}
        for folder, title, x, y, w, h in layout:
            tile_id = str(uuid5(NAMESPACE_URL, f"shuzi-demo/budget/{name}/{title}"))
            tiles.append(reports.tile(f"{folder}/{title}", x, y, w, h, tile_id))
            view = view_by_chart[title]
            targets[tile_id] = {"fieldId": reports.fid(view, "region"), "tableName": view}
        region = {
            "id": str(uuid5(NAMESPACE_URL, f"shuzi-demo/budget/{name}/region")),
            "label": "区域",
            "target": {"fieldId": reports.fid(EXECUTION, "region"), "tableName": EXECUTION},
            "operator": "equals",
            "values": [],
            "tileTargets": targets,
        }
        return reports.dashboard(name, tiles, [region], description=note)

    dashboards = [
        build(
            DASHBOARD_NAMES[0],
            [
                (main, "本年累计收入达成率", 0, 0, 12, 2),
                (main, "本年累计利润", 12, 0, 12, 2),
                (main, "全年预计利润", 24, 0, 12, 2),
                (main, "收入实际与预算按月", 0, 2, 24, 3),
                (main, "区域收入达成率", 24, 2, 12, 3),
                (main, "科目差异表", 0, 5, 36, 4),
            ],
            f"**全面预算演示假数据** · 人民币 · {year} 年，实际截至 {latest:%Y-%m}。"
            "本年累计只算已结账月份；全年预计 = 已结束月实际 + 未结束月最新预测。可按区域筛选。",
        ),
        build(
            DASHBOARD_NAMES[1],
            [
                (variance, "租金量价分解", 0, 0, 18, 4),
                (variance, "资本性支出执行", 18, 0, 18, 4),
                (variance, "项目进度表", 0, 4, 22, 5),
                (variance, "园区运营成本排行", 22, 4, 14, 5),
            ],
            f"**差异与资本性支出演示假数据** · {year} 年。租金差异 = 数量影响 + 价格影响；"
            "资本性支出执行率 = 已发生 / 预算。",
        ),
    ]
    return [*charts, *dashboards]
