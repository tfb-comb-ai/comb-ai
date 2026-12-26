from __future__ import annotations

import os
from datetime import UTC, date, datetime, time
from decimal import Decimal
from zoneinfo import ZoneInfo

import pytest

from contracts.query import CompareRequest
from modules.cube_gateway import compare
from tests.test_cube_overlay_live import live  # noqa: F401  pytest

pytestmark = pytest.mark.skipif(
    os.environ.get("CUBE_OVERLAY_LIVE") != "1", reason="opt-in real Cube (CUBE_OVERLAY_LIVE=1)"
)


DATA = [
    (1, "east", datetime(2026, 8, 31, 15, 59, 59), date(2026, 8, 31), 1),
    (2, "east", datetime(2026, 8, 31, 16, 0, 0), date(2026, 9, 1), 2),
    (3, "west", datetime(2026, 9, 15, 4, 0, 0), date(2026, 9, 15), 4),
    (4, "east", datetime(2026, 9, 30, 15, 59, 59), date(2026, 9, 30), 8),
    (5, "east", datetime(2026, 9, 30, 16, 0, 0), date(2026, 10, 1), 16),
    (6, "west", datetime(2026, 10, 15, 4, 0, 0), date(2026, 10, 15), 32),
    (7, "west", datetime(2026, 10, 31, 15, 59, 59), date(2026, 10, 31), 64),
    (8, "east", datetime(2026, 10, 31, 16, 0, 0), date(2026, 11, 1), 128),
    (9, "north", datetime(2026, 10, 20, 12, 0, 0), date(2026, 10, 20), 256),
    (10, "south", datetime(2026, 7, 4, 12, 0, 0), date(2026, 7, 4), 512),
]
VALUES = ", ".join(
    f"({i}, '{region}', TIMESTAMP '{ts}', TIMESTAMPTZ '{ts}+00', DATE '{d}', {amt})"
    for i, region, ts, d, amt in DATA
)
MODEL = {
    "cubes": [
        {
            "name": "ev",
            "sql": f"SELECT * FROM (VALUES {VALUES}) AS t(id, region, ts_n, ts_z, d, amt)",
            "dimensions": [
                {"name": "id", "sql": "{CUBE}.id", "type": "number", "primary_key": True},
                {"name": "region", "sql": "{CUBE}.region", "type": "string"},
                {"name": "ts_n", "sql": "{CUBE}.ts_n", "type": "time"},
                {"name": "ts_z", "sql": "{CUBE}.ts_z", "type": "time"},
                {"name": "d", "sql": "{CUBE}.d", "type": "time"},
            ],
            "measures": [{"name": "total", "sql": "{CUBE}.amt", "type": "sum"}],
        }
    ],
    "views": [
        {
            "name": "overview",
            "cubes": [{"join_path": "ev", "includes": ["region", "ts_n", "ts_z", "d", "total"]}],
        }
    ],
}
CURRENT = (date(2026, 10, 1), date(2026, 10, 31))
PREVIOUS = (date(2026, 9, 1), date(2026, 9, 30))
ZONES = ["UTC", "Asia/Shanghai", "America/New_York"]


def local_day(column: str, ts: datetime, d: date, zone: str) -> date:

    instant = datetime.combine(d, time(0), UTC) if column == "d" else ts.replace(tzinfo=UTC)
    return instant.astimezone(ZoneInfo(zone)).date()


def expected(column: str, zone: str, span: tuple[date, date]) -> dict[str, Decimal]:
    sums: dict[str, Decimal] = {}
    for _, region, ts, d, amt in DATA:
        if span[0] <= local_day(column, ts, d, zone) <= span[1]:
            sums[region] = sums.get(region, Decimal(0)) + amt
    return sums


def compare_request(column: str) -> CompareRequest:
    return CompareRequest.model_validate(
        {
            "model_id": "m",
            "view": "overview",
            "measure": "overview.total",
            "dimensions": ["overview.region"],
            "time_dimension": f"overview.{column}",
            "current": {"start": CURRENT[0], "end": CURRENT[1]},
            "previous": {"start": PREVIOUS[0], "end": PREVIOUS[1]},
        }
    )


def amounts(rows: list[dict], key: str) -> dict[str, Decimal]:
    return {r["overview.region"]: Decimal(str(r[key])) for r in rows if r.get(key) is not None}


@pytest.mark.parametrize("zone", ZONES)
@pytest.mark.parametrize("column", ["ts_n", "ts_z", "d"])
def test_compiled_periods_match_the_calendar_of_the_release_timezone(live, column, zone):  # noqa: F811
    query, _ = live
    compiled, _ = compare.compile_compare(compare_request(column), "sum")
    rows = query(
        {
            **compiled.query.model_dump(mode="json", by_alias=True, exclude_none=True),
            "timezone": zone,
        },
        compiled.overlay.model_dump(mode="json", exclude_none=True),
        model=MODEL,
    )
    assert amounts(rows, "overview.x_cur") == expected(column, zone, CURRENT)
    assert amounts(rows, "overview.x_prev") == expected(column, zone, PREVIOUS)

    assert "south" not in {r["overview.region"] for r in rows}

    north = next(r for r in rows if r["overview.region"] == "north")
    assert north["overview.x_prev"] is None


