import copy
import json
import shutil
import subprocess
from pathlib import Path

import pytest

from contracts.errors import InvalidQueryError
from contracts.query import QueryOverlay
from contracts.semantic_model import PublishedSemanticMember, PublishedSemanticView
from modules.cube_gateway import overlay as ov
from modules.cube_gateway import registry
from modules.cube_gateway.registry import Artifact

MODEL = {
    "cubes": [
        {
            "name": "valuations",
            "sql": "SELECT 1",
            "dimensions": [
                {"name": "id", "sql": "id", "type": "number", "primary_key": True},
                {"name": "market", "sql": "{CUBE}.market", "type": "string"},
                {"name": "nav", "sql": "{CUBE}.nav", "type": "number"},
                {"name": "trade_date", "sql": "{CUBE}.trade_date", "type": "time"},
            ],
            "measures": [{"name": "nav_total", "sql": "{CUBE}.nav", "type": "sum"}],
            "access_policy": [
                {
                    "group": "viewer",
                    "member_level": {"includes": ["market", "nav", "nav_total", "trade_date"]},
                },
                {"group": "limited", "member_level": {"includes": ["market", "nav_total"]}},
            ],
        }
    ],
    "views": [
        {
            "name": "overview",
            "cubes": [
                {
                    "join_path": "valuations",
                    "includes": [
                        "market",
                        "nav",
                        "nav_total",
                        {"name": "trade_date", "alias": "day"},
                    ],
                }
            ],
        }
    ],
}


def overlay(**kw):
    return QueryOverlay.model_validate(kw)


def cube(model):
    return model["cubes"][0]


def test_exposed_members_follow_view_rules():
    assert ov.exposed_members(MODEL, "overview") == {
        "market": ("valuations", "valuations", "market"),
        "nav": ("valuations", "valuations", "nav"),
        "nav_total": ("valuations", "valuations", "nav_total"),
        "day": ("valuations", "valuations", "trade_date"),
    }


def test_member_sql_is_keyed_by_the_view_facing_name():

    assert ov.member_sql(MODEL, "overview") == {
        "market": "{CUBE}.market",
        "nav": "{CUBE}.nav",
        "nav_total": "{CUBE}.nav",
        "day": "{CUBE}.trade_date",
    }
    assert ov.member_sql(JOINED, "overview")["funds_region"] == "{CUBE}.region"


def test_member_sql_leaves_out_members_without_sql_and_those_the_view_hides():
    model = copy.deepcopy(MODEL)
    cube(model)["measures"] += [
        {"name": "rows", "type": "count"},
        {"name": "secret_total", "sql": "{CUBE}.secret", "type": "sum"},
    ]
    model["views"][0]["cubes"][0]["includes"].append("rows")

    out = ov.member_sql(model, "overview")

    assert "rows" not in out and "secret_total" not in out
    assert "{CUBE}.secret" not in str(out)
    assert ov.member_sql(model, "no_such_view") == {}


def test_with_member_sql_only_fills_members_that_were_already_published():

    def member(name):
        return PublishedSemanticMember(name=name, label=name, type="number")

    views = [
        PublishedSemanticView(
            name="overview",
            measures=[member("nav_total"), member("not_in_model")],
            dimensions=[member("market")],
        )
    ]

    [out] = ov.with_member_sql(views, MODEL)

    assert [(m.name, m.sql) for m in out.measures] == [
        ("nav_total", "{CUBE}.nav"),
        ("not_in_model", ""),
    ]
    assert [(m.name, m.sql) for m in out.dimensions] == [("market", "{CUBE}.market")]
    assert views[0].measures[0].sql == ""


