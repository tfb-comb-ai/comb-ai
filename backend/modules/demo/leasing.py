from __future__ import annotations

import random
from datetime import date, timedelta
from decimal import Decimal
from typing import Any
from uuid import NAMESPACE_URL, uuid5

from contracts.dataset import DatasetSpec
from contracts.semantic_model import CubeBinding, SemanticModelDraft
from modules.demo import realestate, reports
from modules.demo.data import month_ends
from modules.demo.definitions import AsCodeFile, DemoDataset, col, dim, measure, money

KEY = "leasing"
SPACE_NAME = "演示 · 园区租赁运营"
DASHBOARD_NAMES = ("租赁经营总览", "租约与回款")
OPERATIONS, LEASES, RECEIVABLES = "leasing_overview", "lease_overview", "receivable_overview"
MODEL_IDS = {
    OPERATIONS: "demo_leasing_operations",
    LEASES: "demo_leasing_leases",
    RECEIVABLES: "demo_leasing_receivables",
}
CENT = Decimal("0.01")


def parks(today: date) -> list[dict[str, Any]]:
    keep = ("park_id", "park_name", "city", "region", "park_type", "gla_sqm", "opened_date")
    return [{k: row[k] for k in keep} for row in realestate.parks(today)]


def tenants(today: date) -> list[dict[str, Any]]:
    return realestate.tenants(today)


def leases(today: date) -> list[dict[str, Any]]:
    return realestate.leases(today)


def park_months(today: date) -> list[dict[str, Any]]:
    return [
        {"park_month_id": f"{row['park_id']}_{row['month_end']:%Y%m}", **row}
        for row in realestate.park_months(today)
    ]


def _months_between(earlier: date, later: date) -> int:
    return (later.year - earlier.year) * 12 + later.month - earlier.month


def invoices(today: date) -> list[dict[str, Any]]:

    months = month_ends(today, realestate.MONTHS)
    last = months[-1]
    rows = []
    for lease in realestate.leases(today):
        for month in months:
            active = lease["start_date"] <= month <= lease["end_date"]
            if not active or _months_between(lease["start_date"], month) < lease["free_months"]:
                continue
            billed = lease["area_sqm"] * lease["rent_per_sqm"]
            due = month + timedelta(days=15)
            rng = random.Random(f"{realestate.SEED}/invoice/{lease['lease_id']}/{month}")
            age = (last - due).days
            unpaid = 0.03 if age > 90 else 0.10 if age > 30 else 0.35 if age > 0 else 0.85
            if rng.random() < unpaid:
                collected = (billed * Decimal(rng.randint(0, 60)) / 100).quantize(CENT)
            else:
                collected = billed
            outstanding = billed - collected
            bucket = (
                "已结清"
                if outstanding == 0
                else "未到期"
                if age <= 0
                else "逾期 30 天内"
                if age <= 30
                else "逾期 31–90 天"
                if age <= 90
                else "逾期 90 天以上"
            )
            rows.append(
                {
                    "invoice_id": f"{lease['lease_id']}_{month:%Y%m}",
                    "lease_id": lease["lease_id"],
                    "park_id": lease["park_id"],
                    "tenant_id": lease["tenant_id"],
                    "invoice_month": month,
                    "due_date": due,
                    "billed": billed,
                    "collected": collected,
                    "outstanding": outstanding,
                    "aging_bucket": bucket,
                }
            )
    return rows


def _spec(id_: str, name: str, key: str, columns: list[dict[str, Any]]) -> DatasetSpec:
    return DatasetSpec(
        id=f"demo_leasing_{id_}",
        name=f"演示 · {name}",
        description="园区租赁运营演示假数据；人民币；面积单位平方米。园区、租户、租约与经营数据"
        "和全面预算、基金与资产管理空间同源（同一生成器、同一基准日）。",
        primary_key=[key],
        columns=columns,
        tags=["演示", "园区租赁"],
    )


