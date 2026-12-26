from __future__ import annotations

import pytest

from contracts.connection import ColumnRef
from modules.data_platform import warehouse


def test_datasource_name_carries_kind_and_digest() -> None:
    name = warehouse.datasource_name("conn-1", "impala")
    match = warehouse.DATASOURCE.fullmatch(name)
    assert match is not None and match.group(1) == "impala"
    assert match.group(2) == warehouse.connection_digest("conn-1")


@pytest.mark.parametrize(
    ("raw", "kind"),
    [
        ("INT", "integer"),
        ("BIGINT", "integer"),
        ("DECIMAL", "decimal"),
        ("DECIMAL(38, 6)", "decimal"),
        ("DOUBLE", "decimal"),
        ("VARCHAR(16)", "string"),
        ("STRING", "string"),
        ("DATE", "date"),
        ("TIMESTAMP", "timestamp"),
        ("DATETIME", "timestamp"),
        ("DECIMALV3(27, 9)", "decimal"),
        ("DATEV2", "date"),
        ("DATETIMEV2(3)", "timestamp"),
        ("BOOLEAN", "boolean"),
        ("ARRAY<INT>", None),
        ("MAP<STRING,INT>", None),
        ("BINARY", None),
    ],
)
def test_column_type(raw: str, kind: str | None) -> None:
    assert warehouse.column_type(raw) == kind


def test_dataset_columns_skips_unmodelable() -> None:
    columns, skipped = warehouse.dataset_columns(
        [
            ColumnRef(name="amount", type="DECIMAL", comment="金额"),
            ColumnRef(name="tags", type="ARRAY<STRING>"),
            ColumnRef(name="中文列", type="STRING"),
        ]
    )
    assert [(c.column, c.type, c.description) for c in columns] == [("amount", "decimal", "金额")]
    assert skipped == ["tags", "中文列"]


@pytest.mark.parametrize(
    ("raw", "precision", "scale"),
    [
        ("DECIMAL(38, 6)", 38, 6),
        ("decimal(10,0)", 10, 0),
        ("DECIMAL(10)", 10, 0),
        ("numeric(12 , 4)", 12, 4),
        ("DECIMALV3(27, 9)", 27, 9),
        ("DECIMAL", 38, 6),
        ("DOUBLE", 38, 6),
    ],
)
def test_dataset_columns_decimal_precision(raw: str, precision: int, scale: int) -> None:
    columns, skipped = warehouse.dataset_columns([ColumnRef(name="amount", type=raw)])
    assert skipped == []
    assert [(c.type, c.precision, c.scale) for c in columns] == [("decimal", precision, scale)]


def test_dataset_columns_skips_out_of_range_decimal() -> None:
    columns, skipped = warehouse.dataset_columns(
        [ColumnRef(name="amount", type="DECIMAL(38,20)"), ColumnRef(name="ok", type="INT")]
    )
    assert skipped == ["amount"]
    assert [c.column for c in columns] == ["ok"]


def test_rewrite_identifiers_and_leftovers() -> None:

    cube = {
        "dimensions": [{"name": "p", "sql": '{CUBE}."portfolio"'}],
        "measures": [
            {"name": "total", "sql": 'SUM({CUBE}."amount")'},
            {"name": "bad", "sql": 'SUM("amount")'},
            {"name": "label", "sql": 'CONCAT({CUBE}."a""b", \'say "hi"\')'},
        ],
        "joins": [{"name": "o", "sql": '{CUBE}."id" = {o}."cid"'}],
    }
    leftovers = warehouse.rewrite_identifiers(cube)
    assert cube["dimensions"][0]["sql"] == "{CUBE}.`portfolio`"
    assert cube["measures"][0]["sql"] == "SUM({CUBE}.`amount`)"
    assert cube["measures"][2]["sql"] == 'CONCAT({CUBE}.`a"b`, \'say "hi"\')'
    assert cube["joins"][0]["sql"] == "{CUBE}.`id` = {o}.`cid`"
    assert leftovers == ["measures.bad"]


def test_table_sql_quotes_with_backticks() -> None:
    assert (
        warehouse.table_sql(["id", "amount"], "dw", "fact`x")
        == "SELECT `id`, `amount` FROM `dw`.`fact``x`"
    )
    assert warehouse.table_sql(["id"], "", "t") == "SELECT `id` FROM `t`"


