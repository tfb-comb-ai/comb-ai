from __future__ import annotations

import importlib
import importlib.util
from collections import defaultdict
from datetime import date
from decimal import Decimal

import pytest
import yaml
from sqlalchemy import create_engine, text

from contracts.report_library import CHART_TIME_GRAINS, ChartConfig
from core.settings import get_settings
from modules.semantic_models.checks import check_native
from modules.semantic_models.service import validate_native

TODAY = date(2026, 10, 6)

DATASET_COUNTS = {
    "sales": 6,
    "finance": 6,
    "leasing": 5,
    "budget": 5,
    "fund": 6,
    "develop": 3,
    "esg": 2,
    "service": 4,
    "investor": 6,
}
SCENES = list(DATASET_COUNTS)


def scene(key):
    name = f"modules.demo.{key}"
    assert importlib.util.find_spec(name) is not None, f"缺少 {key} 业务演示内容"
    return importlib.import_module(name)


def rows_by_id(module):
    return {item.spec.id: item.rows(TODAY) for item in module.DATASETS}


@pytest.mark.parametrize("key", SCENES)
def test_领域数据可重复生成且列类型和主键符合真实落地契约(key) -> None:
    module = scene(key)
    assert key == module.KEY
    assert len(module.DATASETS) == DATASET_COUNTS[key]
    for item in module.DATASETS:
        assert item.spec.id.startswith(f"demo_{key}_")
        rows = item.rows(TODAY)
        assert rows and rows == item.rows(TODAY)
        columns = {column.column for column in item.spec.columns}
        assert all(set(row) == columns for row in rows)
        keys = [tuple(row[key] for key in item.spec.primary_key) for row in rows]
        assert len(set(keys)) == len(rows)
        assert all(None not in key for key in keys)
        for column in item.spec.columns:
            if not column.nullable:
                assert all(row[column.column] is not None for row in rows)
            if column.type == "decimal":
                assert all(isinstance(row[column.column], Decimal) for row in rows)
        assert not any(isinstance(value, float) for row in rows for value in row.values())


def test_商品销售退货冲减原交易且订单可有多行不被重复计数() -> None:
    sales = scene("sales")
    tables = rows_by_id(sales)
    rows = tables["demo_sales_events"]
    original = {row["event_id"]: row for row in rows if row["event_type"] == "sale"}
    refunds = [row for row in rows if row["event_type"] == "return"]
    assert len(original) > 1000 and refunds
    assert len({row["order_id"] for row in original.values()}) < len(original)
    for row in rows:
        assert row["net_amount"] == row["quantity"] * row["net_unit_price"]
        assert row["cost_amount"] == row["quantity"] * row["unit_cost"]
        assert row["discount_amount"] == row["quantity"] * row["unit_price"] - row["net_amount"]
    for refund in refunds:
        sale = original[refund["sale_event_id"]]
        assert -sale["quantity"] <= refund["quantity"] < 0
        assert refund["event_date"] >= sale["event_date"]
        assert refund["net_unit_price"] == sale["net_unit_price"]
        for key in ("order_id", "product_id", "store_id", "customer_id"):
            assert refund[key] == sale[key]
    for column, table in (
        ("product_id", "demo_sales_products"),
        ("store_id", "demo_sales_stores"),
        ("customer_id", "demo_sales_customers"),
    ):
        assert {row[column] for row in rows} <= {row[column] for row in tables[table]}
    measures = {
        item["name"]: item
        for cube in sales.MODELS[0].native["cubes"]
        for item in cube.get("measures", [])
    }
    assert measures["order_count"]["type"] == "count_distinct"
    assert "sale" in str(measures["order_count"]["filters"])
    assert "NULLIF" in measures["gross_margin"]["sql"]
    assert "{net_revenue}" in measures["average_order_value"]["sql"]


@pytest.mark.integration
@pytest.mark.parametrize(
    ("returned", "sold", "expected"),
    [(3, 10, Decimal("0.3000")), (0, 10, Decimal("0")), (3, 0, None)],
)
def test_退货件数率在真实查询数据库中保留小数而非整数除法(returned, sold, expected) -> None:
    sales = scene("sales")
    expression = (
        next(
            item["sql"]
            for cube in sales.MODELS[0].native["cubes"]
            for item in cube.get("measures", [])
            if item["name"] == "return_rate"
        )
        .replace("{items_returned}", str(returned))
        .replace("{items_sold}", str(sold))
    )
    engine = create_engine(get_settings().database_url)
    assert engine.url.database and engine.url.database.endswith("_test")
    try:
        with engine.connect() as connection:
            connection.execute(text("SET TRANSACTION READ ONLY"))
            assert connection.scalar(text(f"SELECT {expression}")) == expected
    finally:
        engine.dispose()


