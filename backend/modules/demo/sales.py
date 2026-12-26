from __future__ import annotations

import random
from datetime import date, timedelta
from decimal import Decimal
from typing import Any
from uuid import NAMESPACE_URL, uuid5

from contracts.dataset import DatasetSpec
from contracts.semantic_model import CubeBinding, SemanticModelDraft
from modules.demo import data, reports
from modules.demo.definitions import AsCodeFile, DemoDataset, col, dim, measure, money

KEY = "sales"
SPACE_NAME = "演示 · 商品销售"
DASHBOARD_NAMES = ("销售经营总览", "售后退款分析")
CENT = Decimal("0.01")
MODEL_ID = "demo_sales_operations"
OVERVIEW, RETURNS = "sales_overview", "sales_returns"


def products(today: date) -> list[dict[str, Any]]:
    del today
    categories = ["数码配件", "家用电器", "家居生活", "运动户外", "食品饮料", "个护清洁"]
    rng = random.Random(2026100601)
    rows = []
    for index in range(30):
        price = Decimal(rng.randint(1990, 129900)) / 100
        cost = (price * Decimal(rng.randint(42, 68)) / 100).quantize(CENT)
        rows.append(
            {
                "product_id": f"demo_sales_product_{index + 1:03d}",
                "product_name": f"{categories[index % 6]} · 商品{index + 1:02d}",
                "category": categories[index % 6],
                "brand": ["梳子精选", "日常优品", "城市生活"][index % 3],
                "supplier_id": f"demo_sales_supplier_{index % 6 + 1:02d}",
                "unit_price": price,
                "unit_cost": cost,
            }
        )
    return rows


def suppliers(today: date) -> list[dict[str, Any]]:
    del today
    return [
        {
            "supplier_id": f"demo_sales_supplier_{index + 1:02d}",
            "supplier_name": name,
            "supply_region": region,
            "supplier_grade": grade,
        }
        for index, (name, region, grade) in enumerate(
            [
                ("深圳智联供应链", "华南", "A"),
                ("宁波家电制造", "华东", "A"),
                ("苏州生活用品", "华东", "B"),
                ("厦门户外装备", "华东", "A"),
                ("成都食品供应", "西南", "B"),
                ("广州日化制造", "华南", "A"),
            ]
        )
    ]


def organizations(today: date) -> list[dict[str, Any]]:
    del today
    return [
        {
            "organization_id": f"demo_sales_organization_{index + 1:02d}",
            "organization_name": name,
            "business_unit": unit,
            "organization_manager": manager,
        }
        for index, (name, unit, manager) in enumerate(
            [
                ("华东零售运营中心", "零售事业部", "陈经理"),
                ("华南零售运营中心", "零售事业部", "李经理"),
                ("华北零售运营中心", "零售事业部", "王经理"),
                ("西南零售运营中心", "零售事业部", "赵经理"),
                ("全国渠道运营中心", "数字渠道事业部", "周经理"),
            ]
        )
    ]


def stores(today: date) -> list[dict[str, Any]]:
    del today
    return [
        {
            "store_id": f"demo_sales_store_{index + 1:02d}",
            "store_name": name,
            "region": region,
            "city": city,
            "channel": channel,
            "organization_id": f"demo_sales_organization_{min(index + 1, 5):02d}",
        }
        for index, (name, region, city, channel) in enumerate(
            [
                ("华东体验店", "华东", "上海", "门店"),
                ("华南体验店", "华南", "深圳", "门店"),
                ("华北体验店", "华北", "北京", "门店"),
                ("西南体验店", "西南", "成都", "门店"),
                ("官方线上店", "全国", "线上", "电商"),
                ("企业采购店", "全国", "线上", "企业采购"),
            ]
        )
    ]


