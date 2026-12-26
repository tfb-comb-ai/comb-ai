from __future__ import annotations

import random
from datetime import date
from decimal import ROUND_CEILING, Decimal
from functools import lru_cache, partial
from typing import Any
from uuid import NAMESPACE_URL, uuid5

from contracts.dataset import DatasetSpec
from contracts.semantic_model import CubeBinding, SemanticModelDraft
from modules.demo import realestate, reports
from modules.demo.data import month_ends
from modules.demo.definitions import AsCodeFile, DemoDataset, col, dim, measure, money

KEY = "develop"
SPACE_NAME = "演示 · 开发建设"
DASHBOARD_NAMES = ("开发建设总览", "投资与偏差")
PROGRESS, COSTS, PROJECTS = "progress_overview", "cost_overview", "project_overview"
MODEL_IDS = {
    PROGRESS: "demo_develop_progress",
    COSTS: "demo_develop_costs",
    PROJECTS: "demo_develop_projects",
}
CENT = Decimal("0.01")
RATIO = Decimal("0.0001")
SQM = Decimal(1)
STAGES = ("拿地", "设计", "施工", "竣工招商")
_UNIT_COST = {"高标仓": 3800, "冷链仓": 6500, "产业园": 5200}
_COST_SHARES = (("土地", Decimal("0.25")), ("建安", Decimal("0.55")), ("设备", Decimal("0.12")))

_STARTS = (-18, -15, -12, -9, -6, -3, 1, 5, 10, 15, 19, 22)
_DELAYS = (Decimal(1), Decimal("1.08"), Decimal(1), Decimal("1.15"), Decimal("0.97"))
_OVERRUNS = (Decimal("1.03"), Decimal(1), Decimal("1.10"), Decimal("0.98"), Decimal("1.06"))


