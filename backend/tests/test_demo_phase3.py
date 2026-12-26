from __future__ import annotations

import re
from collections import defaultdict
from datetime import date
from decimal import Decimal
from typing import Any

import pytest

from modules.demo import develop, esg, fund, investor, leasing, permissions, realestate, service

TODAYS = [date(2026, 10, 15), date(2027, 1, 10)]
_NAN = Decimal("NaN")


def _cube(module: Any, model_id: str, cube: str) -> dict[str, Any]:
    draft = next(m for m in module.MODELS if m.id == model_id)
    return next(c for c in draft.native["cubes"] if c["name"] == cube)


def _row_expr(sql: str) -> str:
    expr = re.sub(r'\{CUBE\}\."(\w+)"', lambda m: f'row["{m[1]}"]', sql)
    return expr.replace("<>", "!=").replace(" = ", " == ").replace(" AND ", " and ")


class _SqlInt(int):
    def __truediv__(self, other: Any) -> Any:
        if isinstance(other, int):
            a, b = int(self), int(other)
            q = abs(a) // abs(b)
            return _SqlInt(q if (a >= 0) == (b > 0) else -q)
        return Decimal(int(self)) / other


def _round(value: Any, digits: int) -> Decimal | None:
    if value is None or (isinstance(value, Decimal) and value.is_nan()):
        return None
    return Decimal(value).quantize(Decimal(1).scaleb(-digits))


def _nullif(value: Any, other: Any) -> Any:
    return _NAN if value == other else value


def _numeric(value: Any) -> Decimal:
    return Decimal(int(value)) if isinstance(value, int) else value


def value(module: Any, model_id: str, cube: str, name: str, rows: list[dict[str, Any]]) -> Any:

    spec = _cube(module, model_id, cube)
    measures = {m["name"]: m for m in spec["measures"]}

    def calc(key: str) -> Any:
        m = measures[key]
        if m["type"] == "number":
            expr = re.sub(r"\{(\w+)\}", lambda g: f"calc('{g[1]}')", m["sql"])
            expr = re.sub(r"CAST\((calc\('\w+'\)) AS NUMERIC\)", r"_numeric(\1)", expr)
            expr = expr.replace("ROUND(", "_round(").replace("NULLIF(", "_nullif(")
            names = {"calc": calc, "_round": _round, "_nullif": _nullif, "_numeric": _numeric}
            return eval(expr, names)  # noqa: S307
        kept = rows
        for condition in m.get("filters", []):
            test = _row_expr(condition["sql"])
            kept = [row for row in kept if eval(test, {"row": row})]  # noqa: S307
        if m["type"] == "count":
            return _SqlInt(len(kept))
        values = [eval(_row_expr(m["sql"]), {"row": row}) for row in kept]  # noqa: S307
        if m["type"] == "sum":
            return sum(values, Decimal(0))
        if m["type"] == "avg":
            return sum(values, Decimal(0)) / len(values)
        raise AssertionError(m["type"])

    return calc(name)


@pytest.mark.parametrize("today", TODAYS)
def test_开发进度不超过1_实际累计投资等于逐月之和(today: date) -> None:
    projects = {p["project_id"]: p for p in develop.projects(today)}
    by_project: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for row in sorted(develop.project_months(today), key=lambda r: r["month_end"]):
        by_project[row["project_id"]].append(row)
    assert set(by_project) == set(projects)
    for project_id, rows in by_project.items():
        project = projects[project_id]
        assert all(row["month_end"] >= project["start_date"] for row in rows)
        for row in rows:
            assert 0 <= row["planned_progress"] <= 1 and 0 <= row["actual_progress"] <= 1
            assert row["budget_investment"] == project["total_investment"]
            assert 0 <= row["pre_leased_sqm"] <= row["gfa_sqm"]
        for before, after in zip(rows, rows[1:], strict=False):
            assert (
                after["actual_invest_cum"] == before["actual_invest_cum"] + after["actual_invest"]
            )
            assert (
                after["planned_invest_cum"]
                == before["planned_invest_cum"] + after["planned_invest"]
            )
            assert after["actual_progress"] >= before["actual_progress"]
        if project["start_date"] > min(r["month_end"] for r in develop.project_months(today)):
            assert rows[0]["actual_invest_cum"] == rows[0]["actual_invest"]
    stages = {p["stage"] for p in projects.values()}
    assert stages == {"拿地", "设计", "施工", "竣工招商"}


@pytest.mark.parametrize("today", TODAYS)
def test_成本分项之和等于总投资与累计投资(today: date) -> None:
    last = max(r["month_end"] for r in develop.project_months(today))
    actual = {
        r["project_id"]: r["actual_invest_cum"]
        for r in develop.project_months(today)
        if r["month_end"] == last
    }
    budget: dict[str, Decimal] = defaultdict(Decimal)
    spent: dict[str, Decimal] = defaultdict(Decimal)
    for row in develop.costs(today):
        assert row["actual_amount"] <= row["committed_amount"]
        budget[row["project_id"]] += row["budget_amount"]
        spent[row["project_id"]] += row["actual_amount"]
    for project in develop.projects(today):
        assert budget[project["project_id"]] == project["total_investment"]
        assert spent[project["project_id"]] == actual[project["project_id"]]


