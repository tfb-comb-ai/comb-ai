from decimal import ROUND_DOWN, Decimal, localcontext

import pytest
from pydantic import ValidationError

from contracts.errors import InvalidQueryError
from contracts.query import NativeQueryRequest, PostProcess
from modules.cube_gateway import postprocess

BIG = "123456789012345678.129"
ROWS = [
    {"v.name": "A", "v.d.month": "2026-01-01T00:00:00.000", "v.amt": BIG},
    {"v.name": "B", "v.d.month": "2026-02-01T00:00:00.000", "v.amt": "-5.500"},
    {"v.name": "C", "v.d.month": "2026-03-01T00:00:00.000", "v.amt": "0.100"},
]
ANNOTATION = {
    "measures": {"v.amt": {"type": "number"}},
    "dimensions": {"v.name": {"type": "string"}},
    "timeDimensions": {"v.d.month": {"type": "time"}},
}


def run(calculations, *, where=None, order=(), rows=ROWS, truncated=False):
    post = PostProcess.model_validate(
        {"calculations": calculations, "where": where, "order": list(order)}
    )
    return postprocess.apply(rows, ANNOTATION, post, truncated=truncated, timeout=10)


def exact_div(value: str, by: int) -> str:
    with localcontext() as ctx:
        ctx.prec = 60
        return format((Decimal(value) / by).quantize(Decimal("1e-12"), rounding=ROUND_DOWN), "f")


def test_decimal_results_are_exact():
    out = run(
        [
            {"name": "x_c0", "sql": 'SUM("v.amt") OVER (ORDER BY "v.d.month")'},
            {"name": "x_c1", "sql": '"v.amt" - LAG("v.amt") OVER (ORDER BY "v.d.month")'},
            {"name": "x_c2", "sql": 'shuzi_div("v.amt", 10000)', "whole_column": False},
            {"name": "x_c3", "sql": 'shuzi_div("v.amt", 7)', "whole_column": False},
        ]
    )
    first, second = out[0], out[1]
    assert Decimal(first["x_c0"]) == Decimal(BIG)
    assert Decimal(second["x_c0"]) == Decimal(BIG) - Decimal("5.5")
    assert first["x_c1"] is None
    assert Decimal(second["x_c1"]) == Decimal("-5.5") - Decimal(BIG)
    assert first["x_c2"] == exact_div(BIG, 10000)
    assert first["x_c3"] == exact_div(BIG, 7)

    assert first["v.amt"] == BIG
    assert first["v.d.month"] == "2026-01-01T00:00:00.000"


def test_calculations_see_earlier_ones_and_filter_and_order_apply():
    out = run(
        [
            {"name": "x_c0", "sql": '"v.amt" * 2', "whole_column": False},
            {"name": "x_c1", "sql": '"x_c0" + 1', "whole_column": False},
        ],
        where='"x_c1" < 100',
        order=[("x_c1", "desc")],
    )
    assert [r["v.name"] for r in out] == ["C", "B"]
    assert out[0]["x_c1"] == "1.200"


def test_window_ties_follow_the_row_order_the_user_sees():

    amounts = [56.5, 33.84, 71.52, 38.59, 95.42, 26.1, 77.75, 33.75, 60.1, 41.2, 52.3, 29.9]
    rows = [
        {
            "v.name": "买入" if i % 2 == 0 else "卖出",
            "v.d.month": f"2026-{i // 2 + 1:02d}-01T00:00:00.000",
            "v.amt": f"{a:.2f}",
        }
        for i, a in enumerate(amounts)
    ]
    ordered = '"v.d.month" ASC, "__shuzi_row"'
    out = run(
        [
            {"name": "x_c0", "sql": 'RANK() OVER (ORDER BY "v.amt" ASC)'},
            {
                "name": "x_c1",
                "sql": f'SUM("v.amt") OVER (ORDER BY {ordered} ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)',
            },
            {"name": "x_c2", "sql": f'LAG("v.amt") OVER (ORDER BY {ordered})'},
        ],
        rows=rows,
    )
    cumulative = [Decimal(r["x_c1"]) for r in out]
    assert cumulative == [
        sum((Decimal(f"{a:.2f}") for a in amounts[: i + 1]), Decimal(0)) for i in range(12)
    ]
    assert [None if r["x_c2"] is None else Decimal(r["x_c2"]) for r in out] == [None] + [
        Decimal(f"{a:.2f}") for a in amounts[:-1]
    ]

    assert [r["v.name"] for r in out] == [r["v.name"] for r in rows]


