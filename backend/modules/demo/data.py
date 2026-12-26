from __future__ import annotations

import random
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

SEED = 20260930
CENT = Decimal("0.000001")

PORTFOLIOS = ["稳健一号", "进取二号", "现金管理三号"]
SECTORS = ["金融", "消费", "医药", "科技", "能源", "制造", "地产", "公用事业"]
COUNTERPARTIES = [
    "中信证券",
    "华泰证券",
    "国泰君安",
    "招商证券",
    "海通证券",
    "银河证券",
    "广发证券",
    "申万宏源",
]
BOND_KINDS = [
    ("国债", "AAA", "国债"),
    ("国开债", "AAA", "政策性金融债"),
    ("中票", "AA+", "企业债"),
    ("企业债", "AA", "企业债"),
    ("可转债", "A+", "可转债"),
]
FUND_PREFIX = ["稳盈", "增利", "优选", "成长", "均衡"]
FUND_KIND = ["债券", "混合", "指数"]
STOCK_NAMES = ["华夏", "东方", "中科", "盛世", "鼎新", "瑞丰", "恒信", "海川"]


def _money(value: Decimal) -> Decimal:
    return value.quantize(CENT)


def month_ends(today: date, count: int = 12) -> list[date]:

    ends: list[date] = []
    cursor = today.replace(day=1) - timedelta(days=1)
    if (today + timedelta(days=1)).day == 1:
        cursor = today
    while len(ends) < count:
        ends.append(cursor)
        cursor = cursor.replace(day=1) - timedelta(days=1)
    return sorted(ends)


def assets() -> list[dict[str, Any]]:

    rng = random.Random(SEED)
    rows: list[dict[str, Any]] = []

    def add(
        name: str,
        klass: str,
        sector: str,
        rating: str,
        currency: str,
        issuer: str,
        maturity: date | None,
    ) -> None:
        rows.append(
            {
                "asset_id": f"A{len(rows) + 1:03d}",
                "asset_name": name,
                "asset_class": klass,
                "sector": sector,
                "rating": rating,
                "currency": currency,
                "issuer": issuer,
                "portfolio": PORTFOLIOS[len(rows) % 3],
                "maturity_date": maturity,
                "active": True,
            }
        )

    for i in range(25):
        kind, rating, _ = BOND_KINDS[i % len(BOND_KINDS)]
        year = 26 + i % 4
        issuer = (
            "财政部"
            if kind == "国债"
            else "国家开发银行"
            if kind == "国开债"
            else f"{SECTORS[i % 8]}集团{i}号"
        )
        add(
            f"{year}{kind}{i + 1:02d}",
            "债券",
            "利率债" if kind in ("国债", "国开债") else SECTORS[i % 8],
            rating,
            "CNY",
            issuer,
            date(2027 + i % 6, 1 + (i * 5) % 12, 15),
        )
    names = STOCK_NAMES
    for i in range(15):
        sector = SECTORS[i % 8]
        add(
            f"{names[i % len(names)]}{sector}{chr(65 + i // len(names))}",
            "股票",
            sector,
            "无评级",
            "HKD" if i % 5 == 4 else "CNY",
            f"{names[i % len(names)]}{sector}股份",
            None,
        )
    for i in range(10):
        add(
            f"{FUND_PREFIX[i % 5]}{FUND_KIND[i % 3]}基金{i + 1}号",
            "基金",
            "基金",
            "无评级",
            "CNY",
            f"{COUNTERPARTIES[i % 8]}资管",
            None,
        )
    for i in range(5):
        add(
            f"{['工商', '建设', '招商', '兴业', '浦发'][i]}银行定期存款{i + 1}",
            "存款",
            "金融",
            "AAA",
            "CNY",
            f"{['工商', '建设', '招商', '兴业', '浦发'][i]}银行",
            date(2027, 6 + i, 28),
        )
    for i in range(5):
        add(
            f"{['长城', '中融', '平安', '华润', '外贸'][i]}信托·稳健{i + 1}号",
            "信托",
            "金融",
            "AA",
            "CNY",
            f"{['长城', '中融', '平安', '华润', '外贸'][i]}信托",
            date(2028, 1 + i, 20),
        )
    rng.shuffle(rows)
    for position, row in enumerate(rows):
        row["asset_id"] = f"A{position + 1:03d}"
        row["portfolio"] = PORTFOLIOS[position % 3]
    return rows


def portfolios() -> list[dict[str, Any]]:

    return [
        {
            "portfolio": portfolio,
            "manager_id": f"M{index + 1:03d}",
            "region_id": region_id,
            "region_name": region,
            "custodian": custodian,
            "strategy": strategy,
            "benchmark": benchmark,
            "risk_budget": Decimal(budget),
            "inception_date": date(2023 + index, 1, 1),
        }
        for index, (portfolio, region_id, region, custodian, strategy, benchmark, budget) in (
            enumerate(
                [
                    (
                        "稳健一号",
                        "R_EAST",
                        "华东",
                        "工商银行",
                        "固定收益",
                        "中债综合财富指数",
                        "0.030000",
                    ),
                    (
                        "进取二号",
                        "R_SOUTH",
                        "华南",
                        "招商银行",
                        "权益增强",
                        "沪深300指数",
                        "0.120000",
                    ),
                    (
                        "现金管理三号",
                        "R_NORTH",
                        "华北",
                        "建设银行",
                        "流动性管理",
                        "7天通知存款",
                        "0.005000",
                    ),
                ]
            )
        )
    ]