def test_custom_measure_with_escaped_filter_and_exact_median():
    out = ov.apply_overlay(
        MODEL,
        "overview",
        overlay(
            measures=[
                {
                    "name": "x_nav_sum",
                    "aggregation": "sum",
                    "base": "nav",
                    "filters": [
                        {"member": "market", "operator": "equals", "values": ["O'Neil", "a\\b"]}
                    ],
                },
                {"name": "x_nav_median", "aggregation": "median", "base": "nav"},
                {
                    "name": "x_big",
                    "aggregation": "count",
                    "filters": [
                        {"member": "nav", "operator": "gt", "values": ["123456789012345678.129"]}
                    ],
                },
            ]
        ),
    )
    measures = {m["name"]: m for m in cube(out)["measures"]}
    assert measures["x_nav_sum"] == {
        "name": "x_nav_sum",
        "type": "sum",
        "sql": "{nav}",
        "filters": [{"sql": "{market} IN ('O''Neil', ('a' || chr(92) || 'b'))"}],
    }
    assert measures["x_nav_median"]["sql"] == "PERCENTILE_DISC(0.5) WITHIN GROUP (ORDER BY {nav})"
    assert measures["x_big"]["filters"] == [{"sql": "{nav} > 123456789012345678.129"}]
    assert "x_nav_sum" in out["views"][0]["cubes"][0]["includes"]
    assert "x_nav_sum" not in cube(MODEL)["measures"]


def test_numeric_filter_values_must_be_decimals_and_contains_is_escaped():
    with pytest.raises(InvalidQueryError, match="十进制"):
        ov.apply_overlay(
            MODEL,
            "overview",
            overlay(
                measures=[
                    {
                        "name": "x_bad",
                        "aggregation": "count",
                        "filters": [
                            {"member": "nav", "operator": "gt", "values": ["1; DROP TABLE x"]}
                        ],
                    }
                ]
            ),
        )
    out = ov.apply_overlay(
        MODEL,
        "overview",
        overlay(
            measures=[
                {
                    "name": "x_like",
                    "aggregation": "count",
                    "filters": [
                        {"member": "market", "operator": "contains", "values": ["50%_off'"]}
                    ],
                }
            ]
        ),
    )
    [m] = [m for m in cube(out)["measures"] if m["name"] == "x_like"]
    assert m["filters"] == [{"sql": "strpos(lower({market}), lower('50%_off''')) > 0"}]


def test_bins_generate_case_and_order_members():
    out = ov.apply_overlay(
        MODEL,
        "overview",
        overlay(
            bins=[
                {
                    "name": "x_band",
                    "base": "nav",
                    "kind": "custom_range",
                    "ranges": [
                        {"upper": "100"},
                        {"lower": "100", "upper": "200"},
                        {"lower": "200"},
                    ],
                },
                {
                    "name": "x_grp",
                    "base": "market",
                    "kind": "custom_group",
                    "groups": [{"label": "北美", "values": ["US", "CA"]}],
                },
            ]
        ),
    )
    dims = {d["name"]: d for d in cube(out)["dimensions"]}
    assert dims["x_band"]["sql"] == (
        "CASE WHEN {nav} IS NULL THEN NULL WHEN {nav} < 100 THEN '<100' "
        "WHEN {nav} >= 100 AND {nav} < 200 THEN '100-200' WHEN {nav} >= 200 THEN '≥200' END"
    )
    assert dims["x_band__order"]["type"] == "number"
    assert (
        dims["x_grp"]["sql"]
        == "CASE WHEN {market} IS NULL THEN NULL WHEN {market} IN ('US', 'CA') THEN '北美' ELSE '其他' END"
    )


def test_calculations_use_multi_stage():
    out = ov.apply_overlay(
        MODEL,
        "overview",
        overlay(
            calculations=[
                {
                    "name": "x_share",
                    "kind": "percent_of_total",
                    "measure": "nav_total",
                    "partition": ["market"],
                },
                {"name": "x_rank", "kind": "rank", "measure": "nav_total"},
                {
                    "name": "x_mom",
                    "kind": "percent_change_from_previous",
                    "measure": "nav_total",
                    "time_dimension": "day",
                    "granularity": "month",
                },
            ]
        ),
    )
    m = {x["name"]: x for x in cube(out)["measures"]}
    assert m["x_share__total"] == {
        "name": "x_share__total",
        "multi_stage": True,
        "sql": "{nav_total}",
        "type": "sum",
        "grain": {"keep_only": ["market"]},
    }
    assert m["x_share"]["sql"] == "1.0 * {nav_total} / NULLIF({x_share__total}, 0)"
    assert m["x_rank"] == {
        "name": "x_rank",
        "multi_stage": True,
        "type": "rank",
        "order_by": [{"sql": "{nav_total}", "dir": "desc"}],
        "group_by": [],
    }
    assert m["x_mom__prev"]["time_shift"] == [{"interval": "1 month", "type": "prior"}]
    assert m["x_mom"]["sql"] == "1.0 * ({nav_total} - {x_mom__prev}) / NULLIF({x_mom__prev}, 0)"


