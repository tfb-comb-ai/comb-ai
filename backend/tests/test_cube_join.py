from __future__ import annotations

from datetime import date
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock

import pyarrow as pa
import pyarrow.parquet as pq
import pytest

from contracts.errors import ForbiddenError, InvalidQueryError
from contracts.query import ExportRequest, NativeQueryRequest, NativeQueryResult, QueryJoin
from modules.cube_gateway import execution, joining
from modules.cube_gateway.registry import Artifact
from modules.data_platform import table_files
from modules.data_platform.table_files import TableColumn, TableFile

STORES = pa.table(
    {
        "store": pa.array([" S1", "S2 ", "S3", "S4", None], pa.string()),
        "region": pa.array(["华东", "华东", "华南", "华北", "华北"], pa.string()),
        "rent": pa.array(
            [Decimal("10.50"), Decimal("20.00"), Decimal("7.25"), None, Decimal("1")],
            pa.decimal128(18, 2),
        ),
        "code": pa.array([3, 4, 5, 6, 7], pa.int64()),
        "opened": pa.array(
            [date(2026, 9, 1), date(2026, 10, 1), date(2026, 11, 1), None, None], pa.date32()
        ),
        "__shuzi_loaded_at": pa.array(["x"] * 5, pa.string()),
    }
)
LABELS = (
    TableColumn("store", "门店", "string"),
    TableColumn("region", "大区", "string"),
    TableColumn("rent", "租金", "decimal"),
    TableColumn("code", "编码", "integer"),
    TableColumn("opened", "开业日", "date"),
)
ANNOTATION = {
    "measures": {"v.amount": {"type": "number"}, "v.orders": {"type": "number"}},
    "dimensions": {"v.store": {"type": "string"}, "v.code": {"type": "number"}},
    "timeDimensions": {},
}
AMOUNT = {"name": "amount", "type": "sum", "sql": '{CUBE}."amount"', "format": "currency"}


def model(**amount) -> dict:

    return {
        "cubes": [
            {
                "name": "c",
                "dimensions": [
                    {"name": "store", "type": "string", "sql": '{CUBE}."store"'},
                    {"name": "code", "type": "number", "sql": '{CUBE}."code"'},
                ],
                "measures": [
                    {**AMOUNT, **amount},
                    {"name": "orders", "type": "count", "title": "订单数"},
                ],
            }
        ],
        "views": [{"name": "v", "cubes": [{"join_path": "c", "includes": "*"}]}],
    }


MODEL = model()


def write(root: Path, table: pa.Table = STORES, name: str = "stores") -> TableFile:
    path = root / name / "v1" / f"{name}.parquet"
    path.parent.mkdir(parents=True, exist_ok=True)
    pq.write_table(table, path)
    return TableFile(name, "门店表", "v1", root, path, LABELS)


def session_for(file: TableFile | None, calls: list[str] | None = None):
    def resolve(session, table_id):
        if calls is not None:
            calls.append(table_id)
        assert file is not None and table_id == file.table_id
        return file

    info = {} if file is None else {joining.TABLE_RESOLVER: resolve}
    return SimpleNamespace(info=info)


def join(**updates) -> QueryJoin:
    values = {"table": "stores", "on": [{"member": "v.store", "column": "store"}]}
    values.update(updates)
    return QueryJoin.model_validate(values)


def run(
    file, rows, spec, *, annotation=ANNOTATION, cube_model=MODEL, view="v", partial=False, post=()
):
    return joining.apply(
        session_for(file),
        rows,
        annotation,
        spec,
        model=cube_model,
        view=view,
        post_columns=set(post),
        order=[],
        partial=partial,
        timeout=10,
    )


ROWS = [
    {"v.store": "S1", "v.code": "3", "v.amount": "100.10", "v.orders": "2"},
    {"v.store": "S2", "v.code": "4", "v.amount": "2.5", "v.orders": "1"},
    {"v.store": "S9", "v.code": "9", "v.amount": "7", "v.orders": "1"},
    {"v.store": None, "v.code": "0", "v.amount": "1", "v.orders": "1"},
]