def _first(day: date, months: int) -> date:
    index = day.year * 12 + day.month - 1 + months
    return date(index // 12, index % 12 + 1, 1)


def _month_end(first: date) -> date:
    return date.fromordinal(_first(first, 1).toordinal() - 1)


def _elapsed(start: date, month: date) -> int:
    return (month.year - start.year) * 12 + month.month - start.month


def _curve(done: Decimal) -> Decimal:

    t = min(Decimal(1), done)
    return (t * t * (3 - 2 * t)).quantize(RATIO)


def _at(
    month: date, start: date, duration: int, delay: Decimal, total: Decimal, overrun: Decimal
) -> tuple[Decimal, Decimal, Decimal, Decimal]:

    k = Decimal(_elapsed(start, month) + 1)
    planned, actual = _curve(k / duration), _curve(k / (duration * delay))
    return (
        planned,
        actual,
        (total * planned).quantize(CENT),
        (total * overrun * actual).quantize(CENT),
    )


def _stage(progress: Decimal) -> str:
    return (
        "拿地"
        if progress < Decimal("0.05")
        else "设计"
        if progress < Decimal("0.2")
        else "施工"
        if progress < 1
        else "竣工招商"
    )


@lru_cache(maxsize=8)
def _world(today: date) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]]]:
    months = month_ends(today, realestate.MONTHS)
    last = months[-1]
    by_region = {
        r: [p for p in realestate.parks(today) if p["region"] == r] for r in realestate.REGIONS
    }

    sites = [by_region[r][0] for r in realestate.REGIONS] + [
        by_region[r][1] for r in reversed(realestate.REGIONS)
    ]
    projects, rows, costs = [], [], []
    for index, park in enumerate(sites):
        rng = random.Random(f"{realestate.SEED}/develop/{index}")
        kind = ("高标仓", "冷链仓", "高标仓", "产业园")[index % 4]
        gfa = Decimal(rng.randrange(60_000, 200_001, 1000))
        total = (gfa * _UNIT_COST[kind] * Decimal(rng.randint(95, 105)) / 100).quantize(CENT)
        duration = rng.randint(18, 30)
        delay, overrun = _DELAYS[index % 5], _OVERRUNS[index % 5]
        start = _first(months[0], _STARTS[index])
        target = Decimal(rng.randint(60, 95)) / 100
        project_id = f"dv_project_{index + 1:02d}"

        at = partial(_at, start=start, duration=duration, delay=delay, total=total, overrun=overrun)

        for month in months:
            if _elapsed(start, month) < 0:
                continue
            planned, actual, planned_cum, actual_cum = at(month)
            before = (
                at(_month_end(_first(month, -1)))
                if _elapsed(start, month) > 0
                else (Decimal(0),) * 4
            )
            pre_rate = target * min(Decimal(1), max(Decimal(0), (actual - Decimal("0.5")) * 2))
            rows.append(
                {
                    "project_month_id": f"{project_id}_{month:%Y%m}",
                    "month_end": month,
                    "project_id": project_id,
                    "budget_investment": total,
                    "gfa_sqm": gfa,
                    "planned_progress": planned,
                    "actual_progress": actual,
                    "planned_invest": planned_cum - before[2],
                    "actual_invest": actual_cum - before[3],
                    "planned_invest_cum": planned_cum,
                    "actual_invest_cum": actual_cum,
                    "pre_leased_sqm": (gfa * pre_rate).quantize(SQM),
                }
            )
        _, actual_last, _, spent = at(last)
        projects.append(
            {
                "project_id": project_id,
                "project_name": f"{park['park_name']}二期",
                "city": park["city"],
                "region": park["region"],
                "park_type": kind,
                "stage": _stage(actual_last),
                "gfa_sqm": gfa,
                "total_investment": total,
                "forecast_investment": (total * overrun).quantize(CENT),
                "start_date": start,
                "planned_completion": _month_end(_first(start, duration - 1)),
                "forecast_completion": _month_end(
                    _first(
                        start, int((duration * delay).to_integral_value(rounding=ROUND_CEILING)) - 1
                    )
                ),
            }
        )
        budget_left, spent_left = total, spent
        for number, (category, share) in enumerate([*_COST_SHARES, ("配套与其他", None)], 1):
            budget = budget_left if share is None else (total * share).quantize(CENT)
            actual = spent_left if share is None else (spent * share).quantize(CENT)
            budget_left, spent_left = budget_left - budget, spent_left - actual
            room = max(Decimal(0), budget - actual)
            costs.append(
                {
                    "cost_id": f"{project_id}_{number}",
                    "project_id": project_id,
                    "category": category,
                    "budget_amount": budget,
                    "committed_amount": actual
                    + (room * Decimal(rng.randint(30, 80)) / 100).quantize(CENT),
                    "actual_amount": actual,
                }
            )
    return projects, rows, costs


def projects(today: date) -> list[dict[str, Any]]:
    return [dict(row) for row in _world(today)[0]]


def project_months(today: date) -> list[dict[str, Any]]:
    return [dict(row) for row in _world(today)[1]]


def costs(today: date) -> list[dict[str, Any]]:
    return [dict(row) for row in _world(today)[2]]


def _spec(id_: str, name: str, key: str, columns: list[dict[str, Any]]) -> DatasetSpec:
    return DatasetSpec(
        id=f"demo_develop_{id_}",
        name=f"演示 · {name}",
        description="开发建设演示假数据；人民币；面积单位平方米。项目是已有园区的二期，"
        "进度按 S 曲线推进，部分项目延期或超支。",
        primary_key=[key],
        columns=columns,
        tags=["演示", "开发建设"],
    )


