from __future__ import annotations

import pytest

from contracts.errors import AppError
from core.sql_gate import assert_single_select, parse_single_select


def test_plain_select_passes() -> None:
    assert_single_select("SELECT * FROM fact_valuation")


def test_cte_passes() -> None:

    assert_single_select("WITH x AS (SELECT 1 AS a) SELECT * FROM x")


def test_leading_whitespace_and_comments_pass() -> None:
    assert_single_select("-- 说明\n  SELECT 1")


@pytest.mark.parametrize(
    ("sql", "why"),
    [
        ("SELECT 1; DROP TABLE fact_valuation", "分号拼接第二条语句"),
        ("SELECT 1 -- x\n; DELETE FROM fact_valuation", "用注释掩盖第二条语句"),
        ("COPY (SELECT 1) TO '/tmp/x.csv'", "导出到文件"),
        ("ATTACH '/tmp/o.duckdb' AS o", "挂载别的库"),
        ("CREATE TABLE z AS SELECT 1", "建表"),
        ("UPDATE fact_valuation SET amount = 0", "改数据"),
        ("DELETE FROM fact_valuation", "删数据"),
        ("INSTALL httpfs", "装扩展"),
        ("LOAD httpfs", "加载扩展"),
        ("SET enable_external_access = true", "改配置"),
        ("PRAGMA database_list", "PRAGMA——DuckDB 把它归类成 SELECT，只查类型会漏"),
        ("EXPORT DATABASE '/tmp/dump'", "整库导出"),
        ("", "空语句"),
        ("   \n  ", "只有空白"),
    ],
)
def test_rejects(sql: str, why: str) -> None:
    with pytest.raises(AppError):
        assert_single_select(sql)


def test_rejects_unparseable_sql_instead_of_passing_it_through() -> None:

    with pytest.raises(AppError):
        assert_single_select("SELECT FROM WHERE ((((")


def test_error_message_names_the_problem() -> None:

    with pytest.raises(AppError, match="只能执行一条"):
        assert_single_select("SELECT 1; SELECT 2")
    with pytest.raises(AppError, match="只允许 SELECT"):
        assert_single_select("DELETE FROM t")


@pytest.mark.parametrize(
    ("kind", "sql"),
    [
        ("hive", "SELECT `a`.`b` FROM `db`.`t` a"),
        ("hive", "SELECT id, x FROM t LATERAL VIEW explode(arr) tt AS x"),
        ("hive", "SELECT * FROM t DISTRIBUTE BY id SORT BY id"),
        ("spark", "SELECT * FROM t WHERE name RLIKE '^a'"),
        ("impala", "SELECT /* +straight_join */ * FROM a JOIN [SHUFFLE] b ON a.id = b.id"),
        ("impala", "SELECT CAST(x AS STRING), now() - INTERVAL 1 DAY FROM `db`.`t`;"),
        ("mysql", "SELECT * FROM t LIMIT 10, 20"),
        ("mysql", "SELECT GROUP_CONCAT(name SEPARATOR ',') FROM t WHERE id = 1 # 注释"),
        ("mysql", "SELECT 1 -- 说明\r\nFROM t\r\n"),
        ("mysql", "SELECT 1 # 说明\r\nFROM t\r\n"),
        ("doris", "SELECT `a` FROM `t` WHERE b REGEXP '^x' AND c --x\n> 0"),
        ("sqlserver", "SELECT TOP 10 * FROM [dbo].[t] WITH (NOLOCK)"),
        ("oracle", "SELECT SYSDATE FROM dual WHERE ROWNUM <= 10"),
        ("postgresql", "SELECT $$a;b$$, x::int FROM t"),
        ("postgresql", "SELECT 1 -- 说明\r\nFROM t\r\n"),
        ("kingbase", "WITH a AS (SELECT 1 AS x) SELECT * FROM a"),
        ("clickhouse", "SELECT toYYYYMM(d), count() FROM t GROUP BY 1 SETTINGS max_threads = 2"),
    ],
)
def test_valid_sql_of_the_target_dialect_passes(kind: str, sql: str) -> None:
    assert_single_select(sql, kind)


