from unittest.mock import MagicMock

import pytest

from contracts.dataset_collection import DatasetCollectionDraft, DatasetTableEntry
from modules.data_platform.collection_jobs import run_entry


def definition(sql="SELECT count(*) AS n FROM calendar"):
    return DatasetCollectionDraft(
        id="prep_sql",
        name="SQL",
        tables=[
            DatasetTableEntry(
                id="dates",
                name="日期",
                source={"kind": "date_table", "start": "2024-01-01", "end": "2024-12-31"},
            ),
            DatasetTableEntry(
                id="query",
                name="查询",
                source={
                    "kind": "sql",
                    "sql": sql,
                    "inputs": [{"alias": "calendar", "table_id": "dates"}],
                },
                storage_mode="materialized",
            ),
        ],
    )


def test_sql_aggregates_complete_input_before_preview_limit():
    draft = definition()
    session = MagicMock()
    session.info = {"collection_definition": draft}
    _, rows, reason = run_entry(session, draft.tables[1], limit=200)
    assert not reason
    assert rows == [{"n": 366}]


@pytest.mark.parametrize(
    "sql",
    [
        "SELECT * FROM read_csv('/etc/passwd')",
        "SELECT 1; SELECT 2",
        "COPY (SELECT 1) TO '/tmp/forbidden-prep.csv'",
        "SELECT * FROM read_csv('https://example.com/data.csv')",
    ],
)
def test_sql_cannot_escape_sandbox(sql):
    draft = definition(sql)
    session = MagicMock()
    session.info = {"collection_definition": draft}
    _, _, reason = run_entry(session, draft.tables[1], limit=200)
    assert reason


def test_sql_dependency_cycles_are_rejected():
    draft = definition().model_dump()
    draft["tables"][1]["source"]["inputs"][0]["table_id"] = "query"
    with pytest.raises(ValueError, match="循环"):
        DatasetCollectionDraft.model_validate(draft)


def test_full_preview_pagination_freezes_nondeterministic_values(tmp_path):
    import duckdb

    from modules.data_platform.preview_store import read_page, write_preview

    with duckdb.connect() as conn:
        conn.execute(
            "CREATE VIEW result AS SELECT i, random() AS nonce, 12345678901234567890.123456::DECIMAL(38,6) AS amount FROM range(450) t(i)"
        )
        write_preview(tmp_path, "preview_test", conn, "result")
    pages = [read_page(tmp_path, "preview_test", page=page)[:2] for page in (1, 2, 3)]
    assert [len(rows) for rows, _ in pages] == [200, 200, 50]
    assert all(total == 450 for _, total in pages)
    assert [row["i"] for rows, _ in pages for row in rows] == list(range(450))
    assert str(pages[0][0][0]["amount"]) == "12345678901234567890.123456"
    assert read_page(tmp_path, "preview_test")[0] == pages[0][0]


def test_nested_sql_reuses_alias_without_rebinding_earlier_query():
    draft = definition("SELECT count(*) AS n FROM calendar")
    final = DatasetTableEntry(
        id="final",
        name="嵌套",
        source={
            "kind": "sql",
            "sql": "WITH x AS (SELECT n + 1 AS n FROM calendar) SELECT * FROM x",
            "inputs": [{"alias": "calendar", "table_id": "query"}],
        },
    )
    draft = draft.model_copy(update={"tables": [*draft.tables, final]})
    session = MagicMock()
    session.info = {"collection_definition": draft}
    _, rows, reason = run_entry(session, final, limit=200)
    assert not reason
    assert rows == [{"n": 367}]


@pytest.mark.parametrize("alias", ["src", "_prep_0"])
def test_sql_input_alias_does_not_collide_with_internal_views(alias):
    draft = definition(f"SELECT count(*) AS n FROM {alias}")
    draft.tables[1].source.inputs[0].alias = alias
    session = MagicMock()
    session.info = {"collection_definition": draft}
    _, rows, reason = run_entry(session, draft.tables[1], limit=200)
    assert not reason
    assert rows == [{"n": 366}]


def test_timeout_during_python_work_still_fails_the_whole_query():
    import time

    import duckdb

    from core.duckdb_sandbox import QueryTimeoutError, interrupt_after

    with duckdb.connect() as conn:
        with pytest.raises(QueryTimeoutError), interrupt_after(conn, 0.01):
            time.sleep(0.03)
            conn.execute("SELECT 1").fetchall()
        assert conn.execute("SELECT 2").fetchone() == (2,)


def _external(alias="org", sql="SELECT 1"):
    return {"alias": alias, "connection_id": "dw", "sql": sql, "max_rows": 100}


def _with_externals(sql, externals, inputs=None):
    return DatasetCollectionDraft(
        id="prep_sql",
        name="SQL",
        tables=[
            DatasetTableEntry(
                id="dates",
                name="日期",
                source={"kind": "date_table", "start": "2024-01-01", "end": "2024-01-03"},
            ),
            DatasetTableEntry(
                id="query",
                name="查询",
                source={
                    "kind": "sql",
                    "sql": sql,
                    "inputs": inputs if inputs is not None else [],
                    "externals": externals,
                },
                storage_mode="materialized",
            ),
        ],
    )


def _session(draft):

    from types import SimpleNamespace

    session = MagicMock()
    session.info = {"collection_definition": draft, "tenant_id": "default"}
    session.get.return_value = SimpleNamespace(tenant_id="default", enabled=True, kind="hive")
    return session


def _stub_external(monkeypatch, table):

    from modules.data_platform import collection_jobs
    from modules.data_platform.external_sql import ExternalTable

    def fake(session, entries, **_kwargs):
        result = {}
        for entry in entries:
            externals = getattr(entry.source, "externals", [])
            if externals:
                result[entry.id] = [
                    ExternalTable(
                        alias=e.alias,
                        connection_id=e.connection_id,
                        table=table,
                        rows=table.num_rows,
                    )
                    for e in externals
                ]
        return result

    monkeypatch.setattr(collection_jobs, "fetch_externals", fake)


def test_外部取回的表可以和本集合的表在同一段SQL里join(monkeypatch):
    import pyarrow as pa

    _stub_external(monkeypatch, pa.table({"code": ["A", "B"], "label": ["甲", "乙"]}))
    draft = _with_externals(
        "SELECT o.code, count(*) AS n FROM calendar c CROSS JOIN org o "
        "GROUP BY o.code ORDER BY o.code",
        [_external()],
        inputs=[{"alias": "calendar", "table_id": "dates"}],
    )
    _, rows, reason = run_entry(_session(draft), draft.tables[1], limit=200)
    assert not reason, reason
    assert rows == [{"code": "A", "n": 3}, {"code": "B", "n": 3}]