def customers(today: date) -> list[dict[str, Any]]:
    del today
    return [
        {
            "customer_id": f"demo_sales_customer_{index + 1:03d}",
            "customer_name": f"演示客户 {index + 1:03d}",
            "segment": ["新客", "常购客户", "会员客户", "企业客户"][index % 4],
        }
        for index in range(120)
    ]


def events(today: date) -> list[dict[str, Any]]:

    rng = random.Random(2026100602)
    catalog, shops, people = products(today), stores(today), customers(today)
    rows: list[dict[str, Any]] = []
    for month_index, month in enumerate(data.month_ends(today)):
        for order_index in range(100 + month_index * 6):
            order_id = f"demo_sales_order_{month:%Y%m}_{order_index + 1:04d}"
            shop, person = rng.choice(shops), rng.choice(people)
            sold_on = month.replace(day=rng.randint(1, month.day))
            for line_index, product in enumerate(rng.sample(catalog, rng.randint(1, 3))):
                quantity = rng.randint(1, 6)
                net_price = (
                    product["unit_price"] * Decimal(rng.choice([85, 90, 95, 100])) / 100
                ).quantize(CENT)
                event_id = f"{order_id}_line_{line_index + 1}"
                row = {
                    "event_id": event_id,
                    "sale_event_id": event_id,
                    "order_id": order_id,
                    "event_date": sold_on,
                    "event_type": "sale",
                    "product_id": product["product_id"],
                    "store_id": shop["store_id"],
                    "customer_id": person["customer_id"],
                    "quantity": quantity,
                    "unit_price": product["unit_price"],
                    "net_unit_price": net_price,
                    "unit_cost": product["unit_cost"],
                    "net_amount": net_price * quantity,
                    "discount_amount": (product["unit_price"] - net_price) * quantity,
                    "cost_amount": product["unit_cost"] * quantity,
                }
                rows.append(row)
                if rng.randint(1, 100) <= 9:
                    refund_quantity = -rng.randint(1, quantity)
                    rows.append(
                        {
                            **row,
                            "event_id": event_id + "_return",
                            "event_date": min(month, sold_on + timedelta(days=rng.randint(1, 14))),
                            "event_type": "return",
                            "quantity": refund_quantity,
                            "net_amount": net_price * refund_quantity,
                            "discount_amount": (product["unit_price"] - net_price)
                            * refund_quantity,
                            "cost_amount": product["unit_cost"] * refund_quantity,
                        }
                    )
    return rows


def _spec(id_: str, name: str, key: str, columns: list[dict[str, Any]]) -> DatasetSpec:
    return DatasetSpec(
        id=f"demo_sales_{id_}",
        name=f"演示 · {name}",
        description="商品销售演示假数据，金额为人民币；由演示模式生成。",
        primary_key=[key],
        columns=columns,
        tags=["演示", "商品销售"],
    )


