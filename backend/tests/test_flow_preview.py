from __future__ import annotations

import io
from decimal import Decimal
from typing import Any

import pytest

from contracts.common import ColumnCondition
from modules.flow import preview


def _rows() -> list[dict[str, Any]]:

    return [
        {"loan_contract_number": "1000000010", "amount": "3540332.2692", "status": "已完结"},
        {"loan_contract_number": "1000000011", "amount": "8145.2", "status": "进行中"},
        {"loan_contract_number": "1000000012", "amount": "0.0", "status": "已完结"},
        {"loan_contract_number": "1000000013", "amount": None, "status": None},
    ]


def test_leading_zero_column_is_not_summed() -> None:

    rows = [{"code": "007"}, {"code": "008"}, {"code": "0512"}]
    columns = preview.columns_of(rows)
    assert [c.type for c in columns] == ["string"]

    stat = preview.stats(rows, columns)[0]
    assert stat.total is None
    assert stat.mean is None

    assert [t.value for t in stat.top] == ["007", "008", "0512"]


def test_numeric_stats_are_exact_not_float() -> None:

    rows = [{"amount": "0.1"}, {"amount": "0.2"}, {"amount": "0.3"}]
    columns = preview.columns_of(rows)
    assert columns[0].type == "decimal"

    stat = preview.stats(rows, columns)[0]
    assert stat.total == "0.6", "float 会给出 0.6000000000000001"
    assert stat.mean == "0.2"
    assert stat.median == "0.2"

    assert isinstance(stat.total, str)


def test_nulls_are_counted_not_treated_as_zero() -> None:

    columns = preview.columns_of(_rows())
    by_name = {s.name: s for s in preview.stats(_rows(), columns)}

    amount = by_name["amount"]
    assert amount.nulls == 1
    assert amount.total == "3548477.4692"

    assert amount.mean == "1182825.823067"
    assert Decimal(amount.mean) == (Decimal("3548477.4692") / 3).quantize(preview.SCALE)


def test_stddev_is_blank_when_there_is_only_one_sample() -> None:

    rows = [{"x": "5"}]
    columns = preview.columns_of(rows)
    stat = preview.stats(rows, columns)[0]
    assert stat.stddev is None
    assert stat.total == "5"


def test_columns_are_the_union_across_all_rows() -> None:

    rows = [{"a": 1}, {"a": 2, "b": 3}]
    assert [c.name for c in preview.columns_of(rows)] == ["a", "b"]


def test_page_past_the_end_is_empty_not_an_error() -> None:

    rows = [{"a": i} for i in range(10)]
    assert preview.page(rows, offset=8, limit=5) == [{"a": 8}, {"a": 9}]
    assert preview.page(rows, offset=100, limit=5) == []


def test_numeric_columns_sort_by_value_not_by_text() -> None:

    rows = [{"n": "9"}, {"n": "10"}, {"n": "100"}, {"n": "2"}]
    columns = preview.columns_of(rows)
    assert columns[0].type == "integer"

    asc = preview.refine(rows, columns, sort="n")
    assert [r["n"] for r in asc] == ["2", "9", "10", "100"]

    desc = preview.refine(rows, columns, sort="n", descending=True)
    assert [r["n"] for r in desc] == ["100", "10", "9", "2"]


def test_nulls_sort_last_in_both_directions() -> None:

    rows = [{"n": "5"}, {"n": None}, {"n": "1"}]
    columns = preview.columns_of(rows)
    assert [r["n"] for r in preview.refine(rows, columns, sort="n")] == ["1", "5", None]
    assert [r["n"] for r in preview.refine(rows, columns, sort="n", descending=True)] == [
        "5",
        "1",
        None,
    ]


def test_numeric_filter_compares_as_numbers() -> None:

    rows = [{"n": "9"}, {"n": "10"}, {"n": "100"}]
    columns = preview.columns_of(rows)
    hit = preview.refine(
        rows, columns, filters=[ColumnCondition(column="n", operator="gt", values=["9"])]
    )
    assert [r["n"] for r in hit] == ["10", "100"]


def test_search_matches_what_is_shown() -> None:

    rows = [{"a": "AL22", "b": "1703.709410"}, {"a": "AL06", "b": "8145.2"}]
    columns = preview.columns_of(rows)
    assert len(preview.refine(rows, columns, search="al22")) == 1
    assert len(preview.refine(rows, columns, search="1703")) == 1
    assert len(preview.refine(rows, columns, search="没有这个")) == 0


def test_blank_values_only_match_the_null_operators() -> None:

    rows = [{"n": "5"}, {"n": None}]
    columns = preview.columns_of(rows)
    by = lambda op, vals: preview.refine(  # noqa: E731
        rows, columns, filters=[ColumnCondition(column="n", operator=op, values=vals)]
    )
    assert [r["n"] for r in by("lt", ["100"])] == ["5"], "空值不该被当成 0 混进来"
    assert [r["n"] for r in by("is_null", [])] == [None]
    assert [r["n"] for r in by("not_null", [])] == ["5"]


def test_filtering_an_unknown_column_is_refused() -> None:

    from contracts.errors import InvalidRequestError

    rows = [{"a": "1"}]
    columns = preview.columns_of(rows)
    with pytest.raises(InvalidRequestError):
        preview.refine(rows, columns, sort="不存在的列")
    with pytest.raises(InvalidRequestError):
        preview.refine(
            rows, columns, filters=[ColumnCondition(column="nope", operator="eq", values=["1"])]
        )


def test_csv_carries_a_bom_and_keeps_leading_zeros() -> None:

    rows = [{"编码": "007", "金额": "1.10"}]
    payload = preview.to_csv(rows, preview.columns_of(rows))

    assert payload.startswith(b"\xef\xbb\xbf")
    text = payload.decode("utf-8-sig")
    assert text.splitlines() == ["编码,金额", "007,1.10"]


def test_xlsx_writes_every_cell_as_text() -> None:

    import openpyxl

    rows = [{"code": "007", "big": "1000000000000000001"}]
    payload = preview.to_xlsx(rows, preview.columns_of(rows))

    book = openpyxl.load_workbook(io.BytesIO(payload))
    sheet = book["data"]
    assert [c.value for c in sheet[1]] == ["code", "big"]
    assert [c.value for c in sheet[2]] == ["007", "1000000000000000001"]
    assert all(c.number_format == "@" for c in sheet[2])


def test_top_share_adds_up_and_is_a_string() -> None:

    rows = [{"s": "a"}, {"s": "a"}, {"s": "b"}, {"s": None}]
    stat = preview.stats(rows, preview.columns_of(rows))[0]

    assert [(t.value, t.count, t.share) for t in stat.top] == [("a", 2, "66.7"), ("b", 1, "33.3")]
    assert stat.nulls == 1