def test_外部表的金额保持DECIMAL不掉成字符串(monkeypatch):
    from decimal import Decimal

    import pyarrow as pa

    _stub_external(
        monkeypatch,
        pa.table(
            {"amount": pa.array([Decimal("1234.5600"), Decimal("0.0001")], pa.decimal128(18, 4))}
        ),
    )

    draft = _with_externals(
        "SELECT SUM(amount) AS total FROM org",
        [_external()],
        inputs=[{"alias": "calendar", "table_id": "dates"}],
    )
    _, rows, reason = run_entry(_session(draft), draft.tables[1], limit=200)
    assert not reason, reason

    assert rows == [{"total": Decimal("1234.5601")}]


def test_外部取数发生在沙箱之外(monkeypatch):

    import pyarrow as pa

    from modules.data_platform import collection_jobs

    seen: list[str] = []

    def fake_fetch(session, entries, **_kwargs):
        from modules.data_platform.external_sql import ExternalTable

        seen.append("fetch")
        return {
            "query": [
                ExternalTable(
                    alias="org", connection_id="dw", table=pa.table({"code": ["A"]}), rows=1
                )
            ]
        }

    real_sandbox = collection_jobs.sandboxed

    def fake_sandbox(*args, **kwargs):
        seen.append("sandbox")
        return real_sandbox(*args, **kwargs)

    monkeypatch.setattr(collection_jobs, "fetch_externals", fake_fetch)
    monkeypatch.setattr(collection_jobs, "sandboxed", fake_sandbox)
    draft = _with_externals("SELECT count(*) AS n FROM org", [_external()])
    _, rows, reason = run_entry(_session(draft), draft.tables[1], limit=200)
    assert not reason, reason
    assert seen == ["fetch", "sandbox"], "外部取数必须在进沙箱之前完成"


def test_别名在输入和外部表之间也不能撞():
    with pytest.raises(ValueError, match="别名"):
        _with_externals(
            "SELECT 1",
            [_external(alias="calendar")],
            inputs=[{"alias": "calendar", "table_id": "dates"}],
        )


@pytest.mark.parametrize("alias", ["__shuzi_src", "__shuzi_0_prep_", "__SHUZI_ASSET_0"])
def test_sql_inputs_cannot_shadow_system_namespace(alias):
    from contracts.dataset_collection import SqlSource

    with pytest.raises(ValueError, match="系统保留前缀"):
        SqlSource(sql="SELECT 1", inputs=[{"alias": alias, "table_id": "dates"}])
    assert SqlSource(sql="SELECT 1", inputs=[{"alias": "__private", "table_id": "dates"}])


def test_SQL输入要么绑集合内的表要么绑平台数据表():
    from contracts.dataset_collection import SqlInput

    with pytest.raises(ValueError, match="二选一"):
        SqlInput(alias="a")
    with pytest.raises(ValueError, match="二选一"):
        SqlInput(alias="a", table_id="t", table_asset_id="x")
    assert SqlInput(alias="a", table_asset_id="x").table_id == ""


def test_绑平台数据表的输入不参与集合内的环检测():

    DatasetCollectionDraft(
        id="c",
        name="C",
        tables=[
            DatasetTableEntry(
                id="q",
                name="查询",
                source={
                    "kind": "sql",
                    "sql": "SELECT * FROM asset",
                    "inputs": [{"alias": "asset", "table_asset_id": "fact_apm_valuation"}],
                },
            )
        ],
    )


def test_数据源停用后这张表不可用而不是整单失败():
    from types import SimpleNamespace

    draft = _with_externals("SELECT count(*) AS n FROM org", [_external()])
    session = _session(draft)
    session.get.return_value = SimpleNamespace(tenant_id="default", enabled=False)
    columns, rows, reason = run_entry(session, draft.tables[1], limit=200)
    assert "数据源不存在或不可访问" in reason
    assert (columns, rows) == ([], [])


def test_数据源跨租户时当作不存在():
    from types import SimpleNamespace

    draft = _with_externals("SELECT count(*) AS n FROM org", [_external()])
    session = _session(draft)
    session.get.return_value = SimpleNamespace(tenant_id="别人家", enabled=True)
    _, _, reason = run_entry(session, draft.tables[1], limit=200)

    assert reason == "数据源不存在或不可访问: dw"


def _preview(tmp_path, sql="SELECT i, i % 7 AS bucket, 'row' || i AS label FROM range(450) t(i)"):
    import duckdb

    from modules.data_platform.preview_store import write_preview

    with duckdb.connect() as conn:
        conn.execute(f"CREATE VIEW result AS {sql}")
        write_preview(tmp_path, "sorted_test", conn, "result")


def test_排序跨整份结果而不是只排当前这一页(tmp_path):

    from modules.data_platform.preview_store import read_page

    _preview(tmp_path)
    rows, matched, total = read_page(
        tmp_path, "sorted_test", page=1, page_size=5, sort="i", descending=True
    )
    assert [row["i"] for row in rows] == [449, 448, 447, 446, 445]
    assert (matched, total) == (450, 450)


def test_筛选跨整份结果并且分页按筛后的行数算(tmp_path):
    from contracts.common import ColumnCondition
    from modules.data_platform.preview_store import read_page

    _preview(tmp_path)
    rows, matched, total = read_page(
        tmp_path,
        "sorted_test",
        page=1,
        page_size=1000,
        filters=[ColumnCondition(column="bucket", operator="eq", values=["3"])],
    )
    assert matched == len([i for i in range(450) if i % 7 == 3])
    assert total == 450, "总行数仍然是整份结果，筛掉多少要看得出来"
    assert len(rows) == matched
    assert all(row["bucket"] == 3 for row in rows)


def test_文本筛选是包含而不是让人写通配符(tmp_path):
    from contracts.common import ColumnCondition
    from modules.data_platform.preview_store import read_page

    _preview(tmp_path)
    _, matched, _ = read_page(
        tmp_path,
        "sorted_test",
        page=1,
        page_size=10,
        filters=[ColumnCondition(column="label", operator="like", values=["row44"])],
    )

    assert matched == 11


def test_排序和筛选能叠加(tmp_path):
    from contracts.common import ColumnCondition
    from modules.data_platform.preview_store import read_page

    _preview(tmp_path)
    rows, matched, _ = read_page(
        tmp_path,
        "sorted_test",
        page=1,
        page_size=3,
        sort="i",
        descending=True,
        filters=[ColumnCondition(column="bucket", operator="eq", values=["3"])],
    )
    assert [row["i"] for row in rows] == [444, 437, 430]
    assert matched == 64


def test_排序或筛选用了不存在的列时说清是哪一列(tmp_path):
    from contracts.common import ColumnCondition
    from contracts.errors import ConflictError
    from modules.data_platform.preview_store import read_page

    _preview(tmp_path)
    with pytest.raises(ConflictError, match="没有这一列"):
        read_page(tmp_path, "sorted_test", sort="不存在的列")
    with pytest.raises(ConflictError, match="没有这一列"):
        read_page(
            tmp_path,
            "sorted_test",
            filters=[ColumnCondition(column="missing_col", operator="eq", values=["1"])],
        )