def test_double_rollup_measures_only_touches_rollup_members() -> None:
    cube = {
        "measures": [
            {"name": "total", "type": "sum", "sql": "{CUBE}.`amount`"},
            {"name": "cnt", "type": "count"},
            {"name": "exact", "type": "sum", "sql": "{CUBE}.`amount`"},
        ],
        "pre_aggregations": [{"name": "m", "measures": ["total", "cnt"]}],
    }
    assert warehouse.double_rollup_measures(cube, "DOUBLE", {"amount"}) == []
    assert cube["measures"][0]["sql"] == "CAST(({CUBE}.`amount`) AS DOUBLE)"
    assert "sql" not in cube["measures"][1]
    assert cube["measures"][2]["sql"] == "{CUBE}.`amount`"


def test_number_measure_in_rollup_is_cast() -> None:

    cube = {
        "name": "fact",
        "measures": [
            {"name": "total", "type": "number", "sql": "SUM({CUBE}.`amount`)"},
            {"name": "exact", "type": "number", "sql": "SUM({CUBE}.`amount`)"},
        ],
        "pre_aggregations": [{"name": "m", "measures": ["total"]}],
    }
    assert warehouse.double_rollup_measures(cube, "DOUBLE", {"amount"}) == []
    assert cube["measures"][0]["sql"] == "CAST((SUM({CUBE}.`amount`)) AS DOUBLE)"

    assert cube["measures"][1]["sql"] == "SUM({CUBE}.`amount`)"


def _min_max_cube(sql: str, kind: str = "max") -> dict:
    return {
        "measures": [{"name": "m", "type": kind, "sql": sql}],
        "pre_aggregations": [{"name": "r", "measures": ["m"]}],
    }


@pytest.mark.parametrize("kind", ["min", "max"])
@pytest.mark.parametrize(
    "sql",
    [
        "{CUBE}.amount",
        '{CUBE}."amount"',
        "{CUBE}.`amount`",
        "amount",
        '"amount"',
        "  `amount` ",
    ],
)
def test_min_max_over_numeric_column_is_cast(sql: str, kind: str) -> None:

    cube = _min_max_cube(sql, kind)
    assert warehouse.double_rollup_measures(cube, "DOUBLE", {"amount"}) == []
    assert cube["measures"][0]["sql"] == f"CAST(({sql}) AS DOUBLE)"


@pytest.mark.parametrize("kind", ["min", "max"])
@pytest.mark.parametrize(
    "sql", ["{CUBE}.AMOUNT", "AMOUNT", "{CUBE}.`AMOUNT`", "`Amount`", "{CUBE}.Amount"]
)
def test_min_max_unquoted_and_backtick_names_match_case_insensitively(sql: str, kind: str) -> None:

    cube = _min_max_cube(sql, kind)
    assert warehouse.double_rollup_measures(cube, "DOUBLE", {"amount"}) == []
    assert cube["measures"][0]["sql"] == f"CAST(({sql}) AS DOUBLE)"


@pytest.mark.parametrize("sql", ["{CUBE}.TS", "`TS`", "FLAG"])
def test_min_max_case_variant_of_non_numeric_column_stays_as_is(sql: str) -> None:
    cube = _min_max_cube(sql)
    assert warehouse.double_rollup_measures(cube, "DOUBLE", {"amount"}) == []
    assert cube["measures"][0]["sql"] == sql


@pytest.mark.parametrize("sql", ['{CUBE}."AMOUNT"', '"Amount"'])
def test_min_max_double_quoted_name_is_case_sensitive_and_fails_closed(sql: str) -> None:

    cube = _min_max_cube(sql)
    assert warehouse.double_rollup_measures(cube, "DOUBLE", {"amount"}) == ["m"]
    assert cube["measures"][0]["sql"] == sql


def test_min_max_double_quoted_name_matches_exactly() -> None:
    cube = _min_max_cube('{CUBE}."Amount"')
    assert warehouse.double_rollup_measures(cube, "DOUBLE", {"Amount"}) == []
    assert cube["measures"][0]["sql"] == 'CAST(({CUBE}."Amount") AS DOUBLE)'