def test_left_join_adds_table_columns_keeps_original_values_and_counts_unmatched(tmp_path):
    file = write(tmp_path)
    rows, annotation, stats = run(file, ROWS, join(columns=["region", "rent", "opened"]))
    assert [r["stores.region"] for r in rows] == ["华东", "华东", None, None]
    assert [r["stores.rent"] for r in rows] == ["10.50", "20.00", None, None]
    assert rows[0]["stores.opened"] == "2026-09-01T00:00:00.000"

    assert [r["v.amount"] for r in rows] == ["100.10", "2.5", "7", "1"]
    assert annotation["dimensions"]["stores.region"] == {
        "title": "门店表 · 大区",
        "shortTitle": "大区",
        "type": "string",
        "meta": {"join": {"table": "stores", "column": "region"}},
    }
    assert annotation["dimensions"]["stores.rent"]["type"] == "number"
    assert annotation["dimensions"]["stores.opened"]["type"] == "time"
    assert stats.model_dump() == {
        "table": "stores",
        "version": "v1",
        "rows": 4,
        "matched": 2,
        "unmatched": 2,
        "unmatched_examples": [{"v.store": "S9"}, {"v.store": None}],
        "table_rows": 5,
        "unused_keys": 2,
        "grouped": False,
    }


def test_inner_join_drops_unmatched_rows(tmp_path):
    rows, _, stats = run(write(tmp_path), ROWS, join(columns=["region"], how="inner"))
    assert [r["v.store"] for r in rows] == ["S1", "S2"]
    assert (stats.matched, stats.unmatched) == (2, 2)


def test_keys_are_trimmed_text_and_table_numbers_are_canonical(tmp_path):

    numbers = pa.table(
        {"amount": pa.array([Decimal("3.00"), Decimal("4.50")], pa.decimal128(9, 2))}
    )
    file = TableFile("nums", "数", "v1", tmp_path, write(tmp_path, numbers, "nums").path, ())
    rows, _, stats = run(
        file,
        [
            {"v.code": "3", "v.amount": "1", "v.orders": "1"},
            {"v.code": "4.5", "v.amount": "1", "v.orders": "1"},
        ],
        QueryJoin.model_validate(
            {
                "table": "nums",
                "on": [{"member": "v.code", "column": "amount"}],
                "columns": ["amount"],
            }
        ),
    )
    assert stats.matched == 2
    assert [r["nums.amount"] for r in rows] == ["3.00", "4.50"]
    by_code = run(write(tmp_path), ROWS, join(on=[{"member": "v.code", "column": "code"}]))[2]
    assert (by_code.matched, by_code.unmatched) == (2, 2)
    assert run(write(tmp_path), ROWS, join())[2].matched == 2


def test_query_side_decimal_text_matches_a_numeric_table_column(tmp_path):

    rows = [
        {"v.code": "3.00", "v.amount": "1"},
        {"v.code": "+4.0", "v.amount": "1"},
        {"v.code": "007", "v.amount": "1"},
        {"v.code": "5e0", "v.amount": "1"},
    ]
    out, _, stats = run(
        write(tmp_path), rows, join(on=[{"member": "v.code", "column": "code"}], columns=["region"])
    )
    assert [r["stores.region"] for r in out] == ["华东", "华东", None, None]
    assert stats.unmatched_examples == [{"v.code": "007"}, {"v.code": "5e0"}]


def test_text_table_column_compares_as_text_on_both_sides(tmp_path):

    codes = pa.table(
        {
            "code": pa.array(["007", "3", "7"], pa.string()),
            "label": pa.array(["零零七", "三", "七"], pa.string()),
        }
    )
    file = TableFile("codes", "编码", "v1", tmp_path, write(tmp_path, codes, "codes").path, ())
    out, _, _ = run(
        file,
        [{"v.code": "007"}, {"v.code": "3.00"}, {"v.code": "7"}],
        QueryJoin.model_validate(
            {"table": "codes", "on": [{"member": "v.code", "column": "code"}], "columns": ["label"]}
        ),
    )
    assert [r["codes.label"] for r in out] == ["零零七", None, "七"]


def test_time_dimension_matches_a_date_column_by_its_date_part(tmp_path):
    annotation = {
        "measures": {"v.amount": {"type": "number"}},
        "timeDimensions": {"v.day.month": {"type": "time"}, "v.day": {"type": "time"}},
    }
    rows = [
        {
            "v.day.month": "2026-09-01T00:00:00.000",
            "v.day": "2026-09-01T00:00:00.000",
            "v.amount": "1",
        },
        {
            "v.day.month": "2026-12-01T00:00:00.000",
            "v.day": "2026-12-01T00:00:00.000",
            "v.amount": "2",
        },
    ]
    out, _, stats = run(
        write(tmp_path),
        rows,
        join(on=[{"member": "v.day.month", "column": "opened"}], columns=["store"]),
        annotation=annotation,
    )
    assert [r["stores.store"] for r in out] == [" S1", None]
    assert (stats.matched, stats.unmatched) == (1, 1)