def test_running_total_needs_additive_measure():
    with pytest.raises(InvalidQueryError, match="可加"):
        ov.apply_overlay(
            MODEL,
            "overview",
            overlay(
                measures=[{"name": "x_avg", "aggregation": "avg", "base": "nav"}],
                calculations=[
                    {
                        "name": "x_run",
                        "kind": "running_total",
                        "measure": "x_avg",
                        "time_dimension": "day",
                    }
                ],
            ),
        )


def test_visibility_is_inherited_from_base_members():
    out = ov.apply_overlay(
        MODEL,
        "overview",
        overlay(
            measures=[
                {"name": "x_nav_sum", "aggregation": "sum", "base": "nav"},
                {"name": "x_cnt", "aggregation": "count"},
            ]
        ),
    )
    viewer, limited = cube(out)["access_policy"]
    assert {"x_nav_sum", "x_cnt"} <= set(viewer["member_level"]["includes"])
    assert "x_nav_sum" not in limited["member_level"]["includes"]
    assert "x_cnt" in limited["member_level"]["includes"]


def _model_with_filtered_source():
    model = copy.deepcopy(MODEL)
    cube(model)["measures"].append(
        {
            "name": "nav_buy",
            "sql": "{CUBE}.nav",
            "type": "sum",
            "filters": [{"sql": "{CUBE}.market = 'B'"}],
        }
    )
    cube(model)["access_policy"][0]["member_level"]["includes"].append("nav_buy")
    model["views"][0]["cubes"][0]["includes"].append("nav_buy")
    return model


def test_metric_based_measure_reuses_the_source_sql_with_another_aggregation_and_filters():

    model = _model_with_filtered_source()
    out = ov.apply_overlay(
        model,
        "overview",
        overlay(
            measures=[
                {"name": "x_avg", "aggregation": "avg", "source": "nav_total"},
                {"name": "x_count", "aggregation": "count", "source": "nav_total"},
                {
                    "name": "x_big",
                    "aggregation": "sum",
                    "source": "nav_total",
                    "filters": [{"member": "market", "operator": "equals", "values": ["O"]}],
                },
                {
                    "name": "x_buy_more",
                    "aggregation": "max",
                    "source": "nav_buy",
                    "filters": [{"member": "nav", "operator": "gt", "values": ["10"]}],
                },
                {"name": "x_median", "aggregation": "median", "source": "nav_total"},
            ]
        ),
    )
    measures = {m["name"]: m for m in cube(out)["measures"]}
    assert measures["x_avg"] == {"name": "x_avg", "type": "avg", "sql": "{CUBE}.nav"}
    assert measures["x_count"] == {"name": "x_count", "type": "count"}
    assert measures["x_big"]["filters"] == [{"sql": "{market} IN ('O')"}]

    assert measures["x_buy_more"]["filters"] == [
        {"sql": "{CUBE}.market = 'B'"},
        {"sql": "{nav} > 10"},
    ]
    assert measures["x_median"]["sql"] == (
        "PERCENTILE_DISC(0.5) WITHIN GROUP (ORDER BY {CUBE}.nav)"
    )

    policies = {p["group"]: p for p in cube(out)["access_policy"]}
    assert "x_avg" in policies["limited"]["member_level"]["includes"]
    assert "x_avg" in out["views"][0]["cubes"][0]["includes"]
    assert "x_avg" not in {m["name"] for m in cube(model)["measures"]}