def test_min_max_prefix_must_be_this_cube() -> None:

    own = {**_min_max_cube("{orders}.amount"), "name": "orders"}
    assert warehouse.double_rollup_measures(own, "DOUBLE", {"amount"}) == []
    assert own["measures"][0]["sql"] == "CAST(({orders}.amount) AS DOUBLE)"
    foreign = {**_min_max_cube("{customers}.amount"), "name": "orders"}
    assert warehouse.double_rollup_measures(foreign, "DOUBLE", {"amount"}) == ["m"]
    assert foreign["measures"][0]["sql"] == "{customers}.amount"

    nameless = _min_max_cube("{orders}.amount")
    assert warehouse.double_rollup_measures(nameless, "DOUBLE", {"amount"}) == ["m"]


@pytest.mark.parametrize("sql", ["{CUBE}.`ts`", '{CUBE}."name"', "flag", "{CUBE}.`missing`"])
def test_min_max_over_non_numeric_column_stays_as_is(sql: str) -> None:

    cube = _min_max_cube(sql)
    assert warehouse.double_rollup_measures(cube, "DOUBLE", {"amount"}) == []
    assert cube["measures"][0]["sql"] == sql


@pytest.mark.parametrize(
    "sql",
    [
        '{CUBE}."a" + {CUBE}."b"',
        "CASE WHEN {CUBE}.`a` > 0 THEN {CUBE}.`ts` END",
        "{CUBE}.`a`, {CUBE}.`b`",
        "{CUBE}.`a`)",
    ],
)
def test_min_max_over_expression_is_reported_and_left_alone(sql: str) -> None:
    cube = _min_max_cube(sql, "min")
    assert warehouse.double_rollup_measures(cube, "DOUBLE", {"a", "b"}) == ["m"]
    assert cube["measures"][0]["sql"] == sql


def test_min_max_outside_rollups_may_be_expressions() -> None:
    cube = {
        "measures": [{"name": "m", "type": "max", "sql": "{CUBE}.a + {CUBE}.b"}],
        "pre_aggregations": [],
    }
    assert warehouse.double_rollup_measures(cube, "DOUBLE", {"a", "b"}) == []


def test_sum_and_avg_are_cast_even_when_expression() -> None:
    cube = {
        "measures": [
            {"name": "s", "type": "sum", "sql": "{CUBE}.a * {CUBE}.b"},
            {"name": "v", "type": "avg", "sql": "{CUBE}.`ts`"},
        ],
        "pre_aggregations": [{"name": "r", "measures": ["s", "v"]}],
    }
    assert warehouse.double_rollup_measures(cube, "DOUBLE", set()) == []
    assert cube["measures"][0]["sql"] == "CAST(({CUBE}.a * {CUBE}.b) AS DOUBLE)"
    assert cube["measures"][1]["sql"] == "CAST(({CUBE}.`ts`) AS DOUBLE)"


def test_live_snapshots_are_filtered() -> None:
    snapshots = {
        "a": warehouse.live_snapshot("conn-1"),
        "b": {"dataset_id": "ta_1", "version": "v1", "snapshot_id": "f" * 64},
    }
    assert warehouse.is_live(snapshots["a"]) and not warehouse.is_live(snapshots["b"])
    assert warehouse.data_snapshots(snapshots) == [("ta_1", "v1")]


HIVE_JAR = "hive-jdbc__" + "a" * 64 + ".jar"
IMPALA_JAR = "impala-jdbc__" + "b" * 64 + ".jar"


def test_pick_prefers_cloudera_for_impala_when_loaded() -> None:
    from modules.data_platform import jdbc_drivers

    assert jdbc_drivers.pick("impala", [HIVE_JAR, IMPALA_JAR]) == ("impala-jdbc", "b" * 64)
    assert jdbc_drivers.pick("impala", [HIVE_JAR]) == ("hive-jdbc", "a" * 64)
    assert jdbc_drivers.pick("hive", [IMPALA_JAR, HIVE_JAR]) == ("hive-jdbc", "a" * 64)
    assert jdbc_drivers.pick("doris", []) == ("doris", None)


def test_pick_without_report_keeps_the_old_behaviour() -> None:

    from modules.data_platform import jdbc_drivers

    assert jdbc_drivers.pick("impala", None) == ("hive-jdbc", None)


def test_pick_with_nothing_loaded_says_where_to_install() -> None:
    from contracts.errors import InvalidRequestError
    from modules.data_platform import jdbc_drivers

    with pytest.raises(InvalidRequestError, match="没有加载.*驱动"):
        jdbc_drivers.pick("hive", ["x.jar", IMPALA_JAR])


