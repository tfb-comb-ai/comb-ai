from __future__ import annotations

from datetime import date
from typing import Any
from uuid import NAMESPACE_URL, uuid5

from contracts.dataset import DatasetSpec
from contracts.semantic_model import CubeBinding, SemanticModelDraft
from modules.demo import realestate, reports
from modules.demo.data import month_ends
from modules.demo.definitions import AsCodeFile, DemoDataset, col, dim, measure, money

KEY = "esg"
SPACE_NAME = "演示 · ESG 与能源"
DASHBOARD_NAMES = ("能耗与碳排总览", "光伏与绿色建筑")
ENERGY, PARKS = "energy_overview", "esg_park_overview"
MODEL_IDS = {ENERGY: "demo_esg_energy", PARKS: "demo_esg_parks"}


def parks(today: date) -> list[dict[str, Any]]:
    attrs = {row["park_id"]: row for row in realestate.park_esg(today)}
    keep = ("park_id", "park_name", "city", "region", "park_type", "gla_sqm")
    return [
        {
            **{k: row[k] for k in keep},
            "green_cert": attrs[row["park_id"]]["green_cert"],
            "solar_kw": attrs[row["park_id"]]["solar_kw"],
        }
        for row in realestate.parks(today)
    ]


def energy(today: date) -> list[dict[str, Any]]:
    return [
        {"energy_id": f"{row['park_id']}_{row['month_end']:%Y%m}", **row}
        for row in realestate.park_energy(today)
    ]


def _spec(id_: str, name: str, key: str, columns: list[dict[str, Any]]) -> DatasetSpec:
    return DatasetSpec(
        id=f"demo_esg_{id_}",
        name=f"演示 · {name}",
        description="ESG 与能源演示假数据；电量千瓦时、碳排吨二氧化碳（演示口径排放因子 "
        f"{realestate.GRID_FACTOR} 吨 / 兆瓦时）。园区和能耗与投资人视角空间同源。",
        primary_key=[key],
        columns=columns,
        tags=["演示", "ESG"],
    )


DATASETS: list[DemoDataset] = [
    DemoDataset(
        _spec(
            "parks",
            "园区与绿色建筑",
            "park_id",
            [
                col("park_id", "string", "园区编号", nullable=False),
                col("park_name", "string", "园区", nullable=False),
                col("city", "string", "城市", nullable=False),
                col("region", "string", "区域", nullable=False),
                col("park_type", "string", "园区类型", nullable=False),
                money("gla_sqm", "可租面积（平方米）"),
                col("green_cert", "string", "绿色建筑认证", nullable=False),
                money("solar_kw", "屋顶光伏装机（千瓦）"),
            ],
        ),
        parks,
    ),
    DemoDataset(
        _spec(
            "energy",
            "园区月度能耗",
            "energy_id",
            [
                col("energy_id", "string", "能耗编号", nullable=False),
                col("month_end", "date", "月末", nullable=False),
                col("year", "string", "年份", nullable=False),
                col("park_id", "string", "园区编号", nullable=False),
                money("gla_sqm", "可租面积（平方米）"),
                money("electricity_kwh", "用电量（千瓦时）"),
                money("solar_kwh", "光伏发电（千瓦时）"),
                money("solar_self_kwh", "光伏自用（千瓦时）"),
                money("grid_kwh", "网购电量（千瓦时）"),
                money("water_m3", "用水（立方米）"),
                money("carbon_t", "碳排（吨二氧化碳）"),
            ],
        ),
        energy,
    ),
]


def _sum(name: str, title: str, column: str, **extra: Any) -> dict[str, Any]:
    return measure(name, "sum", title, column, format="number", **extra)


def _ratio(name: str, title: str, sql: str, *, percent: bool = True) -> dict[str, Any]:
    return measure(name, "number", title, sql=sql, format="percent" if percent else "number")


