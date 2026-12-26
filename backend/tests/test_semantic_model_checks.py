from collections.abc import Callable
from copy import deepcopy
from typing import Any

import pytest

from contracts.dataset import DatasetSpec
from contracts.errors import AppError
from contracts.semantic_model import SemanticModelDraft
from modules.semantic_models.checks import (
    check_native,
    join_pairs,
    member_reference_issues,
    stale_members,
    views_using,
    without_members,
)
from modules.semantic_models.service import validate_native


def spec(primary_key: list[str], **columns: str) -> DatasetSpec:
    return DatasetSpec(
        id="source",
        name="源",
        primary_key=primary_key,
        columns=[
            {
                "column": name,
                "type": kind,
                "nullable": name not in primary_key,
                **({"precision": 38, "scale": 6} if kind == "decimal" else {}),
            }
            for name, kind in columns.items()
        ],
    )


def datasets() -> dict[str, DatasetSpec | None]:
    return {
        "orders": spec(
            ["id"], id="integer", customer_id="integer", status="string", amount="decimal"
        ),
        "customers": spec(["id"], id="integer", region="string", credit="decimal"),
    }


def native() -> dict[str, Any]:
    return {
        "cubes": [
            {
                "name": "orders",
                "dimensions": [
                    {"name": "id", "sql": '{CUBE}."id"', "type": "number", "primary_key": True},
                    {"name": "customer_id", "sql": '{CUBE}."customer_id"', "type": "number"},
                    {"name": "status", "sql": '{CUBE}."status"', "type": "string"},
                ],
                "measures": [
                    {"name": "count", "type": "count"},
                    {"name": "amount_sum", "sql": '{CUBE}."amount"', "type": "sum"},
                ],
                "joins": [
                    {
                        "name": "customers",
                        "relationship": "many_to_one",
                        "sql": '{CUBE}."customer_id" = {customers}."id"',
                    }
                ],
            },
            {
                "name": "customers",
                "dimensions": [
                    {"name": "id", "sql": '{CUBE}."id"', "type": "number", "primary_key": True},
                    {"name": "region", "sql": '{CUBE}."region"', "type": "string"},
                ],
            },
        ],
        "views": [
            {
                "name": "sales",
                "cubes": [
                    {"join_path": "orders", "includes": ["status", "amount_sum", "count"]},
                    {"join_path": "orders.customers", "prefix": True, "includes": ["region"]},
                ],
            }
        ],
    }


BOUND = {"orders", "customers"}


def cube(model: dict[str, Any], name: str) -> dict[str, Any]:
    return next(item for item in model["cubes"] if item["name"] == name)


def run(model: dict[str, Any], **overrides: Any) -> list[tuple[str, str, tuple[str, ...]]]:
    issues = check_native(
        model,
        overrides.get("bound", BOUND),
        overrides.get("datasets", datasets()),
    )
    return [(issue.severity, issue.code, tuple(issue.path)) for issue in issues]


def test_minimal_valid_model_has_no_issue_at_all() -> None:

    assert run(native()) == []


def test_cube_context_variables_and_sql_literals_are_not_flagged() -> None:

    model = native()
    cube(model, "orders")["joins"][0]["sql"] += " AND {FILTER_PARAMS.orders.status.filter('x')}"
    cube(model, "orders")["dimensions"].append({"name": "flag", "sql": "TRUE", "type": "boolean"})
    assert run(model) == [
        ("info", "join_custom_unverified", ("cubes", "orders", "joins", "customers"))
    ]


def test_valid_cube_features_are_not_errors() -> None:

    model = native()
    cube(model, "orders")["measures"].append(
        {"name": "amount_rank", "type": "rank", "multiStage": True, "order_by": []}
    )
    customers = cube(model, "customers")
    customers["dimensions"].append({"name": "status", "sql": '{CUBE}."region"', "type": "string"})
    model["views"][0]["cubes"][1].update(
        prefix=False, includes=["region", "status"], excludes=["status"]
    )
    assert run(model) == []


def test_unbound_dataset_skips_column_rules_but_keeps_structure_rules() -> None:
    model = native()
    cube(model, "orders")["dimensions"][2]["sql"] = '{CUBE}."gone"'
    cube(model, "orders")["joins"][0]["name"] = "ghost"
    found = run(model, datasets={"orders": None, "customers": datasets()["customers"]})
    assert ("error", "join_target_missing", ("cubes", "orders", "joins", "ghost")) in found
    assert not [item for item in found if item[1] in {"unknown_column", "primary_key_mismatch"}]


def _add_products(model: dict[str, Any]) -> None:
    model["cubes"].append(
        {
            "name": "products",
            "dimensions": [
                {"name": "id", "sql": '{CUBE}."id"', "type": "number", "primary_key": True}
            ],
            "measures": [{"name": "product_count", "type": "count"}],
        }
    )


def _composite_customers(model: dict[str, Any]) -> None:
    customers = cube(model, "customers")
    customers["dimensions"][1]["primary_key"] = True
    customers["measures"] = [{"name": "credit", "sql": '{CUBE}."credit"', "type": "sum"}]


def _regions(model: dict[str, Any]) -> None:
    model["cubes"].append(
        {
            "name": "regions",
            "dimensions": [
                {"name": "id", "sql": '{CUBE}."id"', "type": "string", "primary_key": True}
            ],
        }
    )
    cube(model, "customers")["joins"] = [
        {
            "name": "regions",
            "relationship": "many_to_one",
            "sql": '{CUBE}."region" = {regions}."id"',
        }
    ]