def test_where_only_filters_the_table(tmp_path):
    file = write(tmp_path)
    eq = run(
        file,
        ROWS,
        join(
            columns=["region"],
            where=[{"column": "region", "operator": "equals", "values": [" 华东 "]}],
        ),
    )[2]
    assert eq.table_rows == 2 and eq.matched == 2
    gt = run(file, ROWS, join(where=[{"column": "rent", "operator": "gt", "values": ["10.5"]}]))
    assert gt[2].table_rows == 1 and [r["v.store"] for r in gt[0]] == ["S1", "S2", "S9", None]
    assert gt[2].matched == 1
    nulls = run(file, ROWS, join(where=[{"column": "rent", "operator": "notSet"}]))[2]
    assert nulls.table_rows == 1
    contains = run(
        file, ROWS, join(where=[{"column": "region", "operator": "contains", "values": ["南"]}])
    )[2]
    assert contains.table_rows == 1
    before = run(
        file, ROWS, join(where=[{"column": "opened", "operator": "lt", "values": ["2026-10-15"]}])
    )[2]
    assert before.table_rows == 2
    with pytest.raises(InvalidQueryError, match="不是数字"):
        run(file, ROWS, join(where=[{"column": "rent", "operator": "gt", "values": ["1;DROP"]}]))


def test_duplicate_table_keys_are_refused_with_the_values(tmp_path):

    twice = pa.table(
        {"store": ["S1", "S1 ", "S2", "S2", "S3"], "region": ["a", "b", "c", "d", "e"]}
    )
    file = TableFile("dup", "重复", "v1", tmp_path, write(tmp_path, twice, "dup").path, ())
    spec = QueryJoin.model_validate(
        {"table": "dup", "on": [{"member": "v.store", "column": "store"}], "columns": ["region"]}
    )
    with pytest.raises(InvalidQueryError, match=r"有重复，共 2 组.*S1（2 行）.*S2（2 行）"):
        run(file, ROWS, spec)

    only = QueryJoin.model_validate(
        {
            **spec.model_dump(),
            "where": [{"column": "region", "operator": "equals", "values": ["a", "c"]}],
        }
    )
    assert run(file, ROWS, only)[2].matched == 2


BIG = "123456789012345678901234567890.123456"


def test_regroup_sums_additive_measures_exactly(tmp_path):
    rows = [
        {"v.store": "S1", "v.code": "3", "v.amount": BIG, "v.orders": 2},
        {"v.store": "S2", "v.code": "4", "v.amount": "0.000001", "v.orders": 3},
        {"v.store": "S3", "v.code": "5", "v.amount": "5", "v.orders": 1},
        {"v.store": "S9", "v.code": "9", "v.amount": "1.5", "v.orders": 1},
    ]
    out, annotation, stats = run(
        write(tmp_path), rows, join(columns=["region"], group_by=["stores.region"])
    )
    assert out == [
        {
            "stores.region": "华东",
            "v.amount": "123456789012345678901234567890.123457",
            "v.orders": 5,
        },
        {"stores.region": "华南", "v.amount": "5", "v.orders": 1},
        {"stores.region": None, "v.amount": "1.5", "v.orders": 1},
    ]
    assert set(annotation["dimensions"]) == {"stores.region"}
    assert stats.grouped is True


def test_regroup_min_max_keep_the_original_text(tmp_path):
    rows = [
        {"v.store": "S1", "v.code": "3", "v.amount": "2.50"},
        {"v.store": "S2", "v.code": "4", "v.amount": "10"},
    ]
    annotation = {
        "measures": {"v.amount": {"type": "number"}},
        "dimensions": ANNOTATION["dimensions"],
    }
    for agg, expected in (("max", "10"), ("min", "2.50")):
        out, _, _ = run(
            write(tmp_path),
            rows,
            join(columns=["region"], group_by=["stores.region"]),
            annotation=annotation,
            cube_model=model(type=agg),
        )
        assert out == [{"stores.region": "华东", "v.amount": expected}]