def _area(name: str, label: str) -> dict[str, Any]:
    return money(name, label)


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
                _area("gla_sqm", "可租面积（平方米）"),
                col("opened_date", "date", "开业日期", nullable=False),
            ],
        ),
        parks,
    ),
    DemoDataset(
        _spec(
            "tenants",
            "租户",
            "tenant_id",
            [
                col("tenant_id", "string", "租户编号", nullable=False),
                col("tenant_name", "string", "租户", nullable=False),
                col("industry", "string", "行业", nullable=False),
                col("credit_rating", "string", "信用评级", nullable=False),
            ],
        ),
        tenants,
    ),
    DemoDataset(
        _spec(
            "leases",
            "租约",
            "lease_id",
            [
                col("lease_id", "string", "租约编号", nullable=False),
                col("park_id", "string", "园区编号", nullable=False),
                col("tenant_id", "string", "租户编号", nullable=False),
                col("unit_code", "string", "库位", nullable=False),
                _area("area_sqm", "租赁面积（平方米）"),
                col("start_date", "date", "起租日", nullable=False),
                col("end_date", "date", "到期日", nullable=False),
                money("rent_per_sqm", "月租金单价（元/平方米）"),
                col("free_months", "integer", "免租月数", nullable=False),
                col("lease_type", "string", "新签 / 续租", nullable=False),
                money("remaining_years", "剩余租期（年）"),
                col("expiry_bucket", "string", "到期区间", nullable=False),
            ],
        ),
        leases,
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
                _area("gla_sqm", "可租面积（平方米）"),
                _area("leased_sqm", "已租面积（平方米）"),
                money("rental_income", "租金收入"),
                money("other_income", "其他收入"),
                money("operating_cost", "运营成本"),
                money("noi", "净营业收入 NOI"),
                _area("new_signed_sqm", "新签面积（平方米）"),
                _area("renewed_sqm", "续租面积（平方米）"),
                _area("expired_sqm", "到期面积（平方米）"),
            ],
        ),
        park_months,
    ),
    DemoDataset(
        _spec(
            "invoices",
            "租金应收",
            "invoice_id",
            [
                col("invoice_id", "string", "账单编号", nullable=False),
                col("lease_id", "string", "租约编号", nullable=False),
                col("park_id", "string", "园区编号", nullable=False),
                col("tenant_id", "string", "租户编号", nullable=False),
                col("invoice_month", "date", "账单月", nullable=False),
                col("due_date", "date", "到期日", nullable=False),
                money("billed", "应收金额"),
                money("collected", "已收金额"),
                money("outstanding", "未收金额"),
                col("aging_bucket", "string", "账龄", nullable=False),
            ],
        ),
        invoices,
    ),
]


def _sum(
    name: str, title: str, column: str, *, money_: bool = True, **extra: Any
) -> dict[str, Any]:
    return measure(name, "sum", title, column, format="currency" if money_ else "number", **extra)


def _ratio(name: str, title: str, sql: str, *, percent: bool = True) -> dict[str, Any]:
    return measure(name, "number", title, sql=sql, format="percent" if percent else "number")


PARK_CUBE: dict[str, Any] = {
    "name": "leasing_park",
    "title": "园区",
    "dimensions": [
        dim("park_id", "string", "园区编号", key=True),
        dim("park_name", "string", "园区"),
        dim("city", "string", "城市"),
        dim("region", "string", "区域"),
        dim("park_type", "string", "园区类型"),
    ],
}
TENANT_CUBE: dict[str, Any] = {
    "name": "leasing_tenant",
    "title": "租户",
    "dimensions": [
        dim("tenant_id", "string", "租户编号", key=True),
        dim("tenant_name", "string", "租户"),
        dim("industry", "string", "行业"),
        dim("credit_rating", "string", "信用评级"),
    ],
}
_PARK_FIELDS = ["park_name", "city", "region", "park_type"]
_TENANT_FIELDS = ["tenant_name", "industry", "credit_rating"]


def _join(cube: str) -> dict[str, Any]:
    key = "park_id" if cube == "leasing_park" else "tenant_id"
    return {
        "name": cube,
        "relationship": "many_to_one",
        "sql": f'{{CUBE}}."{key}" = {{{cube}}}."{key}"',
    }