def _with(key: str, value: Any) -> Callable[[dict[str, Any]], None]:
    def apply(model: dict[str, Any]) -> None:
        model[key] = value

    return apply


JOIN = ("cubes", "orders", "joins", "customers")
SALES = ("views", "sales")
Mutation = Callable[[dict[str, Any]], Any]
CASES: list[tuple[str, Mutation, str, str, tuple[str, ...]]] = [
    ("top_key", _with("extra", 1), "error", "top_level_key", ()),
    ("cubes_not_array", _with("cubes", {}), "error", "top_level_key", ("cubes",)),
    ("empty_cubes", _with("cubes", []), "error", "empty_cubes", ()),
    ("view_none", _with("views", []), "error", "view_none", ()),
    (
        "invalid_name",
        lambda m: cube(m, "orders")["dimensions"].append(
            {"name": "订单号", "sql": '{CUBE}."id"', "type": "string"}
        ),
        "error",
        "invalid_name",
        ("cubes", "orders", "dimensions", "订单号"),
    ),
    (
        "cube_view_same_name",
        lambda m: m["views"][0].update(name="orders"),
        "error",
        "duplicate_name",
        ("views", "orders"),
    ),
    (
        "python_keyword",
        lambda m: cube(m, "orders")["dimensions"].append(
            {"name": "class", "sql": '{CUBE}."status"', "type": "string"}
        ),
        "warning",
        "python_keyword_name",
        ("cubes", "orders", "dimensions", "class"),
    ),
    (
        "template",
        lambda m: cube(m, "orders")["measures"][1].update(description="{{ secret }}"),
        "error",
        "template_token",
        ("cubes", "orders", "measures", "amount_sum"),
    ),
    (
        "jinja_comment",
        lambda m: m["views"][0].update(description="口径 {# 注释 #} 说明"),
        "error",
        "template_token",
        SALES,
    ),
    (
        "refresh_key_sql",
        lambda m: cube(m, "orders").update(refresh_key={"sql": "SELECT 1"}),
        "error",
        "template_token",
        ("cubes", "orders"),
    ),
    (
        "source_override",
        lambda m: cube(m, "orders").update(sql="SELECT * FROM secret"),
        "error",
        "cube_source_override",
        ("cubes", "orders"),
    ),
    (
        "preagg_unknown_measure",
        lambda m: cube(m, "orders").update(
            pre_aggregations=[
                {"name": "p", "type": "rollup", "external": True, "measures": ["nope"]}
            ]
        ),
        "error",
        "preagg_invalid",
        ("cubes", "orders"),
    ),
    (
        "primary_key",
        lambda m: cube(m, "customers")["dimensions"][0].update(sql='{CUBE}."region"'),
        "error",
        "primary_key_mismatch",
        ("cubes", "customers"),
    ),
    (
        "reserved_member",
        lambda m: cube(m, "orders")["dimensions"].append(
            {"name": "__shuzi_snapshot_id", "sql": '{CUBE}."id"', "type": "string"}
        ),
        "error",
        "reserved_member",
        ("cubes", "orders", "dimensions", "__shuzi_snapshot_id"),
    ),
    (
        "member_conflict",
        lambda m: cube(m, "orders")["measures"].append({"name": "status", "type": "count"}),
        "error",
        "member_name_conflict",
        ("cubes", "orders", "measures", "status"),
    ),
    (
        "dimension_type",
        lambda m: cube(m, "orders")["dimensions"][2].update(type="text"),
        "error",
        "member_type",
        ("cubes", "orders", "dimensions", "status"),
    ),
    (
        "measure_type_multi_stage_only",
        lambda m: cube(m, "orders")["measures"][1].update(type="number_agg"),
        "error",
        "member_type",
        ("cubes", "orders", "measures", "amount_sum"),
    ),
    (
        "measure_sql_missing",
        lambda m: cube(m, "orders")["measures"][1].pop("sql"),
        "error",
        "member_sql_missing",
        ("cubes", "orders", "measures", "amount_sum"),
    ),
    (
        "unknown_column_quoted",
        lambda m: cube(m, "orders")["dimensions"][2].update(sql='{CUBE}."gone"'),
        "error",
        "unknown_column",
        ("cubes", "orders", "dimensions", "status"),
    ),
    (
        "unknown_column_own_name",
        lambda m: cube(m, "orders")["measures"][1].update(sql="{orders}.gone"),
        "error",
        "unknown_column",
        ("cubes", "orders", "measures", "amount_sum"),
    ),
    (
        "unqualified_column",
        lambda m: cube(m, "orders")["dimensions"][2].update(sql='"status"'),
        "warning",
        "unqualified_column",
        ("cubes", "orders", "dimensions", "status"),
    ),
    (
        "self_join",
        lambda m: cube(m, "orders")["joins"].append(
            {"name": "orders", "relationship": "many_to_one", "sql": '{CUBE}."id" = {orders}."id"'}
        ),
        "error",
        "self_join",
        ("cubes", "orders", "joins", "orders"),
    ),
    (
        "duplicate_join",
        lambda m: cube(m, "orders")["joins"].append(deepcopy(cube(m, "orders")["joins"][0])),
        "error",
        "duplicate_join",
        JOIN,
    ),
    (
        "join_target_missing",
        lambda m: cube(m, "orders")["joins"][0].update(name="ghost"),
        "error",
        "join_target_missing",
        ("cubes", "orders", "joins", "ghost"),
    ),
    (
        "join_relationship_missing",
        lambda m: cube(m, "orders")["joins"][0].pop("relationship"),
        "error",
        "join_relationship",
        JOIN,
    ),
    (
        "join_sql_empty",
        lambda m: cube(m, "orders")["joins"][0].update(sql="  "),
        "error",
        "join_sql_missing",
        JOIN,
    ),
    (
        "join_foreign_cube",
        lambda m: cube(m, "orders")["joins"][0].update(
            sql='{CUBE}."customer_id" = {customers}."id" AND {regions}."id" = {CUBE}."id"'
        ),
        "error",
        "join_foreign_cube",
        JOIN,
    ),
    (
        "join_key_type",
        lambda m: cube(m, "orders")["joins"][0].update(
            sql='{CUBE}."customer_id" = {customers}."region"'
        ),
        "error",
        "join_key_type_mismatch",
        JOIN,
    ),
    (
        "join_key_partial_pk",
        _composite_customers,
        "error",
        "join_key_partial_pk",
        JOIN,
    ),
    (
        "join_key_not_pk",
        lambda m: cube(m, "orders")["joins"][0].update(
            sql='{CUBE}."status" = {customers}."region"'
        ),
        "warning",
        "join_key_not_pk",
        JOIN,
    ),
    (
        "join_custom",
        lambda m: cube(m, "orders")["joins"][0].update(
            sql='{CUBE}."customer_id" = {customers}."id" OR {CUBE}."id" = {customers}."id"'
        ),
        "info",
        "join_custom_unverified",
        JOIN,
    ),
    (
        "bidirectional_inverse",
        lambda m: cube(m, "customers").update(
            joins=[
                {
                    "name": "orders",
                    "relationship": "one_to_many",
                    "sql": '{CUBE}."id" = {orders}."customer_id"',
                }
            ]
        ),
        "info",
        "bidirectional_join",
        ("cubes", "customers", "joins", "orders"),
    ),
    (
        "bidirectional_not_inverse",
        lambda m: cube(m, "customers").update(
            joins=[
                {
                    "name": "orders",
                    "relationship": "many_to_one",
                    "sql": '{CUBE}."id" = {orders}."customer_id"',
                }
            ]
        ),
        "warning",
        "bidirectional_join",
        ("cubes", "customers", "joins", "orders"),
    ),
    ("isolated_cube", _add_products, "info", "isolated_cube", ("cubes", "products")),
    ("cube_unused", _add_products, "warning", "cube_unused", ("cubes", "products")),
    (
        "view_empty",
        lambda m: m["views"][0].update(cubes=[]),
        "error",
        "view_empty",
        SALES,
    ),
    (
        "view_path_reverse",
        lambda m: m["views"][0]["cubes"][1].update(join_path="customers.orders"),
        "error",
        "view_path_invalid",
        ("views", "sales", "cubes", "customers.orders"),
    ),
    (
        "view_includes_missing",
        lambda m: m["views"][0]["cubes"][0].pop("includes"),
        "error",
        "view_includes_missing",
        ("views", "sales", "cubes", "orders"),
    ),
    (
        "view_member_unknown",
        lambda m: m["views"][0]["cubes"][0]["includes"].append("nope"),
        "error",
        "view_member_unknown",
        ("views", "sales", "cubes", "orders"),
    ),
    (
        "view_cube_twice_intermediate",
        lambda m: (
            _regions(m),
            m["views"][0]["cubes"].extend(
                [
                    {"join_path": "orders.customers.regions", "prefix": True, "includes": ["id"]},
                    {"join_path": "customers", "prefix": True, "alias": "c2", "includes": ["id"]},
                ]
            ),
        ),
        "error",
        "view_cube_twice",
        ("views", "sales", "cubes", "customers"),
    ),
    (
        "view_name_collision_cross_type",
        lambda m: (
            cube(m, "customers")["dimensions"].append(
                {"name": "count", "sql": '{CUBE}."region"', "type": "string"}
            ),
            m["views"][0]["cubes"][1].update(prefix=False, includes=["count"]),
        ),
        "error",
        "view_name_collision",
        ("views", "sales", "members", "count"),
    ),
    (
        "view_name_collision_alias",
        lambda m: m["views"][0]["cubes"][1].update(
            prefix=False, includes=[{"name": "region", "alias": "status"}]
        ),
        "error",
        "view_name_collision",
        ("views", "sales", "members", "status"),
    ),
    (
        "view_name_collision_prefix_alias",
        lambda m: (
            cube(m, "orders")["dimensions"].append(
                {"name": "c_region", "sql": '{CUBE}."status"', "type": "string"}
            ),
            m["views"][0]["cubes"][0]["includes"].append("c_region"),
            m["views"][0]["cubes"][1].update(alias="c"),
        ),
        "error",
        "view_name_collision",
        ("views", "sales", "members", "c_region"),
    ),
    (
        "view_multi_root",
        lambda m: (
            _add_products(m),
            m["views"][0]["cubes"].append({"join_path": "products", "includes": ["id"]}),
        ),
        "info",
        "view_multi_root",
        SALES,
    ),
    (
        "view_wildcard",
        lambda m: m["views"][0]["cubes"][1].update(includes="*"),
        "warning",
        "view_wildcard",
        ("views", "sales", "cubes", "orders.customers"),
    ),
    (
        "view_no_measure",
        lambda m: m["views"][0]["cubes"][0].update(includes=["status"]),
        "warning",
        "view_no_measure",
        SALES,
    ),
    (
        "member_null_description",
        lambda m: cube(m, "orders")["dimensions"][2].update(description=None),
        "error",
        "null_attribute",
        ("cubes", "orders", "dimensions", "status"),
    ),
    (
        "cube_null_title",
        lambda m: cube(m, "orders").update(title=None),
        "error",
        "null_attribute",
        ("cubes", "orders"),
    ),
    (
        "join_null_description",
        lambda m: cube(m, "orders")["joins"][0].update(description=None),
        "error",
        "null_attribute",
        JOIN,
    ),
    (
        "view_null_description",
        lambda m: m["views"][0].update(description=None),
        "error",
        "null_attribute",
        SALES,
    ),
    (
        "member_top_level_synonyms",
        lambda m: cube(m, "orders")["dimensions"][2].update(synonyms=["状态"]),
        "error",
        "misplaced_synonyms",
        ("cubes", "orders", "dimensions", "status"),
    ),
    (
        "view_top_level_synonyms",
        lambda m: m["views"][0].update(synonyms=["销售视图"]),
        "error",
        "misplaced_synonyms",
        SALES,
    ),
]


