from __future__ import annotations

from collections import defaultdict
from datetime import date
from decimal import Decimal

import pytest

from modules.demo import realestate as re_

TODAYS = [date(2026, 10, 15), date(2027, 1, 10)]
TABLES = {
    "funds": ["fund_id"],
    "parks": ["park_id"],
    "tenants": ["tenant_id"],
    "leases": ["lease_id"],
    "park_months": ["month_end", "park_id"],
    "valuations": ["quarter_end", "park_id"],
    "fund_cashflows": ["flow_id"],
    "fund_quarters": ["quarter_end", "fund_id"],
}


def _active(lease: dict, day: date) -> bool:
    return lease["start_date"] <= day <= lease["end_date"]


def _paying(lease: dict, day: date) -> bool:
    months = (day.year - lease["start_date"].year) * 12 + day.month - lease["start_date"].month
    return _active(lease, day) and months >= lease["free_months"]


@pytest.mark.parametrize("today", TODAYS)
def test_生成可重复_没有浮点_主键唯一(today: date) -> None:
    for name, key in TABLES.items():
        rows = getattr(re_, name)(today)
        assert rows and rows == getattr(re_, name)(today), name
        keys = [tuple(row[k] for k in key) for row in rows]
        assert len(set(keys)) == len(keys), name
        assert not any(isinstance(v, float) for row in rows for v in row.values()), name
    assert len(re_.parks(today)) == 24 and len(re_.funds(today)) == 4
    months = sorted({row["month_end"] for row in re_.park_months(today)})
    assert len(months) == 24 and months[-1] < today


@pytest.mark.parametrize("today", TODAYS)
def test_出租面积等于有效租约面积之和_不超过可租面积(today: date) -> None:
    leases = defaultdict(list)
    for lease in re_.leases(today):
        leases[lease["park_id"]].append(lease)
    for row in re_.park_months(today):
        expected = sum(
            (x["area_sqm"] for x in leases[row["park_id"]] if _active(x, row["month_end"])),
            Decimal(0),
        )
        assert row["leased_sqm"] == expected
        assert Decimal(0) < row["leased_sqm"] <= row["gla_sqm"]


@pytest.mark.parametrize("today", TODAYS)
def test_租金收入由租约推算_NOI等于收入减成本(today: date) -> None:
    leases = defaultdict(list)
    for lease in re_.leases(today):
        leases[lease["park_id"]].append(lease)
    for row in re_.park_months(today):
        rent = sum(
            (
                x["area_sqm"] * x["rent_per_sqm"]
                for x in leases[row["park_id"]]
                if _paying(x, row["month_end"])
            ),
            Decimal(0),
        )
        assert row["rental_income"] == rent
        assert row["noi"] == row["rental_income"] + row["other_income"] - row["operating_cost"]
        assert row["noi"] > 0


@pytest.mark.parametrize("today", TODAYS)
def test_估值等于年化NOI除以资本化率_基金净值按园区市值和杠杆(today: date) -> None:
    by_quarter = defaultdict(Decimal)
    parks = {p["park_id"]: p for p in re_.parks(today)}
    for row in re_.valuations(today):
        assert row["market_value"] == (row["noi_annual"] / row["cap_rate"]).quantize(
            Decimal("0.01")
        )
        assert Decimal("0.03") < row["cap_rate"] < Decimal("0.08")
        by_quarter[(row["quarter_end"], parks[row["park_id"]]["fund_id"])] += row["market_value"]
    funds = {f["fund_id"]: f for f in re_.funds(today)}
    for row in re_.fund_quarters(today):
        gross = by_quarter[(row["quarter_end"], row["fund_id"])]
        assert row["nav"] == (gross * (1 - funds[row["fund_id"]]["ltv"])).quantize(Decimal("0.01"))


@pytest.mark.parametrize("today", TODAYS)
def test_DPI_TVPI按定义_IRR让现金流净现值接近零(today: date) -> None:
    flows = defaultdict(list)
    for flow in re_.fund_cashflows(today):
        sign = 1 if flow["flow_type"] == "分配" else -1
        flows[flow["fund_id"]].append((flow["flow_date"], sign * flow["amount"]))
    funds = {f["fund_id"]: f for f in re_.funds(today)}
    q = Decimal("0.0001")
    for row in re_.fund_quarters(today):
        assert row["dpi"] == (row["distributed"] / row["paid_in"]).quantize(q)
        assert row["rvpi"] == (row["nav"] / row["paid_in"]).quantize(q)
        assert row["tvpi"] == ((row["distributed"] + row["nav"]) / row["paid_in"]).quantize(q)
        cash = [(d, a) for d, a in flows[row["fund_id"]] if d <= row["quarter_end"]]
        cash.append((row["quarter_end"], row["nav"]))
        start = min(d for d, _ in cash)
        rate = float(row["irr"])
        npv = sum(float(a) / (1 + rate) ** ((d - start).days / 365) for d, a in cash)
        assert abs(npv) <= float(funds[row["fund_id"]]["commitment"]) * 0.0001