@pytest.mark.parametrize("today", TODAYS)
def test_加权进度度量等于按投资加权(today: date) -> None:
    rows = develop.project_months(today)
    last = max(r["month_end"] for r in rows)
    month = [r for r in rows if r["month_end"] == last]
    weights = sum((r["budget_investment"] for r in month), Decimal(0))
    expected = sum((r["actual_progress"] * r["budget_investment"] for r in month), Decimal(0))
    model = develop.MODEL_IDS[develop.PROGRESS]
    got = value(develop, model, "develop_project_month", "actual_progress", month)
    assert got == (expected / weights).quantize(Decimal("0.0001"))
    rate = value(develop, model, "develop_project_month", "pre_lease_rate", month)
    leased = sum((r["pre_leased_sqm"] for r in month), Decimal(0))
    assert rate == (leased / sum((r["gfa_sqm"] for r in month), Decimal(0))).quantize(
        Decimal("0.0001")
    )


def test_项目名是虚构的() -> None:
    for project in develop.projects(TODAYS[0]):
        assert project["project_name"].endswith("物流园二期")
        district = project["project_name"].removeprefix(project["city"]).removesuffix("物流园二期")
        assert district in {"东区", "西区", "南区", "北区"}


@pytest.mark.parametrize("today", TODAYS)
def test_ESG空间能耗与核心生成器逐行相同(today: date) -> None:
    rows = esg.energy(today)
    assert [{k: v for k, v in r.items() if k != "energy_id"} for r in rows] == (
        realestate.park_energy(today)
    )
    attrs = {r["park_id"]: r for r in realestate.park_esg(today)}
    for park in esg.parks(today):
        assert park["green_cert"] == attrs[park["park_id"]]["green_cert"]
        assert park["solar_kw"] == attrs[park["park_id"]]["solar_kw"]


@pytest.mark.parametrize("today", TODAYS)
def test_强度度量是合计除以面积月(today: date) -> None:
    year = max(r["month_end"] for r in esg.energy(today)).year
    rows = [r for r in esg.energy(today) if r["year"] == str(year)]
    model = esg.MODEL_IDS[esg.ENERGY]

    def total(column: str) -> Decimal:
        return sum((r[column] for r in rows), Decimal(0))

    area = total("gla_sqm")
    assert value(esg, model, "esg_energy", "energy_intensity", rows) == (
        total("electricity_kwh") / area
    ).quantize(Decimal("0.01"))
    assert value(esg, model, "esg_energy", "carbon_intensity", rows) == (
        total("carbon_t") * 1000 / area
    ).quantize(Decimal("0.001"))
    assert value(esg, model, "esg_energy", "green_share", rows) == (
        total("solar_self_kwh") / total("electricity_kwh")
    ).quantize(Decimal("0.0001"))
    parks = esg.parks(today)
    certified = sum((p["gla_sqm"] for p in parks if p["green_cert"] != "未认证"), Decimal(0))
    share = value(esg, esg.MODEL_IDS[esg.PARKS], "esg_park", "certified_share", parks)
    assert share == (certified / sum((p["gla_sqm"] for p in parks), Decimal(0))).quantize(
        Decimal("0.0001")
    )


@pytest.mark.parametrize("today", TODAYS)
def test_班组月处理量等于工单数(today: date) -> None:
    counted: dict[tuple[str, str], int] = defaultdict(int)
    for order in service.orders(today):
        counted[(order["team_id"], order["order_month"])] += 1
        assert order["order_month"] == f"{order['created_date']:%Y-%m}"
        assert order["year"] == str(order["created_date"].year)
        assert (order["sla_met"] == "是") == (order["resolve_hours"] <= order["sla_hours"])
        assert (order["satisfaction"] is None) == (order["rated"] == "否")
    teams = {t["team_id"]: t for t in service.teams(today)}
    rows = service.team_months(today)
    assert rows
    for row in rows:
        assert row["park_id"] == teams[row["team_id"]]["park_id"]
        assert row["handled"] == counted[(row["team_id"], f"{row['month_end']:%Y-%m}")]
        assert row["headcount"] > 0


@pytest.mark.parametrize("today", TODAYS)
def test_线上占比上升_响应变快(today: date) -> None:
    months = sorted({o["order_month"] for o in service.orders(today)})
    assert len(months) == realestate.MONTHS
    model = service.MODEL_IDS[service.ORDERS]

    def window(keep: list[str]) -> list[dict[str, Any]]:
        return [o for o in service.orders(today) if o["order_month"] in keep]

    early, late = window(months[:6]), window(months[-6:])
    share = [value(service, model, "service_order", "online_share", rows) for rows in (early, late)]
    assert share[1] - share[0] >= Decimal("0.3")
    speed = [
        value(service, model, "service_order", "avg_response_minutes", rows)
        for rows in (early, late)
    ]
    assert speed[1] < speed[0] * Decimal("0.8")
    heads = service.team_months(today)
    first = [r for r in heads if f"{r['month_end']:%Y-%m}" in months[:6]]
    last = [r for r in heads if f"{r['month_end']:%Y-%m}" in months[-6:]]
    staffing = service.MODEL_IDS[service.STAFFING]
    per_head = [
        value(service, staffing, "service_team_month", "per_head", r) for r in (first, last)
    ]
    assert per_head[1] > per_head[0]