PARK_CUBE: dict[str, Any] = {
    "name": "esg_park",
    "title": "园区",
    "dimensions": [
        dim("park_id", "string", "园区编号", key=True),
        dim("park_name", "string", "园区"),
        dim("city", "string", "城市"),
        dim("region", "string", "区域"),
        dim("park_type", "string", "园区类型"),
        dim("green_cert", "string", "绿色建筑认证"),
    ],
    "measures": [
        measure("park_count", "count", "园区个数"),
        _sum("gla_total", "可租面积", "gla_sqm"),
        _sum("solar_kw_total", "光伏装机（千瓦）", "solar_kw"),
        _sum(
            "certified_gla",
            "获认证面积",
            "gla_sqm",
            filters=[{"sql": "{CUBE}.\"green_cert\" <> '未认证'"}],
        ),
        _ratio(
            "certified_share", "认证面积占比", "ROUND({certified_gla} / NULLIF({gla_total}, 0), 4)"
        ),
    ],
}
_PARK_FIELDS = ["park_name", "city", "region", "park_type", "green_cert"]
_ENERGY_METRICS = [
    _sum("electricity_total", "用电量（千瓦时）", "electricity_kwh"),
    _sum("grid_total", "网购电量（千瓦时）", "grid_kwh"),
    _sum("solar_total", "光伏发电（千瓦时）", "solar_kwh"),
    _sum("solar_self_total", "光伏自用（千瓦时）", "solar_self_kwh"),
    _sum("water_total", "用水（立方米）", "water_m3"),
    _sum("carbon_total", "碳排（吨）", "carbon_t"),
    _sum("area_months", "面积月（平方米 × 月）", "gla_sqm"),
    _ratio(
        "solar_self_rate", "光伏自用率", "ROUND({solar_self_total} / NULLIF({solar_total}, 0), 4)"
    ),
    _ratio(
        "green_share",
        "绿电占比（光伏自用 / 用电）",
        "ROUND({solar_self_total} / NULLIF({electricity_total}, 0), 4)",
    ),
    _ratio(
        "energy_intensity",
        "月均单位面积用电（千瓦时/平方米）",
        "ROUND({electricity_total} / NULLIF({area_months}, 0), 2)",
        percent=False,
    ),
    _ratio(
        "carbon_intensity",
        "月均单位面积碳排（千克/平方米）",
        "ROUND({carbon_total} * 1000 / NULLIF({area_months}, 0), 3)",
        percent=False,
    ),
]
_HIDDEN = {"area_months"}


def _model(
    view: str, title: str, fact: dict[str, Any] | None, fields: list[str], description: str
) -> SemanticModelDraft:
    if fact is None:
        cubes = [PARK_CUBE]
        parts = [{"join_path": "esg_park", "includes": [*_PARK_FIELDS, *fields]}]
        bindings = {"esg_park": CubeBinding(dataset_id="demo_esg_parks")}
    else:
        cubes = [{k: v for k, v in fact.items() if k != "dataset"}, PARK_CUBE]
        parts = [
            {"join_path": fact["name"], "includes": fields},
            {"join_path": f"{fact['name']}.esg_park", "includes": _PARK_FIELDS},
        ]
        bindings = {
            fact["name"]: CubeBinding(dataset_id=f"demo_esg_{fact['dataset']}"),
            "esg_park": CubeBinding(dataset_id="demo_esg_parks"),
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
        ENERGY,
        "园区能耗与碳排",
        {
            "name": "esg_energy",
            "dataset": "energy",
            "title": "园区月度能耗",
            "dimensions": [
                dim("energy_id", "string", "能耗编号", key=True),
                dim("month_end", "time", "月末"),
                dim("year", "string", "年份"),
            ],
            "measures": _ENERGY_METRICS,
            "joins": [
                {
                    "name": "esg_park",
                    "relationship": "many_to_one",
                    "sql": '{CUBE}."park_id" = {esg_park}."park_id"',
                }
            ],
        },
        ["month_end", "year", *[m["name"] for m in _ENERGY_METRICS if m["name"] not in _HIDDEN]],
        "园区月度能耗关联园区：用电、光伏发电与自用、网购电量、用水、碳排都可以按月相加；"
        "单位面积用电和碳排是“合计 ÷ 面积月”，跨月就是月均。碳排 = 网购电量 × 演示口径排放因子。",
    ),
    _model(
        PARKS,
        "园区绿色建筑与光伏",
        None,
        [m["name"] for m in PARK_CUBE["measures"]],
        "园区的绿色建筑认证和屋顶光伏装机：认证面积占比、装机容量。",
    ),
]