def test_truncated_whole_column_is_rejected_row_wise_is_not():
    with pytest.raises(InvalidQueryError, match="行数上限"):
        run([{"name": "x_c0", "sql": 'SUM("v.amt") OVER ()'}], truncated=True)
    with pytest.raises(InvalidQueryError, match="行数上限"):
        run([], where='"v.amt" > 0', truncated=True)
    out = run([{"name": "x_c0", "sql": '"v.amt" + 1', "whole_column": False}], truncated=True)
    assert len(out) == 3


@pytest.mark.parametrize(
    "sql",
    [
        "1) AS x FROM read_text('/etc/passwd') --",
        "(SELECT content FROM read_text('/etc/passwd'))",
        "1; ATTACH ':memory:' AS other",
        "1; COPY (SELECT 1) TO '/tmp/shuzi-leak.csv'",
        "(SELECT count(*) FROM read_csv_auto('/etc/passwd'))",
    ],
)
def test_sandbox_rejects_escape_attempts_without_leaking_paths(sql):
    with pytest.raises(InvalidQueryError) as error:
        run([{"name": "x_c0", "sql": sql}])
    assert "/etc/passwd" not in str(error.value)
    assert "/tmp/" not in str(error.value)


def test_contract_names_and_optional_post():
    with pytest.raises(ValidationError):
        PostProcess.model_validate({"calculations": [{"name": "v.amt", "sql": "1"}]})
    request = NativeQueryRequest.model_validate(
        {"model_id": "m", "view": "v", "query": {"measures": ["v.amt"], "limit": 10}}
    )
    assert request.post is None


def _one(sql: str, value: str) -> str:
    rows = [{"v.name": "A", "v.d.month": "2026-01-01T00:00:00.000", "v.amt": value}]
    post = PostProcess.model_validate(
        {"calculations": [{"name": "x_c0", "sql": sql, "whole_column": False}]}
    )
    return postprocess.apply(rows, ANNOTATION, post, truncated=False, timeout=10)[0]["x_c0"]


@pytest.mark.parametrize(
    ("value", "divisor"),
    [
        ("123456789012345678.91", "7.12345678"),
        ("1", "0.0000006"),
        ("1", "0.0000001"),
        ("0.0012345678901234567", "10000"),
        ("-123456789012345678.91", "7"),
    ],
)
def test_shuzi_div_is_exact_whatever_the_scales(value, divisor):
    assert _one(
        f"shuzi_div(\"v.amt\", CAST('{divisor}' AS DECIMAL(38, 20)))", value
    ) == exact_div_by(value, divisor)


def test_shuzi_div_chains_and_accepts_double():
    assert _one('shuzi_div(shuzi_div("v.amt", 3), 7)', "1") == exact_div_by(exact_div(1, 3), "7")
    assert _one("shuzi_div(CAST(0.5 AS DOUBLE), 4)", "1") == "0.125000000000"

    deep = 'shuzi_div(shuzi_div(shuzi_div(shuzi_div("v.amt", 3), 7), 11), 13)'
    expected = exact_div_by(exact_div_by(exact_div_by(exact_div(1, 3), "7"), "11"), "13")
    assert _one(deep, "1") == expected


def exact_div_by(value, divisor: str) -> str:
    with localcontext() as ctx:
        ctx.prec = 80
        quotient = Decimal(str(value)) / Decimal(divisor)
        return format(quotient.quantize(Decimal("1e-12"), rounding=ROUND_DOWN), "f")