@pytest.mark.parametrize(
    ("definition", "reason"),
    [
        ({"type": "count_distinct"}, "去重计数"),
        ({"type": "avg"}, "平均值"),
        ({"type": "number"}, "计算指标"),
        ({"rolling_window": {"trailing": "unbounded"}}, "rolling_window"),
        ({"multi_stage": True, "group_by": ["store"]}, "group_by、multi_stage"),
        ({"multi_stage": True, "reduce_by": ["store"]}, "multi_stage、reduce_by"),
        ({"multi_stage": True, "add_group_by": ["code"]}, "add_group_by、multi_stage"),
        ({"case": {"when": [], "else": {"label": "x"}}}, "case"),
        ({"name": "renamed"}, "找不到定义"),
    ],
)
def test_regroup_refuses_measures_that_do_not_add_up(tmp_path, definition, reason):
    calls: list[str] = []
    with pytest.raises(InvalidQueryError, match=f"v.amount.*{reason}"):
        joining.apply(
            session_for(write(tmp_path), calls),
            ROWS,
            ANNOTATION,
            join(columns=["region"], group_by=["stores.region"]),
            model=model(**definition),
            view="v",
            post_columns=set(),
            order=[],
            partial=False,
            timeout=10,
        )
    assert calls == []


def test_regroup_needs_the_published_definition(tmp_path):

    spec = join(columns=["region"], group_by=["stores.region"])
    with pytest.raises(InvalidQueryError, match="找不到定义"):
        run(write(tmp_path), ROWS, spec, cube_model={"cubes": [], "views": []})
    with pytest.raises(InvalidQueryError, match="找不到定义"):
        run(write(tmp_path), ROWS, spec, view="other")


def test_regroup_refuses_incomplete_results_and_post_columns(tmp_path):
    spec = join(columns=["region"], group_by=["stores.region"])
    with pytest.raises(InvalidQueryError, match="结果不完整"):
        run(write(tmp_path), ROWS, spec, partial=True)
    with pytest.raises(InvalidQueryError, match="后处理列"):
        run(write(tmp_path), ROWS, spec, post=["x_c0"])

    assert run(write(tmp_path), ROWS, join(columns=["region"]), partial=True)[2].matched == 2


def test_regroup_follows_the_query_order(tmp_path):
    rows = [
        {"v.store": "S3", "v.code": "5", "v.amount": "5", "v.orders": 1},
        {"v.store": "S1", "v.code": "3", "v.amount": "1", "v.orders": 1},
        {"v.store": "S2", "v.code": "4", "v.amount": "10", "v.orders": 1},
    ]
    out, _, _ = joining.apply(
        session_for(write(tmp_path)),
        rows,
        ANNOTATION,
        join(columns=["region"], group_by=["stores.region"]),
        model=MODEL,
        view="v",
        post_columns=set(),
        order=[("v.amount", "desc")],
        partial=False,
        timeout=10,
    )
    assert [(r["stores.region"], r["v.amount"]) for r in out] == [("华东", "11"), ("华南", "5")]


def test_bad_references_are_explained(tmp_path):
    file = write(tmp_path)
    with pytest.raises(InvalidQueryError, match="没有列 nope.*store（门店）"):
        run(file, ROWS, join(columns=["nope"]))
    with pytest.raises(InvalidQueryError, match="没有列 __shuzi_loaded_at"):
        run(file, ROWS, join(columns=["__shuzi_loaded_at"]))
    with pytest.raises(InvalidQueryError, match="不在查询结果里"):
        run(file, ROWS, join(on=[{"member": "v.city", "column": "store"}]))
    with pytest.raises(InvalidQueryError, match="是度量"):
        run(file, ROWS, join(on=[{"member": "v.amount", "column": "store"}]))
    with pytest.raises(InvalidQueryError, match="既不是表的列"):
        run(file, ROWS, join(columns=["region"], group_by=["v.city"]))


def test_common_spellings_are_repaired_at_the_door():

    spec = join(
        on=[{"member": "v.store", "column": "stores.store"}],
        columns=["stores.region"],
        where=[{"column": "stores.region", "operator": "equals", "values": ["华东"]}],
        group_by=["stores.region"],
    )
    assert spec.on[0].column == "store"
    assert spec.columns == ["region"]
    assert spec.where[0].column == "region"
    filled = join(columns=[], group_by=["stores.region", "manager"])
    assert filled.group_by == ["stores.region", "stores.manager"]
    assert filled.columns == ["region", "manager"]