def test_财务三表每月资产负债平衡且现金和留存收益能勾稽() -> None:
    finance = scene("finance")
    tables = rows_by_id(finance)
    profit = defaultdict(dict)
    balance = defaultdict(dict)
    cashflow = defaultdict(list)
    for row in tables["demo_finance_profit"]:
        profit[(row["company_id"], row["report_date"])][row["line_code"]] = row["amount"]
        assert row["budget_amount"] >= 0
    for row in tables["demo_finance_balance"]:
        balance[(row["company_id"], row["report_date"])][row["line_code"]] = row["amount"]
    for row in tables["demo_finance_cashflow"]:
        cashflow[(row["company_id"], row["report_date"])].append(row["amount"])
    companies = {row["company_id"]: row for row in tables["demo_finance_companies"]}
    assert set(profit) == set(balance) == set(cashflow)
    assert len(balance) == len(companies) * 12
    for company_id, company in companies.items():
        previous_cash = company["opening_cash"]
        previous_retained = Decimal("0")
        for key in sorted(key for key in balance if key[0] == company_id):
            b, p = balance[key], profit[key]
            assert b["cash"] + b["receivables"] + b["inventory"] + b["fixed_assets"] == (
                b["payables"] + b["borrowings"] + b["capital"] + b["retained_earnings"]
            )
            assert b["cash"] == previous_cash + sum(cashflow[key], Decimal("0"))
            net_profit = (
                p["revenue"] - p["cogs"] - p["selling_expense"] - p["admin_expense"] - p["tax"]
            )
            dividends = -sum(
                (
                    row["amount"]
                    for row in tables["demo_finance_cashflow"]
                    if (row["company_id"], row["report_date"]) == key
                    and row["line_code"] == "dividends"
                ),
                Decimal("0"),
            )
            assert b["retained_earnings"] == previous_retained + net_profit - dividends
            previous_cash, previous_retained = b["cash"], b["retained_earnings"]


@pytest.mark.parametrize("key", SCENES)
def test_领域语义模型关联按主键且每个视图只有一个事实根(key) -> None:
    module = scene(key)
    datasets = {item.spec.id: item.spec for item in module.DATASETS}
    for draft in module.MODELS:
        assert draft.id.startswith(f"demo_{key}_")
        bound = {cube: datasets[binding.dataset_id] for cube, binding in draft.bindings.items()}
        validate_native(draft, bound)
        issues = check_native(draft.native, set(draft.bindings), bound)

        if len(draft.native["cubes"]) == 1:
            issues = [i for i in issues if (i.severity, i.code) != ("info", "isolated_cube")]
        assert issues == []
        assert set(draft.bindings) == {cube["name"] for cube in draft.native["cubes"]}
        for view in draft.native["views"]:
            assert len({item["join_path"].split(".")[0] for item in view["cubes"]}) == 1
            assert all(item["includes"] != "*" for item in view["cubes"])


