from __future__ import annotations

import random
from datetime import date, timedelta
from decimal import Decimal
from functools import lru_cache
from typing import Any

from modules.demo.data import month_ends

SEED = 2026111301
CENT = Decimal("0.01")
MONTHS = 24
REGIONS = ("华东", "华南", "华北", "华中", "西南", "西北")

_SITES = [
    ("华东", "上海", "东区"),
    ("华东", "昆山", "西区"),
    ("华东", "嘉兴", "南区"),
    ("华东", "杭州", "北区"),
    ("华东", "南京", "东区"),
    ("华东", "苏州", "西区"),
    ("华东", "宁波", "南区"),
    ("华南", "广州", "北区"),
    ("华南", "东莞", "东区"),
    ("华南", "佛山", "西区"),
    ("华南", "深圳", "南区"),
    ("华南", "厦门", "北区"),
    ("华北", "北京", "东区"),
    ("华北", "天津", "西区"),
    ("华北", "廊坊", "南区"),
    ("华中", "武汉", "北区"),
    ("华中", "郑州", "东区"),
    ("华中", "长沙", "西区"),
    ("西南", "成都", "南区"),
    ("西南", "重庆", "北区"),
    ("西南", "贵阳", "东区"),
    ("西北", "西安", "西区"),
    ("西北", "兰州", "南区"),
    ("西北", "乌鲁木齐", "北区"),
]
_FUNDS = [
    ("re_fund_01", "示例物流核心基金 I", "核心型", 2019, Decimal("0.40")),
    ("re_fund_02", "示例物流增值基金 II", "增值型", 2021, Decimal("0.50")),
    ("re_fund_03", "示例物流开发基金 III", "开发型", 2022, Decimal("0.45")),
    ("re_fund_04", "示例冷链核心基金", "核心型", 2023, Decimal("0.35")),
]
INDUSTRIES = ("电商", "第三方物流", "零售", "制造", "冷链食品", "汽车")
_RATINGS = ("AAA", "AA", "A", "BBB", "BB", "B")
_REGION_RENT = {"华东": 38, "华南": 36, "华北": 34, "华中": 28, "西南": 27, "西北": 24}
_TYPE_RENT = {"高标仓": Decimal("1.00"), "冷链仓": Decimal("1.90"), "产业园": Decimal("0.80")}
_TYPE_CAP = {"高标仓": Decimal("0.0475"), "冷链仓": Decimal("0.0525"), "产业园": Decimal("0.0575")}
_REGION_CAP = {
    "华东": Decimal("-0.0025"),
    "华南": Decimal("-0.0015"),
    "华北": Decimal("0"),
    "华中": Decimal("0.0020"),
    "西南": Decimal("0.0025"),
    "西北": Decimal("0.0035"),
}
RATIO = Decimal("0.0001")
IRR_STEP = Decimal("0.000001")


def _start(day: date) -> date:
    return day.replace(day=1)