def test_too_many_table_rows_are_refused(tmp_path, monkeypatch):
    monkeypatch.setattr(table_files, "MAX_ROWS", 3)
    with pytest.raises(InvalidQueryError, match="超过 3 行"):
        run(write(tmp_path), ROWS, join())


def test_no_server_side_table_authorization_means_no_join(tmp_path):
    with pytest.raises(ForbiddenError, match="授权上下文"):
        run(None, ROWS, join())


def test_contract_old_requests_and_results_serialize_unchanged():
    request = NativeQueryRequest.model_validate(
        {"model_id": "m", "view": "v", "query": {"measures": ["v.a"]}}
    )
    dumped = request.model_dump(mode="json", by_alias=True)
    assert "join" not in dumped
    assert list(dumped) == [
        "model_id",
        "release_id",
        "snapshot_set_id",
        "view",
        "query",
        "cursor",
        "overlay",
        "post",
    ]
    result = NativeQueryResult(data=[], annotation={}, release_id="r", snapshot_set_id="s")
    assert "join_stats" not in result.model_dump(mode="json")
    joined = request.model_copy(update={"join": join()})
    assert joined.model_dump(mode="json")["join"]["how"] == "left"

    assert execution._fingerprint(request) != execution._fingerprint(joined)
    with pytest.raises(ValueError, match="关联数据表"):
        ExportRequest(query=joined)
    with pytest.raises(ValueError, match="只能带一个值"):
        join(where=[{"column": "rent", "operator": "gt", "values": ["1", "2"]}])
    with pytest.raises(ValueError):
        join(on=[])


def _service():
    return SimpleNamespace(
        settings=SimpleNamespace(
            cube_urls=["http://cube"], cube_api_secret="s" * 40, cube_timeout_seconds=10
        )
    )


def _execute(monkeypatch, file, request, data, *, resolve=None, calls=None, cube_model=MODEL):
    monkeypatch.setattr(execution.cluster, "query_urls", lambda session, fallback: ["http://cube"])
    monkeypatch.setattr(execution.cluster, "instance_version", lambda session, url: "1.8.31")
    base = Artifact(
        "artifact", "revision", "dataset", "v1", {"snapshots": {}}, cube_model, "k" * 64
    )
    monkeypatch.setattr(
        execution,
        "resolve",
        resolve or Mock(return_value=(base, {}, "release-current", base.snapshot_set_id, "UTC")),
    )
    monkeypatch.setattr(execution.version_references, "renew", Mock())
    monkeypatch.setattr(execution, "_context", Mock(return_value={}))

    class Client:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def meta(self, context):
            return {
                "cubes": [
                    {
                        "name": "v",
                        "measures": [
                            {"name": "v.amount", "aggType": "sum"},
                            {"name": "v.orders", "aggType": "count"},
                        ],
                        "dimensions": [{"name": "v.store"}, {"name": "v.code"}],
                    }
                ]
            }

        def load_response(self, query, context):
            return {"data": data, "annotation": ANNOTATION, "total": 99}

    monkeypatch.setattr(execution, "CubeClient", Client)
    session = session_for(file, calls)
    session.info["cube_identity"] = {
        "tenant": "default",
        "actor": "analyst",
        "groups": ["viewer"],
        "spaces": [],
    }
    session.get = lambda *args, **kwargs: None
    return execution.run(_service(), session, request)


def _joined(limit=10, **spec):
    return NativeQueryRequest.model_validate(
        {
            "model_id": "m",
            "view": "v",
            "query": {
                "measures": ["v.amount", "v.orders"],
                "dimensions": ["v.store", "v.code"],
                "limit": limit,
            },
            "join": {"table": "stores", "on": [{"member": "v.store", "column": "store"}], **spec},
        }
    )


def test_run_joins_after_cube_and_reports_stats(monkeypatch, tmp_path):
    result = _execute(monkeypatch, write(tmp_path), _joined(columns=["region"]), ROWS)
    assert [r.get("stores.region") for r in result.data] == ["华东", "华东", None, None]
    assert result.join_stats is not None and result.join_stats.unmatched == 2
    dumped = result.model_dump(mode="json")
    assert dumped["join_stats"]["unmatched_examples"] == [{"v.store": "S9"}, {"v.store": None}]