DATASETS: list[DemoDataset] = [
    DemoDataset(
        _spec(
            "products",
            "商品主数据",
            "product_id",
            [
                col("product_id", "string", "商品编号", nullable=False),
                col("product_name", "string", "商品名称", nullable=False),
                col("category", "string", "商品类别", nullable=False),
                col("brand", "string", "品牌", nullable=False),
                col("supplier_id", "string", "供应商编号", nullable=False),
                money("unit_price", "标价"),
                money("unit_cost", "单位成本"),
            ],
        ),
        products,
    ),
    DemoDataset(
        _spec(
            "stores",
            "门店与渠道",
            "store_id",
            [
                col("store_id", "string", "门店编号", nullable=False),
                col("store_name", "string", "门店名称", nullable=False),
                col("region", "string", "区域", nullable=False),
                col("city", "string", "城市", nullable=False),
                col("channel", "string", "渠道", nullable=False),
                col("organization_id", "string", "运营组织编号", nullable=False),
            ],
        ),
        stores,
    ),
    DemoDataset(
        _spec(
            "customers",
            "客户分类",
            "customer_id",
            [
                col("customer_id", "string", "客户编号", nullable=False),
                col("customer_name", "string", "客户名称", nullable=False),
                col("segment", "string", "客户分层", nullable=False),
            ],
        ),
        customers,
    ),
    DemoDataset(
        _spec(
            "events",
            "销售与退款流水",
            "event_id",
            [
                col("event_id", "string", "事件编号", nullable=False),
                col("sale_event_id", "string", "原销售行", nullable=False),
                col("order_id", "string", "订单编号", nullable=False),
                col("event_date", "date", "交易日期", nullable=False),
                col("event_type", "string", "事件类型", nullable=False),
                col("product_id", "string", "商品编号", nullable=False),
                col("store_id", "string", "门店编号", nullable=False),
                col("customer_id", "string", "客户编号", nullable=False),
                col("quantity", "integer", "数量", nullable=False),
                money("unit_price", "标价"),
                money("net_unit_price", "折后单价"),
                money("unit_cost", "单位成本"),
                money("net_amount", "净销售金额"),
                money("discount_amount", "折扣金额"),
                money("cost_amount", "销售成本"),
            ],
        ),
        events,
    ),
    DemoDataset(
        _spec(
            "organizations",
            "销售运营组织",
            "organization_id",
            [
                col("organization_id", "string", "运营组织编号", nullable=False),
                col("organization_name", "string", "运营组织", nullable=False),
                col("business_unit", "string", "事业部", nullable=False),
                col("organization_manager", "string", "组织负责人", nullable=False),
            ],
        ),
        organizations,
    ),
    DemoDataset(
        _spec(
            "suppliers",
            "商品供应商",
            "supplier_id",
            [
                col("supplier_id", "string", "供应商编号", nullable=False),
                col("supplier_name", "string", "供应商名称", nullable=False),
                col("supply_region", "string", "供应区域", nullable=False),
                col("supplier_grade", "string", "供应商等级", nullable=False),
            ],
        ),
        suppliers,
    ),
]


def _filtered(name: str, title: str, sql: str, event_type: str) -> dict[str, Any]:
    return measure(
        name,
        "sum",
        title,
        sql=sql,
        format="number",
        filters=[{"sql": f"{{CUBE}}.\"event_type\" = '{event_type}'"}],
    )


_METRICS = [
    measure("net_revenue", "sum", "净销售收入", "net_amount", format="currency"),
    measure("cost_total", "sum", "净销售成本", "cost_amount", format="currency"),
    measure(
        "gross_profit", "number", "毛利", sql="{net_revenue} - {cost_total}", format="currency"
    ),
    measure(
        "gross_margin",
        "number",
        "毛利率",
        sql="ROUND({gross_profit} / NULLIF({net_revenue}, 0), 4)",
        format="percent",
    ),
    measure(
        "order_count",
        "count_distinct",
        "成交订单数",
        "order_id",
        format="number",
        filters=[{"sql": "{CUBE}.\"event_type\" = 'sale'"}],
    ),
    measure(
        "average_order_value",
        "number",
        "净客单价",
        sql="ROUND({net_revenue} / NULLIF({order_count}, 0), 2)",
        format="currency",
    ),
    _filtered("items_sold", "售出件数", '{CUBE}."quantity"', "sale"),
    _filtered("items_returned", "退回件数", '-{CUBE}."quantity"', "return"),
    {
        **_filtered("refund_amount", "退款金额", '-{CUBE}."net_amount"', "return"),
        "format": "currency",
    },
    measure(
        "return_rate",
        "number",
        "退货件数率",
        sql="ROUND(CAST({items_returned} AS NUMERIC) / NULLIF({items_sold}, 0), 4)",
        format="percent",
    ),
    measure(
        "customer_count",
        "count_distinct",
        "成交客户数",
        "customer_id",
        format="number",
        filters=[{"sql": "{CUBE}.\"event_type\" = 'sale'"}],
    ),
    {
        **_filtered(
            "gross_sales", "销售标价总额", '{CUBE}."unit_price" * {CUBE}."quantity"', "sale"
        ),
        "format": "currency",
    },
    {
        **_filtered("discount_total", "销售折扣金额", '{CUBE}."discount_amount"', "sale"),
        "format": "currency",
    },
    measure(
        "discount_rate",
        "number",
        "销售折扣率",
        sql="ROUND({discount_total} / NULLIF({gross_sales}, 0), 4)",
        format="percent",
    ),
]
_DIMENSIONS = ["event_date", "order_id", "event_type"]
_PRODUCT_FIELDS = ["product_name", "category", "brand"]
_STORE_FIELDS = ["store_name", "region", "city", "channel"]
_CUSTOMER_FIELDS = ["customer_name", "segment"]
_ORGANIZATION_FIELDS = ["organization_name", "business_unit", "organization_manager"]
_SUPPLIER_FIELDS = ["supplier_name", "supply_region", "supplier_grade"]