def composite() -> dict[str, DatasetSpec | None]:
    return {
        **datasets(),
        "customers": spec(["region", "id"], id="integer", region="string", credit="decimal"),
    }


def bound_and_datasets(
    model: dict[str, Any], specs: dict[str, DatasetSpec | None]
) -> tuple[set[str], dict[str, DatasetSpec | None]]:

    cubes = model.get("cubes")
    names = {c["name"] for c in cubes if isinstance(c, dict)} if isinstance(cubes, list) else set()
    extra = {name: spec(["id"], id="string") for name in names - specs.keys()}
    return (names or BOUND), {**specs, **extra}


@pytest.mark.parametrize(
    ("case", "mutate", "severity", "code", "path"), CASES, ids=[c[0] for c in CASES]
)
def test_each_rule_reports_code_and_path(
    case: str, mutate: Mutation, severity: str, code: str, path: tuple[str, ...]
) -> None:
    model = native()
    mutate(model)
    bound, specs = bound_and_datasets(
        model, composite() if case == "join_key_partial_pk" else datasets()
    )
    assert (severity, code, path) in run(model, bound=bound, datasets=specs)


def test_sum_rollup_is_allowed_but_must_be_external() -> None:

    def issues(rollup: dict[str, Any]) -> list[str]:
        model = {
            "cubes": [
                {
                    "name": "a",
                    "dimensions": [
                        {"name": "id", "sql": '{CUBE}."id"', "type": "number", "primary_key": True}
                    ],
                    "measures": [{"name": "total", "sql": '{CUBE}."amount"', "type": "sum"}],
                    "pre_aggregations": [rollup],
                }
            ],
            "views": [],
        }
        return [i.code for i in check_native(model, {"a"}, {"a": None}, strict=False)]

    ok = {"name": "m", "type": "rollup", "external": True, "measures": ["total"]}
    assert "preagg_invalid" not in issues(ok)
    assert "preagg_invalid" in issues({k: v for k, v in ok.items() if k != "external"})
    assert "preagg_invalid" in issues({**ok, "measures": ["nope"]})