def test_带引号和单引号的值筛不出第二条语句(tmp_path):

    from contracts.common import ColumnCondition
    from modules.data_platform.preview_store import read_page

    _preview(tmp_path, "SELECT 'a''b\"c' AS odd, 1 AS i")
    rows, matched, _ = read_page(
        tmp_path,
        "sorted_test",
        filters=[ColumnCondition(column="odd", operator="eq", values=["a'b\"c"])],
    )
    assert matched == 1 and rows[0]["i"] == 1


def test_取值清单去重排序并告诉你一共有多少种(tmp_path):
    from modules.data_platform.preview_store import distinct_values

    _preview(tmp_path)
    values, kinds = distinct_values(tmp_path, "sorted_test", column="bucket", limit=3)
    assert kinds == 7, "种类数要照实给：只列了 3 个而实际有 7 种，界面得说得出来"
    assert values == ["0", "1", "2"], "去重、排序，并且给的是字符串"


def test_取值清单能按关键字搜(tmp_path):
    from modules.data_platform.preview_store import distinct_values

    _preview(tmp_path)
    values, kinds = distinct_values(tmp_path, "sorted_test", column="label", search="row44")
    assert kinds == 11
    assert values[0] == "row44"


def test_取值清单里的金额不经float(tmp_path):
    from modules.data_platform.preview_store import distinct_values

    _preview(tmp_path, "SELECT 12345678901234567890.123456::DECIMAL(38,6) AS amount")
    values, _ = distinct_values(tmp_path, "sorted_test", column="amount")
    assert values == ["12345678901234567890.123456"]


def test_取值清单对不存在的列说清是哪一列(tmp_path):
    from contracts.errors import ConflictError
    from modules.data_platform.preview_store import distinct_values

    _preview(tmp_path)
    with pytest.raises(ConflictError, match="没有这一列"):
        distinct_values(tmp_path, "sorted_test", column="missing_col")


def test_SQL引用平台数据表时入队要把它的版本钉住():

    from contracts.dataset_collection import DatasetCollectionDraft
    from modules.data_platform.collection_jobs import _pinned_assets

    draft = DatasetCollectionDraft(
        id="c",
        name="C",
        tables=[
            DatasetTableEntry(
                id="q",
                name="查询",
                source={
                    "kind": "sql",
                    "sql": "SELECT * FROM fact",
                    "inputs": [{"alias": "fact", "table_asset_id": "apm_valuation"}],
                },
                storage_mode="materialized",
            )
        ],
    )
    assert _pinned_assets([draft.tables[0]]) == {"apm_valuation"}


def test_钉版本要连着SQL的依赖链一起():
    from contracts.dataset_collection import DatasetCollectionDraft
    from modules.data_platform.collection_jobs import _pinned_assets
    from modules.data_platform.preparation_sql import input_entries

    draft = DatasetCollectionDraft(
        id="c",
        name="C",
        tables=[
            DatasetTableEntry(
                id="base",
                name="底表",
                source={"kind": "table_asset", "table_asset_id": "asset_a"},
            ),
            DatasetTableEntry(
                id="q",
                name="查询",
                source={
                    "kind": "sql",
                    "sql": "SELECT * FROM base JOIN other ON true",
                    "inputs": [
                        {"alias": "base", "table_id": "base"},
                        {"alias": "other", "table_asset_id": "asset_b"},
                    ],
                },
                storage_mode="materialized",
            ),
        ],
    )
    entries = input_entries(draft.tables[1], draft)
    assert _pinned_assets(entries) == {"asset_a", "asset_b"}


def test_上游已生成时读它本次的文件而不是从源头重算(tmp_path) -> None:
    import duckdb

    from modules.data_platform.preparation_sql import input_entries, register_inputs

    upstream = {
        "id": "a", "name": "a", "storage_mode": "materialized",

        "source": {"kind": "sql", "sql": "SELECT * FROM not_exists", "inputs": [], "externals": []},
        "columns": [{"column": "id", "type": "string", "nullable": False}], "grain": ["id"],
    }  # fmt: skip
    downstream = {
        "id": "b", "name": "b", "storage_mode": "materialized",
        "source": {"kind": "sql", "sql": "SELECT id FROM up",
                   "inputs": [{"alias": "up", "table_id": "a"}], "externals": []},
        "columns": [{"column": "id", "type": "string", "nullable": False}], "grain": ["id"],
    }  # fmt: skip
    draft = DatasetCollectionDraft.model_validate(
        {"id": "c", "name": "c", "tables": [upstream, downstream]}
    )
    built_file = tmp_path / "a.parquet"
    with duckdb.connect() as conn:
        conn.execute(f"COPY (SELECT 'x' AS id) TO '{built_file}' (FORMAT PARQUET)")
        entries = input_entries(draft.tables[1], draft, built={"a"})
        assert [e.id for e in entries] == ["a", "b"]
        view = register_inputs(conn, None, entries, None, "c", built={"a": built_file})  # type: ignore[arg-type]
        assert conn.execute(f"SELECT * FROM {view}").fetchall() == [("x",)]


def test_预览现算物化上游时按构建写文件的类型CAST_下游结果一致(tmp_path) -> None:

    import duckdb

    from modules.data_platform.mapping import duckdb_type
    from modules.data_platform.prep import result_columns
    from modules.data_platform.preparation_sql import input_entries, register_inputs

    upstream = {
        "id": "a", "name": "a", "storage_mode": "materialized",
        "source": {"kind": "sql", "inputs": [], "externals": [],
                   "sql": "SELECT * FROM (VALUES ('x', 9.0::DOUBLE), ('y', 10.0::DOUBLE)) t(id, v)"},
        "columns": [{"column": "id", "type": "string", "nullable": False}], "grain": ["id"],
    }  # fmt: skip
    downstream = {
        "id": "b", "name": "b", "storage_mode": "materialized",
        "source": {"kind": "sql", "sql": "SELECT max(v) AS m FROM up",
                   "inputs": [{"alias": "up", "table_id": "a"}], "externals": []},
        "columns": [], "grain": [],
    }  # fmt: skip
    draft = DatasetCollectionDraft.model_validate(
        {"id": "c", "name": "c", "tables": [upstream, downstream]}
    )
    with duckdb.connect() as conn:
        view = register_inputs(conn, None, input_entries(draft.tables[1], draft), None, "c")  # type: ignore[arg-type]
        preview = conn.execute(f"SELECT m FROM {view}").fetchone()
    built_file = tmp_path / "a.parquet"
    with duckdb.connect() as conn:
        view = register_inputs(conn, None, input_entries(draft.tables[0], draft), None, "c")  # type: ignore[arg-type]
        select = ", ".join(
            f'CAST("{c.column}" AS {duckdb_type(c)}) AS "{c.column}"'
            for c in result_columns(conn, view)
        )
        conn.execute(f"COPY (SELECT {select} FROM {view}) TO '{built_file}' (FORMAT PARQUET)")
    with duckdb.connect() as conn:
        entries = input_entries(draft.tables[1], draft, built={"a"})
        view = register_inputs(conn, None, entries, None, "c", built={"a": built_file})  # type: ignore[arg-type]
        build = conn.execute(f"SELECT m FROM {view}").fetchone()
    assert preview == build == ("9.0",)