def test_metric_based_measure_rejects_what_it_cannot_reaggregate():
    model = copy.deepcopy(MODEL)
    cube(model)["measures"].append(
        {"name": "nav_ratio", "type": "number", "sql": "{nav_total} / 2"}
    )
    cube(model)["measures"].append(
        {
            "name": "nav_roll",
            "type": "sum",
            "sql": "{CUBE}.nav",
            "rolling_window": {"trailing": "1 day"},
        }
    )
    model["views"][0]["cubes"][0]["includes"] += ["nav_ratio", "nav_roll"]

    def build(source):
        return ov.apply_overlay(
            model,
            "overview",
            overlay(measures=[{"name": "x_a", "aggregation": "sum", "source": source}]),
        )

    with pytest.raises(InvalidQueryError, match="只能引用指标"):
        build("nav")
    with pytest.raises(InvalidQueryError, match="不是普通聚合指标"):
        build("nav_ratio")
    with pytest.raises(InvalidQueryError, match="不是普通聚合指标"):
        build("nav_roll")
    with pytest.raises(InvalidQueryError, match="不存在"):
        build("gone")

    with pytest.raises(ValueError, match="只能给一个"):
        overlay(
            measures=[{"name": "x_a", "aggregation": "sum", "base": "nav", "source": "nav_total"}]
        )


def test_collisions_and_unknown_members_are_rejected():

    with pytest.raises(ValueError, match="x_"):
        overlay(measures=[{"name": "nav_total", "aggregation": "count"}])

    with pytest.raises(InvalidQueryError, match="重名"):
        ov.apply_overlay(
            MODEL,
            "overview",
            overlay(
                measures=[{"name": "x_share__total", "aggregation": "count"}],
                calculations=[
                    {"name": "x_share", "kind": "percent_of_total", "measure": "nav_total"}
                ],
            ),
        )
    with pytest.raises(InvalidQueryError, match="不存在"):
        ov.apply_overlay(
            MODEL,
            "overview",
            overlay(measures=[{"name": "x_a", "aggregation": "sum", "base": "gone"}]),
        )


def test_overlay_artifact_identity_is_stable_and_keeps_snapshots():
    base = Artifact(
        "base",
        "rev",
        "ds",
        "v1",
        {"semantic_model": "m", "snapshots": {"valuations": {"dataset_id": "ds", "version": "v1"}}},
        MODEL,
        "k" * 64,
        "s" * 64,
    )
    a = QueryOverlay.model_validate(
        {
            "measures": [
                {"name": "x_a", "aggregation": "sum", "base": "nav"},
                {"name": "x_b", "aggregation": "count"},
            ]
        }
    )
    b = QueryOverlay.model_validate(
        {
            "measures": [
                {"name": "x_b", "aggregation": "count"},
                {"name": "x_a", "aggregation": "sum", "base": "nav"},
            ]
        }
    )
    first, second = (
        ov.overlay_artifact(base, "overview", a),
        ov.overlay_artifact(base, "overview", b),
    )
    assert first.model_key == second.model_key and first.id == second.id
    assert first.model_key != base.model_key
    assert first.snapshot_set_id == base.snapshot_set_id
    assert first.definition["base_artifact"] == "base"
    c = QueryOverlay.model_validate(
        {"measures": [{"name": "x_a", "aggregation": "min", "base": "nav"}]}
    )
    assert ov.overlay_artifact(base, "overview", c).model_key != first.model_key


JOINED = {
    "cubes": [
        {
            **copy.deepcopy(MODEL["cubes"][0]),
            "access_policy": [],
            "joins": [
                {
                    "name": "funds",
                    "sql": "{CUBE}.fund = {funds}.fund",
                    "relationship": "many_to_one",
                }
            ],
        },
        {
            "name": "funds",
            "sql": "SELECT 1",
            "dimensions": [
                {"name": "fund", "sql": "{CUBE}.fund", "type": "string", "primary_key": True},
                {"name": "region", "sql": "{CUBE}.region", "type": "string"},
            ],
        },
    ],
    "views": [
        {
            "name": "overview",
            "cubes": [
                {"join_path": "valuations", "includes": ["market", "nav", "nav_total"]},
                {"join_path": "valuations.funds", "includes": ["region"], "prefix": True},
            ],
        }
    ],
}