@pytest.mark.parametrize("key", SCENES)
def test_领域图表和看板字段筛选与绑定完全自洽(key) -> None:
    module = scene(key)
    members = {}
    for draft in module.MODELS:
        cubes = {cube["name"]: cube for cube in draft.native["cubes"]}
        for view in draft.native["views"]:
            dimensions, measures = set(), set()
            for part in view["cubes"]:
                cube = cubes[part["join_path"].split(".")[-1]]
                dims = {item["name"] for item in cube.get("dimensions", [])}
                metrics = {item["name"] for item in cube.get("measures", [])}
                includes = {
                    item if isinstance(item, str) else item["name"]: item
                    if isinstance(item, str)
                    else item.get("alias", item["name"])
                    for item in part["includes"]
                }
                assert set(includes) <= dims | metrics
                dimensions.update(includes[name] for name in dims & set(includes))
                measures.update(includes[name] for name in metrics & set(includes))
            members[(draft.id, view["name"])] = (dimensions, measures)
    files = module.files(TODAY)
    assert files == module.files(TODAY)
    docs = {item.path: yaml.safe_load(item.content) for item in files}
    charts = {
        path.removesuffix(".chart.yml"): doc for path, doc in docs.items() if doc["type"] == "chart"
    }
    assert 10 <= len(charts) <= 12
    dashboards = [doc for doc in docs.values() if doc["type"] == "dashboard"]
    assert {doc["name"] for doc in dashboards} == set(module.DASHBOARD_NAMES)
    assert len(dashboards) == 2
    for chart in charts.values():
        dims, metrics = members[(chart["model"], chart["view"])]
        allowed = {f"{chart['view']}_{item}" for item in dims | metrics}
        allowed |= {
            f"{chart['view']}_{item}_{grain}" for item in dims for grain in CHART_TIME_GRAINS
        }
        config = ChartConfig.model_validate(chart["config"])
        query = chart["config"]["metricQuery"]
        assert config.table_name == query["exploreName"] == f"{chart['model']}__{chart['view']}"
        assert (
            set(
                query["dimensions"]
                + query["metrics"]
                + [item["fieldId"] for item in query["sorts"]]
            )
            <= allowed
        )
        for branch in query["filters"].values():
            assert all(rule["target"]["fieldId"] in allowed for rule in branch.get("and", []))
        if chart["view"] == "finance_balance_overview":
            assert any(
                rule["target"]["fieldId"] == "finance_balance_overview_report_date_day"
                and rule["values"] == ["2026-09-30"]
                for rule in query["filters"].get("dimensions", {}).get("and", [])
            )
    for dashboard in dashboards:
        tiles = {tile["uuid"]: tile for tile in dashboard["tiles"]}
        assert len(tiles) == len(dashboard["tiles"])
        for tile in tiles.values():
            if tile["type"] == "saved_chart":
                assert tile["properties"]["chartPath"] in charts
        views = {
            charts[tile["properties"]["chartPath"]]["view"]
            for tile in tiles.values()
            if tile["type"] == "saved_chart"
        }
        for filter_ in dashboard["settings"]["filters"]["dimensions"]:
            table = filter_["target"].get("tableName")
            assert table is None or table in views, (dashboard["name"], table, views)
            for tile_id, target in filter_["tileTargets"].items():
                chart = charts[tiles[tile_id]["properties"]["chartPath"]]
                dims, _ = members[(chart["model"], chart["view"])]
                assert target["fieldId"] in {f"{chart['view']}_{name}" for name in dims}


def test_initial_demo_models_explicitly_choose_row_access(monkeypatch) -> None:

    from unittest.mock import Mock

    from sqlalchemy.orm import Session

    from db.row_policy_models import RowPolicy
    from modules.demo import permissions
    from modules.demo.scenarios import SCENARIOS
    from modules.semantic_models import service

    session = Mock(spec=Session)
    session.scalars.return_value = tuple(
        f"demo_{scenario.key}_permissions" for scenario in SCENARIOS
    )
    resolve = Mock()
    monkeypatch.setattr(service, "resolve_version", resolve)
    for scenario in SCENARIOS:
        permission_id = f"demo_{scenario.key}_permissions"
        if scenario.key in permissions.UNRESTRICTED:
            assert all(d.row_policy and d.row_policy.unrestricted for d in scenario.models)
            continue
        for draft in scenario.models:
            assert draft.row_policy is not None, draft.id
            assert draft.row_policy == permissions.choice(scenario.key)
            bound = {binding.dataset_id for binding in draft.bindings.values()}
            assert permission_id not in bound
            session.get.return_value = RowPolicy(
                id=draft.row_policy.policy_id, dataset_id=permission_id, space_id=draft.space_id
            )
            service.check_row_policy(session, draft, bound)
            session.get.assert_called_with(RowPolicy, draft.row_policy.policy_id)
            resolve.assert_called_with(session, permission_id, None)


def test_财务视图的固定快照过滤不能强迫关联另外两张事实表() -> None:

    finance = scene("finance")
    owners = {}
    for draft in finance.MODELS:
        cubes = {cube["name"]: cube for cube in draft.native["cubes"]}
        for view in draft.native["views"]:
            root = view["cubes"][0]["join_path"].split(".")[0]
            reachable = {root}
            pending = [root]
            while pending:
                for join in cubes[pending.pop()].get("joins", []):
                    if join["name"] not in reachable:
                        reachable.add(join["name"])
                        pending.append(join["name"])

            assert set(draft.bindings) <= reachable, (view["name"], set(draft.bindings) - reachable)
            owners[view["name"]] = draft.id
    assert set(owners) == {finance.PROFIT, finance.BALANCE, finance.CASHFLOW}
    assert len(set(owners.values())) == 3