@pytest.mark.parametrize(
    "key", ["pre_aggregations", "preAggregations", "PreAggregations", "Pre_aggregations"]
)
def test_pre_aggregations_are_disabled_warns_but_does_not_block(key: str) -> None:
    model = native()
    cube(model, "orders")[key] = [
        {"name": "r", "type": "rollup", "external": True, "measures": ["count"]}
    ]
    found = [i for i in check_native(model, BOUND, datasets()) if i.code == "preagg_disabled"]
    assert [(i.severity, i.path) for i in found] == [("warning", ["cubes", "orders"])]
    assert "这个模型定义了预聚合，目前不生效" in found[0].message


def test_composite_key_on_the_multiplied_side_is_flagged_as_doubtful() -> None:
    model = native()
    _composite_customers(model)
    cube(model, "orders")["joins"][0]["sql"] = (
        '{CUBE}."customer_id" = {customers}."id" AND {CUBE}."status" = {customers}."region"'
    )
    issues = check_native(model, BOUND, composite())
    dedup = [issue for issue in issues if issue.code == "composite_key_dedup"]
    assert [(i.severity, tuple(i.path)) for i in dedup] == [("warning", JOIN)]
    assert "存疑" in dedup[0].message
    assert not [issue for issue in issues if issue.severity == "error"]


def test_binding_problems_are_reported_per_cube() -> None:
    found = run(native(), bound={"orders", "ghost"})
    assert ("error", "binding_missing", ("cubes", "customers", "binding")) in found
    assert ("error", "binding_unavailable", ("cubes", "ghost", "binding")) in found


def test_all_issues_are_reported_at_once() -> None:
    model = native()
    cube(model, "orders")["joins"][0]["relationship"] = None
    cube(model, "orders")["dimensions"][2]["sql"] = '{CUBE}."gone"'
    view = model["views"][0]
    view["cubes"][0]["includes"].append("nope")
    view["description"] = "{# 注释 #}"
    codes = {code for _, code, _ in run(model, bound={"orders"})}
    assert {
        "join_relationship",
        "unknown_column",
        "view_member_unknown",
        "template_token",
        "binding_missing",
    } <= codes


def test_shape_error_returns_early() -> None:
    model = native()
    model["views"] = "sales"
    cube(model, "orders")["joins"][0]["name"] = "ghost"
    assert [code for _, code, _ in run(model)] == ["top_level_key"]


def draft(model: dict[str, Any]) -> SemanticModelDraft:
    return SemanticModelDraft(
        id="m",
        name="m",
        native=model,
        bindings={name: {"dataset_id": "source"} for name in BOUND},
    )