def test_run_regroups_with_the_published_definition(monkeypatch, tmp_path):
    result = _execute(
        monkeypatch,
        write(tmp_path),
        _joined(columns=["region"], group_by=["stores.region"]),
        ROWS,
    )
    assert result.data[0] == {"stores.region": "华东", "v.amount": "102.60", "v.orders": "3"}


def test_run_refuses_to_regroup_a_truncated_page(monkeypatch, tmp_path):
    with pytest.raises(InvalidQueryError, match="结果不完整"):
        _execute(
            monkeypatch,
            write(tmp_path),
            _joined(limit=3, columns=["region"], group_by=["stores.region"]),
            ROWS,
        )


def test_without_model_permission_the_table_is_never_read(monkeypatch, tmp_path):
    calls: list[str] = []
    with pytest.raises(ForbiddenError):
        _execute(
            monkeypatch,
            write(tmp_path),
            _joined(columns=["region"]),
            ROWS,
            resolve=Mock(side_effect=ForbiddenError("没有这个模型的使用权限")),
            calls=calls,
        )
    assert calls == []


def test_table_permission_failure_fails_the_query(monkeypatch, tmp_path):
    def refuse(session, table_id):
        raise ForbiddenError("没有这张表的使用权限")

    session_info = {joining.TABLE_RESOLVER: refuse}
    with pytest.raises(ForbiddenError, match="这张表"):
        joining.apply(
            SimpleNamespace(info=session_info),
            ROWS,
            ANNOTATION,
            join(),
            model=MODEL,
            view="v",
            post_columns=set(),
            order=[],
            partial=False,
            timeout=10,
        )


def test_run_refuses_a_multi_stage_sum_although_cube_meta_says_sum(monkeypatch, tmp_path):

    with pytest.raises(InvalidQueryError, match="v.amount.*multi_stage"):
        _execute(
            monkeypatch,
            write(tmp_path),
            _joined(columns=["region"], group_by=["stores.region"]),
            ROWS,
            cube_model=model(multi_stage=True, group_by=["store"]),
        )


def test_run_drops_the_cube_total_when_joined(monkeypatch, tmp_path):

    inner = _execute(monkeypatch, write(tmp_path), _joined(columns=["region"], how="inner"), ROWS)
    assert len(inner.data) == 2 and inner.total is None
    grouped = _execute(
        monkeypatch,
        write(tmp_path),
        _joined(columns=["region"], group_by=["stores.region"]),
        ROWS,
    )
    assert grouped.total is None
    plain = NativeQueryRequest.model_validate(
        {"model_id": "m", "view": "v", "query": {"measures": ["v.amount"], "limit": 10}}
    )
    assert _execute(monkeypatch, write(tmp_path), plain, ROWS).total == 99


SALES = {
    "cubes": [
        {
            "name": "sales_event",
            "dimensions": [
                {"name": "event_id", "type": "string", "primary_key": True},
                {"name": "event_date", "type": "time"},
            ],
            "measures": [
                {"name": "net_revenue", "type": "sum", "sql": '{CUBE}."net_amount"'},
                {
                    "name": "items_sold",
                    "type": "sum",
                    "sql": '{CUBE}."quantity"',
                    "filters": [{"sql": "{CUBE}.\"event_type\" = 'sale'"}],
                },
            ],
            "joins": [
                {"name": "sales_store", "relationship": "many_to_one", "sql": "1 = 1"},
                {"name": "sales_line", "relationship": "hasMany", "sql": "1 = 1"},
                {"name": "sales_mystery", "sql": "1 = 1"},
            ],
        },
        {
            "name": "sales_store",
            "dimensions": [{"name": "store_name", "type": "string"}],
            "joins": [{"name": "sales_organization", "relationship": "belongsTo", "sql": "1 = 1"}],
        },
        {"name": "sales_organization", "dimensions": [{"name": "organization_name"}]},
        {
            "name": "sales_line",
            "dimensions": [{"name": "sku", "type": "string"}],
            "measures": [{"name": "line_qty", "type": "sum", "sql": '{CUBE}."qty"'}],
        },
        {"name": "sales_mystery", "dimensions": [{"name": "tag", "type": "string"}]},
    ],
    "views": [
        {
            "name": "sales_overview",
            "cubes": [
                {
                    "join_path": "sales_event",
                    "includes": ["event_date", "net_revenue", "items_sold"],
                },
                {"join_path": "sales_event.sales_store", "includes": ["store_name"]},
                {
                    "join_path": "sales_event.sales_store.sales_organization",
                    "includes": ["organization_name"],
                },
                {"join_path": "sales_event.sales_line", "includes": ["sku", "line_qty"]},
                {"join_path": "sales_event.sales_mystery", "includes": ["tag"]},
            ],
        }
    ],
}