@pytest.mark.parametrize("today", TODAYS)
def test_名称都是虚构的(today: date) -> None:
    assert all("客户" in t["tenant_name"] for t in re_.tenants(today))
    assert all(p["park_name"].endswith("物流园") for p in re_.parks(today))


@pytest.mark.parametrize("today", TODAYS)
def test_没到期的租约面积等于最新月末的已租面积(today: date) -> None:

    months = re_.park_months(today)
    last = max(row["month_end"] for row in months)
    leased = sum((row["leased_sqm"] for row in months if row["month_end"] == last), Decimal(0))
    active = sum(
        (x["area_sqm"] for x in re_.leases(today) if x["expiry_bucket"] != "已到期"), Decimal(0)
    )
    assert active == leased


def test_园区名不用真实片区名() -> None:

    for park in re_.parks(TODAYS[0]):
        district = park["park_name"].removeprefix(park["city"]).removesuffix("物流园")
        assert district in {"东区", "西区", "南区", "北区"}, park["park_name"]


@pytest.mark.parametrize("today", TODAYS)
def test_能耗可重复_没有浮点(today: date) -> None:
    rows = re_.park_energy(today)
    assert rows == re_.park_energy(today)
    assert len(rows) == re_.MONTHS * len(re_.parks(today))
    assert len({(r["month_end"], r["park_id"]) for r in rows}) == len(rows)
    assert not any(isinstance(v, float) for row in rows for v in row.values())
    assert all(row["year"] == str(row["month_end"].year) for row in rows)


@pytest.mark.parametrize("today", TODAYS)
def test_光伏自用不超过发电和用电_碳排按网购电量算(today: date) -> None:
    for row in re_.park_energy(today):
        assert 0 <= row["solar_self_kwh"] <= row["solar_kwh"]
        assert row["solar_self_kwh"] <= row["electricity_kwh"]
        assert row["grid_kwh"] == row["electricity_kwh"] - row["solar_self_kwh"]
        assert row["carbon_t"] == (row["grid_kwh"] * re_.GRID_FACTOR / 1000).quantize(
            Decimal("0.001")
        )
    solar = {p["park_id"]: p["solar_kw"] for p in re_.park_esg(today)}
    for row in re_.park_energy(today):
        assert (row["solar_kwh"] > 0) == (solar[row["park_id"]] > 0)


@pytest.mark.parametrize("today", TODAYS)
def test_用电随已租面积变_逐年下降(today: date) -> None:
    leased = {(r["park_id"], r["month_end"]): r["leased_sqm"] for r in re_.park_months(today)}
    energy = {(r["park_id"], r["month_end"]): r for r in re_.park_energy(today)}
    months = sorted({m for _, m in energy})
    lower = 0
    for park in re_.parks(today):
        for early, late in zip(months[:12], months[12:], strict=True):
            a, b = energy[(park["park_id"], early)], energy[(park["park_id"], late)]
            if leased[(park["park_id"], early)] and leased[(park["park_id"], late)]:
                per_a = a["electricity_kwh"] / leased[(park["park_id"], early)]
                per_b = b["electricity_kwh"] / leased[(park["park_id"], late)]
                lower += per_b < per_a

    assert lower >= 0.9 * len(re_.parks(today)) * 12


def test_ESG属性覆盖每个园区() -> None:
    today = TODAYS[0]
    esg = re_.park_esg(today)
    assert [r["park_id"] for r in esg] == [p["park_id"] for p in re_.parks(today)]
    assert {r["green_cert"] for r in esg} <= {
        "绿色建筑三星",
        "绿色建筑二星",
        "绿色建筑一星",
        "未认证",
    }
    assert len({r["green_cert"] for r in esg}) == 4
    assert any(r["solar_kw"] == 0 for r in esg) and any(r["solar_kw"] > 0 for r in esg)