def test_expression_cannot_multiply_rows():

    with pytest.raises(InvalidQueryError):
        run(
            [
                {
                    "name": "x_c0",
                    "sql": "1) AS x_c0 FROM t0 CROSS JOIN range(2000000)) SELECT * FROM t1 --",
                }
            ]
        )
    with pytest.raises(InvalidQueryError, match="对不上"):
        run([{"name": "x_c0", "sql": "unnest(range(200000))"}])


def test_sandbox_is_small():

    out = run(
        [
            {"name": "x_c0", "sql": "current_setting('threads')", "whole_column": False},
            {"name": "x_c1", "sql": "current_setting('memory_limit')", "whole_column": False},
        ]
    )
    assert out[0]["x_c0"] == "2"
    assert out[0]["x_c1"] == "488.2 MiB"


def compare_run(rows, agg_type="sum"):
    from modules.cube_gateway import compare

    compiled, _ = compare.compile_compare(
        compare.CompareRequest.model_validate(
            {
                "model_id": "m",
                "view": "v",
                "measure": "v.amt",
                "dimensions": ["v.name"],
                "time_dimension": "v.d",
                "current": {"start": "2026-10-01", "end": "2026-10-31"},
                "previous": {"start": "2026-09-01", "end": "2026-09-30"},
            }
        ),
        agg_type,
    )
    annotation = {
        "measures": {"v.x_cur": {"type": "number"}, "v.x_prev": {"type": "number"}},
        "dimensions": {"v.name": {"type": "string"}},
    }
    return postprocess.apply(rows, annotation, compiled.post, truncated=False, timeout=10)


def test_compare_difference_and_rate_are_exact_for_large_amounts():
    out = {
        r["v.name"]: r
        for r in compare_run(
            [
                {"v.name": "new", "v.x_cur": "123456789012345678.13", "v.x_prev": None},
                {"v.name": "zero", "v.x_cur": "50", "v.x_prev": "0"},
                {"v.name": "old", "v.x_cur": "30", "v.x_prev": "20"},
            ]
        )
    }

    assert Decimal(out["new"]["x_c0"]) == Decimal("123456789012345678.13")
    assert out["new"]["x_c1"] is None
    assert Decimal(out["zero"]["x_c0"]) == 50 and out["zero"]["x_c1"] is None
    assert Decimal(out["old"]["x_c0"]) == 10 and Decimal(out["old"]["x_c1"]) == Decimal("0.5")


def test_compare_rate_of_a_negative_base_uses_its_absolute_value():
    (row,) = compare_run([{"v.name": "loss", "v.x_cur": "50", "v.x_prev": "-100"}])
    assert Decimal(row["x_c0"]) == 150 and Decimal(row["x_c1"]) == Decimal("1.5")


def test_compare_shares_add_up_and_rows_come_out_biggest_change_first():
    out = compare_run(
        [
            {"v.name": "small", "v.x_cur": "11", "v.x_prev": "10"},
            {"v.name": "big", "v.x_cur": "13", "v.x_prev": "10"},
        ]
    )
    assert [r["v.name"] for r in out] == ["big", "small"]
    assert [Decimal(r["x_c2"]) for r in out] == [Decimal("0.75"), Decimal("0.25")]
    assert sum(Decimal(r["x_c2"]) for r in out) == 1


def test_compare_share_is_empty_when_the_total_does_not_move():
    out = compare_run(
        [
            {"v.name": "up", "v.x_cur": "15", "v.x_prev": "10"},
            {"v.name": "down", "v.x_cur": "5", "v.x_prev": "10"},
        ]
    )
    assert {r["x_c2"] for r in out} == {None}


def attribution_run(rows, extra, dimensions=("v.name",)):
    from modules.cube_gateway import compare

    body = {
        "model_id": "m",
        "view": "v",
        "dimensions": list(dimensions),
        "time_dimension": "v.d",
        "current": {"start": "2026-10-01", "end": "2026-10-31"},
        "previous": {"start": "2026-09-01", "end": "2026-09-30"},
        **extra,
    }
    agg = {"amt": "sum", "num": "sum", "den": "sum", "area": "sum", "units": "count"}
    compiled, _ = compare.compile_compare(
        compare.CompareRequest.model_validate(body), "sum", agg_types=agg
    )
    measures = {m: {"type": "number"} for m in compiled.query.measures}
    annotation = {"measures": measures, "dimensions": {d: {"type": "string"} for d in dimensions}}
    return postprocess.apply(rows, annotation, compiled.post, truncated=False, timeout=10)