def _dw(**kwargs):

    from contracts.connection import ConnectionSpec

    base = {"id": "dw", "name": "数仓", "kind": "duckdb", "dsn": "duckdb:///dw.duckdb"}
    return ConnectionSpec(**{**base, **kwargs})


def _spill(tmp_path, monkeypatch, batches, max_rows=10, deadline=None):
    from contracts.sql import ExternalSource
    from modules.data_platform import external_sql

    monkeypatch.setattr(
        external_sql, "_prepare", lambda session, sources: [(sources[0], _dw(), "dsn")]
    )

    def fake_batches(spec, dsn, sql, *, consume, data_root=None, **_kwargs):
        for batch in batches:
            if callable(batch):
                batch()
            else:
                consume(batch)

    monkeypatch.setattr(external_sql.db_engine, "for_each_batch", fake_batches)
    source = ExternalSource(alias="x", connection_id="c1", sql="SELECT v FROM t", max_rows=max_rows)
    [table] = external_sql.resolve(
        None,  # type: ignore[arg-type]
        [source],
        data_root=tmp_path,
        spill_dir=tmp_path / "spill",
        deadline=deadline,
    )
    return table


def _read(table):
    import duckdb

    files = ", ".join(f"'{p}'" for p in table.paths)
    return duckdb.sql(f"SELECT * FROM read_parquet([{files}], union_by_name = true)").fetchall()


def test_外部取数落盘不受max_rows限制(tmp_path, monkeypatch) -> None:
    import pyarrow as pa

    batches = [pa.table({"v": list(range(i * 1000, (i + 1) * 1000))}) for i in range(3)]
    table = _spill(tmp_path, monkeypatch, batches)
    assert table.table is None and table.rows == 3000
    assert len(_read(table)) == 3000


def test_外部取数落盘时DECIMAL精度逐批变大也读得回且不失真(tmp_path, monkeypatch) -> None:
    from decimal import Decimal

    import pyarrow as pa

    batches = [
        pa.table({"v": pa.array([Decimal("1.25")], pa.decimal128(3, 2))}),
        pa.table({"v": pa.array([Decimal("12345.67")], pa.decimal128(7, 2))}),
    ]
    table = _spill(tmp_path, monkeypatch, batches)
    assert len(table.paths) == 2
    assert sorted(r[0] for r in _read(table)) == [Decimal("1.25"), Decimal("12345.67")]


def test_外部取数落盘时磁盘不够就停下(tmp_path, monkeypatch) -> None:

    import shutil
    from collections import namedtuple

    import pyarrow as pa

    from contracts.errors import InvalidRequestError

    usage = namedtuple("usage", "total used free")
    monkeypatch.setattr(shutil, "disk_usage", lambda _: usage(0, 0, 10 * 1024 * 1024))
    with pytest.raises(InvalidRequestError, match="磁盘只剩 10MB"):
        _spill(tmp_path, monkeypatch, [pa.table({"v": [1]})])
    assert not list((tmp_path / "spill").glob("*.parquet"))


def test_外部取数落盘时首批全NULL后面是字符串也读得回(tmp_path, monkeypatch) -> None:
    import pyarrow as pa

    batches = [pa.table({"v": pa.array([None, None], pa.null())}), pa.table({"v": ["a", "b"]})]
    table = _spill(tmp_path, monkeypatch, batches)
    assert table.rows == 4
    assert sorted(r[0] or "" for r in _read(table)) == ["", "", "a", "b"]


def test_外部取数落盘空结果也留下带列名的文件(tmp_path, monkeypatch) -> None:
    import pyarrow as pa

    table = _spill(tmp_path, monkeypatch, [pa.table({"v": pa.array([], pa.null())})])
    assert table.rows == 0 and len(table.paths) == 1
    assert _read(table) == []


def test_取消在半路被包成AppError也照样抛QueryCancelledError(monkeypatch):
    from contracts.errors import ErrorCode, InvalidRequestError
    from core.duckdb_sandbox import QueryCancelledError
    from modules.data_platform import collection_jobs

    stop = {"v": False}

    def fake_fetch(session, entries, **_kwargs):
        stop["v"] = True
        raise InvalidRequestError("查询失败：已取消", code=ErrorCode.UPSTREAM_ERROR)

    monkeypatch.setattr(collection_jobs, "fetch_externals", fake_fetch)
    draft = _with_externals("SELECT 1 AS n", [_external()])
    with pytest.raises(QueryCancelledError):
        run_entry(_session(draft), draft.tables[1], limit=200, should_stop=lambda: stop["v"])


def test_已生成上游的外部表不重取且各文件都进沙箱白名单(monkeypatch):
    import shutil
    import uuid

    import duckdb

    from contracts.dataset_collection import DatasetCollectionDraft
    from core.settings import get_settings
    from modules.data_platform import external_sql

    root = get_settings().data_root / f"_t3_{uuid.uuid4().hex}"
    root.mkdir(parents=True)
    try:
        built_file = root / "a.parquet"
        duckdb.sql(f"COPY (SELECT 1 AS id, 'x' AS k) TO '{built_file}' (FORMAT PARQUET)")

        def ext(alias):
            return {"alias": alias, "connection_id": "dw", "sql": f"SELECT {alias}", "max_rows": 5}

        draft = DatasetCollectionDraft.model_validate(
            {
                "id": "c",
                "name": "c",
                "tables": [
                    {
                        "id": "a",
                        "name": "a",
                        "storage_mode": "materialized",
                        "source": {
                            "kind": "sql",
                            "sql": "SELECT 1",
                            "inputs": [],
                            "externals": [ext("ea")],
                        },
                    },
                    {
                        "id": "b",
                        "name": "b",
                        "storage_mode": "materialized",
                        "source": {
                            "kind": "sql",
                            "sql": "SELECT up.id, e.v FROM up JOIN eb e ON up.k = e.k",
                            "inputs": [{"alias": "up", "table_id": "a"}],
                            "externals": [ext("eb")],
                        },
                    },
                ],
            }
        )
        import pyarrow as pa

        fetched = []
        monkeypatch.setattr(
            external_sql,
            "_prepare",
            lambda session, sources: [(s_, _dw(), "dsn") for s_ in sources],
        )

        def fake_batches(spec, dsn, sql, *, consume, data_root=None, **_kwargs):
            fetched.append(sql)
            consume(pa.table({"k": ["x"], "v": [42]}))

        monkeypatch.setattr(external_sql.db_engine, "for_each_batch", fake_batches)
        _, rows, reason = run_entry(
            _session(draft),
            draft.tables[1],
            limit=10,
            built={"a": built_file},
            spill_dir=root / "spill",
        )
        assert not reason, reason
        assert rows == [{"id": 1, "v": 42}]
        assert fetched == ["SELECT eb"], "已生成的上游 a 的外部表不该再取"
    finally:
        shutil.rmtree(root, ignore_errors=True)