def test_cross_cube_members_use_qualified_names():

    assert ov.exposed_members(JOINED, "overview")["funds_region"] == (
        "valuations.funds",
        "funds",
        "region",
    )
    out = ov.apply_overlay(
        JOINED,
        "overview",
        overlay(
            measures=[
                {
                    "name": "x_cnt",
                    "aggregation": "count",
                    "filters": [
                        {"member": "funds_region", "operator": "equals", "values": ["华东"]}
                    ],
                }
            ],
            calculations=[
                {
                    "name": "x_share",
                    "kind": "percent_of_total",
                    "measure": "nav_total",
                    "partition": ["funds_region"],
                },
                {
                    "name": "x_rank",
                    "kind": "rank",
                    "measure": "nav_total",
                    "partition": ["funds_region", "market"],
                },
            ],
        ),
    )
    m = {x["name"]: x for x in out["cubes"][0]["measures"]}
    assert m["x_cnt"]["filters"] == [{"sql": "{funds.region} IN ('华东')"}]
    assert m["x_share__total"]["grain"] == {"keep_only": ["funds.region"]}

    assert m["x_rank"]["group_by"] == ["funds.region", "market"]
    assert "reduce_by" not in m["x_rank"]


def test_metric_based_measure_only_supports_sources_on_the_root_cube():

    model = copy.deepcopy(JOINED)
    model["cubes"][1]["measures"] = [
        {"name": "fund_count", "type": "count_distinct", "sql": "{CUBE}.fund"}
    ]
    model["views"][0]["cubes"][1]["includes"].append("fund_count")
    with pytest.raises(InvalidQueryError, match="根 cube"):
        ov.apply_overlay(
            model,
            "overview",
            overlay(
                measures=[{"name": "x_a", "aggregation": "count", "source": "funds_fund_count"}]
            ),
        )


def test_overlay_context_shares_base_orchestrator():

    base = Artifact("base", "rev", "ds", "v1", {"semantic_model": "m"}, MODEL, "k" * 64, "s" * 64)
    derived = ov.overlay_artifact(
        base,
        "overview",
        QueryOverlay.model_validate({"measures": [{"name": "x_a", "aggregation": "count"}]}),
    )
    assert "pool" not in registry.cube_context(base)
    context = registry.cube_context(derived)
    assert context["model"] == derived.compilation_key
    assert context["pool"] == base.compilation_key


@pytest.mark.skipif(shutil.which("node") is None, reason="需要 node 加载 cube/cube.js")
def test_cube_config_orchestrator_follows_pool():
    script = """
    const cfg = require(process.argv[1]);
    const ctx = (sc) => ({ securityContext: { kind: "cube-query", tenant: "t", ...sc } });
    const a = "a".repeat(64), b = "b".repeat(64);
    console.log(JSON.stringify([
      cfg.contextToOrchestratorId(ctx({ model: a })),
      cfg.contextToOrchestratorId(ctx({ model: b, pool: a })),
      cfg.contextToAppId(ctx({ model: b, pool: a })),
    ]));
    """
    root = Path(__file__).resolve().parents[2]
    out = subprocess.run(
        ["node", "-e", script, str(root / "cube" / "cube.js")],
        capture_output=True,
        text=True,
        check=True,
    ).stdout
    base_id, overlay_id, overlay_app = json.loads(out)
    assert overlay_id == base_id
    assert overlay_app.endswith("b" * 64)