MODELS: list[SemanticModelDraft] = [
    SemanticModelDraft(
        id=MODEL_ID,
        name="演示 · 商品销售与退款",
        description="销售流水关联商品、客户、门店，商品再关联供应商、门店再关联运营组织。"
        "收入冲减退款，订单按原订单去重，折扣率按售出标价加权计算。",
        timezone="Asia/Shanghai",
        native={
            "cubes": [
                {
                    "name": "sales_event",
                    "title": "销售事件",
                    "dimensions": [
                        dim("event_id", "string", "事件编号", key=True),
                        dim("event_date", "time", "交易日期"),
                        dim("order_id", "string", "订单编号"),
                        dim("event_type", "string", "事件类型"),
                    ],
                    "measures": _METRICS,
                    "joins": [
                        {
                            "name": target,
                            "relationship": "many_to_one",
                            "sql": f'{{CUBE}}."{key}" = {{{target}}}."{key}"',
                        }
                        for target, key in (
                            ("sales_product", "product_id"),
                            ("sales_store", "store_id"),
                            ("sales_customer", "customer_id"),
                        )
                    ],
                },
                {
                    "name": "sales_product",
                    "title": "商品",
                    "dimensions": [
                        dim("product_id", "string", "商品编号", key=True),
                        *[
                            dim(name, "string", title)
                            for name, title in zip(
                                _PRODUCT_FIELDS, ["商品名称", "商品类别", "品牌"], strict=True
                            )
                        ],
                    ],
                    "joins": [
                        {
                            "name": "sales_supplier",
                            "relationship": "many_to_one",
                            "sql": '{CUBE}."supplier_id" = {sales_supplier}."supplier_id"',
                        }
                    ],
                },
                {
                    "name": "sales_store",
                    "title": "门店与渠道",
                    "dimensions": [
                        dim("store_id", "string", "门店编号", key=True),
                        *[
                            dim(name, "string", title)
                            for name, title in zip(
                                _STORE_FIELDS, ["门店", "区域", "城市", "渠道"], strict=True
                            )
                        ],
                    ],
                    "joins": [
                        {
                            "name": "sales_organization",
                            "relationship": "many_to_one",
                            "sql": '{CUBE}."organization_id" = '
                            '{sales_organization}."organization_id"',
                        }
                    ],
                },
                {
                    "name": "sales_customer",
                    "title": "客户",
                    "dimensions": [
                        dim("customer_id", "string", "客户编号", key=True),
                        dim("customer_name", "string", "客户名称"),
                        dim("segment", "string", "客户分层"),
                    ],
                },
                {
                    "name": "sales_organization",
                    "title": "运营组织",
                    "dimensions": [
                        dim("organization_id", "string", "运营组织编号", key=True),
                        dim("organization_name", "string", "运营组织"),
                        dim("business_unit", "string", "事业部"),
                        dim("organization_manager", "string", "组织负责人"),
                    ],
                },
                {
                    "name": "sales_supplier",
                    "title": "供应商",
                    "dimensions": [
                        dim("supplier_id", "string", "供应商编号", key=True),
                        dim("supplier_name", "string", "供应商"),
                        dim("supply_region", "string", "供应区域"),
                        dim("supplier_grade", "string", "供应商等级"),
                    ],
                },
            ],
            "views": [
                {
                    "name": view,
                    "title": title,
                    "cubes": [
                        {
                            "join_path": "sales_event",
                            "includes": [*_DIMENSIONS, *[item["name"] for item in _METRICS]],
                        },
                        {"join_path": "sales_event.sales_product", "includes": _PRODUCT_FIELDS},
                        {"join_path": "sales_event.sales_store", "includes": _STORE_FIELDS},
                        {"join_path": "sales_event.sales_customer", "includes": _CUSTOMER_FIELDS},
                        {
                            "join_path": "sales_event.sales_store.sales_organization",
                            "includes": _ORGANIZATION_FIELDS,
                        },
                        {
                            "join_path": "sales_event.sales_product.sales_supplier",
                            "includes": _SUPPLIER_FIELDS,
                        },
                    ],
                }
                for view, title in ((OVERVIEW, "销售经营"), (RETURNS, "售后退款"))
            ],
        },
        bindings={
            "sales_event": CubeBinding(dataset_id="demo_sales_events"),
            "sales_product": CubeBinding(dataset_id="demo_sales_products"),
            "sales_store": CubeBinding(dataset_id="demo_sales_stores"),
            "sales_customer": CubeBinding(dataset_id="demo_sales_customers"),
            "sales_organization": CubeBinding(dataset_id="demo_sales_organizations"),
            "sales_supplier": CubeBinding(dataset_id="demo_sales_suppliers"),
        },
    )
]


