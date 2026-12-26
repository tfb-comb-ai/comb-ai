from __future__ import annotations

from collections import defaultdict
from datetime import date
from decimal import ROUND_DOWN, ROUND_HALF_UP, Decimal, localcontext
from pathlib import Path
from typing import Any

import pytest
import yaml

from modules.demo import data, definitions, sales

CASES = Path(__file__).resolve().parents[2] / "assistant" / "evals" / "cases.yaml"
CATALOG = CASES.with_name("metric_catalog.yaml")


def money(value: Decimal) -> str:
    return format(value.quantize(Decimal("0.01")), "f")


def plain(value: Decimal) -> str:
    return format(value, "f")


def truncated(numerator: Decimal, denominator: Decimal) -> str:

    with localcontext() as ctx:
        ctx.prec = 60
        return format(
            (numerator / denominator).quantize(Decimal("1e-12"), rounding=ROUND_DOWN), "f"
        )


class Facts:
    def __init__(self, today: date) -> None:
        events = sales.events(today)
        stores = {s["store_id"]: s for s in sales.stores(today)}
        products = {p["product_id"]: p for p in sales.products(today)}
        self.sale = [e for e in events if e["event_type"] == "sale"]
        returns = [e for e in events if e["event_type"] == "return"]
        self.net_revenue = sum((e["net_amount"] for e in events), Decimal(0))
        self.cost = sum((e["cost_amount"] for e in events), Decimal(0))
        self.region: dict[str, Decimal] = defaultdict(Decimal)
        self.category: dict[str, Decimal] = defaultdict(Decimal)
        self.channel: dict[str, Decimal] = defaultdict(Decimal)
        for e in events:
            self.region[stores[e["store_id"]]["region"]] += e["net_amount"]
            self.category[products[e["product_id"]]["category"]] += e["net_amount"]
            self.channel[stores[e["store_id"]]["channel"]] += e["net_amount"]
        self.september = sum(
            (
                e["net_amount"]
                for e in events
                if date(2026, 9, 1) <= e["event_date"] <= date(2026, 9, 30)
            ),
            Decimal(0),
        )
        self.orders = len({e["order_id"] for e in self.sale})
        self.customers = len({e["customer_id"] for e in self.sale})
        self.items = sum(e["quantity"] for e in self.sale)
        self.refund = -sum((e["net_amount"] for e in returns), Decimal(0))
        self.discount = sum((e["discount_amount"] for e in self.sale), Decimal(0))
        self.aov = (self.net_revenue / Decimal(self.orders)).quantize(
            Decimal("0.01"), rounding=ROUND_HALF_UP
        )

        assets = {a["asset_id"]: a for a in data.assets()}
        valuations = data.valuations(today)
        last = data.month_ends(today)[-1]
        self.last_day = last
        rows = [v for v in valuations if v["valuation_date"] == last]
        self.market = sum((v["market_value"] for v in rows), Decimal(0))
        self.book = sum((v["book_value"] for v in rows), Decimal(0))
        self.pnl_by_portfolio: dict[str, Decimal] = defaultdict(Decimal)
        self.market_by_class: dict[str, Decimal] = defaultdict(Decimal)
        self.market_by_portfolio: dict[str, Decimal] = defaultdict(Decimal)
        for v in rows:
            a = assets[v["asset_id"]]
            self.pnl_by_portfolio[a["portfolio"]] += v["unrealized_pnl"]
            self.market_by_class[a["asset_class"]] += v["market_value"]
            self.market_by_portfolio[a["portfolio"]] += v["market_value"]
        self.asset_count = len({v["asset_id"] for v in valuations})

        def month(year: int, number: int) -> list[dict[str, Any]]:
            start = date(year, number, 1)
            end = date(year + (number == 12), number % 12 + 1, 1)
            return [e for e in events if start <= e["event_date"] < end]

        now, before = month(2026, 1), month(2025, 12)
        total = lambda rows: sum((e["net_amount"] for e in rows), Decimal(0))  # noqa: E731
        self.change = total(now) - total(before)
        self.change_rate = truncated(self.change, abs(total(before)))

        def by_region(rows: list[dict[str, Any]]) -> dict[str, Decimal]:
            sums: dict[str, Decimal] = defaultdict(Decimal)
            for e in rows:
                sums[stores[e["store_id"]]["region"]] += e["net_amount"]
            return sums

        was, is_ = by_region(before), by_region(now)
        self.region_change = {
            r: is_.get(r, Decimal(0)) - was.get(r, Decimal(0)) for r in {*was, *is_}
        }
        self.biggest_mover = max(self.region_change, key=lambda r: abs(self.region_change[r]))
        self.biggest_share = truncated(self.region_change[self.biggest_mover], self.change)
        orders = lambda rows: len({e["order_id"] for e in rows if e["event_type"] == "sale"})  # noqa: E731
        self.order_change = orders(now) - orders(before)

    def expected(self) -> dict[str, list[str]]:
        top = lambda table: max(table, key=lambda k: table[k])  # noqa: E731
        return {
            "sales-net-revenue-total": [money(self.net_revenue)],
            "sales-order-count": [str(self.orders)],
            "sales-customer-count": [str(self.customers)],
            "sales-items-sold": [str(self.items)],
            "sales-region-east": [money(self.region["华东"])],
            "sales-category-appliance": [money(self.category["家用电器"])],
            "sales-channel-ecommerce": [money(self.channel["电商"])],
            "sales-top-region": [top(self.region), money(self.region[top(self.region)])],
            "sales-top-category": [top(self.category), money(self.category[top(self.category)])],
            "sales-month-2026-09": [money(self.september)],
            "sales-refund-total": [money(self.refund)],
            "sales-gross-profit": [money(self.net_revenue - self.cost)],
            "sales-discount-total": [money(self.discount)],
            "sales-average-order-value": [money(self.aov)],
            "compare-total-change": [money(self.change), self.change_rate],
            "compare-top-contributor": [self.biggest_mover, self.biggest_share],
            "compare-non-additive": [str(self.order_change)],
            "val-market-value-total": [plain(self.market)],
            "val-book-value-total": [plain(self.book)],
            "val-pnl-conservative": [plain(self.pnl_by_portfolio["稳健一号"])],
            "val-market-value-bond": [plain(self.market_by_class["债券"])],
            "val-top-portfolio": [
                top(self.market_by_portfolio),
                plain(self.market_by_portfolio[top(self.market_by_portfolio)]),
            ],
            "val-asset-count": [str(self.asset_count)],
            "metric-certified-alias": [money(self.net_revenue), "标准口径"],
            "metric-certified-region": [money(self.region["华东"]), "标准口径"],
            "metric-draft-says-uncertified": [money(self.net_revenue - self.cost), "未认证"],
        }