def files(today: date) -> list[AsCodeFile]:
    last = month_ends(today, realestate.MONTHS)[-1]
    year = str(last.year)

    main, solar = "能耗与碳排", "光伏与认证"
    en, pk = MODEL_IDS[ENERGY], MODEL_IDS[PARKS]

    def this_year() -> dict[str, Any]:
        return reports.where(ENERGY, [("year", "equals", year)])

    def card(name: str, folder: str, view: str, metric: str, filters: Any) -> AsCodeFile:
        return reports.chart(
            name,
            folder,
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
    charts = [
        card("本年用电量", main, ENERGY, "electricity_total", this_year()),
        card("本年碳排", main, ENERGY, "carbon_total", this_year()),
        card("本年绿电占比", main, ENERGY, "green_share", this_year()),
        reports.chart(
            "月度用电与光伏自用",
            main,
            en,
            ENERGY,
            reports.query(
                ENERGY,
                en,
                ["month_end_month"],
                ["electricity_total", "solar_self_total"],
                sorts=by_month,
            ),
            reports.cartesian(ENERGY, "month_end_month", ["electricity_total", "solar_self_total"]),
            description="近 24 个月每月的用电量与其中光伏自用的部分（千瓦时）。",
        ),
        reports.chart(
            "单位面积用电趋势",
            main,
            en,
            ENERGY,
            reports.query(ENERGY, en, ["month_end_month"], ["energy_intensity"], sorts=by_month),
            reports.cartesian(ENERGY, "month_end_month", ["energy_intensity"], "line"),
            description="每月用电量 ÷ 可租面积；夏季制冷抬高，逐年下降来自节能改造（演示口径）。",
        ),
        reports.chart(
            "区域碳排强度",
            main,
            en,
            ENERGY,
            reports.query(
                ENERGY,
                en,
                ["region"],
                ["carbon_intensity"],
                filters=this_year(),
                sorts=[("carbon_intensity", True)],
            ),
            reports.cartesian(ENERGY, "region", ["carbon_intensity"], flip=True),
        ),
        reports.chart(
            "园区能耗表",
            main,
            en,
            ENERGY,
            reports.query(
                ENERGY,
                en,
                ["region", "park_name", "park_type"],
                ["electricity_total", "carbon_total", "energy_intensity", "green_share"],
                filters=this_year(),
                sorts=[("electricity_total", True)],
            ),
            table,
        ),
        card("光伏装机", solar, PARKS, "solar_kw_total", None),
        card("认证面积占比", solar, PARKS, "certified_share", None),
        reports.chart(
            "各认证等级面积",
            solar,
            pk,
            PARKS,
            reports.query(PARKS, pk, ["green_cert"], ["gla_total"], sorts=[("gla_total", True)]),
            reports.cartesian(PARKS, "green_cert", ["gla_total"]),
        ),
        reports.chart(
            "光伏自用率与绿电占比",
            solar,
            en,
            ENERGY,
            reports.query(
                ENERGY,
                en,
                ["month_end_month"],
                ["solar_self_rate", "green_share"],
                sorts=by_month,
            ),
            reports.cartesian(
                ENERGY, "month_end_month", ["solar_self_rate", "green_share"], "line"
            ),
        ),
        reports.chart(
            "园区光伏发电",
            solar,
            en,
            ENERGY,
            reports.query(
                ENERGY,
                en,
                ["park_name"],
                ["solar_total", "solar_self_total"],
                filters=this_year(),
                sorts=[("solar_total", True)],
                limit=16,
            ),
            reports.cartesian(ENERGY, "park_name", ["solar_total", "solar_self_total"], flip=True),
        ),
    ]
    view_by_chart = {
        "本年用电量": ENERGY,
        "本年碳排": ENERGY,
        "本年绿电占比": ENERGY,
        "月度用电与光伏自用": ENERGY,
        "单位面积用电趋势": ENERGY,
        "区域碳排强度": ENERGY,
        "园区能耗表": ENERGY,
        "光伏装机": PARKS,
        "认证面积占比": PARKS,
        "各认证等级面积": PARKS,
        "光伏自用率与绿电占比": ENERGY,
        "园区光伏发电": ENERGY,
    }

    def build(
        name: str, layout: list[tuple[str, str, int, int, int, int]], note: str
    ) -> AsCodeFile:
        tiles, targets = [], {}
        for folder, title, x, y, w, h in layout:
            tile_id = str(uuid5(NAMESPACE_URL, f"shuzi-demo/esg/{name}/{title}"))
            tiles.append(reports.tile(f"{folder}/{title}", x, y, w, h, tile_id))
            view = view_by_chart[title]
            targets[tile_id] = {"fieldId": reports.fid(view, "region"), "tableName": view}
        region = {
            "id": str(uuid5(NAMESPACE_URL, f"shuzi-demo/esg/{name}/region")),
            "label": "区域",
            "target": {"fieldId": reports.fid(ENERGY, "region"), "tableName": ENERGY},
            "operator": "equals",
            "values": [],
            "tileTargets": targets,
        }
        return reports.dashboard(name, tiles, [region], description=note)

    dashboards = [
        build(
            DASHBOARD_NAMES[0],
            [
                (main, "本年用电量", 0, 0, 12, 2),
                (main, "本年碳排", 12, 0, 12, 2),
                (main, "本年绿电占比", 24, 0, 12, 2),
                (main, "月度用电与光伏自用", 0, 2, 24, 3),
                (main, "区域碳排强度", 24, 2, 12, 3),
                (main, "单位面积用电趋势", 0, 5, 12, 4),
                (main, "园区能耗表", 12, 5, 24, 4),
            ],
            f"**ESG 演示假数据** · 本年 = {year} 年（截至 {last:%Y-%m}），趋势覆盖近 24 个完整月。"
            "碳排按网购电量 × 演示口径排放因子；可按区域筛选。",
        ),
        build(
            DASHBOARD_NAMES[1],
            [
                (solar, "光伏装机", 0, 0, 12, 2),
                (solar, "认证面积占比", 12, 0, 12, 2),
                (solar, "各认证等级面积", 24, 0, 12, 4),
                (solar, "光伏自用率与绿电占比", 0, 2, 24, 3),
                (solar, "园区光伏发电", 0, 5, 36, 4),
            ],
            f"**ESG 演示假数据** · 装机与认证为当前状态，发电为 {year} 年累计。",
        ),
    ]
    return [*charts, *dashboards]