@pytest.mark.parametrize(
    ("kind", "sql", "why"),
    [
        ("mysql", "SELECT 1; DROP TABLE t", "分号拼接第二条语句"),
        ("hive", "SELECT 1 -- x\n; INSERT OVERWRITE TABLE t SELECT 2", "注释掩盖第二条语句"),
        ("mysql", "SELECT 1 --x; DROP TABLE t", "MySQL 里 --x 不是注释，是两个负号"),
        ("mysql", "SELECT 1 /*!; DROP TABLE t */", "MySQL 的可执行注释"),
        ("tidb", "SELECT 1 INTO OUTFILE '/tmp/x'", "写服务器上的文件"),
        ("mysql", "SELECT * FROM t FOR UPDATE", "加锁"),
        ("sqlserver", "SELECT 1 DROP TABLE t", "T-SQL 不用分号也能接第二条语句"),
        ("sqlserver", "SELECT 1 EXEC xp_cmdshell 'dir'", "执行存储过程"),
        ("sqlserver", "SELECT $1.EXEC('SELECT 1')", "金额点号后接 EXEC"),
        ("sqlserver", "SELECT $1.exec('SELECT 1')", "金额点号后接小写 exec"),
        ("sqlserver", "SELECT $1. EXECUTE ('SELECT 1')", "金额点号加空格后接 EXECUTE"),
        ("sqlserver", "SELECT $+1.EXEC('SELECT 1')", "带正号金额点号后接 EXEC"),
        ("sqlserver", "SELECT 1.EXEC('SELECT 1')", "数字点号后接 EXEC"),
        ("sqlserver", "SELECT * INTO new_t FROM t", "SELECT INTO 建表"),
        ("sqlserver", "SELECT 1 -- comment\rDROP TABLE t", "SQL Server 单独 CR 注释"),
        ("postgresql", "SELECT 1 -- comment\r; DROP TABLE t", "PostgreSQL 单独 CR 注释"),
        ("mysql", "SELECT 1 -- comment\r; DROP TABLE t", "MySQL 单独 CR 注释"),
        ("postgresql", "WITH x AS (DELETE FROM t RETURNING *) SELECT * FROM x", "CTE 里改数据"),
        ("kingbase", "SELECT 1; COPY t TO '/tmp/x'", "导出到文件"),
        (
            "hive",
            "WITH a AS (SELECT 1) INSERT OVERWRITE TABLE t SELECT * FROM a",
            "WITH 开头的写入",
        ),
        ("hive", "SET hive.exec.dynamic.partition = true", "改会话配置"),
        ("impala", "REFRESH t", "刷新元数据"),
        ("oracle", "SELECT 1 FROM dual; BEGIN NULL; END;", "PL/SQL 块"),
        ("spark", "", "空语句"),
    ],
)
def test_remote_dialects_still_reject(kind: str, sql: str, why: str) -> None:
    with pytest.raises(AppError):
        assert_single_select(sql, kind)


@pytest.mark.parametrize(
    "sql",
    [
        "SELECT a AS [delete], b \"commit\", c AS 'exec' FROM [user] AS [table]",
        "SELECT a 金额, N'全角，（）' x, [列，名] FROM 订单 -- 注释，EXEC\n",
        "SELECT 'DELETE FROM t COMMIT' x /* EXEC('x') */ FROM t",
        "SELECT a name, b value, c type, d date, e status, f level FROM t",
        "SELECT USER, CURRENT_USER, SYSTEM_USER, $IDENTITY, $1.5, 0xAB, 1e5 FROM t",
        "SELECT $1.5, $.5, $1, $, -$2.25 FROM t",
        "SELECT $+1.5, $-1.5, $+.5, $-.5 FROM t",
        "SELECT 1. / 2 AS half, 1.0 * a / b FROM t",
        "SELECT dbo.my_func(a), [dbo].[exec_log].id, [exec], [execute] FROM [dbo].[exec_log]",
        "SELECT $partition.pf(1), $IDENTITY, $ROWGUID FROM t",
        "SELECT a AS disk, b precision, c AS securityaudit FROM t",
        "SELECT c.value('(/a)[1]', 'int') v FROM t CROSS APPLY x.nodes('/r') n(c)",
        "SELECT * FROM t WITH (INDEX(ix_a))",
        "SELECT 1 a -- 说明\r\nFROM t\r\n",
        "SELECT * FROM #order o JOIN ##index i ON o.id = i.id",
        "SELECT * FROM t x WITH (NOLOCK, HOLDLOCK) OPTION (RECOMPILE, MAXDOP 1)",
        "SELECT * FROM t (HOLDLOCK)",
        "SELECT a FROM t INNER MERGE JOIN u ON t.a = u.a OPTION (MERGE JOIN)",
        "WITH c AS (SELECT 1 AS a) SELECT COUNT(a) n FROM c GROUP BY a WITH ROLLUP",
        "SELECT * FROM (SELECT a, b FROM t) s PIVOT (SUM(b) FOR a IN ([1], [2])) p",
        "SELECT x.v FROM t CROSS APPLY OPENJSON(t.j) WITH (v int '$.v') x",
        "SELECT STRING_AGG(a, ',') WITHIN GROUP (ORDER BY a) names FROM t",
        "SELECT a FROM t FOR SYSTEM_TIME AS OF '2020-01-01' x",
        "SELECT a FROM t ORDER BY a OFFSET 10 ROWS FETCH NEXT 5 ROWS ONLY",
        "SELECT a FROM t FOR XML PATH('r'), ROOT('x')",
        "SELECT a\u3000b, c\u00a0d FROM t\r\n\tWHERE a = 1;",
    ],
)
def test_sqlserver_ordinary_queries_still_pass(sql: str) -> None:
    assert_single_select(sql, "sqlserver")