RATIO = {"ratio": {"numerator": "v.num", "denominator": "v.den"}}

RATIO_ROWS = [
    ("A", "80", "100", "60", "100"),
    ("B", "30", "50", "45", "50"),
    ("C", None, None, "10", "40"),
    ("D", "9", "30", None, None),
]


def ratio_rows(data):
    return [
        {"v.name": g, "v.x_n1": n1, "v.x_d1": d1, "v.x_n0": n0, "v.x_d0": d0}
        for g, n1, d1, n0, d0 in data
    ]


def frac(value):
    from fractions import Fraction

    return Fraction(0) if value is None else Fraction(value)


def check_ratio(data, tol):

    out = {r["v.name"]: r for r in attribution_run(ratio_rows(data), RATIO)}
    n1, d1, n0, d0 = ({g: frac(row[i]) for g, *row in data} for i in range(4))
    big_r1 = sum(n1.values()) / sum(d1.values())
    big_r0 = sum(n0.values()) / sum(d0.values())

    def close(text, expected):
        return abs(Decimal(text) - Decimal(expected.numerator) / expected.denominator) < tol

    for g in out:
        r1 = n1[g] / d1[g] if d1[g] else None
        r0 = n0[g] / d0[g] if d0[g] else None
        r1, r0 = (r1 if r1 is not None else r0), (r0 if r0 is not None else r1)
        w1, w0 = d1[g] / sum(d1.values()), d0[g] / sum(d0.values())
        assert close(out[g]["x_c15"], (w1 - w0) * (r1 - big_r1)), g
        assert close(out[g]["x_c16"], w0 * (r1 - r0)), g
        assert close(out[g]["x_c18"], big_r1) and close(out[g]["x_c19"], big_r0)
    total = sum(Decimal(r["x_c15"]) + Decimal(r["x_c16"]) for r in out.values())
    assert abs(total - Decimal(next(iter(out.values()))["x_c20"])) < tol
    assert close(str(total), big_r1 - big_r0)
    return out


def test_ratio_effects_add_up_to_the_change_of_the_overall_ratio():
    out = check_ratio(RATIO_ROWS, Decimal("1e-10"))

    assert out["C"]["x_c10"] is None and Decimal(out["C"]["x_c16"]) == 0
    assert out["D"]["x_c11"] is None and Decimal(out["D"]["x_c16"]) == 0
    assert Decimal(out["A"]["x_c10"]) == Decimal("0.8")
    assert Decimal(out["A"]["x_c12"]) == Decimal("0.2")

    order = [r["v.name"] for r in attribution_run(ratio_rows(RATIO_ROWS), RATIO)]
    assert order == sorted(out, key=lambda g: -abs(Decimal(out[g]["x_c17"])))


def test_structural_effect_is_negative_for_a_growing_group_below_the_average():

    data = [("A", "45", "50", "54", "60"), ("B", "25", "50", "20", "40")]
    out = check_ratio(data, Decimal("1e-10"))
    assert Decimal(out["B"]["x_c15"]) < 0
    assert abs(Decimal(out["B"]["x_c15"]) - Decimal("-0.02")) < Decimal("1e-12")
    assert Decimal(out["A"]["x_c15"]) < 0


def test_ratio_effects_stay_precise_for_large_ratios():

    data = [
        ("A", "987654321012.5", "3", "123456789012.25", "7"),
        ("B", "5555555555.5", "11", "777777777.75", "13"),
        ("C", "333333.33", "17", "444444.44", "19"),
    ]
    check_ratio(data, Decimal("1e-3"))


def test_ratio_effects_do_not_overflow_on_huge_ratios():

    data = [("A", "40000000000000000", "1", "30000000000000000", "1"), ("B", "1", "1", "1", "3")]
    out = {r["v.name"]: r for r in attribution_run(ratio_rows(data), RATIO)}
    assert Decimal(out["A"]["x_c15"]) != 0

    data = [("A", "50000000000000000000000000", "1", "1", "1"), ("B", "1", "1", "1", "3")]
    with pytest.raises(InvalidQueryError, match="比率太大"):
        attribution_run(ratio_rows(data), RATIO)