@pytest.mark.parametrize("zone", ["Asia/Shanghai"])
@pytest.mark.parametrize("column", ["ts_n", "d"])
def test_each_period_equals_a_plain_query_of_that_period(live, column, zone):  # noqa: F811
    query, _ = live
    compiled, _ = compare.compile_compare(compare_request(column), "sum")
    rows = query(
        {
            **compiled.query.model_dump(mode="json", by_alias=True, exclude_none=True),
            "timezone": zone,
        },
        compiled.overlay.model_dump(mode="json", exclude_none=True),
        model=MODEL,
    )

    def plain(span: tuple[date, date]) -> dict[str, Decimal]:
        data = query(
            {
                "measures": ["overview.total"],
                "dimensions": ["overview.region"],
                "timeDimensions": [
                    {
                        "dimension": f"overview.{column}",
                        "dateRange": [span[0].isoformat(), span[1].isoformat()],
                    }
                ],
                "timezone": zone,
            },
            {},
            model=MODEL,
        )
        return amounts(data, "overview.total")

    assert amounts(rows, "overview.x_cur") == plain(CURRENT)
    assert amounts(rows, "overview.x_prev") == plain(PREVIOUS)


ATTR_DATA = [
    ("east", "2026-09-10", 600, 100),
    ("east", "2026-10-10", 880, 110),
    ("west", "2026-09-12", 450, 50),
    ("west", "2026-10-12", 300, 60),
    ("south", "2026-09-20", 200, 40),
    ("north", "2026-10-20", 90, 30),
]
ATTR_VALUES = ", ".join(
    f"({i}, '{r}', DATE '{d}', {amt}, {area})" for i, (r, d, amt, area) in enumerate(ATTR_DATA)
)
ATTR_MODEL = {
    "cubes": [
        {
            "name": "ev",
            "sql": f"SELECT * FROM (VALUES {ATTR_VALUES}) AS t(id, region, d, amt, area)",
            "dimensions": [
                {"name": "id", "sql": "{CUBE}.id", "type": "number", "primary_key": True},
                {"name": "region", "sql": "{CUBE}.region", "type": "string"},
                {"name": "d", "sql": "{CUBE}.d", "type": "time"},
            ],
            "measures": [
                {"name": "total", "sql": "{CUBE}.amt", "type": "sum"},
                {"name": "area", "sql": "{CUBE}.area", "type": "sum"},
            ],
        }
    ],
    "views": [
        {
            "name": "overview",
            "cubes": [{"join_path": "ev", "includes": ["region", "d", "total", "area"]}],
        }
    ],
}


def _attribution(query, extra: dict) -> tuple[list[dict], list[dict]]:
    from modules.cube_gateway import postprocess

    req = CompareRequest.model_validate(
        {
            "model_id": "m",
            "view": "overview",
            "dimensions": ["overview.region"],
            "time_dimension": "overview.d",
            "current": {"start": CURRENT[0], "end": CURRENT[1]},
            "previous": {"start": PREVIOUS[0], "end": PREVIOUS[1]},
            **extra,
        }
    )
    compiled, _ = compare.compile_compare(req, "sum", agg_types={"total": "sum", "area": "sum"})
    rows = query(
        {
            **compiled.query.model_dump(mode="json", by_alias=True, exclude_none=True),
            "timezone": "UTC",
        },
        compiled.overlay.model_dump(mode="json", exclude_none=True),
        model=ATTR_MODEL,
    )
    annotation = {
        "measures": {m: {"type": "number"} for m in compiled.query.measures},
        "dimensions": {"overview.region": {"type": "string"}},
    }
    out = postprocess.apply(rows, annotation, compiled.post, truncated=False, timeout=10)
    return rows, out


def _sums(period: tuple[date, date], column: int) -> dict[str, Decimal]:
    sums: dict[str, Decimal] = {}
    for region, d, *values in ATTR_DATA:
        if period[0] <= date.fromisoformat(d) <= period[1]:
            sums[region] = sums.get(region, Decimal(0)) + values[column]
    return sums


def test_ratio_attribution_on_real_cube(live):  # noqa: F811
    query, _ = live
    rows, out = _attribution(
        query, {"ratio": {"numerator": "overview.total", "denominator": "overview.area"}}
    )
    assert amounts(rows, "overview.x_n1") == _sums(CURRENT, 0)
    assert amounts(rows, "overview.x_n0") == _sums(PREVIOUS, 0)
    assert amounts(rows, "overview.x_d1") == _sums(CURRENT, 1)
    assert amounts(rows, "overview.x_d0") == _sums(PREVIOUS, 1)
    big_r1 = sum(_sums(CURRENT, 0).values()) / sum(_sums(CURRENT, 1).values())
    big_r0 = sum(_sums(PREVIOUS, 0).values()) / sum(_sums(PREVIOUS, 1).values())
    effects = sum(Decimal(r["x_c15"]) + Decimal(r["x_c16"]) for r in out)
    assert abs(effects - (big_r1 - big_r0)) < Decimal("1e-9")
    assert abs(Decimal(out[0]["x_c20"]) - (big_r1 - big_r0)) < Decimal("1e-9")


def test_factor_attribution_on_real_cube(live):  # noqa: F811
    query, _ = live
    rows, out = _attribution(query, {"measure": "overview.total", "factors": ["overview.area"]})
    assert amounts(rows, "overview.x_f1_cur") == _sums(CURRENT, 1)
    by_region = {r["overview.region"]: r for r in out}
    for region in ("east", "west"):
        r = by_region[region]
        assert abs(float(r["x_c5"]) + float(r["x_c6"]) - float(r["x_c0"])) < 1e-6

    assert by_region["north"]["x_c4"] is None and by_region["south"]["x_c5"] is None