_STOCK = {
    "leasing_overview": (
        {"occupancy_rate", "gla_total", "leased_total"},
        "month_end",
        {"day", "month"},
    ),
    "fund_asset_overview": (
        {"occupancy_rate", "gla_total", "leased_total"},
        "month_end",
        {"day", "month"},
    ),
    "fund_performance_overview": (None, "quarter_end", {"day", "month", "quarter"}),
    "fund_valuation_overview": (None, "quarter_end", {"day", "month", "quarter"}),
    "progress_overview": (
        {
            "planned_progress",
            "actual_progress",
            "progress_gap",
            "planned_cum_total",
            "actual_cum_total",
            "invest_gap",
            "gfa_total",
            "pre_leased_total",
            "pre_lease_rate",
        },
        "month_end",
        {"day", "month"},
    ),
    "investor_portfolio_overview": (
        {"occupancy_rate", "gla_total", "leased_total"},
        "month_end",
        {"day", "month"},
    ),
    "investor_valuation_overview": (None, "quarter_end", {"day", "month", "quarter"}),
    "investor_fund_overview": (None, "quarter_end", {"day", "month", "quarter"}),
}


@pytest.mark.parametrize("key", ["leasing", "fund", "develop", "investor"])
def test_存量度量的默认图只取单期(key) -> None:
    module = scene(key)
    names = {
        view["name"]: {
            item if isinstance(item, str) else item.get("alias", item["name"])
            for part in view["cubes"]
            for item in part["includes"]
        }
        for draft in module.MODELS
        for view in draft.native["views"]
    }
    checked = 0
    for item in module.files(TODAY):
        chart = yaml.safe_load(item.content)
        if chart["type"] != "chart" or chart["view"] not in _STOCK:
            continue
        stock, time, grains = _STOCK[chart["view"]]
        view = chart["view"]
        assert stock is None or stock <= names[view]
        query = chart["config"]["metricQuery"]
        metrics = {m.removeprefix(f"{view}_") for m in query["metrics"]}
        if stock is not None and not metrics & stock:
            continue
        checked += 1
        by_period = {f"{view}_{time}_{grain}" for grain in grains} & set(query["dimensions"])
        rules = query["filters"].get("dimensions", {}).get("and", [])
        one_day = any(
            rule["target"]["fieldId"] == f"{view}_{time}_day"
            and rule["operator"] == "equals"
            and len(rule["values"]) == 1
            for rule in rules
        )
        assert by_period or one_day, f"{chart['name']} 把多期存量加在了一起"
    assert checked


@pytest.mark.parametrize(
    ("key", "name", "member", "hidden"),
    [
        ("leasing", "租约到期分布", "expiry_bucket", "已到期"),
        ("leasing", "应收账龄", "aging_bucket", "已结清"),
        ("budget", "区域收入达成率", "region", "集团"),
    ],
)
def test_默认图去掉没有意义的类目(key, name, member, hidden) -> None:
    docs = [yaml.safe_load(item.content) for item in scene(key).files(TODAY)]
    chart = next(doc for doc in docs if doc["type"] == "chart" and doc["name"] == name)
    rules = chart["config"]["metricQuery"]["filters"]["dimensions"]["and"]
    assert {
        "target": {"fieldId": f"{chart['view']}_{member}"},
        "operator": "notEquals",
        "values": [hidden],
    } in [{k: rule[k] for k in ("target", "operator", "values")} for rule in rules]


def test_IRR_卡片写明是各基金平均() -> None:

    from pathlib import Path

    fund = scene("fund")
    names = {yaml.safe_load(item.content).get("name") for item in fund.files(TODAY)}
    assert "IRR（各基金平均）" in names and "IRR" not in names
    page = (Path(fund.__file__).parent / "pages" / "fund" / "基金业绩看板.html").read_text()
    assert 'data-card-title="IRR（各基金平均）"' in page
    for other in ("investor/基金业绩.html",):
        assert (
            'data-card-title="IRR（各基金平均）"'
            in (Path(fund.__file__).parent / "pages" / other).read_text()
        )