def test_sqlserver_reserved_alias_message_says_how_to_fix_it() -> None:
    with pytest.raises(AppError, match=r"不能直接写 plan.*写成 \[plan\]"):
        assert_single_select("SELECT a AS plan FROM t", "sqlserver")
    with pytest.raises(AppError, match=r"「a□b」.*U\+FF0C"):
        assert_single_select("SELECT a，b FROM t", "sqlserver")


def test_reserved_word_rule_is_only_for_sqlserver() -> None:

    assert_single_select("SELECT 1 plan", "mysql")
    assert_single_select("SELECT 1 AS file", "postgresql")


def test_unparseable_remote_sql_names_the_dialect() -> None:

    with pytest.raises(AppError, match="Hive"):
        assert_single_select("SELECT FROM WHERE ((((", "hive")


def test_unknown_kind_keeps_the_strict_duckdb_gate() -> None:
    with pytest.raises(AppError):
        assert_single_select("SELECT * FROM t LATERAL VIEW explode(arr) tt AS x", "no-such-kind")


@pytest.mark.parametrize(
    ("kind", "sql", "database", "literal"),
    [
        ("mysql", "SELECT '--x' FROM `sales--x`.orders", "sales--x", "--x"),
        ("doris", "SELECT '--x' FROM `sales--x`.orders", "sales--x", "--x"),
        (
            "impala",
            "SELECT '[broadcast]' FROM `sales[broadcast]`.orders",
            "sales[broadcast]",
            "[broadcast]",
        ),
    ],
)
def test_remote_gate_preprocessing_preserves_quoted_text(kind, sql, database, literal):
    from sqlglot import exp

    tree = parse_single_select(sql, kind)
    assert tree.find(exp.Table).db == database
    assert tree.find(exp.Literal).this == literal


@pytest.mark.parametrize(
    ("kind", "sql"),
    [
        ("mysql", "SELECT 'it\\'s --x', \"--y\" FROM `sales``--x`.orders /* --x */ # --x\n"),
        ("impala", "SELECT 1 /* outer /* inner */ JOIN [BROADCAST] */ FROM orders"),
        ("impala", "SELECT 1 -- JOIN [BROADCAST]\n FROM orders"),
    ],
)
def test_parser_compatibility_keeps_comments_and_escaped_quotes_unchanged(kind, sql):
    from core.sql_gate import _parser_text

    assert _parser_text(sql, kind) == sql


@pytest.mark.parametrize("kind", ["doris", "starrocks"])
@pytest.mark.parametrize(
    "sql",
    [
        "--说明\nSELECT * FROM orders",
        "SELECT count(*) FROM orders --comment\n WHERE id > 0",
        "SELECT 1 --comment; DELETE FROM orders",
    ],
)
def test_doris_and_starrocks_comments_do_not_require_whitespace(kind, sql):
    assert_single_select(sql, kind)


@pytest.mark.parametrize("kind", ["doris", "starrocks"])
def test_hash_cannot_hide_a_second_statement_in_doris_or_starrocks(kind):
    with pytest.raises(AppError):
        assert_single_select("SELECT 1 # ; DELETE FROM orders", kind)


def test_doris_accepts_nested_block_comments():
    assert_single_select("SELECT /* outer /* inner */ remaining */ 1", "doris")


def test_connection_reads_are_gated_by_the_connection_dialect(monkeypatch) -> None:

    from contextlib import contextmanager

    from contracts.connection import ConnectionSpec
    from modules.data_platform import connection

    class ReachedError(Exception):
        pass

    @contextmanager
    def unreachable(*args, **kwargs):  # noqa: ANN002, ANN003, ANN202
        raise ReachedError
        yield

    monkeypatch.setattr(connection, "connected", unreachable)
    spec = ConnectionSpec(id="h", name="h", kind="hive", dsn="impala://u:p@h:10000/d")
    sql = "SELECT `a`, x FROM `db`.`t` LATERAL VIEW explode(arr) tt AS x"
    with pytest.raises(ReachedError):
        connection.read_sql(spec, spec.dsn, sql, max_rows=1)
    with pytest.raises(ReachedError):
        connection.read_arrow(spec, spec.dsn, sql, max_rows=1)
    with pytest.raises(ReachedError):
        connection.for_each_batch(spec, spec.dsn, sql, consume=lambda _t: None)
    with pytest.raises(AppError):
        connection.read_sql(spec, spec.dsn, "SELECT 1; DROP TABLE t", max_rows=1)