def test_ratio_effects_are_empty_when_a_period_has_no_overall_denominator():

    from modules.cube_gateway import compare

    data = [("A", "3", "5", "1", "2"), ("B", "2", "-5", "1", "2")]
    out = attribution_run(ratio_rows(data), RATIO)
    for r in out:
        assert r["x_c13"] is None and r["x_c18"] is None and r["x_c20"] is None
        assert (r["x_c15"], r["x_c16"], r["x_c17"]) == (None, None, None)
    req = compare.CompareRequest.model_validate(
        {
            "model_id": "m",
            "view": "v",
            "dimensions": ["v.name"],
            "time_dimension": "v.d",
            "current": {"start": "2026-10-01", "end": "2026-10-31"},
            "previous": {"start": "2026-09-01", "end": "2026-09-30"},
            **RATIO,
        }
    )
    assert any("分母合计为 0" in n for n in compare.result_notes(req, out))


def test_ratio_effects_are_empty_when_only_the_double_total_cancels_out():

    data = [
        ("A", "3", "100000000000000000000", "1", "2"),
        ("B", "2", "1", "1", "2"),
        ("C", "1", "-100000000000000000000", "1", "2"),
    ]
    for r in attribution_run(ratio_rows(data), RATIO):
        assert (r["x_c15"], r["x_c16"], r["x_c17"]) == (None, None, None)


def test_ratio_without_dimensions_is_the_overall_ratio_and_its_change():
    (row,) = attribution_run(
        [{"v.x_n1": "119", "v.x_d1": "180", "v.x_n0": "115", "v.x_d0": "190"}], RATIO, ()
    )
    assert Decimal(row["x_c10"]) == Decimal("0.661111111111")
    assert Decimal(row["x_c11"]) == Decimal("0.605263157894")
    assert Decimal(row["x_c12"]) == Decimal(row["x_c10"]) - Decimal(row["x_c11"])
    assert "x_c15" not in row


def test_ratio_effects_are_by_combination_with_two_dimensions():

    rows = [
        {"v.r": r, "v.c": c, "v.x_n1": n1, "v.x_d1": d1, "v.x_n0": n0, "v.x_d0": d0}
        for r, c, n1, d1, n0, d0 in [
            ("东", "线上", "8", "10", "5", "10"),
            ("东", "线下", "2", "10", "3", "10"),
            ("西", "线上", "10", "20", "6", "30"),
        ]
    ]
    out = attribution_run(rows, RATIO, ("v.r", "v.c"))
    weights = {(r["v.r"], r["v.c"]): Decimal(r["x_c13"]) for r in out}
    assert weights == {
        ("东", "线上"): Decimal("0.25"),
        ("东", "线下"): Decimal("0.25"),
        ("西", "线上"): Decimal("0.5"),
    }
    total = sum(Decimal(r["x_c17"]) for r in out)
    assert abs(total - Decimal(out[0]["x_c20"])) < Decimal("1e-10")


def lmdi_rows(data, factors=1):
    rows = []
    for g, v1, v0, *fs in data:
        row = {"v.name": g, "v.x_cur": v1, "v.x_prev": v0}
        for i in range(factors):
            row[f"v.x_f{i + 1}_cur"], row[f"v.x_f{i + 1}_prev"] = fs[2 * i], fs[2 * i + 1]
        rows.append(row)
    return rows