def investment_managers() -> list[dict[str, Any]]:
    return [
        {"manager_id": f"M{index + 1:03d}", "manager_name": name, "team": team, "desk": desk}
        for index, (name, team, desk) in enumerate(
            [
                ("林悦（示例）", "固定收益投资部", "上海投资中心"),
                ("陈卓（示例）", "权益投资部", "深圳投资中心"),
                ("周宁（示例）", "资金管理部", "北京投资中心"),
            ]
        )
    ]


def issuers() -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for index, name in enumerate(sorted({asset["issuer"] for asset in assets()})):
        kind = (
            "政府"
            if name == "财政部"
            else "政策性银行"
            if name == "国家开发银行"
            else "商业银行"
            if "银行" in name
            else "信托公司"
            if "信托" in name
            else "资产管理公司"
            if "资管" in name
            else "上市公司"
            if "股份" in name
            else "企业集团"
        )
        rows.append(
            {
                "issuer": name,
                "issuer_type": kind,
                "issuer_region": ["华东", "华南", "华北"][index % 3],
                "issuer_rating": "AAA"
                if kind in ("政府", "政策性银行", "商业银行")
                else ["AA+", "AA", "A+"][index % 3],
                "issuer_group": "公共部门"
                if kind in ("政府", "政策性银行")
                else "金融机构"
                if kind in ("商业银行", "信托公司", "资产管理公司")
                else "工商企业",
            }
        )
    return rows


def counterparties() -> list[dict[str, Any]]:
    return [
        {
            "counterparty": name,
            "counterparty_type": "综合券商" if index < 5 else "区域券商",
            "counterparty_rating": "AAA" if index < 4 else "AA+",
            "settlement_mode": "券款对付" if index % 2 == 0 else "中央清算",
        }
        for index, name in enumerate(COUNTERPARTIES)
    ]


_PROFILE = {
    "债券": (0.003, 0.004, True),
    "股票": (0.008, 0.07, False),
    "基金": (0.005, 0.03, False),
    "存款": (0.0025, 0.0, True),
    "信托": (0.0055, 0.002, True),
}


def valuations(today: date) -> list[dict[str, Any]]:

    rng = random.Random(SEED + 1)
    months = month_ends(today)
    rows: list[dict[str, Any]] = []
    for asset in assets():
        mean, vol, coupon = _PROFILE[asset["asset_class"]]
        fx = {"CNY": Decimal("1"), "HKD": Decimal("0.92")}[asset["currency"]]
        cost = Decimal(rng.randint(8, 400)) * Decimal(100_000)
        quantity = Decimal(rng.randint(5, 500) * 1000)
        price_index = Decimal(1)
        converted_cost = _money(cost * fx)
        for month in months:
            price_index *= Decimal(1) + Decimal(str(rng.gauss(mean, vol)))
            market = _money(converted_cost * price_index)
            accrued = (
                _money(cost * Decimal("0.03") / 12 * (month.month % 6 + 1))
                if coupon
                else Decimal("0")
            )
            book = _money(converted_cost + accrued * Decimal("0.5"))
            rows.append(
                {
                    "valuation_id": f"{asset['asset_id']}-{month.strftime('%Y%m')}",
                    "asset_id": asset["asset_id"],
                    "valuation_date": month,
                    "quantity": quantity,
                    "cost": converted_cost,
                    "book_value": book,
                    "market_value": market,
                    "unrealized_pnl": _money(market - converted_cost),
                    "accrued_interest": accrued,
                    "yield_rate": _money(Decimal(rng.randint(18000, 52000)) / 1_000_000)
                    if coupon
                    else None,
                }
            )
    return rows


def trades(today: date) -> list[dict[str, Any]]:
    rng = random.Random(SEED + 2)
    book = assets()
    rows: list[dict[str, Any]] = []
    for i in range(1500):
        asset = rng.choice(book)
        day = today - timedelta(days=rng.randint(1, 365))
        lower, upper = (
            (900000, 120000000) if asset["asset_class"] != "股票" else (5000000, 80000000)
        )
        price = _money(Decimal(rng.randint(lower, upper)) / 1_000_000)
        quantity = Decimal(rng.randint(1, 300) * 100)
        amount = (price * quantity).quantize(CENT)
        rows.append(
            {
                "trade_id": f"T{i + 1:05d}",
                "trade_date": day,
                "asset_id": asset["asset_id"],
                "side": rng.choice(["买入", "买入", "卖出"]),
                "quantity": quantity,
                "price": price,
                "amount": amount,
                "fee": (amount * Decimal("0.0003")).quantize(CENT),
                "counterparty": rng.choice(COUNTERPARTIES),
                "portfolio": asset["portfolio"],
            }
        )
    return rows


def nav(today: date) -> list[dict[str, Any]]:
    rng = random.Random(SEED + 3)
    rows: list[dict[str, Any]] = []
    for index, (portfolio, drift, vol, base) in enumerate(
        [
            ("稳健一号", 0.0002, 0.0012, 1.05),
            ("进取二号", 0.0005, 0.009, 1.12),
            ("现金管理三号", 0.0001, 0.0002, 1.01),
        ]
    ):
        unit = Decimal(str(base))
        aum = Decimal((index + 3) * 400_000_000)
        for offset in range(180, 0, -1):
            day = today - timedelta(days=offset)
            if day.weekday() >= 5:
                continue
            change = Decimal(str(rng.gauss(drift, vol)))
            unit *= Decimal(1) + change
            flow = Decimal(rng.randint(-400, 600)) / 1_000_000
            aum = (aum * (Decimal(1) + change + flow)).quantize(Decimal("0.01"))
            rows.append(
                {
                    "nav_id": f"{portfolio}-{day.isoformat()}",
                    "nav_date": day,
                    "portfolio": portfolio,
                    "nav": _money(unit),
                    "daily_return": change.quantize(Decimal("0.00000001")),
                    "aum": aum,
                }
            )
    return rows