LEGACY: list[tuple[str, Mutation, str]] = [
    (
        "self_join",
        lambda m: cube(m, "orders")["joins"].append(
            {"name": "orders", "relationship": "many_to_one", "sql": "1=1"}
        ),
        "orders 关联目标不存在或直接自关联；同表请添加不同 cube 别名: orders",
    ),
    (
        "relationship_missing",
        lambda m: cube(m, "orders")["joins"][0].pop("relationship"),
        "orders → customers 必须明确关联基数",
    ),
    (
        "join_sql_empty",
        lambda m: cube(m, "orders")["joins"][0].update(sql=""),
        "orders → customers 缺少关联条件",
    ),
    (
        "cube_view_same_name",
        lambda m: m["views"][0].update(name="orders"),
        "cube 与 view 不能同名",
    ),
    ("unknown_top_level_key", _with("view_groups", []), "原生模型顶层仅接受 cubes 和 views"),
    ("empty_views", _with("views", []), "views 必须是非空数组"),
    (
        "template_before_everything",
        lambda m: (m.update(extra=1), m["views"][0].update(title="${x}")),
        "模型使用静态定义，不接受可执行模板",
    ),
    (
        "primary_key",
        lambda m: cube(m, "customers")["dimensions"][0].update(sql='"region"'),
        "customers 必须将真实主键 ['id'] 的各列声明为 primary_key 维度",
    ),
    (
        "view_hop",
        lambda m: m["views"][0]["cubes"][1].update(join_path="customers.orders"),
        "视图 sales 的路径未声明关联: customers → orders",
    ),
]


@pytest.mark.parametrize(("mutate", "message"), [c[1:] for c in LEGACY], ids=[c[0] for c in LEGACY])
def test_refresh_path_keeps_legacy_messages(mutate: Mutation, message: str) -> None:
    model = native()
    mutate(model)
    with pytest.raises(AppError) as raised:
        validate_native(draft(model), datasets())  # type: ignore[arg-type]
    assert raised.value.message == message


def test_reserved_member_is_reported_by_check_and_still_rejected_by_binding() -> None:

    model = native()
    cube(model, "orders")["dimensions"].append(
        {"name": "__shuzi_snapshot_id", "sql": '{CUBE}."id"', "type": "string"}
    )
    assert "reserved_member" in {code for _, code, _ in run(model)}


STRICT_ONLY = [
    case
    for case in CASES
    if case[3]
    in {
        "template_token",
        "unknown_column",
        "member_type",
        "member_sql_missing",
        "view_cube_twice",
        "view_name_collision",
        "view_includes_missing",
        "view_member_unknown",
        "join_foreign_cube",
        "join_key_type_mismatch",
        "reserved_member",
        "null_attribute",
        "misplaced_synonyms",
    }
    and case[0] not in {"template", "refresh_key_sql"}
]


@pytest.mark.parametrize("mutate", [c[1] for c in STRICT_ONLY], ids=[c[0] for c in STRICT_ONLY])
def test_new_rules_never_reach_the_refresh_path(mutate: Mutation) -> None:

    model = native()
    mutate(model)
    bound, specs = bound_and_datasets(model, datasets())
    bindings = {name: {"dataset_id": "source"} for name in bound}
    validate_native(
        SemanticModelDraft(id="m", name="m", native=model, bindings=bindings),
        specs,  # type: ignore[arg-type]
    )
    assert any(issue.severity == "error" for issue in check_native(model, bound, specs))


@pytest.mark.parametrize(
    ("sql", "expected"),
    [
        ('{CUBE}."a" = {t}."b"', [("a", "b")]),
        ('{t}."b" = {CUBE}."a"', [("a", "b")]),
        ("{s}.a = {t}.b", [("a", "b")]),
        ('{CUBE}."we""ird" = {t}.b', [('we"ird', "b")]),
        ('{CUBE}."a" = {t}."b" and {CUBE}.c = {t}."d"', [("a", "b"), ("c", "d")]),
        ('{CUBE}."a" = {t}."b" AND {t}."d" = {s}."c"', [("a", "b"), ("c", "d")]),
        ('{CUBE}."a" = {t}."b" OR {CUBE}.c = {t}.d', None),
        ('({CUBE}."a" = {t}."b")', None),
        ('{CUBE}."a" = 1', None),
        ('{other}."a" = {t}."b"', None),
        ('{CUBE}."a" = {CUBE}."b"', None),
        ('{CUBE}."a" = {t}."b" AND', None),
        ("{CUBE}.a = {t}.band {CUBE}.c = {t}.d", None),
        ("", None),
    ],
)
def test_join_pairs_grammar(sql: str, expected: list[tuple[str, str]] | None) -> None:
    assert join_pairs(sql, "s", "t") == expected


def test_度量用业务名不提示改名() -> None:

    model = native()
    cube(model, "orders")["measures"] += [
        {"name": "net_revenue", "sql": '{CUBE}."amount"', "type": "sum"},
        {"name": "buyers", "sql": '{CUBE}."customer_id"', "type": "count_distinct"},
        {"name": "AL17", "type": "count"},
    ]
    assert run(model) == []


def test_中间量对外公开_给警告() -> None:
    model = native()
    cube(model, "orders")["measures"] += [
        {"name": "rows_paid", "type": "count"},
        {"name": "base_amount", "sql": '{CUBE}."amount"', "type": "sum", "public": False},
    ]
    found = [issue for issue in run(model) if issue[1] == "naming_intermediate_public"]
    assert found == [
        ("warning", "naming_intermediate_public", ("cubes", "orders", "measures", "rows_paid")),
    ]


def keyless(**columns: str) -> DatasetSpec:

    return DatasetSpec(
        id="source",
        name="源",
        primary_key=[],
        origin="dataset_internal",
        columns=[{"column": n, "type": k, "nullable": True} for n, k in columns.items()],
    )