def test_lmdi_factor_contributions_add_up_to_the_difference():

    data = [
        ("A", "120", "100", "12", "10"),
        ("B", "150", "100", "10", "10"),
        ("D", "100", "100", "20", "10"),
    ]
    out = {
        r["v.name"]: r
        for r in attribution_run(lmdi_rows(data), {"measure": "v.amt", "factors": ["v.area"]})
    }
    import math

    for g, r in out.items():
        assert math.isclose(float(r["x_c5"]) + float(r["x_c6"]), float(r["x_c0"]), abs_tol=1e-9), g
    assert math.isclose(float(out["A"]["x_c5"]), 20, rel_tol=1e-12)
    assert abs(float(out["A"]["x_c6"])) < 1e-9
    assert math.isclose(float(out["B"]["x_c6"]), 50, rel_tol=1e-12)
    assert abs(float(out["B"]["x_c5"])) < 1e-9

    assert math.isclose(float(out["D"]["x_c4"]), 100)
    assert math.isclose(float(out["D"]["x_c5"]), 100 * math.log(2), rel_tol=1e-12)
    assert math.isclose(float(out["D"]["x_c6"]), -100 * math.log(2), rel_tol=1e-12)

    assert out["A"]["x_c0"] in {"20", "20.0", "20.00"} or Decimal(out["A"]["x_c0"]) == 20


def test_lmdi_three_link_chain_adds_up():
    data = [
        ("A", "1000", "800", "50", "40", "7", "9"),
        ("B", "300", "450", "20", "25", "3", "3"),
    ]
    out = attribution_run(
        lmdi_rows(data, factors=2), {"measure": "v.amt", "factors": ["v.area", "v.units"]}
    )
    import math

    for r in out:
        parts = [float(r[c]) for c in ("x_c5", "x_c6", "x_c7")]
        assert math.isclose(sum(parts), float(r["x_c0"]), rel_tol=1e-12)


def test_lmdi_leaves_rows_without_a_positive_factor_empty():
    data = [
        ("ok", "120", "100", "12", "10"),
        ("new", "50", None, "5", None),
        ("zero", "50", "40", "0", "4"),
        ("neg", "-10", "40", "5", "4"),
    ]
    out = {
        r["v.name"]: r
        for r in attribution_run(lmdi_rows(data), {"measure": "v.amt", "factors": ["v.area"]})
    }
    assert out["ok"]["x_c4"] is not None
    for g in ("new", "zero", "neg"):
        assert (out[g]["x_c4"], out[g]["x_c5"], out[g]["x_c6"]) == (None, None, None), g
        assert out[g]["x_c0"] is not None


PG_RATIO = "0.987654321098765432"


@pytest.mark.parametrize(
    ("value", "divisor"),
    [
        ("732671655", PG_RATIO),
        ("26111259078", PG_RATIO),
        ("-26111259078.123456", PG_RATIO),
        ("123456789012345678.91", "0.00000000000000000001"),
        ("99999999999999999999.999999", "3.14159265358979323846"),
    ],
)
def test_shuzi_div_no_intermediate_overflow(value, divisor):
    sql = f"shuzi_div(\"v.amt\", CAST('{divisor}' AS DECIMAL(38, 20)))"
    expected = exact_div_by(value, divisor)
    if len(expected.split(".")[0].lstrip("-")) > 26:
        with pytest.raises(InvalidQueryError):
            _one(sql, value)
    else:
        assert _one(sql, value) == expected


def test_shuzi_div_zero_and_null_are_null():
    assert _one('shuzi_div("v.amt", 0)', "732671655") is None
    assert _one('shuzi_div("v.amt", CAST(0 AS DECIMAL(38, 20)))', "1") is None
    assert _one('shuzi_div("v.amt", NULL)', "1") is None
    assert _one("shuzi_div(NULL, 3)", "1") is None
    assert _one('shuzi_div("v.amt", -7)', "1") == exact_div_by("1", "-7")


def test_shuzi_div_matches_decimal_on_random_scales():
    import random

    rng = random.Random(274)
    for _ in range(60):
        value = f"{'-' if rng.random() < 0.3 else ''}{rng.randint(0, 10**12)}.{rng.randint(0, 10**6):06d}"
        scale = rng.randint(0, 20)
        divisor = f"{rng.randint(1, 10**3)}.{rng.randint(1, 10**scale):0{scale}d}" if scale else "7"
        assert _one(
            f"shuzi_div(\"v.amt\", CAST('{divisor}' AS DECIMAL(38, 20)))", value
        ) == exact_div_by(value, divisor), (value, divisor)
