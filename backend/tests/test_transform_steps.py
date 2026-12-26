from __future__ import annotations

from decimal import Decimal
from typing import Any

import duckdb
import pyarrow as pa
import pytest

from contracts.errors import InvalidRequestError
from contracts.flow import TransformStep
from modules.flow.transform_steps import compile_steps


def _step(kind: str, **kwargs: Any) -> TransformStep:
    return TransformStep(kind=kind, **kwargs)  # type: ignore[arg-type]


def _run(rows: list[dict[str, Any]], steps: list[TransformStep]) -> list[dict[str, Any]]:

    conn = duckdb.connect()
    try:
        conn.register("input", pa.Table.from_pylist(rows))
        cursor = conn.execute(compile_steps(steps))
        names = [d[0] for d in (cursor.description or [])]
        return [dict(zip(names, row, strict=True)) for row in cursor.fetchall()]
    finally:
        conn.close()


def test_order_of_steps_is_the_semantics() -> None:

    rows = [{"g": "a", "n": 1}, {"g": "a", "n": 2}, {"g": "b", "n": 3}]
    aggregate = _step("aggregate", columns=["g"], measures=[{"func": "sum", "column": "n"}])
    head = _step("slice", limit=2)

    after = _run(rows, [aggregate, head])
    before = _run(rows, [head, aggregate])

    assert len(after) == 2
    assert before == [{"g": "a", "sum_n": 3}]


def test_a_disabled_step_is_skipped_but_kept() -> None:

    rows = [{"n": 1}, {"n": 2}, {"n": 3}]
    keep = _step("filter", filters=[{"column": "n", "operator": "gt", "values": ["1"]}])
    assert len(_run(rows, [keep])) == 2

    keep.enabled = False
    assert len(_run(rows, [keep])) == 3, "关掉之后不该再过滤"
    assert keep.filters, "配置要留着"


def test_decimal_survives_the_whole_pipeline() -> None:

    rows = [{"a": "0.1"}, {"a": "0.2"}, {"a": "0.3"}]
    out = _run(
        rows,
        [
            _step("cast", casts=[{"column": "a", "type": "decimal"}]),
            _step("aggregate", measures=[{"func": "sum", "column": "a", "alias": "总额"}]),
        ],
    )
    assert out[0]["总额"] == Decimal("0.6"), "float 会给出 0.6000000000000001"


def test_cast_that_fails_gives_null_not_an_explosion() -> None:

    out = _run(
        [{"a": "1"}, {"a": "不是数"}],
        [_step("cast", casts=[{"column": "a", "type": "integer"}])],
    )
    assert [r["a"] for r in out] == [1, None]


def test_distinct_on_a_subset_keeps_the_whole_row() -> None:

    rows = [{"k": "a", "v": 1}, {"k": "a", "v": 2}, {"k": "b", "v": 3}]
    out = _run(rows, [_step("distinct", columns=["k"])])
    assert len(out) == 2
    assert set(out[0]) == {"k", "v"}, "其余列不能丢"


def test_rename_and_exclude_keep_the_untouched_columns() -> None:

    rows = [{"a": 1, "b": 2, "c": 3}]
    out = _run(
        rows,
        [
            _step("rename", rules=[{"source": "a", "target": "甲"}]),
            _step("select", column_mode="exclude", columns=["b"]),
        ],
    )
    assert out == [{"甲": 1, "c": 3}]


def test_union_matches_by_name_not_position() -> None:

    conn = duckdb.connect()
    try:
        conn.register("input", pa.Table.from_pylist([{"a": 1, "b": "x"}]))
        conn.register("其他", pa.Table.from_pylist([{"b": "y", "a": 2}]))
        sql = compile_steps([_step("union", input="其他", set_op="union")])
        got = sorted(row[0] for row in conn.execute(sql).fetchall())
    finally:
        conn.close()
    assert got == [1, 2]


def test_join_pulls_in_the_other_upstream() -> None:

    conn = duckdb.connect()
    try:
        conn.register("input", pa.Table.from_pylist([{"code": "21042", "amount": 100}]))
        conn.register("主体", pa.Table.from_pylist([{"id": "21042", "name": "上海示例物流"}]))
        sql = compile_steps(
            [_step("join", input="主体", how="left", on=[{"left": "code", "right": "id"}])]
        )
        cursor = conn.execute(sql)
        names = [d[0] for d in (cursor.description or [])]
        got = dict(zip(names, cursor.fetchone(), strict=True))
    finally:
        conn.close()
    assert got["name"] == "上海示例物流"


def test_sort_puts_nulls_last_in_both_directions() -> None:

    rows = [{"n": 5}, {"n": None}, {"n": 1}]
    asc = [r["n"] for r in _run(rows, [_step("sort", order_by=[{"column": "n"}])])]
    desc = [
        r["n"] for r in _run(rows, [_step("sort", order_by=[{"column": "n", "direction": "desc"}])])
    ]
    assert asc == [1, 5, None]
    assert desc == [5, 1, None]


def test_identifiers_and_values_are_escaped() -> None:

    nasty = {"column": "order", "operator": "eq", "values": ["x'; DROP TABLE t; --"]}
    sql = compile_steps([_step("filter", filters=[nasty])])
    assert """"order" = 'x''; DROP TABLE t; --'""" in sql


def test_a_source_step_must_come_first() -> None:

    with pytest.raises(InvalidRequestError, match="只能是第一步"):
        compile_steps(
            [
                _step("filter", filters=[{"column": "a", "operator": "not_null"}]),
                _step("source", input="别的"),
            ]
        )


def test_every_step_says_which_one_is_missing_what() -> None:

    cases = [
        (_step("filter"), "行过滤"),
        (_step("sort"), "行排序"),
        (_step("select", column_mode="include"), "列选择"),
        (_step("rename"), "重命名"),
        (_step("cast"), "列类型转换"),
        (_step("compute"), "列计算"),
        (_step("aggregate"), "聚合"),
        (_step("join"), "连接"),
        (_step("union"), "集合"),
    ]
    for step, hint in cases:
        with pytest.raises(InvalidRequestError) as caught:
            compile_steps([step])
        assert hint in caught.value.message, step.kind
        assert "第 1 步" in caught.value.message, step.kind


def test_an_empty_pipeline_passes_everything_through() -> None:

    assert _run([{"a": 1}], []) == [{"a": 1}]


def test_the_source_step_does_not_take_a_number() -> None:

    steps = [_step("source", input="取合同"), _step("aggregate")]
    with pytest.raises(InvalidRequestError) as caught:
        compile_steps(steps)
    assert caught.value.message == "第 1 步「聚合」一个指标都没有", "聚合是第 1 步，不是第 2 步"


def test_numbering_is_the_same_with_or_without_a_source_step() -> None:

    tail = [_step("filter", filters=[{"column": "a", "operator": "not_null"}]), _step("sort")]

    def message(steps: list[TransformStep]) -> str:
        with pytest.raises(InvalidRequestError) as caught:
            compile_steps(steps)
        return caught.value.message

    assert message(tail) == message([_step("source"), *tail])
    assert "第 2 步" in message(tail)
