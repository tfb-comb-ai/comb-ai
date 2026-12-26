from __future__ import annotations

from datetime import date

import pytest

from modules.demo import fund, leasing, realestate

TODAYS = [date(2026, 10, 15), date(2027, 1, 10)]


@pytest.mark.parametrize("today", TODAYS)
def test_基金空间的园区月度与租赁空间逐行相同(today: date) -> None:
    assert fund.park_months(today) == leasing.park_months(today)


@pytest.mark.parametrize("today", TODAYS)
def test_基金季度业绩和估值来自核心生成器_不另算(today: date) -> None:
    quarters = [
        {k: v for k, v in row.items() if k != "fund_quarter_id"} for row in fund.quarters(today)
    ]
    assert quarters == realestate.fund_quarters(today)
    values = [
        {k: v for k, v in row.items() if k != "valuation_id"} for row in fund.valuations(today)
    ]
    assert values == realestate.valuations(today)
    assert fund.cashflows(today) == realestate.fund_cashflows(today)


def test_每个园区只属于一只基金_行权限按基金筛() -> None:
    parks = fund.parks(TODAYS[0])
    funds = {row["fund_id"] for row in fund.funds(TODAYS[0])}
    assert all(row["fund_id"] in funds for row in parks)
    for draft in fund.MODELS:
        assert any(cube["name"] == "fund_master" for cube in draft.native["cubes"])