def test_pick_takes_the_first_of_two_loaded_jars_of_one_driver() -> None:

    from modules.data_platform import jdbc_drivers

    first = "hive-jdbc__" + "1" * 64 + ".jar"
    second = "hive-jdbc__" + "2" * 64 + ".jar"
    assert jdbc_drivers.pick("hive", [first, second]) == ("hive-jdbc", "1" * 64)


def test_clean_sql_strips_trailing_semicolon_and_whitespace() -> None:
    sql = "\n  SELECT dt, amount FROM dw.fact WHERE dt >= '2026-01-01' ;\n"
    assert warehouse.clean_sql(sql, "hive") == (
        "SELECT dt, amount FROM dw.fact WHERE dt >= '2026-01-01'"
    )


@pytest.mark.parametrize(
    "sql",
    [
        "SELECT regexp_extract(s, 'a{2}') AS x FROM t",
        "SELECT * FROM t WHERE {FILTER_PARAMS.fact.dt.filter('dt')}",
    ],
)
def test_clean_sql_rejects_braces(sql: str) -> None:
    from contracts.errors import AppError, ErrorCode

    with pytest.raises(AppError, match="花括号") as caught:
        warehouse.clean_sql(sql, "hive")
    assert caught.value.code == ErrorCode.INVALID_QUERY


@pytest.mark.parametrize(
    "sql", ["INSERT INTO t SELECT 1", "SELECT 1; SELECT 2", "DROP TABLE t", "   ;  "]
)
def test_clean_sql_allows_exactly_one_select(sql: str) -> None:
    from contracts.errors import AppError, ErrorCode, InvalidQueryError

    with pytest.raises(AppError) as caught:
        warehouse.clean_sql(sql, "hive")
    assert caught.value.code == ErrorCode.INVALID_QUERY

    assert isinstance(caught.value, InvalidQueryError)


def test_result_columns_strip_hive_alias_prefix() -> None:

    description = [
        ("shuzi_sql.dt", "STRING", None, None, None, None, None),
        ("shuzi_sql.amount", "DECIMAL", None, None, 18, 2, None),
        ("shuzi_sql.qty", "BIGINT", None, None, None, None, None),
        ("shuzi_sql.tags", "ARRAY", None, None, None, None, None),
    ]
    columns, skipped = warehouse.result_columns(description)
    assert [(c.column, c.type) for c in columns] == [
        ("dt", "string"),
        ("amount", "decimal"),
        ("qty", "integer"),
    ]
    assert skipped == ["tags"]


def test_result_columns_map_mysql_protocol_type_codes() -> None:

    description = [
        ("n", 8, None, 20, 20, 0, False),
        ("amt", 246, None, 20, 20, 2, True),
        ("d", 10, None, 10, 10, 0, True),
        ("ts", 12, None, 19, 19, 0, True),
        ("s", 253, None, 255, 255, 0, True),
        ("blob", 252, None, 0, 0, 0, True),
    ]
    columns, skipped = warehouse.result_columns(description)
    assert [(c.column, c.type) for c in columns] == [
        ("n", "integer"),
        ("amt", "decimal"),
        ("d", "date"),
        ("ts", "timestamp"),
        ("s", "string"),
    ]
    assert skipped == ["blob"]


def test_sql_table_binding_is_table_or_sql_not_both() -> None:
    from pydantic import ValidationError

    from contracts.dataset import DatasetColumn
    from contracts.semantic_model import CubeBinding

    common = {
        "registration_id": "reg-1",
        "primary_key": ["id"],
        "columns": [DatasetColumn(column="id", type="integer")],
    }
    binding = CubeBinding(**common, sql="SELECT id FROM dw.fact")
    assert binding.table is None

    assert binding.definition_dump()["sql"] == "SELECT id FROM dw.fact"
    assert "sql" not in CubeBinding(**common, table="fact").definition_dump()
    with pytest.raises(ValidationError, match="表和 SQL"):
        CubeBinding(**common, table="fact", sql="SELECT 1")
    with pytest.raises(ValidationError):
        CubeBinding(**common)
    with pytest.raises(ValidationError):
        CubeBinding(dataset_id="ta_x", sql="SELECT 1")