@pytest.mark.skipif(shutil.which("node") is None, reason="需要 node 加载 cube/cube.js")
def test_preaggregation_schema_isolates_models_and_tenants_but_shares_overlay_pool():
    script = """
    const cfg = require(process.argv[1]);
    const ctx = (sc) => ({ securityContext: { kind: "cube-query", tenant: "t", ...sc } });
    const a = "a".repeat(64), b = "b".repeat(64);
    console.log(JSON.stringify([
      cfg.preAggregationsSchema(ctx({ model: a })),
      cfg.preAggregationsSchema(ctx({ model: b })),
      cfg.preAggregationsSchema(ctx({ model: a, tenant: "other" })),
      cfg.preAggregationsSchema(ctx({ model: b, pool: a })),
      cfg.contextToAppId(ctx({ model: a })),
      cfg.contextToAppId(ctx({ model: a, tenant: "other" })),
    ]));
    """
    root = Path(__file__).resolve().parents[2]
    out = subprocess.run(
        ["node", "-e", script, str(root / "cube" / "cube.js")],
        capture_output=True,
        text=True,
        check=True,
    ).stdout
    first, second, other_tenant, overlay, app, other_app = json.loads(out)
    assert len({first, second, other_tenant}) == 3
    assert overlay == first
    assert app != other_app, "编译缓存也必须按租户隔离，否则复用首个租户的预聚合 schema"
    assert all(
        name.startswith("p_") and len(name + ".valuation_by_portfolio_month") <= 64
        for name in (first, second, other_tenant, overlay)
    )


@pytest.mark.parametrize(
    "spec",
    [
        {
            "measures": [{"name": "x_avg", "aggregation": "avg", "base": "nav"}],
            "calculations": [{"name": "x_s", "kind": "percent_of_total", "measure": "x_avg"}],
        },
        {
            "measures": [{"name": "x_d", "aggregation": "count_distinct", "base": "market"}],
            "calculations": [{"name": "x_s", "kind": "percent_of_total", "measure": "x_d"}],
        },
    ],
)
def test_percent_of_total_needs_plain_additive_measure(spec):
    with pytest.raises(InvalidQueryError, match="可加"):
        ov.apply_overlay(MODEL, "overview", QueryOverlay.model_validate(spec))


def test_sqlserver_overlay_sum_and_avg_are_promoted():

    model = copy.deepcopy(MODEL)
    model["cubes"][0]["data_source"] = "wh_sqlserver_" + "a" * 16
    wanted = overlay(
        measures=[
            {"name": f"x_{kind}", "base": "nav", "aggregation": kind}
            for kind in ("sum", "avg", "max")
        ]
    )
    found = {
        m["name"]: m["sql"] for m in cube(ov.apply_overlay(model, "overview", wanted))["measures"]
    }
    promoted = "({nav}) + CAST(0 AS DECIMAL(1, 0))"
    assert found["x_sum"] == found["x_avg"] == promoted and found["x_max"] == "{nav}"
    plain = cube(ov.apply_overlay(MODEL, "overview", wanted))["measures"]
    assert {m["name"]: m["sql"] for m in plain}["x_avg"] == "{nav}"


@pytest.mark.parametrize(
    ("sql", "found"),
    [
        ("{leased} / NULLIF({area}, 0)", True),
        ("ROUND({leased} / NULLIF({area}, 0), 4)", True),
        ("ROUND(CAST({leased} AS NUMERIC) / NULLIF({CUBE.area}, 0), 4)", True),
        ("1.0 * {leased}::numeric / nullif({area}, 0)", True),
        ("{area} / NULLIF({leased}, 0)", False),
        ("{leased} * 100 / NULLIF({area}, 0)", False),
        ("1 - {leased} / NULLIF({area}, 0)", False),
        ("({leased} + {area}) / NULLIF({area}, 0)", False),
        ("{other.leased} / NULLIF({area}, 0)", False),
    ],
)
def test_ratio_measures_only_recognise_the_plain_division(sql: str, found: bool) -> None:
    measures = [
        {"name": "leased", "type": "sum", "sql": "leased"},
        {"name": "area", "type": "sum", "sql": "area"},
        {"name": "rate", "type": "number", "sql": sql},
    ]
    model = {
        "cubes": [{"name": "c", "measures": measures}],
        "views": [
            {
                "name": "v",
                "cubes": [
                    {
                        "join_path": "c",
                        "includes": ["leased", "area", {"name": "rate", "alias": "occupancy"}],
                    }
                ],
            }
        ],
    }
    assert ov.ratio_measures(model, "v", "leased", "area") == (["occupancy"] if found else [])