def test_准备SQL里无时区时间按UTC解释():

    from datetime import datetime, timezone

    draft = DatasetCollectionDraft(
        id="tz",
        name="tz",
        tables=[
            DatasetTableEntry(
                id="q",
                name="q",
                source={
                    "kind": "sql",
                    "sql": "SELECT CAST(TIMESTAMP '2026-01-01 08:00:00' AS TIMESTAMPTZ) AS t",
                    "inputs": [],
                },
                storage_mode="materialized",
            )
        ],
    )
    session = MagicMock()
    session.info = {"collection_definition": draft}
    _, rows, reason = run_entry(session, draft.tables[0], limit=10)
    assert not reason
    assert rows[0]["t"].astimezone(timezone.utc) == datetime(2026, 1, 1, 8, tzinfo=timezone.utc)


def test_准备SQL执行时DuckDB会话时区固定UTC_与宿主机无关(monkeypatch):

    from modules.data_platform import collection_jobs

    seen: list[str | None] = []
    real = collection_jobs.sandboxed

    def spy(*args, **kwargs):
        seen.append(kwargs.get("timezone"))
        return real(*args, **kwargs)

    monkeypatch.setattr(collection_jobs, "sandboxed", spy)
    draft = DatasetCollectionDraft(
        id="tz2",
        name="tz2",
        tables=[
            DatasetTableEntry(
                id="q",
                name="q",
                source={"kind": "sql", "sql": "SELECT 1 AS v", "inputs": []},
                storage_mode="materialized",
            )
        ],
    )
    session = MagicMock()
    session.info = {"collection_definition": draft}
    _, _, reason = run_entry(session, draft.tables[0], limit=10)
    assert not reason
    assert seen == ["UTC"]


def test_外部取数的语句超时收紧到剩余时间_不低于1秒_不超过连接上配的():
    import time

    from modules.data_platform.external_sql import _within

    now = time.monotonic()
    assert _within(_dw(query_timeout=3600), now + 5.2).query_timeout == 6, "向上取整到秒"
    assert _within(_dw(query_timeout=30), now + 7000.5).query_timeout == 30, "不放宽连接上配的"

    assert _within(_dw(query_timeout=30), now - 3).query_timeout == 1
    assert _within(_dw(query_timeout=30), None).query_timeout == 30, "不给时限（SQL 控制台）就照旧"


def test_外部取数源源不断时到时限也停下_说清是哪张外部表(tmp_path, monkeypatch) -> None:

    import time

    import pyarrow as pa

    from contracts.errors import InvalidRequestError

    deadline = time.monotonic() + 0.2
    batches = [pa.table({"v": [1]}), lambda: time.sleep(0.3), pa.table({"v": [2]})]
    with pytest.raises(InvalidRequestError, match="外部表「x」（数据源「数仓」）取数超时"):
        _spill(tmp_path, monkeypatch, batches, deadline=deadline)


def test_时限之后才撞上的非超时错误照原话报_不改成取数超时(tmp_path, monkeypatch) -> None:

    import time

    from contracts.errors import ErrorCode, InvalidRequestError

    def late_error():
        time.sleep(0.2)
        raise InvalidRequestError("列「v」装不进列式类型", code=ErrorCode.INVALID_QUERY)

    with pytest.raises(InvalidRequestError, match="列「v」装不进列式类型"):
        _spill(tmp_path, monkeypatch, [late_error], deadline=time.monotonic() + 0.1)


def test_SQLServer的语句超时不按剩余时间收紧():

    import time

    from modules.data_platform.external_sql import _within

    spec = _dw(kind="sqlserver", dsn="mssql+pymssql://u:p@h:1433/db", query_timeout=30)
    assert _within(spec, time.monotonic() + 5.2).query_timeout == 30


def _hung_external(monkeypatch, query_timeout=3600):

    from core.settings import get_settings
    from modules.data_platform import external_sql

    dsn = get_settings().database_url
    spec = _dw(kind="postgresql", dsn=dsn, query_timeout=query_timeout)
    monkeypatch.setattr(
        external_sql, "_prepare", lambda session, sources: [(s_, spec, dsn) for s_ in sources]
    )

    return _with_externals(
        "SELECT * FROM org",
        [_external(sql="SELECT pg_sleep(20) AS x")],
        inputs=[{"alias": "calendar", "table_id": "dates"}],
    )


@pytest.mark.integration
def test_外部查询卡在远端时按剩余时间中断_说清是哪张外部表(tmp_path, monkeypatch) -> None:

    import time

    draft = _hung_external(monkeypatch)
    started = time.monotonic()
    _, _, reason = run_entry(
        _session(draft),
        draft.tables[1],
        limit=None,
        timeout_seconds=1.5,
        spill_dir=tmp_path / "spill",
    )
    assert time.monotonic() - started < 10, "卡住的外部查询没按剩余时间停下"
    assert "外部表「org」（数据源「数仓」）取数超时" in reason, reason


@pytest.mark.integration
def test_外部查询卡在远端时点了取消_最迟到时限停下并报取消(tmp_path, monkeypatch) -> None:

    import time

    from core.duckdb_sandbox import QueryCancelledError

    draft = _hung_external(monkeypatch)
    started = time.monotonic()
    with pytest.raises(QueryCancelledError):
        run_entry(
            _session(draft),
            draft.tables[1],
            limit=None,
            timeout_seconds=1.5,
            should_stop=lambda: True,
            spill_dir=tmp_path / "spill",
        )
    assert time.monotonic() - started < 10


def test_取数用掉的时间从同一个时限里扣_DuckDB那段只拿剩下的(monkeypatch) -> None:

    import time
    from types import SimpleNamespace

    import pyarrow as pa

    from modules.data_platform import collection_jobs
    from modules.data_platform.external_sql import ExternalTable

    skew = [0.0]
    monkeypatch.setattr(
        collection_jobs, "time", SimpleNamespace(monotonic=lambda: time.monotonic() + skew[0])
    )

    def slow_fetch(session, entries, **_kwargs):
        skew[0] = 9.5
        return {"query": [ExternalTable("org", "dw", pa.table({"v": [1]}), 1)]}

    monkeypatch.setattr(collection_jobs, "fetch_externals", slow_fetch)
    draft = _with_externals(
        "SELECT count(*) AS n FROM range(1000000000000) t(i), org",
        [_external()],
        inputs=[{"alias": "calendar", "table_id": "dates"}],
    )
    started = time.monotonic()
    _, _, reason = run_entry(_session(draft), draft.tables[1], limit=10, timeout_seconds=10)
    assert "被中断" in reason, reason

    assert time.monotonic() - started < 5