_OPERATION_METRICS = [
    _sum("gla_total", "可租面积", "gla_sqm", money_=False),
    _sum("leased_total", "已租面积", "leased_sqm", money_=False),
    _ratio("occupancy_rate", "出租率", "ROUND({leased_total} / NULLIF({gla_total}, 0), 4)"),
    _sum("rental_income_total", "租金收入", "rental_income"),
    _sum("noi_total", "净营业收入 NOI", "noi"),
    _ratio(
        "avg_rent",
        "平均月租金（元/平方米）",
        "ROUND({rental_income_total} / NULLIF({leased_total}, 0), 2)",
        percent=False,
    ),
    _sum("new_signed_total", "新签面积", "new_signed_sqm", money_=False),
    _sum("renewed_total", "续租面积", "renewed_sqm", money_=False),
    _sum("expired_total", "到期面积", "expired_sqm", money_=False),
    _ratio("renewal_rate", "续租率", "ROUND({renewed_total} / NULLIF({expired_total}, 0), 4)"),
]
_LEASE_METRICS = [
    measure("lease_count", "count", "租约份数"),
    _sum("lease_area_total", "租赁面积", "area_sqm", money_=False),
    measure(
        "monthly_rent_total",
        "sum",
        "月租金",
        sql='{CUBE}."area_sqm" * {CUBE}."rent_per_sqm"',
        format="currency",
    ),
    measure(
        "wale_weight",
        "sum",
        "剩余租期加权面积",
        sql='{CUBE}."area_sqm" * {CUBE}."remaining_years"',
        format="number",
        filters=[{"sql": '{CUBE}."remaining_years" > 0'}],
    ),
    measure(
        "wale_area",
        "sum",
        "在租面积",
        "area_sqm",
        format="number",
        filters=[{"sql": '{CUBE}."remaining_years" > 0'}],
    ),
    _ratio(
        "wale_years",
        "加权平均剩余租期（年）",
        "ROUND({wale_weight} / NULLIF({wale_area}, 0), 2)",
        percent=False,
    ),
]
_RECEIVABLE_METRICS = [
    _sum("billed_total", "应收金额", "billed"),
    _sum("collected_total", "已收金额", "collected"),
    _sum("outstanding_total", "未收金额", "outstanding"),
    _ratio("collection_rate", "回款率", "ROUND({collected_total} / NULLIF({billed_total}, 0), 4)"),
    _sum(
        "overdue_total",
        "逾期未收",
        "outstanding",
        filters=[{"sql": "{CUBE}.\"aging_bucket\" LIKE '逾期%'"}],
    ),
]


def _model(
    view: str,
    title: str,
    fact: dict[str, Any],
    fact_fields: list[str],
    with_tenant: bool,
    description: str,
) -> SemanticModelDraft:
    cubes = [fact, PARK_CUBE, *([TENANT_CUBE] if with_tenant else [])]
    parts = [
        {"join_path": fact["name"], "includes": fact_fields},
        {"join_path": f"{fact['name']}.leasing_park", "includes": _PARK_FIELDS},
    ]
    if with_tenant:
        parts.append({"join_path": f"{fact['name']}.leasing_tenant", "includes": _TENANT_FIELDS})
    bindings = {
        fact["name"]: CubeBinding(dataset_id=f"demo_leasing_{fact['dataset']}"),
        "leasing_park": CubeBinding(dataset_id="demo_leasing_parks"),
    }
    if with_tenant:
        bindings["leasing_tenant"] = CubeBinding(dataset_id="demo_leasing_tenants")
    native_fact = {k: v for k, v in fact.items() if k != "dataset"}
    return SemanticModelDraft(
        id=MODEL_IDS[view],
        name=f"演示 · {title}",
        timezone="Asia/Shanghai",
        description=description,
        native={
            "cubes": [native_fact, *cubes[1:]],
            "views": [{"name": view, "title": title, "cubes": parts}],
        },
        bindings=bindings,
    )