DATASETS: list[DemoDataset] = [
    DemoDataset(
        _spec(
            "projects",
            "开发项目",
            "project_id",
            [
                col("project_id", "string", "项目编号", nullable=False),
                col("project_name", "string", "项目", nullable=False),
                col("city", "string", "城市", nullable=False),
                col("region", "string", "区域", nullable=False),
                col("park_type", "string", "园区类型", nullable=False),
                col("stage", "string", "阶段", nullable=False),
                money("gfa_sqm", "规划建筑面积（平方米）"),
                money("total_investment", "预算总投资"),
                money("forecast_investment", "预计总投资"),
                col("start_date", "date", "开工日期", nullable=False),
                col("planned_completion", "date", "计划竣工", nullable=False),
                col("forecast_completion", "date", "预计竣工", nullable=False),
            ],
        ),
        projects,
    ),
    DemoDataset(
        _spec(
            "project_months",
            "项目月度进度与投资",
            "project_month_id",
            [
                col("project_month_id", "string", "项目月度编号", nullable=False),
                col("month_end", "date", "月末", nullable=False),
                col("project_id", "string", "项目编号", nullable=False),
                money("budget_investment", "预算总投资（进度权重）"),
                money("gfa_sqm", "规划建筑面积（平方米）"),
                money("planned_progress", "计划进度"),
                money("actual_progress", "实际进度"),
                money("planned_invest", "当月计划投资"),
                money("actual_invest", "当月实际投资"),
                money("planned_invest_cum", "累计计划投资"),
                money("actual_invest_cum", "累计实际投资"),
                money("pre_leased_sqm", "预租面积（平方米）"),
            ],
        ),
        project_months,
    ),
    DemoDataset(
        _spec(
            "costs",
            "项目投资分项",
            "cost_id",
            [
                col("cost_id", "string", "分项编号", nullable=False),
                col("project_id", "string", "项目编号", nullable=False),
                col("category", "string", "投资分项", nullable=False),
                money("budget_amount", "分项预算"),
                money("committed_amount", "已签合同"),
                money("actual_amount", "已发生"),
            ],
        ),
        costs,
    ),
]


def _sum(
    name: str, title: str, column: str | None = None, *, money_: bool = True, **extra: Any
) -> dict[str, Any]:
    return measure(name, "sum", title, column, format="currency" if money_ else "number", **extra)


def _ratio(name: str, title: str, sql: str, *, percent: bool = True) -> dict[str, Any]:
    return measure(name, "number", title, sql=sql, format="percent" if percent else "currency")


