from datetime import date
from decimal import Decimal

import duckdb
import pyarrow as pa
import yaml

from modules.demo import finance, sales

TODAY = date(2026, 10, 8)


def _connection(module):
    connection = duckdb.connect()
    for item in module.DATASETS:
        connection.register(item.spec.id, pa.Table.from_pylist(item.rows(TODAY)))
    return connection


def _assert_join(draft, source, target):
    cube = next(cube for cube in draft.native["cubes"] if cube["name"] == source)
    matches = [join for join in cube.get("joins", []) if join["name"] == target]
    assert len(matches) == 1, (source, target)
    join = matches[0]
    assert join["relationship"] == "many_to_one"
    return join


def _joined_from(draft, root, edges):
    clause = f"{draft.bindings[root].dataset_id} {root}"
    for source, target in edges:
        join = _assert_join(draft, source, target)
        condition = join["sql"].replace("{CUBE}", source).replace("{" + target + "}", target)
        clause += f" JOIN {draft.bindings[target].dataset_id} {target} ON {condition}"
    return clause


def test_sales_snowflake_dimensions_preserve_net_revenue_and_order_grain():
    draft = sales.MODELS[0]
    _assert_join(draft, "sales_store", "sales_organization")
    _assert_join(draft, "sales_product", "sales_supplier")
    for view in draft.native["views"]:
        paths = {ref["join_path"] for ref in view["cubes"]}
        assert "sales_event.sales_store.sales_organization" in paths
        assert "sales_event.sales_product.sales_supplier" in paths
    rows = sales.events(TODAY)
    expected = sum((row["net_amount"] for row in rows), Decimal("0"))
    from_clause = _joined_from(
        draft,
        "sales_event",
        (
            ("sales_event", "sales_store"),
            ("sales_store", "sales_organization"),
            ("sales_event", "sales_product"),
            ("sales_product", "sales_supplier"),
            ("sales_event", "sales_customer"),
        ),
    )
    with _connection(sales) as connection:
        actual = connection.execute(
            f"""
            SELECT COUNT(*), SUM(sales_event.net_amount), COUNT(DISTINCT sales_event.order_id),
                   COUNT(DISTINCT sales_organization.organization_name),
                   COUNT(DISTINCT sales_supplier.supplier_name)
            FROM {from_clause}
            """
        ).fetchone()
    assert actual == (len(rows), expected, len({row["order_id"] for row in rows}), 5, 6)
    store_chart = next(file for file in sales.files(TODAY) if "门店与渠道表现.chart" in file.path)
    assert (
        "sales_overview_organization_name"
        in yaml.safe_load(store_chart.content)["config"]["metricQuery"]["dimensions"]
    )


def test_finance_snowflake_dimensions_preserve_leaf_amounts_and_separate_facts():
    with _connection(finance) as connection:
        for draft, kind, view in zip(
            finance.MODELS,
            ("profit", "balance", "cashflow"),
            (finance.PROFIT, finance.BALANCE, finance.CASHFLOW),
            strict=True,
        ):
            root = f"finance_{kind}"
            _assert_join(draft, root, "finance_account")
            _assert_join(draft, "finance_company", "finance_group")
            paths = {ref["join_path"] for ref in draft.native["views"][0]["cubes"]}
            assert f"{root}.finance_company.finance_group" in paths
            assert f"{root}.finance_account" in paths
            assert draft.native["views"][0]["name"] == view
            assert not ({"finance_profit", "finance_balance", "finance_cashflow"} - {root}) & set(
                draft.bindings
            )
            rows = next(item for item in finance.DATASETS if item.spec.id == f"demo_{root}").rows(
                TODAY
            )
            from_clause = _joined_from(
                draft,
                root,
                (
                    (root, "finance_company"),
                    ("finance_company", "finance_group"),
                    (root, "finance_account"),
                ),
            )
            actual = connection.execute(
                f"""
                SELECT COUNT(*), SUM({root}.amount), COUNT(DISTINCT finance_group.group_name)
                FROM {from_clause}
                WHERE finance_account.statement_type = '{kind}'
                """
            ).fetchone()
            assert actual == (len(rows), sum((row["amount"] for row in rows), Decimal("0")), 2)
    company_chart = next(file for file in finance.files(TODAY) if "公司经营表现.chart" in file.path)
    assert (
        "finance_profit_overview_group_name"
        in yaml.safe_load(company_chart.content)["config"]["metricQuery"]["dimensions"]
    )


def test_sales_measure_formats_cover_currency_ratios_and_counts():
    metrics = {
        item["name"]: item
        for cube in sales.MODELS[0].native["cubes"]
        for item in cube.get("measures", [])
    }
    assert metrics["discount_rate"]["format"] == "percent"
    assert metrics["gross_sales"]["format"] == "currency"
    for name in ("order_count", "customer_count", "items_sold", "items_returned"):
        assert metrics[name]["format"] == "number"
    assert "NULLIF" in metrics["discount_rate"]["sql"]


def test_sales_dashboard_keeps_plots_readable_and_store_table_at_five_columns():
    docs = [yaml.safe_load(file.content) for file in sales.files(TODAY)]
    table = next(doc for doc in docs if doc["name"] == "门店与渠道表现")
    query = table["config"]["metricQuery"]
    assert query["dimensions"] == ["sales_overview_organization_name", "sales_overview_store_name"]
    assert query["metrics"] == [
        "sales_overview_net_revenue",
        "sales_overview_gross_margin",
        "sales_overview_order_count",
    ]
    config = table["config"]["chartConfig"]["config"]
    assert config["hideRowNumbers"]

    assert "columns" not in config
    dashboard = next(doc for doc in docs if doc["name"] == sales.DASHBOARD_NAMES[0])
    by_chart = {tile["properties"]["chartPath"]: tile for tile in dashboard["tiles"]}
    for title in ("收入与毛利趋势", "商品类别贡献"):
        assert (by_chart[f"经营分析/{title}"]["y"], by_chart[f"经营分析/{title}"]["h"]) == (2, 4)
    for title in ("门店与渠道表现", "客户分层表现"):
        assert (by_chart[f"经营分析/{title}"]["y"], by_chart[f"经营分析/{title}"]["h"]) == (6, 3)


def test_finance_asset_structure_uses_vertical_columns_in_its_compact_plot():
    doc = next(
        yaml.safe_load(file.content)
        for file in finance.files(TODAY)
        if "期末资产结构.chart" in file.path
    )
    config = doc["config"]["chartConfig"]["config"]
    assert not config["layout"].get("flipAxes", False)
    assert config["layout"]["xField"] == "finance_balance_overview_line_name"
    assert config["layout"]["yField"] == ["finance_balance_overview_balance_total"]
    assert config["eChartsConfig"]["series"] == [
        {
            "type": "bar",
            "encode": {
                "xRef": {"field": "finance_balance_overview_line_name"},
                "yRef": {"field": "finance_balance_overview_balance_total"},
            },
        }
    ]