def _capture_resolve(monkeypatch, table):
    from modules.data_platform import external_sql
    from modules.data_platform.external_sql import ExternalTable

    calls: list[dict] = []

    def fake(session, sources, **kwargs):
        calls.append({"sources": list(sources), "spill_dir": kwargs.get("spill_dir")})
        return [
            ExternalTable(
                alias=s.alias, connection_id=s.connection_id, table=table, rows=table.num_rows
            )
            for s in sources
        ]

    monkeypatch.setattr(external_sql, "resolve", fake)
    return calls


HIVE_SQL = (
    "SELECT `code`, concat(`code`, '_tag') AS x FROM `sales`.`orders` WHERE dt >= '2026-01-01'"
)


def test_只读一个数据源的SQL原样交给那个库执行(monkeypatch):
    import pyarrow as pa

    calls = _capture_resolve(monkeypatch, pa.table({"code": ["A", "B"], "x": ["p", "q"]}))
    draft = _with_externals(HIVE_SQL, [_external("orders", "SELECT * FROM sales.orders")])
    columns, rows, reason = run_entry(_session(draft), draft.tables[1], limit=200)
    assert not reason, reason
    [call] = calls
    [sent] = call["sources"]

    assert (sent.connection_id, sent.sql) == ("dw", HIVE_SQL)
    assert rows == [{"code": "A", "x": "p"}, {"code": "B", "x": "q"}]
    assert [c.column for c in columns] == ["code", "x"]


def test_同一个数据源的多张表也整段交给那个库(monkeypatch):
    import pyarrow as pa

    calls = _capture_resolve(monkeypatch, pa.table({"n": [1]}))
    sql = "SELECT count(*) AS n FROM sales.orders o JOIN sales.customers c ON o.cid = c.id"
    draft = _with_externals(
        sql,
        [
            _external("orders", "SELECT * FROM sales.orders"),
            _external("customers", "SELECT * FROM sales.customers"),
        ],
    )
    _, rows, reason = run_entry(_session(draft), draft.tables[1], limit=200)
    assert not reason, reason
    assert [s.sql for s in calls[0]["sources"]] == [sql]


@pytest.mark.parametrize(
    ("sql", "fetch", "alias", "direct"),
    [
        ("SELECT orders.amount FROM sales.orders", "SELECT * FROM sales.orders", "orders", True),
        ("SELECT orders . amount FROM sales.orders", "SELECT * FROM sales.orders", "orders", True),
        ("SELECT * FROM Orders", 'SELECT * FROM "Orders"', "Orders", False),
        ('SELECT * FROM "Orders"', "SELECT * FROM Orders", "Orders", False),
        ('SELECT * FROM "orders"', "SELECT * FROM orders", "orders", True),
        ('SELECT * FROM "sales.orders"', "SELECT * FROM sales.orders", "orders", False),
        (
            "SELECT * FROM sales.orders UNION ALL SELECT * FROM orders",
            "SELECT * FROM sales.orders",
            "orders",
            False,
        ),
    ],
)
def test_直连判定保留引号语义并区分列限定符(sql, fetch, alias, direct):
    from modules.data_platform.preparation_sql import direct_source

    draft = _with_externals(sql, [_external(alias, fetch)])
    assert (direct_source(draft.tables[1].source, kind="postgresql") is not None) == direct


@pytest.mark.parametrize(
    ("kind", "sql", "fetch", "direct"),
    [
        (
            "impala",
            '-- 说明\nSELECT sum(amount) FROM sales.orders WHERE pt="20261011"',
            "SELECT * FROM sales.orders",
            True,
        ),
        (
            "doris",
            'SELECT sum(amount) FROM sales.orders WHERE pt="20261011"',
            "SELECT * FROM sales.orders",
            True,
        ),
        ("impala", "SELECT * FROM `Sales`.`Orders`", "SELECT * FROM sales.orders", True),
        ("postgresql", 'SELECT * FROM "sales"."orders"', "SELECT * FROM sales.orders", True),
        ("postgresql", 'SELECT * FROM "Sales"."Orders"', "SELECT * FROM sales.orders", False),
        ("postgresql", 'SELECT * FROM "Orders"', 'SELECT * FROM "Orders"', True),
        ("postgresql", "SELECT * FROM Orders", 'SELECT * FROM "Orders"', False),
        ("oracle", 'SELECT * FROM "ORDERS"', "SELECT * FROM orders", True),
        ("oracle", 'SELECT * FROM "orders"', "SELECT * FROM orders", False),
        ("doris", "SELECT * FROM Orders", "SELECT * FROM orders", False),
        ("doris", "SELECT * FROM `sales--x`.orders", "SELECT * FROM `sales- -x`.orders", False),
        ("mysql", "SELECT * FROM `sales--x`.orders", "SELECT * FROM `sales- -x`.orders", False),
        (
            "impala",
            "SELECT * FROM `sales[broadcast]`.orders",
            "SELECT * FROM `sales `.orders",
            False,
        ),
        ("impala", "SELECT * FROM orders", "SELECT * FROM sales.orders", False),
        (
            "impala",
            "WITH q AS (SELECT * FROM sales.orders) SELECT * FROM q",
            "SELECT * FROM sales.orders",
            True,
        ),
        (
            "impala",
            "WITH orders AS (SELECT 1) SELECT * FROM orders -- sales.orders",
            "SELECT * FROM sales.orders",
            False,
        ),
        ("impala", "SELECT 'sales.orders' AS note FROM other", "SELECT * FROM sales.orders", False),
        ("impala", "SELECT * FROM other -- sales.orders", "SELECT * FROM sales.orders", False),
        (
            "impala",
            "SELECT * FROM sales.orders UNION ALL SELECT * FROM other",
            "SELECT * FROM sales.orders",
            False,
        ),
        (
            "impala",
            "SELECT (SELECT count(*) FROM other) FROM sales.orders",
            "SELECT * FROM sales.orders",
            False,
        ),
        (
            "impala",
            "SELECT * FROM sales.orders",
            "SELECT * FROM sales.orders WHERE active = 1",
            False,
        ),
        ("impala", "SELECT * FROM sales.orders", "SELECT amount FROM sales.orders", False),
        ("impala", "SELECT * FROM sales.orders", "SELECT * FROM sales.orders AS orders", False),
        ("duckdb", "SELECT * FROM orders", "SELECT * EXCLUDE(amount) FROM orders", False),
        ("duckdb", "SELECT * FROM orders", "SELECT * REPLACE(0 AS amount) FROM orders", False),
    ],
)
def test_direct_source_uses_dialect_and_real_scoped_table_references(kind, sql, fetch, direct):
    from modules.data_platform.preparation_sql import direct_source

    draft = _with_externals(sql, [_external("orders", fetch)])
    assert (direct_source(draft.tables[1].source, kind=kind) is not None) == direct