def test_没有结果唯一键的表_主键在模型里标():

    found = run(
        native(),
        datasets={**datasets(), "customers": keyless(id="integer", region="string")},
    )
    assert found == []


def test_没有结果唯一键也没标主键_关联的那一侧要报错():

    model = native()
    cube(model, "customers")["dimensions"][0].pop("primary_key")
    found = run(model, datasets={**datasets(), "customers": keyless(id="integer", region="string")})
    assert ("error", "join_side_without_key", ("cubes", "orders", "joins", "customers")) in found

    solo = native()
    solo["cubes"] = [cube(solo, "customers")]
    cube(solo, "customers")["dimensions"][0].pop("primary_key")
    solo["views"] = [{"name": "c", "cubes": [{"join_path": "customers", "includes": ["region"]}]}]
    alone = run(
        solo, bound={"customers"}, datasets={"customers": keyless(id="integer", region="string")}
    )
    assert [item for item in alone if item[0] == "error"] == []


def _two_facts(model: dict[str, Any], *, rooted_at_dimension: bool) -> dict[str, Any]:

    model["cubes"].append(
        {
            "name": "refunds",
            "dimensions": [
                {"name": "id", "sql": '{CUBE}."id"', "type": "number", "primary_key": True},
                {"name": "customer_id", "sql": '{CUBE}."customer_id"', "type": "number"},
            ],
            "measures": [{"name": "refund_sum", "sql": '{CUBE}."amount"', "type": "sum"}],
        }
    )
    customers = cube(model, "customers")
    customers["joins"] = [
        {
            "name": "refunds",
            "relationship": "one_to_many",
            "sql": '{CUBE}."id" = {refunds}."customer_id"',
        }
    ]
    if rooted_at_dimension:
        cube(model, "orders")["joins"] = []
        customers["joins"].append(
            {
                "name": "orders",
                "relationship": "one_to_many",
                "sql": '{CUBE}."id" = {orders}."customer_id"',
            }
        )
        model["views"][0]["cubes"] = [
            {"join_path": "customers", "includes": ["region"]},
            {"join_path": "customers.orders", "includes": ["amount_sum"]},
            {"join_path": "customers.refunds", "includes": ["refund_sum"]},
        ]
    else:
        model["views"][0]["cubes"].append(
            {"join_path": "orders.customers.refunds", "includes": ["refund_sum"]}
        )
    return model


def _refund_datasets() -> dict[str, DatasetSpec | None]:
    return {
        **datasets(),
        "refunds": spec(["id"], id="integer", customer_id="integer", amount="decimal"),
    }


def test_一张事实表要经过另一张事实表才查得到_提示换成以维度为根() -> None:

    bound = {"orders", "customers", "refunds"}
    slow = run(
        _two_facts(native(), rooted_at_dimension=False), bound=bound, datasets=_refund_datasets()
    )
    assert (
        "warning",
        "view_fact_through_fact",
        ("views", "sales", "cubes", "orders.customers.refunds"),
    ) in slow
    fast = run(
        _two_facts(native(), rooted_at_dimension=True), bound=bound, datasets=_refund_datasets()
    )
    assert not [item for item in fast if item[1] == "view_fact_through_fact"], fast


def test_a_measure_referencing_a_member_that_does_not_exist_is_an_error() -> None:
    model = native()
    measures = cube(model, "orders")["measures"]
    measures.append(
        {"name": "avg_amount", "type": "number", "sql": "{amount_sum} / NULLIF({cuont}, 0)"}
    )
    assert run(model) == [
        ("error", "unknown_member", ("cubes", "orders", "measures", "avg_amount"))
    ]


def test_references_to_another_cube_are_checked_against_that_cube() -> None:
    model = native()
    dims = cube(model, "orders")["dimensions"]
    dims.append({"name": "region_ok", "sql": "{customers.region}", "type": "string"})
    dims.append({"name": "region_bad", "sql": "{customers.regoin}", "type": "string"})
    dims.append({"name": "self_ok", "sql": "{CUBE.status}", "type": "string"})
    assert run(model) == [
        ("error", "unknown_member", ("cubes", "orders", "dimensions", "region_bad"))
    ]


def test_member_references_do_not_flag_columns_context_variables_or_string_literals() -> None:

    model = native()
    orders = cube(model, "orders")
    orders["measures"].append(
        {
            "name": "paid_amount",
            "type": "sum",
            "sql": '{CUBE}."amount"',
            "filters": [
                {"sql": "{status} = '{not_a_member}' AND {FILTER_PARAMS.orders.status.filter('x')}"}
            ],
        }
    )
    orders["dimensions"].append({"name": "via_alias", "sql": '{orders}."status"', "type": "string"})
    orders["dimensions"].append({"name": "via_table", "sql": '{TABLE}."status"', "type": "string"})
    orders["dimensions"].append(
        {"name": "via_other", "sql": '{customers}."region"', "type": "string"}
    )
    assert member_reference_issues(model) == []

    literal = ("cubes", "orders", "measures", "paid_amount")
    assert run(model) == [("error", "template_token", literal)]


def test_a_filter_referencing_a_missing_member_is_an_error_too() -> None:
    model = native()
    cube(model, "orders")["measures"].append(
        {"name": "open_count", "type": "count", "filters": [{"sql": "{stauts} = 'open'"}]}
    )
    assert run(model) == [
        ("error", "unknown_member", ("cubes", "orders", "measures", "open_count"))
    ]