PROJECT_CUBE: dict[str, Any] = {
    "name": "develop_project",
    "title": "开发项目",
    "dimensions": [
        dim("project_id", "string", "项目编号", key=True),
        dim("project_name", "string", "项目"),
        dim("city", "string", "城市"),
        dim("region", "string", "区域"),
        dim("park_type", "string", "园区类型"),
        dim("stage", "string", "阶段"),
        dim("start_date", "time", "开工日期"),
        dim("planned_completion", "time", "计划竣工"),
        dim("forecast_completion", "time", "预计竣工"),
    ],
    "measures": [
        measure("project_count", "count", "项目个数"),
        _sum("investment_total", "预算总投资", "total_investment"),
        _sum("forecast_total", "预计总投资", "forecast_investment"),
        _ratio(
            "forecast_overrun", "预计超支", "{forecast_total} - {investment_total}", percent=False
        ),
        _ratio(
            "overrun_rate",
            "预计超支率",
            "ROUND(({forecast_total} - {investment_total}) / NULLIF({investment_total}, 0), 4)",
        ),
        _sum("project_gfa_total", "规划建筑面积", "gfa_sqm", money_=False),
    ],
}
_PROJECT_FIELDS = ["project_name", "city", "region", "park_type", "stage"]
_PROGRESS_METRICS = [
    _sum("budget_weight", "进度权重（预算总投资）", "budget_investment"),
    _sum(
        "planned_weight",
        "计划进度 × 投资",
        sql='{CUBE}."planned_progress" * {CUBE}."budget_investment"',
    ),
    _sum(
        "actual_weight",
        "实际进度 × 投资",
        sql='{CUBE}."actual_progress" * {CUBE}."budget_investment"',
    ),
    _ratio(
        "planned_progress",
        "计划进度（按投资加权）",
        "ROUND({planned_weight} / NULLIF({budget_weight}, 0), 4)",
    ),
    _ratio(
        "actual_progress",
        "实际进度（按投资加权）",
        "ROUND({actual_weight} / NULLIF({budget_weight}, 0), 4)",
    ),
    _ratio(
        "progress_gap",
        "进度偏差（实际 − 计划）",
        "ROUND(({actual_weight} - {planned_weight}) / NULLIF({budget_weight}, 0), 4)",
    ),
    _sum("planned_invest_total", "当月计划投资", "planned_invest"),
    _sum("actual_invest_total", "当月实际投资", "actual_invest"),
    _sum("planned_cum_total", "累计计划投资", "planned_invest_cum"),
    _sum("actual_cum_total", "累计实际投资", "actual_invest_cum"),
    _ratio(
        "invest_gap",
        "累计投资偏差（实际 − 计划）",
        "{actual_cum_total} - {planned_cum_total}",
        percent=False,
    ),
    _sum("gfa_total", "在建规划面积", "gfa_sqm", money_=False),
    _sum("pre_leased_total", "预租面积", "pre_leased_sqm", money_=False),
    _ratio("pre_lease_rate", "预租率", "ROUND({pre_leased_total} / NULLIF({gfa_total}, 0), 4)"),
]
_COST_METRICS = [
    _sum("budget_total", "分项预算", "budget_amount"),
    _sum("committed_total", "已签合同", "committed_amount"),
    _sum("actual_total", "已发生", "actual_amount"),
    _ratio("execution_rate", "投资执行率", "ROUND({actual_total} / NULLIF({budget_total}, 0), 4)"),
    _ratio(
        "commitment_rate", "合同签约率", "ROUND({committed_total} / NULLIF({budget_total}, 0), 4)"
    ),
]
_HIDDEN = {"budget_weight", "planned_weight", "actual_weight"}
_JOIN = {
    "name": "develop_project",
    "relationship": "many_to_one",
    "sql": '{CUBE}."project_id" = {develop_project}."project_id"',
}


def _model(
    view: str, title: str, fact: dict[str, Any] | None, fields: list[str], description: str
) -> SemanticModelDraft:
    if fact is None:
        cubes = [PROJECT_CUBE]
        parts = [{"join_path": "develop_project", "includes": [*_PROJECT_FIELDS, *fields]}]
        bindings = {"develop_project": CubeBinding(dataset_id="demo_develop_projects")}
    else:
        cubes = [{k: v for k, v in fact.items() if k != "dataset"}, PROJECT_CUBE]
        parts = [
            {"join_path": fact["name"], "includes": fields},
            {"join_path": f"{fact['name']}.develop_project", "includes": _PROJECT_FIELDS},
        ]
        bindings = {
            fact["name"]: CubeBinding(dataset_id=f"demo_develop_{fact['dataset']}"),
            "develop_project": CubeBinding(dataset_id="demo_develop_projects"),
        }
    return SemanticModelDraft(
        id=MODEL_IDS[view],
        name=f"演示 · {title}",
        timezone="Asia/Shanghai",
        description=description,
        native={"cubes": cubes, "views": [{"name": view, "title": title, "cubes": parts}]},
        bindings=bindings,
    )