def test_lateral_file_function_cannot_bypass_preparation_sandbox(tmp_path):
    from pathlib import Path

    import duckdb
    import pyarrow as pa

    from core.duckdb_sandbox import sandboxed
    from modules.data_platform.preparation_sql import direct_source

    public_file = Path(__file__).resolve().parents[2] / "README.md"
    sql = f"SELECT count(*) FROM orders CROSS JOIN LATERAL read_text('{public_file}')"
    draft = _with_externals(sql, [_external("orders", "SELECT * FROM orders")])
    table = pa.table({"id": [1]})
    with duckdb.connect() as native:
        native.register("orders", table)
        assert native.execute(sql).fetchone() == (1,)
    with sandboxed(tmp_path, allowed_paths=[]) as local:
        local.register("orders", table)
        with pytest.raises(duckdb.Error, match="disabled"):
            local.execute(sql).fetchall()
    assert direct_source(draft.tables[1].source, kind="duckdb") is None


@pytest.mark.parametrize("kind", ["impala", "doris"])
def test_comments_and_double_quoted_partition_filter_execute_the_original_sql(monkeypatch, kind):
    import pyarrow as pa

    sql = '-- 说明\nSELECT sum(amount) AS total FROM sales.orders WHERE pt="20261011"'
    calls = _capture_resolve(monkeypatch, pa.table({"total": [1]}))
    draft = _with_externals(sql, [_external("orders", "SELECT * FROM sales.orders")])
    session = _session(draft)
    session.get.return_value.kind = kind
    _, rows, reason = run_entry(session, draft.tables[1], limit=200)
    assert not reason, reason
    assert rows == [{"total": 1}]
    assert [source.sql for source in calls[0]["sources"]] == [sql]


@pytest.mark.parametrize("kind", ["impala", "doris"])
@pytest.mark.parametrize(
    ("sql", "reason_text"),
    [
        (
            "SELECT building_code -- 逗号被注释了,\n sum(leased_area) / sum(nla) FROM ads_operation_report_building_ops_ds GROUP BY building_code",
            "SQL 解析失败",
        ),
        (
            "SELECT some_func(leased_area USING nla) FROM ads_operation_report_building_ops_ds",
            "SQL 解析失败",
        ),
        (
            "SELECT building_code FROM ads_operation_report_building_ops_ds; DELETE FROM ads_operation_report_building_ops_ds",
            "只能执行一条",
        ),
    ],
)
def test_invalid_same_source_sql_fails_before_fetching_complete_tables(
    monkeypatch, kind, sql, reason_text
):
    import pyarrow as pa

    calls = _capture_resolve(monkeypatch, pa.table({"building_code": ["A"]}))
    draft = _with_externals(
        sql,
        [
            _external(
                "ads_operation_report_building_ops_ds",
                "SELECT * FROM ads_operation_report_building_ops_ds",
            )
        ],
    )
    session = _session(draft)
    session.get.return_value.kind = kind
    _, rows, reason = run_entry(session, draft.tables[1], limit=200)
    assert reason_text in reason
    assert rows == []
    assert calls == []


@pytest.mark.parametrize("building", [False, True])
@pytest.mark.parametrize("empty", [False, True])
def test_sql_expression_columns_get_stable_names_without_losing_values(
    monkeypatch, tmp_path, building, empty
):
    from decimal import Decimal

    import pyarrow as pa

    expression = "sum(leased_area) / sum(nla)"
    long_name = "x" * 160
    table = pa.table(
        {
            "building_code": pa.array([] if empty else ["A"], pa.string()),
            expression: pa.array([] if empty else [Decimal("0.123456")], pa.decimal128(18, 6)),
            "sum_leased_area____sum_nla": pa.array([] if empty else [7], pa.int64()),
            'a"b': pa.array([] if empty else [8], pa.int64()),
            "a_b": pa.array([] if empty else [9], pa.int64()),
            long_name: pa.array([] if empty else [10], pa.int64()),
        }
    )
    _capture_resolve(monkeypatch, table)
    draft = _with_externals("SELECT * FROM orders", [_external("orders", "SELECT * FROM orders")])
    captured = []

    def consume(conn, view, columns):
        names = [column.column for column in columns]
        captured.extend(
            dict(zip(names, row, strict=True))
            for row in conn.execute(f"SELECT * FROM {view}").fetchall()
        )

    columns, rows, reason = run_entry(
        _session(draft),
        draft.tables[1],
        limit=None if building else 200,
        spill_dir=tmp_path / "spill" if building else None,
        consume=consume if building else None,
    )
    assert not reason, reason
    assert columns[0].column == "building_code"
    assert columns[2].column == "sum_leased_area____sum_nla"
    assert columns[4].column == "a_b"
    assert len({column.column.casefold() for column in columns}) == 6
    assert all(len(column.column) <= 128 for column in columns)
    assert columns[1].label == expression
    assert columns[3].label == 'a"b'
    assert columns[5].label == long_name
    assert (columns[1].type, columns[1].precision, columns[1].scale) == ("decimal", 18, 6)
    output = captured if building else rows
    if empty:
        assert output == []
    else:
        assert list(output[0].values()) == ["A", Decimal("0.123456"), 7, 8, 9, 10]


def test_local_sql_expression_columns_are_named_before_prep_steps():
    from modules.data_platform.collection_jobs import _merge_published_entry

    draft = definition("SELECT count(*) FROM calendar")
    draft.tables[1] = DatasetTableEntry.model_validate(
        {
            **draft.tables[1].model_dump(),
            "prep_steps": [
                {"id": "rename", "kind": "rename_column", "column": "count_star", "to": "total"}
            ],
            "columns": [{"column": "total", "label": "日期总数", "type": "integer"}],
        }
    )
    columns, rows, reason = run_entry(_session(draft), draft.tables[1], limit=200)
    assert not reason, reason
    assert rows == [{"total": 366}]
    assert columns[0].label == "count_star()"
    merged = _merge_published_entry(draft.tables[1], columns, "")
    assert merged.columns[0].label == "日期总数"


@pytest.mark.parametrize("building", [False, True])
@pytest.mark.parametrize("empty", [False, True])
def test_duplicate_remote_columns_survive_preview_and_parquet_build(
    monkeypatch, tmp_path, building, empty
):
    from decimal import Decimal

    import duckdb

    from contracts.connection import ConnectionSpec
    from core.settings import get_settings
    from modules.data_platform import collection_jobs, external_sql

    warehouse = tmp_path / "warehouse.duckdb"
    with duckdb.connect(str(warehouse)) as conn:
        conn.execute("CREATE TABLE revenue(amount DECIMAL(38,6))")
        conn.execute("INSERT INTO revenue VALUES (9007199254740993.123456)")
    spec = ConnectionSpec(id="dw", name="数仓", kind="duckdb", dsn="duckdb:///warehouse.duckdb")
    monkeypatch.setattr(
        external_sql,
        "_prepare",
        lambda session, sources: [(source, spec, spec.dsn) for source in sources],
    )
    settings = get_settings().model_copy(update={"data_root": tmp_path})
    monkeypatch.setattr(collection_jobs, "get_settings", lambda: settings)
    sql = "SELECT amount AS metric, amount + 1 AS metric, amount + 2 AS metric_1 FROM revenue"
    if empty:
        sql += " WHERE false"
    draft = _with_externals(sql, [_external("revenue", "SELECT * FROM revenue")])
    session = _session(draft)
    session.get.return_value.kind = "duckdb"
    target = tmp_path / "result.parquet"

    def consume(conn, view, columns):
        conn.execute(f"COPY (SELECT * FROM {view}) TO '{target}' (FORMAT PARQUET)")

    columns, rows, reason = run_entry(
        session,
        draft.tables[1],
        limit=None if building else 200,
        spill_dir=tmp_path / "spill" if building else None,
        consume=consume if building else None,
        extra_paths=[target],
    )
    assert not reason, reason
    assert [column.column for column in columns] == ["metric", "metric_2", "metric_1"]
    assert columns[1].label == "metric"
    if building:
        with duckdb.connect() as conn:
            cursor = conn.execute(f"SELECT * FROM read_parquet('{target}')")
            rows = [
                dict(zip([column[0] for column in cursor.description], row, strict=True))
                for row in cursor.fetchall()
            ]
    assert rows == (
        []
        if empty
        else [
            {
                "metric": Decimal("9007199254740993.123456"),
                "metric_2": Decimal("9007199254740994.123456"),
                "metric_1": Decimal("9007199254740995.123456"),
            }
        ]
    )


