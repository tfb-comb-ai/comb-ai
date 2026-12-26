from __future__ import annotations

import re
from collections import defaultdict
from datetime import date
from decimal import Decimal

import pytest

from modules.demo import budget, realestate
from modules.demo.data import month_ends

TODAYS = [date(2026, 10, 15), date(2027, 1, 10)]


def _lines(today: date) -> dict[tuple[str, str, date, str], Decimal]:
    out: dict[tuple[str, str, date, str], Decimal] = {}
    for row in budget.lines(today):
        out[(row["version"], row["cost_center_id"], row["month_end"], row["account_code"])] = row[
            "amount"
        ]
    return out


@pytest.mark.parametrize("today", TODAYS)
def test_预算实际与租赁空间同一园区同一月一致(today: date) -> None:
    lines = _lines(today)
    for row in realestate.park_months(today):
        cc, month = f"cc_{row['park_id']}", row["month_end"]
        assert lines[("实际", cc, month, "4001")] == row["rental_income"]
        assert (
            lines[("实际", cc, month, "4002")] + lines[("实际", cc, month, "4003")]
            == row["other_income"]
        )
        cost = sum(lines[("实际", cc, month, code)] for code in ("5001", "5002", "5003", "5004"))
        assert cost == row["operating_cost"]


def _measure_sql(name: str) -> str:
    model = next(m for m in budget.MODELS if m.id == budget.MODEL_IDS[budget.DRIVERS])
    cube = next(c for c in model.native["cubes"] if c["name"] == "rent_driver")
    return next(m["sql"] for m in cube["measures"] if m["name"] == name)


def _evaluate(sql: str, row: dict) -> Decimal:

    expression = re.sub(r'\{CUBE\}\."(\w+)"', lambda m: f'row["{m[1]}"]', sql)
    return eval(expression, {"row": row})  # noqa: S307


@pytest.mark.parametrize("today", TODAYS)
def test_量价分解恰好等于实际减预算(today: date) -> None:
    rent = {
        (f"cc_{r['park_id']}", r["month_end"]): r["rental_income"]
        for r in realestate.park_months(today)
    }
    volume_sql, price_sql, budget_sql = (
        _measure_sql(name) for name in ("volume_effect", "price_effect", "budget_rent")
    )
    rows = budget.rent_drivers(today)
    assert rows
    for row in rows:
        volume, price = _evaluate(volume_sql, row), _evaluate(price_sql, row)
        assert volume + price == row["actual_rent"] - _evaluate(budget_sql, row)
        assert row["actual_rent"] == rent[(row["cost_center_id"], row["month_end"])]


@pytest.mark.parametrize("today", TODAYS)
def test_最新预测已结束月等于实际_未结束月有预测值(today: date) -> None:
    lines = _lines(today)
    latest = month_ends(today, 1)[-1]
    seen = defaultdict(int)
    for (version, cc, month, code), amount in lines.items():
        if version != "最新预测":
            continue
        if month <= latest:
            assert amount == lines[("实际", cc, month, code)]
        else:
            assert amount > 0
            seen["future"] += 1
    if latest.month < 12:
        assert seen["future"]


@pytest.mark.parametrize("today", TODAYS)
def test_当年预算覆盖12个月_基准日在1月时当年是去年(today: date) -> None:
    latest = month_ends(today, 1)[-1]
    rows = [r for r in budget.lines(today) if r["version"] == "年度预算"]
    assert {r["fiscal_year"] for r in rows} == {str(latest.year)}
    assert len({r["month_end"] for r in rows}) == 12
    assert all(r["closed"] == ("是" if r["month_end"] <= latest else "否") for r in rows)


@pytest.mark.parametrize("today", TODAYS)
def test_量价驱动的预算租金就是预算执行里的租金收入年度预算(today: date) -> None:

    plan = {
        (row["cost_center_id"], row["month_end"]): row["amount"]
        for row in budget.lines(today)
        if row["version"] == "年度预算" and row["account_code"] == "4001"
    }
    rows = budget.rent_drivers(today)
    assert rows
    for row in rows:
        assert (
            row["budget_area"] * row["budget_price"]
            == plan[(row["cost_center_id"], row["month_end"])]
        )