def _shift(day: date, months: int) -> date:

    index = day.year * 12 + day.month - 1 + months
    return date(index // 12, index % 12 + 1, 1)


def _end(day: date) -> date:
    return _shift(_start(day), 1) - timedelta(days=1)


def _months_between(earlier: date, later: date) -> int:
    return (later.year - earlier.year) * 12 + later.month - earlier.month


def _irr(flows: list[tuple[date, Decimal]]) -> Decimal:

    start = min(day for day, _ in flows)
    cash = [((day - start).days / 365, float(amount)) for day, amount in flows]

    def npv(rate: float) -> float:
        return float(sum(amount / (1 + rate) ** years for years, amount in cash))

    low, high = -0.95, 3.0
    for _ in range(200):
        mid = (low + high) / 2
        if npv(mid) > 0:
            low = mid
        else:
            high = mid
    return Decimal(str((low + high) / 2)).quantize(IRR_STEP)


@lru_cache(maxsize=8)
def _world(today: date) -> dict[str, list[dict[str, Any]]]:
    months = month_ends(today, MONTHS)
    last = months[-1]
    parks: list[dict[str, Any]] = []
    for index, (region, city, district) in enumerate(_SITES):
        rng = random.Random(f"{SEED}/park/{index}")
        kind = "冷链仓" if index % 6 == 2 else "产业园" if index % 5 == 4 else "高标仓"
        parks.append(
            {
                "park_id": f"re_park_{index + 1:02d}",
                "park_name": f"{city}{district}物流园",
                "city": city,
                "region": region,
                "park_type": kind,
                "fund_id": "re_fund_04" if kind == "冷链仓" else _FUNDS[index % 3][0],
                "gla_sqm": Decimal(rng.randrange(60_000, 180_001, 500)),
                "opened_date": date(rng.randint(2012, 2020), rng.randint(1, 12), 1),
            }
        )
    tenants = [
        {
            "tenant_id": f"re_tenant_{index + 1:03d}",
            "tenant_name": f"{INDUSTRIES[index % 6]}客户 {index + 1:03d}",
            "industry": INDUSTRIES[index % 6],
            "credit_rating": _RATINGS[(index * 7) % 6],
        }
        for index in range(160)
    ]

    leases: list[dict[str, Any]] = []
    for park_index, park in enumerate(parks):
        rng = random.Random(f"{SEED}/leases/{park_index}")
        weights = [rng.randint(5, 20) for _ in range(rng.randint(8, 14))]
        areas = [
            Decimal(int(park["gla_sqm"] * w / sum(weights)) // 100 * 100) for w in weights[:-1]
        ]
        areas.append(park["gla_sqm"] - sum(areas, Decimal(0)))
        base = Decimal(_REGION_RENT[park["region"]]) * _TYPE_RENT[park["park_type"]]
        for unit, area in enumerate(areas, 1):
            cursor = _shift(_start(months[0]), -rng.randint(0, 48))
            tenant, seq = None, 0
            while cursor <= last:
                seq += 1
                duration = rng.choice([24, 36, 36, 60])
                renewal = tenant is not None and rng.random() < 0.6
                if not renewal:
                    tenant = tenants[rng.randrange(len(tenants))]["tenant_id"]
                growth = Decimal("1.03") ** max(0, cursor.year - 2020)
                rent = (base * growth * Decimal(rng.randint(92, 108)) / 100).quantize(CENT)
                end = _end(_shift(cursor, duration - 1))
                remaining = max(Decimal(0), Decimal((end - last).days) / Decimal("365.25"))
                leases.append(
                    {
                        "lease_id": f"re_lease_{park_index + 1:02d}{unit:02d}{seq:02d}",
                        "park_id": park["park_id"],
                        "tenant_id": tenant,
                        "unit_code": f"{park_index + 1:02d}-{unit:02d}",
                        "area_sqm": area,
                        "start_date": cursor,
                        "end_date": end,
                        "rent_per_sqm": rent,
                        "free_months": 0 if renewal else rng.choice([0, 0, 1, 2, 3]),
                        "lease_type": "续租" if renewal else "新签",
                        "remaining_years": remaining.quantize(Decimal("0.01")),
                        "expiry_bucket": "已到期"
                        if end < last
                        else "1 年内"
                        if remaining <= 1
                        else "1–3 年"
                        if remaining <= 3
                        else "3 年以上",
                    }
                )
                gap = 0 if rng.random() < 0.6 else rng.choice([1, 2, 3, 4])
                cursor = _shift(cursor, duration + gap)

    by_park: dict[str, list[dict[str, Any]]] = {p["park_id"]: [] for p in parks}
    for lease in leases:
        by_park[lease["park_id"]].append(lease)
    park_months: list[dict[str, Any]] = []
    for park in parks:
        for month in months:
            active = [
                x for x in by_park[park["park_id"]] if x["start_date"] <= month <= x["end_date"]
            ]
            paying = [
                x for x in active if _months_between(x["start_date"], month) >= x["free_months"]
            ]
            rent = sum((x["area_sqm"] * x["rent_per_sqm"] for x in paying), Decimal(0))
            rng = random.Random(f"{SEED}/month/{park['park_id']}/{month}")
            other = (rent * Decimal(rng.randint(60, 100)) / 1000).quantize(CENT)
            cost = (
                rent * Decimal(rng.randint(180, 260)) / 1000 + park["gla_sqm"] * Decimal("0.8")
            ).quantize(CENT)
            starting = [
                x for x in by_park[park["park_id"]] if _start(x["start_date"]) == _start(month)
            ]
            park_months.append(
                {
                    "month_end": month,
                    "park_id": park["park_id"],
                    "gla_sqm": park["gla_sqm"],
                    "leased_sqm": sum((x["area_sqm"] for x in active), Decimal(0)),
                    "rental_income": rent,
                    "other_income": other,
                    "operating_cost": cost,
                    "noi": rent + other - cost,
                    "new_signed_sqm": sum(
                        (x["area_sqm"] for x in starting if x["lease_type"] == "新签"), Decimal(0)
                    ),
                    "renewed_sqm": sum(
                        (x["area_sqm"] for x in starting if x["lease_type"] == "续租"), Decimal(0)
                    ),
                    "expired_sqm": sum(
                        (
                            x["area_sqm"]
                            for x in by_park[park["park_id"]]
                            if _start(x["end_date"]) == _start(month)
                        ),
                        Decimal(0),
                    ),
                }
            )

    noi = {(r["park_id"], r["month_end"]): r["noi"] for r in park_months}
    quarters = [m for i, m in enumerate(months) if i >= 2 and m.month in (3, 6, 9, 12)][-8:]
    valuations: list[dict[str, Any]] = []
    for park in parks:
        rng = random.Random(f"{SEED}/cap/{park['park_id']}")
        cap = _TYPE_CAP[park["park_type"]] + _REGION_CAP[park["region"]]
        for step, quarter in enumerate(quarters):
            index = months.index(quarter)
            annual = (
                sum((noi[(park["park_id"], m)] for m in months[index - 2 : index + 1]), Decimal(0))
                * 4
            )
            rate = (
                cap + Decimal(rng.randint(-8, 8)) / 10000 + Decimal(step) * Decimal("0.0002")
            ).quantize(RATIO)
            valuations.append(
                {
                    "quarter_end": quarter,
                    "park_id": park["park_id"],
                    "noi_annual": annual,
                    "cap_rate": rate,
                    "market_value": (annual / rate).quantize(CENT),
                }
            )

    value = {(v["park_id"], v["quarter_end"]): v["market_value"] for v in valuations}
    funds: list[dict[str, Any]] = []
    cashflows: list[dict[str, Any]] = []
    fund_quarters: list[dict[str, Any]] = []
    for fund_id, name, strategy, vintage, ltv in _FUNDS:
        owned = [p["park_id"] for p in parks if p["fund_id"] == fund_id]
        nav = {
            q: (sum((value[(p, q)] for p in owned), Decimal(0)) * (1 - ltv)).quantize(CENT)
            for q in quarters
        }

        schedule = [date(vintage, 3, 31)]
        while schedule[-1] < quarters[-1]:
            schedule.append(_end(_shift(_start(schedule[-1]), 3)))
        calls = [q for q in schedule if q < quarters[0]][:8] or [schedule[0]]
        million, hundred_million = Decimal(10**6), Decimal(10**8)
        called = (nav[quarters[0]] * Decimal("0.82") / million).to_integral_value() * million
        commitment = (
            called / Decimal("0.9") / hundred_million
        ).to_integral_value() * hundred_million
        flows: list[tuple[str, date, Decimal]] = []
        for q in calls:
            flows.append(("出资", q, (called / len(calls)).quantize(CENT)))
        for q in schedule:
            if q > calls[0]:
                if q in quarters:
                    index = months.index(q)
                    income = sum(
                        (noi[(p, m)] for p in owned for m in months[index - 2 : index + 1]),
                        Decimal(0),
                    )
                    amount = (income * (1 - ltv) * Decimal("0.55")).quantize(CENT)
                else:
                    paid = sum((a for t, d, a in flows if t == "出资" and d <= q), Decimal(0))
                    amount = (paid * Decimal("0.012")).quantize(CENT)
                flows.append(("分配", q, amount))
            flows.append(("管理费", q, (commitment * Decimal("0.0025")).quantize(CENT)))
        for seq, (kind, day, amount) in enumerate(flows, 1):
            cashflows.append(
                {
                    "flow_id": f"{fund_id}_flow_{seq:03d}",
                    "fund_id": fund_id,
                    "flow_date": day,
                    "flow_type": kind,
                    "amount": amount,
                }
            )
        for q in quarters:
            paid_in = sum((a for t, d, a in flows if t == "出资" and d <= q), Decimal(0))
            out = sum((a for t, d, a in flows if t == "分配" and d <= q), Decimal(0))
            series = [(d, a if t == "分配" else -a) for t, d, a in flows if d <= q]
            fund_quarters.append(
                {
                    "quarter_end": q,
                    "fund_id": fund_id,
                    "nav": nav[q],
                    "paid_in": paid_in,
                    "distributed": out,
                    "dpi": (out / paid_in).quantize(RATIO),
                    "rvpi": (nav[q] / paid_in).quantize(RATIO),
                    "tvpi": ((out + nav[q]) / paid_in).quantize(RATIO),
                    "irr": _irr([*series, (q, nav[q])]),
                }
            )
        funds.append(
            {
                "fund_id": fund_id,
                "fund_name": name,
                "strategy": strategy,
                "vintage_year": vintage,
                "commitment": commitment,
                "ltv": ltv,
            }
        )
    return {
        "funds": funds,
        "parks": parks,
        "tenants": tenants,
        "leases": leases,
        "park_months": park_months,
        "valuations": valuations,
        "fund_cashflows": cashflows,
        "fund_quarters": fund_quarters,
    }


def _rows(name: str, today: date) -> list[dict[str, Any]]:
    return [dict(row) for row in _world(today)[name]]


def funds(today: date) -> list[dict[str, Any]]:
    return _rows("funds", today)


def parks(today: date) -> list[dict[str, Any]]:
    return _rows("parks", today)


def tenants(today: date) -> list[dict[str, Any]]:
    return _rows("tenants", today)


def leases(today: date) -> list[dict[str, Any]]:
    return _rows("leases", today)


def park_months(today: date) -> list[dict[str, Any]]:
    return _rows("park_months", today)


def valuations(today: date) -> list[dict[str, Any]]:
    return _rows("valuations", today)


def fund_cashflows(today: date) -> list[dict[str, Any]]:
    return _rows("fund_cashflows", today)


def fund_quarters(today: date) -> list[dict[str, Any]]:
    return _rows("fund_quarters", today)


GRID_FACTOR = Decimal("0.5703")
KWH = Decimal(1)
_CERTS = ("绿色建筑二星", "绿色建筑三星", "未认证", "绿色建筑一星", "绿色建筑二星", "未认证")

_POWER = {"高标仓": Decimal("3.2"), "冷链仓": Decimal("18"), "产业园": Decimal("6.5")}

_SUN = (70, 80, 100, 115, 125, 120, 130, 130, 110, 95, 75, 65)
_SUN_REGION = {"西北": Decimal("1.2"), "华北": Decimal("1.05"), "西南": Decimal("0.8")}


@lru_cache(maxsize=8)
def _energy(today: date) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    parks_ = _world(today)["parks"]
    leased = {(r["park_id"], r["month_end"]): r["leased_sqm"] for r in _world(today)["park_months"]}
    months = month_ends(today, MONTHS)
    esg, energy = [], []
    for index, park in enumerate(parks_):
        rng = random.Random(f"{SEED}/esg/{park['park_id']}")
        solar = (
            Decimal(0)
            if index % 3 == 1
            else (park["gla_sqm"] * Decimal("0.06") * Decimal(rng.randint(80, 120)) / 100).quantize(
                KWH
            )
        )
        esg.append({"park_id": park["park_id"], "green_cert": _CERTS[index % 6], "solar_kw": solar})
        self_ratio = Decimal(rng.randint(60, 85)) / 100
        for step, month in enumerate(months):
            noise = random.Random(f"{SEED}/energy/{park['park_id']}/{month}")
            season = (
                Decimal("1.15")
                if month.month in (6, 7, 8, 9)
                else Decimal("1.08")
                if month.month in (12, 1, 2)
                else Decimal(1)
            )

            saving = 1 - Decimal("0.0025") * step
            area = leased[(park["park_id"], month)]
            power = (
                area
                * _POWER[park["park_type"]]
                * season
                * saving
                * Decimal(noise.randint(99, 101))
                / 100
            ).quantize(KWH)
            generated = (
                solar
                * _SUN[month.month - 1]
                * _SUN_REGION.get(park["region"], Decimal(1))
                * Decimal(noise.randint(90, 110))
                / 100
            ).quantize(KWH)
            used = min(power, (generated * self_ratio).quantize(KWH))
            grid = power - used
            energy.append(
                {
                    "month_end": month,
                    "year": str(month.year),
                    "park_id": park["park_id"],
                    "gla_sqm": park["gla_sqm"],
                    "electricity_kwh": power,
                    "solar_kwh": generated,
                    "solar_self_kwh": used,
                    "grid_kwh": grid,
                    "water_m3": (
                        area * Decimal("0.02") * Decimal(noise.randint(90, 110)) / 100
                    ).quantize(KWH),
                    "carbon_t": (grid * GRID_FACTOR / 1000).quantize(Decimal("0.001")),
                }
            )
    return esg, energy


def park_esg(today: date) -> list[dict[str, Any]]:

    return [dict(row) for row in _energy(today)[0]]


def park_energy(today: date) -> list[dict[str, Any]]:

    return [dict(row) for row in _energy(today)[1]]
