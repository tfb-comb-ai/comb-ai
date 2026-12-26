from __future__ import annotations

import io
from decimal import Decimal

import openpyxl
import pytest

from contracts.errors import InvalidRequestError
from modules.data_platform import tabular


def _book(rows: list[list[object]], *, sheet: str = "Sheet1", extra: dict | None = None) -> bytes:
    book = openpyxl.Workbook()
    ws = book.active
    ws.title = sheet
    for row in rows:
        ws.append(row)
    for name, more in (extra or {}).items():
        other = book.create_sheet(name)
        for row in more:
            other.append(row)
    buffer = io.BytesIO()
    book.save(buffer)
    return buffer.getvalue()


def _types(sheet: tabular.Sheet) -> dict[str, str]:
    return {c.label or c.column: c.type for c in sheet.columns}


def test_a_decimal_that_only_appears_late_still_wins() -> None:

    rows = [["金额"]] + [[100] for _ in range(200)] + [["100.5"]]
    sheet = tabular.parse(_book(rows), "a.xlsx")[0]
    assert _types(sheet)["金额"] == "decimal"


def test_decimals_never_become_float() -> None:

    sheet = tabular.parse(_book([["占比"], [0.1], [0.2]]), "a.xlsx")[0]
    column = sheet.columns[0]
    assert column.type == "decimal"
    assert (column.precision, column.scale) == (38, 6)


def test_leading_zero_codes_stay_text() -> None:

    sheet = tabular.parse(_book([["工号"], ["007"], ["012"]]), "a.xlsx")[0]
    assert _types(sheet)["工号"] == "string"


def test_chinese_true_false_is_boolean() -> None:

    from modules.data_platform.mapping import _to_bool

    sheet = tabular.parse(_book([["启用"], ["是"], ["否"]]), "a.xlsx")[0]
    assert _types(sheet)["启用"] == "boolean"
    assert _to_bool("是") is True and _to_bool("否") is False


def test_a_mixed_column_falls_back_to_text() -> None:
    sheet = tabular.parse(_book([["混"], [1], ["abc"]]), "a.xlsx")[0]
    assert _types(sheet)["混"] == "string"


def test_each_sheet_becomes_a_table_and_empty_ones_are_skipped() -> None:

    raw = _book(
        [["a"], [1]],
        sheet="事实",
        extra={"空的": [], "维度": [["code", "name"], ["x", "y"]]},
    )
    assert [s.name for s in tabular.parse(raw, "a.xlsx")] == ["事实", "维度"]


def test_duplicate_headers_get_a_suffix_instead_of_swallowing_a_column() -> None:

    sheet = tabular.parse(_book([["备注", "备注"], ["a", "b"]]), "a.xlsx")[0]
    assert [c.label for c in sheet.columns] == ["备注", "备注_1"]
    assert sheet.rows[0] == {"备注": "a", "备注_1": "b"}


def test_chinese_headers_get_a_safe_field_name_and_keep_the_original_as_label() -> None:

    sheet = tabular.parse(_book([["机构编码", "order_id"], ["x", 1]]), "a.xlsx")[0]
    assert [c.column for c in sheet.columns] == ["col_1", "order_id"]
    assert [c.label for c in sheet.columns] == ["机构编码", "order_id"]


def test_short_rows_are_padded_not_dropped() -> None:

    sheet = tabular.parse(_book([["a", "b", "c"], [1]]), "a.xlsx")[0]
    assert sheet.rows[0] == {"a": 1, "b": None, "c": None}


def test_csv_strips_the_bom() -> None:

    sheet = tabular.parse("﻿code,name\n1,甲\n".encode(), "a.csv")[0]
    assert [c.label for c in sheet.columns] == ["code", "name"]


def test_xls_says_what_to_do_about_it() -> None:
    with pytest.raises(InvalidRequestError, match="另存为 .xlsx"):
        tabular.parse(b"whatever", "old.xls")


def test_an_oversized_sheet_points_at_workflows() -> None:
    rows = [["a"]] + [[i] for i in range(tabular.MAX_ROWS + 1)]
    with pytest.raises(InvalidRequestError, match="走工作流更合适"):
        tabular.parse(_book(rows), "big.xlsx")


def test_oversized_sheet_stops_reading_at_the_limit(monkeypatch) -> None:

    monkeypatch.setattr(tabular, "MAX_ROWS", 3)
    built: list[int] = []
    pad = tabular._pad
    monkeypatch.setattr(
        tabular, "_pad", lambda values, width: built.append(1) or pad(values, width)
    )
    rows = [["a"]] + [[i] for i in range(50)]
    with pytest.raises(InvalidRequestError, match="走工作流更合适"):
        tabular.parse(_book(rows), "big.xlsx")
    assert len(built) == 4


def test_decimal_cells_keep_full_precision_through_the_mapper() -> None:

    from contracts.dataset import DatasetColumn
    from modules.data_platform.mapping import RowMapper

    sheet = tabular.parse(_book([["金额"], ["100822.000006"]]), "a.xlsx")[0]
    column = DatasetColumn(column="amount", type="decimal", precision=38, scale=6)
    table = RowMapper([column]).to_arrow([{"amount": sheet.rows[0]["金额"]}])
    assert table.column("amount")[0].as_py() == Decimal("100822.000006")


def test_table_defaults_to_the_dataset_id() -> None:

    from contracts.dataset import DatasetSpec

    spec = DatasetSpec(
        id="project_profile",
        name="项目档案",
        primary_key=["code"],
        columns=[{"column": "code", "type": "string", "nullable": False}],
    )
    assert spec.table == "project_profile"


def test_an_illegal_table_name_says_which_field() -> None:
    from contracts.dataset import DatasetSpec

    with pytest.raises(ValueError, match="落地表名不合法"):
        DatasetSpec(
            id="ok",
            name="x",
            table="坏名字",
            primary_key=["code"],
            columns=[{"column": "code", "type": "string", "nullable": False}],
        )


def test_parquet_超限先看元数据不整表读(monkeypatch: pytest.MonkeyPatch) -> None:

    import pyarrow as pa
    import pyarrow.parquet as pq

    buffer = io.BytesIO()
    pq.write_table(pa.table({"a": list(range(5))}), buffer)
    monkeypatch.setattr(tabular, "MAX_ROWS", 3)

    def boom(*_args: object, **_kwargs: object) -> None:
        raise AssertionError("超限的文件不该整表读")

    monkeypatch.setattr(pq, "read_table", boom)
    with pytest.raises(InvalidRequestError, match="超过 3 行"):
        tabular.parse(buffer.getvalue(), "big.parquet")