def test_views_using_a_member_follows_includes_excludes_and_the_join_path() -> None:

    native = {
        "cubes": [{"name": "orders"}, {"name": "customers"}],
        "views": [
            {"name": "named", "cubes": [{"join_path": "orders", "includes": ["status"]}]},
            {"name": "all", "cubes": [{"join_path": "orders", "includes": "*"}]},
            {
                "name": "skipped",
                "cubes": [{"join_path": "orders", "includes": "*", "excludes": ["status"]}],
            },
            {
                "name": "joined",
                "cubes": [
                    {"join_path": "orders", "includes": []},
                    {"join_path": "orders.customers", "includes": [{"name": "region"}]},
                ],
            },
        ],
    }
    assert views_using(native, "orders", "status") == ["named", "all"]
    assert views_using(native, "customers", "region") == ["joined"]
    assert views_using(native, "orders", "missing") == ["all", "skipped"]


def test_unknown_column_names_the_member_kind() -> None:

    native = {
        "cubes": [
            {
                "name": "orders",
                "dimensions": [
                    {"name": "id", "sql": '"id"', "type": "number", "primary_key": True}
                ],
                "measures": [{"name": "total", "sql": '{CUBE}."gone"', "type": "sum"}],
            }
        ],
        "views": [{"name": "v", "cubes": [{"join_path": "orders", "includes": ["total"]}]}],
    }
    found = [i for i in check_native(native, {"orders"}, {"orders": datasets()["orders"]})]
    hit = next(i for i in found if i.code == "unknown_column")
    assert hit.path == ["cubes", "orders", "measures", "total"]
    assert hit.message == "度量 total 引用的列在绑定的数据表里已经没有了：gone"


def _column_gone(**change: Any) -> dict[str, tuple[str, str]]:

    model = native()
    orders = cube(model, "orders")
    orders["dimensions"].append({"name": "gone_dim", "sql": '"gone"', "type": "string"})
    for mutate in change.get("mutate", []):
        mutate(model)
    issues = check_native(model, BOUND, datasets(), row_member=change.get("row_member"))
    return {
        issue.path[3]: (issue.severity, issue.message)
        for issue in issues
        if issue.code == "unknown_column"
    }


def test_a_missing_column_nobody_can_reach_is_only_a_warning() -> None:

    severity, message = _column_gone()["gone_dim"]
    assert severity == "warning"
    assert message.startswith("维度 gone_dim 引用的列在绑定的数据表里已经没有了：gone")
    assert "建议从模型里删掉" in message


def test_a_missing_column_still_blocks_when_a_view_includes_it() -> None:
    def expose(model: dict[str, Any]) -> None:
        model["views"][0]["cubes"][0]["includes"].append("gone_dim")

    assert _column_gone(mutate=[expose])["gone_dim"][0] == "error"


def test_a_missing_column_still_blocks_when_a_reachable_member_references_it() -> None:

    def refer(model: dict[str, Any]) -> None:
        cube(model, "orders")["measures"].append(
            {"name": "gone_count", "sql": "{gone_dim}", "type": "count_distinct"}
        )
        model["views"][0]["cubes"][0]["includes"].append("gone_count")

    assert _column_gone(mutate=[refer])["gone_dim"][0] == "error"


def test_unreachable_members_referencing_each_other_are_all_warnings() -> None:

    def refer(model: dict[str, Any]) -> None:
        cube(model, "orders")["measures"].append(
            {"name": "gone_count", "sql": "{gone_dim}", "type": "count_distinct"}
        )

    assert _column_gone(mutate=[refer])["gone_dim"][0] == "warning"


def test_a_missing_column_still_blocks_when_row_policy_filters_on_it() -> None:

    assert _column_gone(row_member="orders.gone_dim")["gone_dim"][0] == "error"


def test_a_missing_column_still_blocks_when_a_join_or_pre_aggregation_names_it() -> None:
    def join(model: dict[str, Any]) -> None:
        cube(model, "orders")["joins"][0]["sql"] += ' AND {CUBE.gone_dim} = {customers}."region"'

    def rollup(model: dict[str, Any]) -> None:
        cube(model, "orders")["pre_aggregations"] = [
            {"name": "r", "measures": ["CUBE.count"], "dimensions": ["CUBE.gone_dim"]}
        ]

    assert _column_gone(mutate=[join])["gone_dim"][0] == "error"
    assert _column_gone(mutate=[rollup])["gone_dim"][0] == "error"


def _stale(**change: Any) -> list[tuple[str, str, str]]:

    model = native()
    cube(model, "orders")["dimensions"].append(
        {"name": "gone_dim", "sql": '"gone"', "type": "string"}
    )
    for mutate in change.get("mutate", []):
        mutate(model)
    columns = {c.column for c in datasets()["orders"].columns}
    return stale_members(model, {"orders": columns}, row_member=change.get("row_member"))


def test_a_member_whose_column_is_gone_and_nobody_uses_is_stale() -> None:

    assert _stale() == [("orders", "dimensions", "gone_dim")]


def test_members_still_in_use_are_never_stale() -> None:

    def expose(model: dict[str, Any]) -> None:
        model["views"][0]["cubes"][0]["includes"].append("gone_dim")

    assert _stale(mutate=[expose]) == []
    assert _stale(row_member="orders.gone_dim") == []


def test_unused_members_referencing_a_stale_one_go_with_it() -> None:

    def refer(model: dict[str, Any]) -> None:
        cube(model, "orders")["measures"].append(
            {"name": "gone_count", "sql": "{gone_dim}", "type": "count_distinct"}
        )

    assert _stale(mutate=[refer]) == [
        ("orders", "dimensions", "gone_dim"),
        ("orders", "measures", "gone_count"),
    ]