@pytest.mark.parametrize("today", TODAYS)
def test_人均处理量是合计除以人月_满意度只算已评价(today: date) -> None:
    rows = service.team_months(today)
    staffing = service.MODEL_IDS[service.STAFFING]
    handled = sum(r["handled"] for r in rows)
    people = sum(r["headcount"] for r in rows)
    assert value(service, staffing, "service_team_month", "per_head", rows) == (
        Decimal(handled) / people
    ).quantize(Decimal("0.01"))
    orders = service.orders(today)
    rated = [o["satisfaction"] for o in orders if o["rated"] == "是"]
    model = service.MODEL_IDS[service.ORDERS]
    assert value(service, model, "service_order", "satisfaction_avg", orders) == Decimal(
        sum(rated)
    ) / len(rated)
    met = sum(1 for o in orders if o["sla_met"] == "是")
    assert value(service, model, "service_order", "sla_rate", orders) == (
        Decimal(met) / len(orders)
    ).quantize(Decimal("0.0001"))


def _by(rows: list[dict[str, Any]], *keys: str) -> dict[tuple[Any, ...], dict[str, Any]]:
    return {tuple(row[k] for k in keys): row for row in rows}


@pytest.mark.parametrize("today", TODAYS)
def test_投资人空间与租赁_基金_ESG空间逐行相同(today: date) -> None:

    mine = _by(investor.park_months(today), "park_id", "month_end")
    theirs = _by(leasing.park_months(today), "park_id", "month_end")
    assert set(mine) == set(theirs)
    for key, row in mine.items():
        for column in ("gla_sqm", "leased_sqm", "rental_income", "noi"):
            assert row[column] == theirs[key][column]
    valuations = _by(fund.valuations(today), "park_id", "quarter_end")
    for row in investor.valuations(today):
        assert (
            row["market_value"] == valuations[(row["park_id"], row["quarter_end"])]["market_value"]
        )
    quarters = _by(fund.quarters(today), "fund_id", "quarter_end")
    assert len(investor.fund_quarters(today)) == len(quarters)
    for row in investor.fund_quarters(today):
        twin = quarters[(row["fund_id"], row["quarter_end"])]
        assert (row["nav"], row["dpi"], row["tvpi"], row["irr"]) == (
            twin["nav"],
            twin["dpi"],
            twin["tvpi"],
            twin["irr"],
        )
    energy = _by(esg.energy(today), "park_id", "month_end")
    assert len(investor.energy(today)) == len(energy)
    for row in investor.energy(today):
        twin = energy[(row["park_id"], row["month_end"])]
        assert (row["electricity_kwh"], row["carbon_t"]) == (
            twin["electricity_kwh"],
            twin["carbon_t"],
        )


def test_投资人模型不受限且没有权限表() -> None:
    from modules.demo.scenarios import SCENARIOS

    assert "investor" in permissions.UNRESTRICTED and "investor" not in permissions.SCOPES
    scene = next(s for s in SCENARIOS if s.key == "investor")
    assert not any(item.spec.id.endswith("_permissions") for item in scene.datasets)
    for draft in scene.models:
        assert draft.row_policy is not None and draft.row_policy.unrestricted


@pytest.mark.parametrize("today", TODAYS)
def test_每个演示账号的范围里都有没竣工的项目(today: date) -> None:

    from contracts.row_policy import ALL_VALUES

    projects = develop.projects(today)
    for grant in permissions.rows("develop"):
        scope = grant["scope_value"]
        mine = [p for p in projects if scope == ALL_VALUES or p["region"] == scope]
        assert any(p["stage"] != "竣工招商" for p in mine), grant


@pytest.mark.parametrize("today", TODAYS)
def test_物业人效与SLA的量级可信(today: date) -> None:
    orders, heads = service.orders(today), service.team_months(today)
    months = sorted({o["order_month"] for o in orders})
    staffing, model = service.MODEL_IDS[service.STAFFING], service.MODEL_IDS[service.ORDERS]
    early = [o for o in orders if o["order_month"] in months[:6]]
    late = [o for o in orders if o["order_month"] in months[-6:]]
    sla = [value(service, model, "service_order", "sla_rate", rows) for rows in (early, late)]

    assert Decimal("0.75") <= sla[0] <= Decimal("0.92") and Decimal("0.9") <= sla[1] < 1
    assert sla[1] - sla[0] >= Decimal("0.05")
    per_head = value(service, staffing, "service_team_month", "per_head", heads)
    assert Decimal(15) <= per_head <= Decimal(40), per_head
    total: dict[date, int] = defaultdict(int)
    for row in heads:
        total[row["month_end"]] += row["headcount"]
    series = [total[m] for m in sorted(total)]

    assert all(b >= a * 0.9 for a, b in zip(series, series[1:], strict=False)), series
    assert series[-1] < series[0]