MODELS: list[SemanticModelDraft] = [
    _model(
        OPERATIONS,
        "园区租赁经营",
        {
            "name": "leasing_park_month",
            "dataset": "park_months",
            "title": "园区月度经营",
            "dimensions": [
                dim("park_month_id", "string", "园区月度编号", key=True),
                dim("month_end", "time", "月末"),
            ],
            "measures": _OPERATION_METRICS,
            "joins": [_join("leasing_park")],
        },
        ["month_end", *[m["name"] for m in _OPERATION_METRICS]],
        False,
        "园区月度经营关联园区：出租率、租金收入、NOI、续租。面积和出租率是月末存量，跨月不能相加，"
        "看单月请按月末筛选。",
    ),
    _model(
        LEASES,
        "租约与到期",
        {
            "name": "leasing_lease",
            "dataset": "leases",
            "title": "租约",
            "dimensions": [
                dim("lease_id", "string", "租约编号", key=True),
                dim("unit_code", "string", "库位"),
                dim("start_date", "time", "起租日"),
                dim("end_date", "time", "到期日"),
                dim("lease_type", "string", "新签 / 续租"),
                dim("expiry_bucket", "string", "到期区间"),
            ],
            "measures": _LEASE_METRICS,
            "joins": [_join("leasing_park"), _join("leasing_tenant")],
        },
        [
            "unit_code",
            "start_date",
            "end_date",
            "lease_type",
            "expiry_bucket",
            "lease_count",
            "lease_area_total",
            "monthly_rent_total",
            "wale_years",
        ],
        True,
        "租约关联园区与租户：在租面积、月租金、加权平均剩余租期（按面积加权、只算未到期租约）、到期分布。"
        "剩余租期相对演示数据的基准日。",
    ),
    _model(
        RECEIVABLES,
        "租金应收与回款",
        {
            "name": "leasing_invoice",
            "dataset": "invoices",
            "title": "租金账单",
            "dimensions": [
                dim("invoice_id", "string", "账单编号", key=True),
                dim("invoice_month", "time", "账单月"),
                dim("due_date", "time", "到期日"),
                dim("aging_bucket", "string", "账龄"),
            ],
            "measures": _RECEIVABLE_METRICS,
            "joins": [_join("leasing_park"), _join("leasing_tenant")],
        },
        ["invoice_month", "due_date", "aging_bucket", *[m["name"] for m in _RECEIVABLE_METRICS]],
        True,
        "租金账单关联园区与租户：应收、已收、未收、回款率与账龄（相对演示数据的基准日）。",
    ),
]