def load() -> dict[str, Any]:
    return yaml.safe_load(CASES.read_text(encoding="utf-8"))


def view_members(model: Any, view: str) -> set[str]:

    found: set[str] = set()
    for item in model.native["views"]:
        if item["name"] != view:
            continue
        for cube in item["cubes"]:
            for include in cube["includes"]:
                name = (
                    include if isinstance(include, str) else include.get("alias", include["name"])
                )
                found.add(f"{view}.{name}")
    return found


MODELS = {"demo_sales_operations": sales.MODELS[0], "demo_valuation": definitions.VALUATION_MODEL}


@pytest.fixture(scope="module")
def case_file() -> dict[str, Any]:
    return load()


@pytest.fixture(scope="module")
def facts(case_file: dict[str, Any]) -> Facts:
    return Facts(case_file["demo_today"])


def test_every_answer_question_has_a_recomputed_gold_and_it_matches(case_file, facts):
    expected = facts.expected()
    cases = {c["id"]: c for c in case_file["cases"]}
    answer_cases = {
        cid for cid, c in cases.items() if c.get("expects", "answer") in ("answer", "metric")
    }
    assert answer_cases == set(expected), "每一道查数题都要在这里有独立的重算，反过来也一样"
    for cid, answers in expected.items():
        assert cases[cid]["gold"]["answers"] == answers, cid


def test_gold_members_exist_in_the_demo_semantic_models(case_file):
    for case in case_file["cases"]:
        gold = case["gold"]
        members = view_members(MODELS[gold["model_id"]], gold["view"])
        assert members, f"{case['id']}：{gold['model_id']} 里没有视图 {gold['view']}"
        missing = (set(gold["measures"]) | set(gold["dimensions"])) - members
        assert not missing, f"{case['id']} 引用了视图里不存在的成员：{sorted(missing)}"


def test_ambiguity_questions_are_really_ambiguous(case_file):

    titles = {
        "ask-valuation-which": {"账面价值", "市值"},
        "ask-sales-which": {"净销售收入", "销售标价总额"},
        "ask-return-which": {"退款金额", "退货件数率"},
        "metric-two-certified-ask": {"销售折扣金额", "销售折扣率"},
    }
    text = " ".join(
        str(m.get("title", ""))
        for model in MODELS.values()
        for cube in model.native["cubes"]
        for m in cube.get("measures", [])
    )
    for cid, names in titles.items():
        assert all(name in text for name in names), cid
    ask = [c["id"] for c in case_file["cases"] if c.get("expects") == "ask"]

    assert set(ask) == set(titles) | {"ask-month-no-data"}


def test_this_month_has_no_demo_data(case_file):

    today = case_file["demo_today"]
    assert max(data.month_ends(today)) < today.replace(day=1)


def test_metric_catalog_matches_the_demo_model_and_the_cases():

    catalog = yaml.safe_load(CATALOG.read_text(encoding="utf-8"))
    model = MODELS[catalog["model_id"]]
    measures = {
        f"{cube['name']}.{m['name']}"
        for cube in model.native["cubes"]
        for m in cube.get("measures", [])
    }
    metrics = catalog["metrics"]
    assert {m["member"] for m in metrics} <= measures
    discount = [m for m in metrics if "销售折扣" in m["name"]]
    assert len(discount) == 2 and all(m["status"] == "certified" for m in discount)
    names = {m["name"]: m for m in metrics}
    assert names["净销售收入"]["status"] == "certified" and "净收入" in names["净销售收入"]["alias"]
    assert names["毛利额"]["status"] == "draft"


def test_the_demo_date_is_one_the_generators_accept(case_file):
    assert isinstance(case_file["demo_today"], date)
    assert len(data.month_ends(case_file["demo_today"])) == 12