def test_sql_columns_reads_columns_and_reports_sql_errors_without_the_host(monkeypatch) -> None:

    from contextlib import contextmanager
    from types import SimpleNamespace

    from contracts.errors import InvalidQueryError

    monkeypatch.setattr(warehouse, "_direct", lambda *_a: SimpleNamespace(kind="hive"))
    monkeypatch.setattr(
        warehouse,
        "_ready_readonly",
        lambda *_a: (None, "impala://u:p@hive.example:10000/default?auth_mechanism=PLAIN"),
    )
    executed: list[str] = []

    class Cursor:
        description = [("shuzi_sql.id", "BIGINT", None, None, None, None, None)]

        def execute(self, sql: str) -> None:
            executed.append(sql)
            if "missing" in sql:
                raise RuntimeError("hive.example:10000 FAILED: Table not found 'missing'")

    class Raw:
        def cursor(self) -> Cursor:
            return Cursor()

        def close(self) -> None:
            pass

    @contextmanager
    def connected(*_a, **_k):
        yield SimpleNamespace(raw_connection=Raw)

    monkeypatch.setattr(warehouse.engine, "connected", connected)

    sql = "SELECT id FROM dw.fact WHERE ts >= '2026-01-01 12:30:00' -- 近一年\n;"
    columns, _ = warehouse.sql_columns(None, "c", sql)  # type: ignore[arg-type]
    assert [c.column for c in columns] == ["id"]

    assert executed[0] == (
        "SELECT * FROM (\nSELECT id FROM dw.fact WHERE ts >= '2026-01-01 12:30:00' -- 近一年\n)"
        " shuzi_sql LIMIT 0"
    )
    with pytest.raises(InvalidQueryError) as caught:
        warehouse.sql_columns(None, "c", "SELECT id FROM missing")  # type: ignore[arg-type]
    assert "Table not found 'missing'" in caught.value.message
    assert "hive.example" not in caught.value.message


def test_sql_tables_lists_physical_tables_not_ctes() -> None:

    sql = (
        "WITH recent AS (SELECT * FROM dw.fact WHERE dt >= '2026-01-01') "
        "SELECT r.id, d.name FROM recent r JOIN dim_city d ON r.city = d.id "
        "WHERE r.id IN (SELECT id FROM ods.bad)"
    )
    assert warehouse.sql_tables(sql, "hive", "mart") == {
        ("dw", "fact"),
        ("mart", "dim_city"),
        ("ods", "bad"),
    }


def test_sql_tables_fails_on_sql_it_cannot_read() -> None:
    from contracts.errors import InvalidQueryError

    with pytest.raises(InvalidQueryError):
        warehouse.sql_tables("SELECT FROM WHERE", "hive", "")


def test_sql_run_returns_first_rows_with_amounts_as_text(monkeypatch) -> None:

    from contextlib import contextmanager
    from decimal import Decimal
    from types import SimpleNamespace

    monkeypatch.setattr(warehouse, "_direct", lambda *_a: SimpleNamespace(kind="hive"))
    monkeypatch.setattr(
        warehouse, "_ready_readonly", lambda *_a: (None, "impala://u:p@h:10000/default")
    )
    executed: list[str] = []

    class Cursor:
        description = [
            ("shuzi_sql.id", "BIGINT", None, None, None, None, None),
            ("shuzi_sql.amount", "DECIMAL", None, None, 38, 6, None),
        ]

        def execute(self, sql: str) -> None:
            executed.append(sql)

        def fetchall(self):
            return [(1, Decimal("0.100000")), (2, Decimal("9007199254740993.123456")), (3, None)]

    @contextmanager
    def connected(*_a, **_k):
        yield SimpleNamespace(
            raw_connection=lambda: SimpleNamespace(cursor=Cursor, close=lambda: None)
        )

    monkeypatch.setattr(warehouse.engine, "connected", connected)
    columns, _, result = warehouse.sql_run(None, "c", "SELECT id, amount FROM t", limit=2)  # type: ignore[arg-type]
    assert executed[0].endswith("shuzi_sql LIMIT 3")
    assert [c.column for c in columns] == ["id", "amount"]
    assert [(c.name, c.type) for c in result.columns] == [("id", "integer"), ("amount", "decimal")]
    assert result.rows == [[1, "0.100000"], [2, "9007199254740993.123456"]]
    assert result.truncated and result.row_count == 2