MODELS: list[SemanticModelDraft] = [
    _model(
        PROGRESS,
        "项目进度与投资",
        {
            "name": "develop_project_month",
            "dataset": "project_months",
            "title": "项目月度进度",
            "dimensions": [
                dim("project_month_id", "string", "项目月度编号", key=True),
                dim("month_end", "time", "月末"),
            ],
            "measures": _PROGRESS_METRICS,
            "joins": [_JOIN],
        },
        ["month_end", *[m["name"] for m in _PROGRESS_METRICS if m["name"] not in _HIDDEN]],
        "项目月度进度关联项目：计划 / 实际进度（按预算总投资加权）、当月与累计投资、预租率。"
        "进度、累计投资、面积是月末存量，跨月不能相加，看单月请按月末筛选；当月投资可以按月相加。",
    ),
    _model(
        COSTS,
        "投资分项执行",
        {
            "name": "develop_cost",
            "dataset": "costs",
            "title": "投资分项",
            "dimensions": [
                dim("cost_id", "string", "分项编号", key=True),
                dim("category", "string", "投资分项"),
            ],
            "measures": _COST_METRICS,
            "joins": [_JOIN],
        },
        ["category", *[m["name"] for m in _COST_METRICS]],
        "项目的土地、建安、设备、配套与其他四个分项：预算、已签合同、已发生，截至最新月末。",
    ),
    _model(
        PROJECTS,
        "开发项目",
        None,
        [
            "start_date",
            "planned_completion",
            "forecast_completion",
            *[m["name"] for m in PROJECT_CUBE["measures"]],
        ],
        "开发项目清单：阶段、规划面积、预算与预计总投资、计划与预计竣工。阶段按最新月末的实际进度。",
    ),
]