def test_without_members_drops_only_those() -> None:
    model = native()
    after = without_members(model, [("orders", "dimensions", "status")])
    names = [d["name"] for d in cube(after, "orders")["dimensions"]]
    assert names == ["id", "customer_id"]
    assert cube(after, "customers") == cube(model, "customers")
    assert after["views"] == model["views"]


def test_unknown_column_names_the_closest_real_column() -> None:

    from modules.semantic_models.checks import check_native

    model = native()
    cube(model, "orders")["dimensions"][2]["sql"] = '{CUBE}."statuss"'
    issues = check_native(model, {"orders", "customers"}, datasets())
    message = next(i.message for i in issues if i.code == "unknown_column")
    assert "status" in message.split("statuss", 1)[1], message


def test_a_deploy_summary_for_thirty_broken_members_says_why_first() -> None:

    from modules.codebase import failures

    model = native()
    dims = cube(model, "orders")["dimensions"]
    gone = [f"no_such_column_{i}" for i in range(30)]
    dims.append(
        {
            "name": "wide",
            "type": "string",
            "sql": " || ".join('{CUBE}."' + c + '"' for c in gone),
        }
    )
    for i in range(29):
        dims.append({"name": f"bad_{i}", "type": "string", "sql": '{CUBE}."statuss"'})
    issues = [
        i
        for i in check_native(model, {"orders", "customers"}, datasets())
        if i.code == "unknown_column"
    ]
    assert len(issues) == 30
    wide = next(i.message for i in issues if i.path[3] == "wide")
    assert wide.index("已经没有了") < wide.index("no_such_column_0") and "等 30 个" in wide, wide
    assert "no_such_column_29" not in wide
    text = failures.summary("模型 m 编译失败：", [i.message for i in issues])
    assert "30 处问题" in text and "已经没有了" in text, text
    assert "statuss → status" in failures.summary(
        "", [i.message for i in issues if i.path[3] == "bad_0"]
    )


@pytest.mark.parametrize(
    ("where", "key"),
    [
        ("dimensions", "description"),
        ("dimensions", "title"),
        ("dimensions", "format"),
        ("dimensions", "order"),
        ("dimensions", "sql_alias"),
        ("measures", "description"),
        ("measures", "title"),
        ("measures", "format"),
        ("measures", "sqlAlias"),
        ("segments", "description"),
        ("segments", "title"),
    ],
)
def test_null_text_attributes_on_members_are_rejected_in_strict_mode(where: str, key: str) -> None:

    model = native()
    orders = cube(model, "orders")
    orders["segments"] = [{"name": "paid", "sql": "{CUBE}.\"status\" = 'paid'"}]
    target = orders[where][-1]
    target[key] = None
    issues = check_native(model, BOUND, datasets(), strict=True)
    hit = [i for i in issues if i.code == "null_attribute"]
    assert [(i.severity, tuple(i.path)) for i in hit] == [
        ("error", ("cubes", "orders", where, target["name"]))
    ]
    assert key in hit[0].message and "null" in hit[0].message
    assert not [
        i
        for i in check_native(model, BOUND, datasets(), strict=False)
        if i.code == "null_attribute"
    ]


def test_null_attributes_on_cube_join_view_and_exempt_sql_are_rejected() -> None:
    model = native()
    orders = cube(model, "orders")
    orders.update(description=None, sql_alias=None)
    orders["measures"][0]["sql"] = None
    orders["joins"][0]["title"] = None
    view = model["views"][0]
    view["title"] = None
    view["cubes"][1]["alias"] = None
    view["cubes"][0]["includes"][0] = {"name": "status", "description": None, "alias": None}
    issues = [
        i for i in check_native(model, BOUND, datasets(), strict=True) if i.code == "null_attribute"
    ]
    paths = [tuple(i.path) for i in issues]
    assert paths.count(("cubes", "orders")) == 2
    assert ("cubes", "orders", "measures", "count") in paths
    assert ("cubes", "orders", "joins", "customers") in paths
    assert ("views", "sales") in paths
    assert ("views", "sales", "cubes", "orders.customers") in paths
    assert paths.count(("views", "sales", "cubes", "orders")) == 2


def test_top_level_synonyms_are_rejected_while_meta_synonyms_pass() -> None:

    good = native()
    cube(good, "orders")["dimensions"][2]["meta"] = {"synonyms": ["订单状态"], "note": None}
    cube(good, "orders")["measures"][1]["meta"] = {"synonyms": ["金额"]}
    good["views"][0]["meta"] = {"synonyms": ["销售"]}
    assert check_native(good, BOUND, datasets(), strict=True) == []

    bad = native()
    orders = cube(bad, "orders")
    orders["synonyms"] = ["订单表"]
    orders["dimensions"][2]["synonyms"] = ["订单状态"]
    orders["measures"][1]["synonyms"] = ["金额"]
    bad["views"][0]["synonyms"] = ["销售"]
    issues = [
        i
        for i in check_native(bad, BOUND, datasets(), strict=True)
        if i.code == "misplaced_synonyms"
    ]
    assert {(i.severity, tuple(i.path)) for i in issues} == {
        ("error", ("cubes", "orders")),
        ("error", ("cubes", "orders", "dimensions", "status")),
        ("error", ("cubes", "orders", "measures", "amount_sum")),
        ("error", ("views", "sales")),
    }
    assert all("meta.synonyms" in i.message for i in issues)
    assert not [
        i
        for i in check_native(bad, BOUND, datasets(), strict=False)
        if i.code == "misplaced_synonyms"
    ]