@pytest.mark.parametrize("building", [False, True])
@pytest.mark.parametrize(
    ("fetch", "expected"),
    [("SELECT * FROM sales.orders", 100), ("SELECT * FROM sales.orders WHERE included = true", 10)],
)
def test_单源查询保留外部绑定的业务库和过滤(monkeypatch, tmp_path, building, fetch, expected):
    import duckdb

    from modules.data_platform import external_sql
    from modules.data_platform.external_sql import ExternalTable

    with duckdb.connect() as remote:
        remote.execute("CREATE SCHEMA sales")
        remote.execute(
            "CREATE TABLE sales.orders AS SELECT 10 AS amount, true AS included "
            "UNION ALL SELECT 90, false"
        )
        remote.execute("CREATE TABLE orders AS SELECT 999 AS amount, true AS included")
        sent = []

        def resolve(session, sources, **kwargs):
            result = []
            for source in sources:
                sent.append(source.sql)
                table = remote.execute(source.sql).to_arrow_table()
                result.append(
                    ExternalTable(
                        alias=source.alias,
                        connection_id=source.connection_id,
                        table=table,
                        rows=table.num_rows,
                    )
                )
            return result

        monkeypatch.setattr(external_sql, "resolve", resolve)
        draft = _with_externals(
            "SELECT sum(amount) AS total FROM orders", [_external("orders", fetch)]
        )
        built_rows = []

        def consume(conn, view, columns):
            built_rows.extend(
                {"total": row[0]} for row in conn.execute(f"SELECT total FROM {view}").fetchall()
            )

        _, rows, reason = run_entry(
            _session(draft),
            draft.tables[1],
            limit=None if building else 200,
            spill_dir=tmp_path / "spill" if building else None,
            consume=consume if building else None,
        )
        assert not reason, reason
        assert (built_rows if building else rows) == [{"total": expected}]
        assert sent == [fetch]


def test_跨数据源或带平台表的仍然取回来在本地join(monkeypatch):
    import pyarrow as pa

    calls = _capture_resolve(monkeypatch, pa.table({"code": ["A"]}))
    two_sources = _with_externals(
        "SELECT a.code FROM a JOIN b ON a.code = b.code",
        [
            _external("a", "SELECT code FROM t1"),
            {**_external("b", "SELECT code FROM t2"), "connection_id": "dw2"},
        ],
    )
    _, rows, reason = run_entry(_session(two_sources), two_sources.tables[1], limit=200)
    assert not reason, reason
    assert [s.sql for s in calls[0]["sources"]] == ["SELECT code FROM t1", "SELECT code FROM t2"]
    assert rows == [{"code": "A"}]


def test_构建时整段SQL也是分批落盘取回(monkeypatch, tmp_path):
    import pyarrow as pa

    calls = _capture_resolve(monkeypatch, pa.table({"code": ["A"]}))
    draft = _with_externals(HIVE_SQL, [_external("orders", "SELECT * FROM sales.orders")])
    _, _, reason = run_entry(
        _session(draft), draft.tables[1], limit=None, spill_dir=tmp_path / "spill"
    )
    assert not reason, reason
    assert calls[0]["spill_dir"] is not None and calls[0]["sources"][0].sql == HIVE_SQL


def _platform_table_run(monkeypatch, sql: str, limit: int | None = 10):
    from types import SimpleNamespace

    from modules.data_platform import collection_jobs, preparation_sql

    monkeypatch.setattr(collection_jobs, "authorized_paths", lambda *args, **kwargs: [])

    def fake_load(conn, session, *, source, view, **kwargs):
        conn.execute(f"CREATE TEMP VIEW {view} AS SELECT 'u1' AS user_id, 'east' AS region")

    monkeypatch.setattr(preparation_sql, "load_source", fake_load)
    draft = DatasetCollectionDraft(
        id="c",
        name="c",
        tables=[
            DatasetTableEntry(
                id="q",
                name="查询",
                source={
                    "kind": "sql",
                    "sql": sql,
                    "inputs": [{"alias": "demo_sales_permissions", "table_asset_id": "a1"}],
                    "externals": [],
                },
            )
        ],
    )
    session = _session(draft)
    session.get.return_value = SimpleNamespace(tenant_id="default", enabled=True)
    built_rows = []

    def consume(conn, view, columns):
        cursor = conn.execute(f"SELECT * FROM {view}")
        names = [column[0] for column in cursor.description]
        built_rows.extend(dict(zip(names, row, strict=True)) for row in cursor.fetchall())

    columns, rows, reason = run_entry(
        session, draft.tables[0], limit=limit, consume=consume if limit is None else None
    )
    return columns, built_rows if limit is None else rows, reason


@pytest.mark.parametrize("limit", [10, None], ids=["preview", "build"])
@pytest.mark.parametrize(
    "sql",
    [
        "SELECT * from  valuation.demo_sales_permissions",
        'SELECT * FROM "valuation"."demo_sales_permissions"',
        "WITH demo_sales_permissions AS (SELECT * FROM valuation.demo_sales_permissions) "
        "SELECT * FROM demo_sales_permissions",
    ],
)
def test_旧写法valuation点表名照样能用(monkeypatch, sql, limit):
    _, rows, reason = _platform_table_run(monkeypatch, sql, limit=limit)
    assert not reason, reason
    assert rows == [{"user_id": "u1", "region": "east"}]


def test_平台数据表裸表名照旧能用(monkeypatch):
    _, rows, reason = _platform_table_run(monkeypatch, "SELECT region FROM demo_sales_permissions")
    assert not reason, reason
    assert rows == [{"region": "east"}]


def test_别的库名点表名不认(monkeypatch):

    _, _, reason = _platform_table_run(
        monkeypatch, "SELECT region FROM sales.demo_sales_permissions"
    )
    assert reason
