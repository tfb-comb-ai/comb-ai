import pytest

from contracts.errors import ForbiddenError
from contracts.semantic_model import SemanticModelDraft
from modules.governance.tokens import Principal


def draft(sql, **member):
    return SemanticModelDraft(
        id="safe_model",
        name="Safe model",
        native={
            "cubes": [
                {
                    "name": "Orders",
                    "dimensions": [{"name": "value", "type": "number", "sql": sql, **member}],
                }
            ],
            "views": [],
        },
    )


@pytest.mark.parametrize(
    "sql",
    [
        '{CUBE}."amount"',
        "{Orders.value} / NULLIF({CUBE}.total, 0)",
        "CASE WHEN {CUBE}.amount > 10 THEN 1 ELSE 0 END",
        "COALESCE({CUBE}.amount, 0)",
        "CAST({CUBE}.id AS TEXT)",
        "DATE_TRUNC('month', {CUBE}.created_at)",
        "COUNT(*)",
        "SUM({CUBE}.amount)",
        "EXTRACT(YEAR FROM {CUBE}.created_at)",
        "DATE_PART('month', {CUBE}.created_at)",
        "TO_CHAR({CUBE}.created_at, 'YYYY-MM')",
        "SUBSTRING({CUBE}.code, 1, 4) || '-' || TRIM({CUBE}.name)",
        "{CUBE}.created_at + INTERVAL '1 day'",
        "LPAD(CAST({CUBE}.month AS TEXT), 2, '0')",
        "ROUND(SQRT(POWER({CUBE}.amount, 2)), 2)",
        "SUM(CASE WHEN SPLIT_PART({CUBE}.code, '-', 1) = 'A' THEN {CUBE}.amount END)",
        "STRING_AGG({CUBE}.name, ',')",
        "TO_DATE({CUBE}.day, 'YYYYMMDD') <= CURRENT_DATE",
        "SUM(CASE WHEN {CUBE}.amount > 0 AND {CUBE}.status = 'paid' THEN {CUBE}.amount END)",
        "COUNT(CASE WHEN {CUBE}.a = 1 OR NOT {CUBE}.b IS NULL THEN 1 END)",
        "{CUBE}.region IN ('东', '西') AND {CUBE}.amount BETWEEN 1 AND 10",
        "{CUBE}.status IS DISTINCT FROM 'x'",
        "SUM(CASE WHEN {CUBE}.a IS NOT DISTINCT FROM {CUBE}.b THEN {CUBE}.amount END)",
    ],
)
def test_safe_scalar_expressions_remain_delegable(sql):
    from modules.governance.native_sql import require_safe_publication

    require_safe_publication(
        Principal(actor_type="user", actor_id="builder", role="viewer"), draft(sql)
    )


@pytest.mark.parametrize(
    "sql",
    [
        "(SELECT secret FROM unauthorized_table LIMIT 1)",
        "EXISTS(SELECT 1 FROM unauthorized_table)",
        "pg_read_file('/etc/passwd')",
        "pg_sleep(10)",
        "custom_function({CUBE}.amount)",
        "pg_catalog.lower({CUBE}.amount)",
        "1; SELECT secret FROM unauthorized_table",
        "CAST('unauthorized_table' AS regclass)",
        "{OTHER}.secret",
        "{FILTER_PARAMS.Orders.value.filter('secret')}",
        "'{Orders.value}'",
        '"{CUBE}".amount',
        "1 -- {Orders.value}",
        "'{Orders.value}' || __delegated_reference_0__",
        "{CUBE}.amount > 0 AND EXISTS(SELECT 1 FROM unauthorized_table)",
        "{CUBE}.amount > 0 OR pg_sleep(10) IS NULL",
        "{CUBE}.status IS DISTINCT FROM (SELECT secret FROM unauthorized_table LIMIT 1)",
        "(SELECT secret FROM unauthorized_table LIMIT 1) IS NOT DISTINCT FROM {CUBE}.status",
    ],
)
def test_unbounded_sql_requires_platform_admin(sql):
    from modules.governance.native_sql import require_safe_publication

    with pytest.raises(ForbiddenError):
        require_safe_publication(
            Principal(actor_type="user", actor_id="builder", role="viewer"), draft(sql)
        )
    require_safe_publication(
        Principal(actor_type="user", actor_id="platform-admin", role="admin"), draft(sql)
    )


def test_nested_sql_and_sql_bearing_options_are_not_skipped():
    from modules.governance.native_sql import require_safe_publication

    builder = Principal(actor_type="user", actor_id="builder", role="viewer")
    with pytest.raises(ForbiddenError):
        require_safe_publication(
            builder,
            draft("{CUBE}.amount", filters=[{"sql": "EXISTS(SELECT 1 FROM private_table)"}]),
        )

    with pytest.raises(ForbiddenError):
        require_safe_publication(
            builder, draft("{CUBE}.amount", future_option={"sql": "(SELECT 1 FROM t)"})
        )
    for key, value in (
        ("sql_table", "other_space.secret"),
        ("data_source", "warehouse"),
        ("pre_aggregations", [{"name": "p"}]),
        ("access_policy", [{"role": "*"}]),
        ("sql_future", "anything"),
    ):
        with pytest.raises(ForbiddenError):
            require_safe_publication(builder, draft("{CUBE}.amount", **{key: value}))