def _sales(tmp_path, dimensions, measures, rows):
    annotation = {
        "measures": {m: {"type": "number"} for m in measures},
        "dimensions": {d: {"type": "string"} for d in dimensions if "event_date" not in d},
        "timeDimensions": {d: {"type": "time"} for d in dimensions if "event_date" in d},
    }
    spec = QueryJoin.model_validate(
        {
            "table": "stores",
            "on": [{"member": "sales_overview.store_name", "column": "store"}],
            "columns": ["region"],
            "group_by": ["stores.region"],
        }
    )
    return joining.apply(
        session_for(write(tmp_path)),
        rows,
        annotation,
        spec,
        model=SALES,
        view="sales_overview",
        post_columns=set(),
        order=[],
        partial=False,
        timeout=10,
    )


def test_regroup_by_store_like_the_demo_model_is_allowed(tmp_path):

    rows = [
        {
            "sales_overview.store_name": "S1",
            "sales_overview.net_revenue": "10",
            "sales_overview.items_sold": 1,
        },
        {
            "sales_overview.store_name": "S2",
            "sales_overview.net_revenue": "5.5",
            "sales_overview.items_sold": 2,
        },
    ]
    out, _, _ = _sales(
        tmp_path,
        ["sales_overview.store_name"],
        ["sales_overview.net_revenue", "sales_overview.items_sold"],
        rows,
    )
    assert out == [
        {
            "stores.region": "华东",
            "sales_overview.net_revenue": "15.5",
            "sales_overview.items_sold": 3,
        }
    ]


def test_regroup_through_belongs_to_and_time_granularity_is_allowed(tmp_path):
    rows = [
        {
            "sales_overview.store_name": "S1",
            "sales_overview.organization_name": "O1",
            "sales_overview.event_date.month": "2026-09-01T00:00:00.000",
            "sales_overview.net_revenue": "1",
        }
    ]
    out, _, _ = _sales(
        tmp_path,
        [
            "sales_overview.store_name",
            "sales_overview.organization_name",
            "sales_overview.event_date.month",
        ],
        ["sales_overview.net_revenue"],
        rows,
    )
    assert out == [{"stores.region": "华东", "sales_overview.net_revenue": "1"}]


def test_measure_on_the_many_side_can_regroup_by_dimensions_on_the_one_side(tmp_path):

    rows = [{"sales_overview.store_name": "S1", "sales_overview.line_qty": 4}]
    out, _, _ = _sales(tmp_path, ["sales_overview.store_name"], ["sales_overview.line_qty"], rows)
    assert out == [{"stores.region": "华东", "sales_overview.line_qty": 4}]


def test_dimension_on_the_many_side_refuses_regroup(tmp_path):

    rows = [
        {
            "sales_overview.store_name": "S1",
            "sales_overview.sku": "A",
            "sales_overview.net_revenue": "10",
        },
        {
            "sales_overview.store_name": "S1",
            "sales_overview.sku": "B",
            "sales_overview.net_revenue": "10",
        },
    ]
    with pytest.raises(InvalidQueryError, match="sku.*net_revenue.*一对多"):
        _sales(
            tmp_path,
            ["sales_overview.store_name", "sales_overview.sku"],
            ["sales_overview.net_revenue"],
            rows,
        )


def test_unknown_relationship_refuses_regroup(tmp_path):
    rows = [
        {
            "sales_overview.store_name": "S1",
            "sales_overview.tag": "x",
            "sales_overview.net_revenue": "1",
        }
    ]
    with pytest.raises(InvalidQueryError, match="tag.*取不到关联关系"):
        _sales(
            tmp_path,
            ["sales_overview.store_name", "sales_overview.tag"],
            ["sales_overview.net_revenue"],
            rows,
        )