def files(today: date) -> list[AsCodeFile]:
    first, last = data.month_ends(today)[0], data.month_ends(today)[-1]
    main, aftersale = "经营分析", "售后分析"

    def card(name: str, folder: str, view: str, metric: str) -> AsCodeFile:
        return reports.chart(
            name,
            folder,
            MODEL_ID,
            view,
            reports.query(view, MODEL_ID, [], [metric]),
            {
                "type": "big_number",
                "config": {"label": name, "selectedField": reports.fid(view, metric)},
            },
        )

    charts = [
        card("净销售收入", main, OVERVIEW, "net_revenue"),
        card("销售毛利", main, OVERVIEW, "gross_profit"),
        card("销售毛利率", main, OVERVIEW, "gross_margin"),
        card("成交订单", main, OVERVIEW, "order_count"),
        reports.chart(
            "收入与毛利趋势",
            main,
            MODEL_ID,
            OVERVIEW,
            reports.query(
                OVERVIEW,
                MODEL_ID,
                ["event_date_month"],
                ["net_revenue", "gross_profit"],
                sorts=[("event_date_month", False)],
            ),
            reports.cartesian(
                OVERVIEW, "event_date_month", ["net_revenue", "gross_profit"], "line"
            ),
        ),
        reports.chart(
            "商品类别贡献",
            main,
            MODEL_ID,
            OVERVIEW,
            reports.query(
                OVERVIEW,
                MODEL_ID,
                ["category"],
                ["net_revenue", "gross_profit"],
                sorts=[("net_revenue", True)],
            ),
            reports.cartesian(OVERVIEW, "category", ["net_revenue", "gross_profit"], flip=True),
        ),
        reports.chart(
            "门店与渠道表现",
            main,
            MODEL_ID,
            OVERVIEW,
            reports.query(
                OVERVIEW,
                MODEL_ID,
                ["organization_name", "store_name"],
                ["net_revenue", "gross_margin", "order_count"],
                sorts=[("net_revenue", True)],
            ),
            {
                "type": "table",
                "config": {
                    "showTableNames": False,
                    "showColumnCalculation": False,
                    "hideRowNumbers": True,
                },
            },
        ),
        card("退款金额", aftersale, RETURNS, "refund_amount"),
        card("退货件数率", aftersale, RETURNS, "return_rate"),
        reports.chart(
            "月度退款趋势",
            aftersale,
            MODEL_ID,
            RETURNS,
            reports.query(
                RETURNS,
                MODEL_ID,
                ["event_date_month"],
                ["refund_amount"],
                sorts=[("event_date_month", False)],
            ),
            reports.cartesian(RETURNS, "event_date_month", ["refund_amount"], "line"),
        ),
        reports.chart(
            "退货商品排名",
            aftersale,
            MODEL_ID,
            RETURNS,
            reports.query(
                RETURNS,
                MODEL_ID,
                ["product_name"],
                ["refund_amount"],
                sorts=[("refund_amount", True)],
                limit=10,
            ),
            reports.cartesian(RETURNS, "product_name", ["refund_amount"], flip=True),
        ),
        reports.chart(
            "客户分层表现",
            main,
            MODEL_ID,
            OVERVIEW,
            reports.query(
                OVERVIEW,
                MODEL_ID,
                ["segment"],
                ["net_revenue", "order_count", "average_order_value"],
                sorts=[("net_revenue", True)],
            ),
            {"type": "table", "config": {"showTableNames": False}},
        ),
    ]

    def build(
        name: str, view: str, layout: list[tuple[str, str, int, int, int, int]], note: str
    ) -> AsCodeFile:
        tiles = []
        for folder, title, x, y, w, h in layout:
            tiles.append(
                reports.tile(
                    f"{folder}/{title}",
                    x,
                    y,
                    w,
                    h,
                    str(uuid5(NAMESPACE_URL, f"shuzi-demo/sales/{name}/{title}")),
                )
            )
        filter_ = {
            "id": str(uuid5(NAMESPACE_URL, f"shuzi-demo/sales/{name}/store")),
            "label": "门店",
            "target": {"fieldId": reports.fid(view, "store_name"), "tableName": view},
            "operator": "equals",
            "values": [],
            "tileTargets": {
                tile["uuid"]: {"fieldId": reports.fid(view, "store_name"), "tableName": view}
                for tile in tiles
                if tile["type"] == "saved_chart"
            },
        }
        return reports.dashboard(name, tiles, [filter_], description=note)

    dashboards = [
        build(
            DASHBOARD_NAMES[0],
            OVERVIEW,
            [
                (main, "净销售收入", 0, 0, 9, 2),
                (main, "销售毛利", 9, 0, 9, 2),
                (main, "销售毛利率", 18, 0, 9, 2),
                (main, "成交订单", 27, 0, 9, 2),
                (main, "收入与毛利趋势", 0, 2, 18, 4),
                (main, "商品类别贡献", 18, 2, 18, 4),
                (main, "门店与渠道表现", 0, 6, 18, 3),
                (main, "客户分层表现", 18, 6, 18, 3),
            ],
            f"**商品销售演示假数据** · {first:%Y-%m}—{last:%Y-%m} · 人民币。"
            "收入与成本已冲减退款，订单数按原订单去重；可按门店筛选。",
        ),
        build(
            DASHBOARD_NAMES[1],
            RETURNS,
            [
                (aftersale, "退款金额", 0, 0, 18, 2),
                (aftersale, "退货件数率", 18, 0, 18, 2),
                (aftersale, "月度退款趋势", 0, 2, 18, 6),
                (aftersale, "退货商品排名", 18, 2, 18, 6),
            ],
            "**售后演示假数据** · 退款金额按退款发生日归属，退货率为退回件数 ÷ 售出件数；"
            "部分退款按原订单行单价计算。",
        ),
    ]
    return [*charts, *dashboards]