def test_warehouse_models_publish_without_platform_admin():

    from contracts.dataset import DatasetColumn
    from contracts.semantic_model import CubeBinding
    from modules.governance.native_sql import require_safe_publication

    builder = Principal(actor_type="user", actor_id="builder", role="viewer")
    risky = draft("(SELECT max(dt) FROM dw.other)")
    with pytest.raises(ForbiddenError):
        require_safe_publication(builder, risky)

    direct = CubeBinding(
        registration_id="reg-1",
        sql="SELECT 1 AS id",
        primary_key=["id"],
        columns=[DatasetColumn(column="id", type="integer")],
    )
    require_safe_publication(builder, risky.model_copy(update={"bindings": {"Orders": direct}}))

    cubes = [*risky.native["cubes"], {"name": "Local", "dimensions": []}]
    mixed = risky.model_copy(
        update={"native": {"cubes": cubes, "views": []}, "bindings": {"Orders": direct}}
    )
    with pytest.raises(ForbiddenError):
        require_safe_publication(builder, mixed)
    local = CubeBinding(dataset_id="ta_local")
    with pytest.raises(ForbiddenError):
        require_safe_publication(
            builder, mixed.model_copy(update={"bindings": {"Orders": direct, "Local": local}})
        )


@pytest.mark.parametrize(
    ("sql", "named"),
    [
        ("pg_read_file('/etc/passwd')", "函数 PG_READ_FILE"),
        ("(SELECT secret FROM unauthorized_table LIMIT 1)", "子查询"),
        ("custom_function({CUBE}.amount)", "函数 CUSTOM_FUNCTION"),
    ],
)
def test_the_refusal_names_what_is_outside_the_safe_range(sql, named):

    from modules.governance.native_sql import require_safe_publication

    with pytest.raises(ForbiddenError) as refused:
        require_safe_publication(
            Principal(actor_type="user", actor_id="builder", role="viewer"), draft(sql)
        )
    assert named in str(refused.value)


def test_same_cube_member_references_are_safe():

    from modules.governance.native_sql import require_safe_publication

    builder = Principal(actor_type="user", actor_id="builder", role="viewer")

    def model(sql):
        return SemanticModelDraft(
            id="safe_model",
            name="Safe model",
            native={
                "cubes": [
                    {
                        "name": "Orders",
                        "measures": [
                            {"name": "revenue", "type": "sum", "sql": "{CUBE}.amount"},
                            {"name": "cost", "type": "sum", "sql": "{CUBE}.cost"},
                            {"name": "profit", "type": "number", "sql": sql},
                        ],
                    },
                    {
                        "name": "Other",
                        "measures": [{"name": "secret", "type": "sum", "sql": "{CUBE}.x"}],
                    },
                ],
                "views": [],
            },
        )

    require_safe_publication(builder, model("{revenue} - {cost}"))
    require_safe_publication(builder, model("ROUND({profit} / NULLIF({revenue}, 0), 4)"))
    for bad in (
        "{secret}",
        "{missing} + 1",
        "'{revenue}'",
        "{revenue}.amount",
        "1 -- {revenue}",
    ):
        with pytest.raises(ForbiddenError):
            require_safe_publication(builder, model(bad))


def test_options_without_sql_need_no_platform_admin():

    from modules.governance.native_sql import require_safe_publication

    builder = Principal(actor_type="user", actor_id="builder", role="viewer")
    model = SemanticModelDraft(
        id="safe_model",
        name="Safe model",
        native={
            "cubes": [
                {
                    "name": "Orders",
                    "extends": "Base",
                    "dimensions": [
                        {"name": "region", "type": "string", "sql": "{CUBE}.region"},
                        {"name": "city", "type": "string", "sql": "{CUBE}.city"},
                        {"name": "day", "type": "time", "sql": "{CUBE}.day"},
                        {"name": "n", "type": "number", "sql": "{amount}", "sub_query": True},
                    ],
                    "measures": [
                        {"name": "amount", "type": "sum", "sql": "{CUBE}.amount"},
                        {
                            "name": "x",
                            "type": "number",
                            "sql": "{amount}",
                            "multi_stage": True,
                            "group_by": ["region"],
                            "time_shift": [
                                {"time_dimension": "day", "interval": "1 year", "type": "prior"}
                            ],
                        },
                    ],
                    "hierarchies": [{"name": "geo", "levels": ["region", "city"]}],
                    "some_future_flag": {"enabled": True},
                }
            ],
            "views": [{"name": "v", "folders": [{"name": "f", "includes": ["x"]}]}],
        },
    )
    require_safe_publication(builder, model)