def files(today: date) -> list[AsCodeFile]:
    last = month_ends(today, realestate.MONTHS)[-1]
    main, invest = "开发进度", "投资执行"

    def latest() -> dict[str, Any]:
        return reports.date_equals(PROGRESS, "month_end", last)

    def card(name: str, view: str, metric: str, filters: Any) -> AsCodeFile:
        return reports.chart(
            name,
            main,
            MODEL_IDS[view],
            view,
            reports.query(view, MODEL_IDS[view], [], [metric], filters=filters),
            {
                "type": "big_number",
                "config": {"label": name, "selectedField": reports.fid(view, metric)},
            },
        )

    table = {"type": "table", "config": {"showTableNames": False, "showColumnCalculation": False}}
    by_month = [("month_end_month", False)]
    pg, ct, pj = MODEL_IDS[PROGRESS], MODEL_IDS[COSTS], MODEL_IDS[PROJECTS]
    charts = [
        card(
            "在建项目数",
            PROJECTS,
            "project_count",
            reports.where(PROJECTS, [("stage", "notEquals", "竣工招商")]),
        ),
        card("预算总投资", PROJECTS, "investment_total", None),
        card("当月加权实际进度", PROGRESS, "actual_progress", latest()),
        card("当月进度偏差", PROGRESS, "progress_gap", latest()),
        reports.chart(
            "计划与实际进度趋势",
            main,
            pg,
            PROGRESS,
            reports.query(
                PROGRESS,
                pg,
                ["month_end_month"],
                ["planned_progress", "actual_progress"],
                sorts=by_month,
            ),
            reports.cartesian(
                PROGRESS, "month_end_month", ["planned_progress", "actual_progress"], "line"
            ),
            description="近 24 个月每月末、按预算总投资加权的计划与实际进度（只算已开工的项目，"
            "新项目开工当月组合进度会回落）。",
        ),
        reports.chart(
            "各项目进度",
            main,
            pg,
            PROGRESS,
            reports.query(
                PROGRESS,
                pg,
                ["project_name", "stage"],
                ["planned_progress", "actual_progress", "progress_gap", "pre_lease_rate"],
                filters=latest(),
                sorts=[("progress_gap", False)],
            ),
            table,
        ),
        reports.chart(
            "按阶段的项目数",
            main,
            pj,
            PROJECTS,
            reports.query(
                PROJECTS, pj, ["stage"], ["project_count"], sorts=[("project_count", True)]
            ),
            reports.cartesian(PROJECTS, "stage", ["project_count"]),
        ),
        reports.chart(
            "累计投资计划与实际",
            invest,
            pg,
            PROGRESS,
            reports.query(
                PROGRESS,
                pg,
                ["month_end_month"],
                ["planned_cum_total", "actual_cum_total"],
                sorts=by_month,
            ),
            reports.cartesian(
                PROGRESS, "month_end_month", ["planned_cum_total", "actual_cum_total"], "line"
            ),
            description="各月末全部项目的累计计划投资与累计实际投资。",
        ),
        reports.chart(
            "月度投资计划与实际",
            invest,
            pg,
            PROGRESS,
            reports.query(
                PROGRESS,
                pg,
                ["month_end_month"],
                ["planned_invest_total", "actual_invest_total"],
                sorts=by_month,
            ),
            reports.cartesian(
                PROGRESS, "month_end_month", ["planned_invest_total", "actual_invest_total"]
            ),
        ),
        reports.chart(
            "分项投资执行",
            invest,
            ct,
            COSTS,
            reports.query(
                COSTS,
                ct,
                ["category"],
                ["budget_total", "committed_total", "actual_total"],
                sorts=[("budget_total", True)],
            ),
            reports.cartesian(
                COSTS, "category", ["budget_total", "committed_total", "actual_total"]
            ),
        ),
        reports.chart(
            "项目投资偏差",
            invest,
            pj,
            PROJECTS,
            reports.query(
                PROJECTS,
                pj,
                ["project_name", "stage"],
                ["investment_total", "forecast_total", "forecast_overrun", "overrun_rate"],
                sorts=[("forecast_overrun", True)],
            ),
            table,
            description="预计总投资 − 预算总投资；正数是预计超支。",
        ),
    ]
    view_by_chart = {
        "在建项目数": PROJECTS,
        "预算总投资": PROJECTS,
        "当月加权实际进度": PROGRESS,
        "当月进度偏差": PROGRESS,
        "计划与实际进度趋势": PROGRESS,
        "各项目进度": PROGRESS,
        "按阶段的项目数": PROJECTS,
        "累计投资计划与实际": PROGRESS,
        "月度投资计划与实际": PROGRESS,
        "分项投资执行": COSTS,
        "项目投资偏差": PROJECTS,
    }

    def build(
        name: str, layout: list[tuple[str, str, int, int, int, int]], note: str
    ) -> AsCodeFile:
        tiles, targets = [], {}
        for folder, title, x, y, w, h in layout:
            tile_id = str(uuid5(NAMESPACE_URL, f"shuzi-demo/develop/{name}/{title}"))
            tiles.append(reports.tile(f"{folder}/{title}", x, y, w, h, tile_id))
            view = view_by_chart[title]
            targets[tile_id] = {"fieldId": reports.fid(view, "region"), "tableName": view}
        region = {
            "id": str(uuid5(NAMESPACE_URL, f"shuzi-demo/develop/{name}/region")),
            "label": "区域",
            "target": {"fieldId": reports.fid(PROJECTS, "region"), "tableName": PROJECTS},
            "operator": "equals",
            "values": [],
            "tileTargets": targets,
        }
        return reports.dashboard(name, tiles, [region], description=note)

    dashboards = [
        build(
            DASHBOARD_NAMES[0],
            [
                (main, "在建项目数", 0, 0, 9, 2),
                (main, "预算总投资", 9, 0, 9, 2),
                (main, "当月加权实际进度", 18, 0, 9, 2),
                (main, "当月进度偏差", 27, 0, 9, 2),
                (main, "计划与实际进度趋势", 0, 2, 24, 3),
                (main, "按阶段的项目数", 24, 2, 12, 3),
                (main, "各项目进度", 0, 5, 36, 4),
            ],
            f"**开发建设演示假数据** · 人民币 · 进度为 {last:%Y-%m} 月末，按预算总投资加权；"
            "趋势覆盖近 24 个完整月。可按区域筛选。",
        ),
        build(
            DASHBOARD_NAMES[1],
            [
                (invest, "累计投资计划与实际", 0, 0, 18, 3),
                (invest, "月度投资计划与实际", 18, 0, 18, 3),
                (invest, "分项投资执行", 0, 3, 12, 4),
                (invest, "项目投资偏差", 12, 3, 24, 4),
            ],
            f"**开发建设演示假数据** · 截至 {last:%Y-%m} · 预计超支 = 预计总投资 − 预算总投资。",
        ),
    ]
    return [*charts, *dashboards]