def files(today: date) -> list[AsCodeFile]:
    last = month_ends(today, realestate.MONTHS)[-1]

    main, lease_folder = "租赁经营", "租约与应收"
    op = MODEL_IDS[OPERATIONS]

    def latest() -> dict[str, Any]:
        return reports.date_equals(OPERATIONS, "month_end", last)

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

    table = {"type": "table", "config": {"showTableNames": False, "showColumnCalculation": False}}
    by_month = [("month_end_month", False)]
    charts = [
        card("当月出租率", main, OPERATIONS, "occupancy_rate", latest()),
        card("当月租金收入", main, OPERATIONS, "rental_income_total", latest()),
        card("当月 NOI", main, OPERATIONS, "noi_total", latest()),
        reports.chart(
            "出租率趋势",
            main,
            op,
            OPERATIONS,
            reports.query(OPERATIONS, op, ["month_end_month"], ["occupancy_rate"], sorts=by_month),
            reports.cartesian(OPERATIONS, "month_end_month", ["occupancy_rate"], "line"),
            description="近 24 个月每月末的出租率（已租面积 / 可租面积）。",
        ),
        reports.chart(
            "租金收入与 NOI 趋势",
            main,
            op,
            OPERATIONS,
            reports.query(
                OPERATIONS,
                op,
                ["month_end_month"],
                ["rental_income_total", "noi_total"],
                sorts=by_month,
            ),
            reports.cartesian(OPERATIONS, "month_end_month", ["rental_income_total", "noi_total"]),
        ),
        reports.chart(
            "区域出租率",
            main,
            op,
            OPERATIONS,
            reports.query(
                OPERATIONS,
                op,
                ["region"],
                ["occupancy_rate"],
                filters=latest(),
                sorts=[("occupancy_rate", True)],
            ),
            reports.cartesian(OPERATIONS, "region", ["occupancy_rate"], flip=True),
        ),
        reports.chart(
            "园区经营表现",
            main,
            op,
            OPERATIONS,
            reports.query(
                OPERATIONS,
                op,
                ["region", "park_name"],
                ["occupancy_rate", "rental_income_total", "noi_total", "avg_rent"],
                filters=latest(),
                sorts=[("rental_income_total", True)],
            ),
            table,
        ),
        card("加权平均剩余租期", lease_folder, LEASES, "wale_years", None),
        reports.chart(
            "租约到期分布",
            lease_folder,
            MODEL_IDS[LEASES],
            LEASES,
            reports.query(
                LEASES,
                MODEL_IDS[LEASES],
                ["expiry_bucket"],
                ["lease_area_total"],
                sorts=[("expiry_bucket", False)],
                filters=reports.where(LEASES, [("expiry_bucket", "notEquals", "已到期")]),
            ),
            reports.cartesian(LEASES, "expiry_bucket", ["lease_area_total"]),
            description="在租租约按剩余租期汇总的面积（已结束的历史租约不算）。",
        ),
        reports.chart(
            "应收账龄",
            lease_folder,
            MODEL_IDS[RECEIVABLES],
            RECEIVABLES,
            reports.query(
                RECEIVABLES,
                MODEL_IDS[RECEIVABLES],
                ["aging_bucket"],
                ["outstanding_total"],
                sorts=[("aging_bucket", False)],
                filters=reports.where(RECEIVABLES, [("aging_bucket", "notEquals", "已结清")]),
            ),
            reports.cartesian(RECEIVABLES, "aging_bucket", ["outstanding_total"]),
        ),
    ]
    view_by_chart = {
        "当月出租率": OPERATIONS,
        "当月租金收入": OPERATIONS,
        "当月 NOI": OPERATIONS,
        "出租率趋势": OPERATIONS,
        "租金收入与 NOI 趋势": OPERATIONS,
        "区域出租率": OPERATIONS,
        "园区经营表现": OPERATIONS,
        "加权平均剩余租期": LEASES,
        "租约到期分布": LEASES,
        "应收账龄": RECEIVABLES,
    }

    def build(
        name: str, layout: list[tuple[str, str, int, int, int, int]], note: str
    ) -> AsCodeFile:
        tiles, targets = [], {}
        for folder, title, x, y, w, h in layout:
            tile_id = str(uuid5(NAMESPACE_URL, f"shuzi-demo/leasing/{name}/{title}"))
            tiles.append(reports.tile(f"{folder}/{title}", x, y, w, h, tile_id))
            view = view_by_chart[title]
            targets[tile_id] = {"fieldId": reports.fid(view, "region"), "tableName": view}
        region = {
            "id": str(uuid5(NAMESPACE_URL, f"shuzi-demo/leasing/{name}/region")),
            "label": "区域",
            "target": dict(next(iter(targets.values()))),
            "operator": "equals",
            "values": [],
            "tileTargets": targets,
        }
        return reports.dashboard(name, tiles, [region], description=note)

    dashboards = [
        build(
            DASHBOARD_NAMES[0],
            [
                (main, "当月出租率", 0, 0, 12, 2),
                (main, "当月租金收入", 12, 0, 12, 2),
                (main, "当月 NOI", 24, 0, 12, 2),
                (main, "出租率趋势", 0, 2, 18, 3),
                (main, "租金收入与 NOI 趋势", 18, 2, 18, 3),
                (main, "园区经营表现", 0, 5, 24, 4),
                (main, "区域出租率", 24, 5, 12, 4),
            ],
            f"**园区租赁演示假数据** · 人民币 · 指标为 {last:%Y-%m} 月末，趋势覆盖近 24 个完整月。"
            "出租率 = 已租面积 / 可租面积；可按区域筛选。",
        ),
        build(
            DASHBOARD_NAMES[1],
            [
                (lease_folder, "加权平均剩余租期", 0, 0, 12, 3),
                (lease_folder, "租约到期分布", 12, 0, 24, 3),
                (lease_folder, "应收账龄", 0, 3, 36, 4),
            ],
            f"**租约与回款演示假数据** · 截至 {last:%Y-%m} · 剩余租期按面积加权、只算未到期租约；"
            "账龄相对数据基准日。",
        ),
    ]
    return [*charts, *dashboards]
