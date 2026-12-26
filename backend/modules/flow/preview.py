from __future__ import annotations

import csv
import io
import statistics
from collections import Counter
from decimal import Decimal, InvalidOperation
from typing import Any

from contracts.common import ColumnCondition
from contracts.dataset import ColumnType
from contracts.errors import ErrorCode, InvalidRequestError
from contracts.flow import DebugColumn, DebugColumnStats, DebugTopValue
from modules.data_platform.tabular import type_of

TOP_N = 5

SCALE = Decimal("0.000001")

_NUMERIC: frozenset[ColumnType] = frozenset({"integer", "decimal"})


def columns_of(rows: list[dict[str, Any]]) -> list[DebugColumn]:

    names: list[str] = []
    seen: set[str] = set()
    for row in rows:
        for name in row:
            if name not in seen:
                seen.add(name)
                names.append(name)

    return [
        DebugColumn(name=name, type=type_of([row.get(name) for row in rows])["type"])
        for name in names
    ]


def page(rows: list[dict[str, Any]], *, offset: int, limit: int) -> list[dict[str, Any]]:

    if offset < 0:
        offset = 0
    return rows[offset : offset + limit]


def refine(
    rows: list[dict[str, Any]],
    columns: list[DebugColumn],
    *,
    search: str = "",
    filters: list[ColumnCondition] | None = None,
    sort: str = "",
    descending: bool = False,
) -> list[dict[str, Any]]:

    by_name = {column.name: column for column in columns}
    out = rows

    if search:
        needle = search.casefold()
        out = [row for row in out if _matches(row, needle)]

    for condition in filters or []:
        column = by_name.get(condition.column)
        if column is None:
            raise InvalidRequestError(
                f"筛选的列 {condition.column} 不在这一步的产出里", code=ErrorCode.INVALID_QUERY
            )
        out = [row for row in out if _passes(row.get(column.name), condition, column)]

    if sort:
        column = by_name.get(sort)
        if column is None:
            raise InvalidRequestError(
                f"排序的列 {sort} 不在这一步的产出里", code=ErrorCode.INVALID_QUERY
            )

        key = column
        present = [row for row in out if not _is_blank(row.get(key.name))]
        blanks = [row for row in out if _is_blank(row.get(key.name))]
        present.sort(key=lambda row: _sort_key(row.get(key.name), key), reverse=descending)
        out = present + blanks

    return out


def _matches(row: dict[str, Any], needle: str) -> bool:

    return any(needle in _text(value).casefold() for value in row.values() if not _is_blank(value))


def _sort_key(value: Any, column: DebugColumn) -> Decimal | str:

    if column.type in _NUMERIC:
        numbers = _as_decimals([value])
        if numbers:
            return numbers[0]
    return _text(value)


def _passes(value: Any, condition: ColumnCondition, column: DebugColumn) -> bool:

    operator = condition.operator
    if operator == "is_null":
        return _is_blank(value)
    if operator == "not_null":
        return not _is_blank(value)
    if _is_blank(value):
        return False

    text = _text(value)
    wanted = condition.values

    if operator == "in":
        return text in wanted
    if operator == "not_in":
        return text not in wanted
    if operator == "like":
        return bool(wanted) and wanted[0].casefold() in text.casefold()
    if not wanted:
        return True

    if operator in ("eq", "ne"):
        hit = text == wanted[0]
        return hit if operator == "eq" else not hit

    needed = 2 if operator == "between" else 1
    if len(wanted) < needed:
        return False
    operands = _comparable(text, wanted[:needed], column)
    if operands is None:
        return False
    left, bounds = operands

    if operator == "gt":
        return bool(left > bounds[0])
    if operator == "gte":
        return bool(left >= bounds[0])
    if operator == "lt":
        return bool(left < bounds[0])
    if operator == "lte":
        return bool(left <= bounds[0])
    if operator == "between":
        return bool(bounds[0] <= left <= bounds[1])
    return True


def _comparable(text: str, wanted: list[str], column: DebugColumn) -> tuple[Any, list[Any]] | None:

    if column.type not in _NUMERIC:
        return text, list(wanted)
    left = _as_decimals([text])
    right = _as_decimals(wanted)
    if not left or len(right) != len(wanted):
        return None
    return left[0], list(right)


def stats(rows: list[dict[str, Any]], columns: list[DebugColumn]) -> list[DebugColumnStats]:

    return [_column_stats(rows, column) for column in columns]


def _column_stats(rows: list[dict[str, Any]], column: DebugColumn) -> DebugColumnStats:
    raw = [row.get(column.name) for row in rows]
    present = [value for value in raw if not _is_blank(value)]
    texts = [_text(value) for value in present]

    counter = Counter(texts)
    top = [
        DebugTopValue(
            value=value,
            count=count,
            share=str((Decimal(count) * 100 / Decimal(len(texts))).quantize(Decimal("0.1"))),
        )
        for value, count in counter.most_common(TOP_N)
    ]

    result = DebugColumnStats(
        name=column.name,
        type=column.type,
        nulls=len(raw) - len(present),
        distinct=len(counter),
        top=top,
    )
    if column.type not in _NUMERIC or not present:
        return result

    numbers = _as_decimals(present)
    if not numbers:
        return result

    result.minimum = _fmt(min(numbers))
    result.maximum = _fmt(max(numbers))

    result.total = _fmt(sum(numbers, Decimal(0)))
    result.mean = _fmt(statistics.mean(numbers))
    result.median = _fmt(statistics.median(numbers))

    if len(numbers) > 1:
        result.stddev = _fmt(statistics.stdev(numbers))
    return result


def _as_decimals(values: list[Any]) -> list[Decimal]:

    out: list[Decimal] = []
    for value in values:
        if isinstance(value, Decimal):
            out.append(value)
            continue
        if isinstance(value, bool):
            return []
        try:
            out.append(Decimal(str(value).strip()))
        except (InvalidOperation, ValueError):
            return []
    return out


def _fmt(value: Decimal) -> str:

    exponent = value.as_tuple().exponent
    quantized = value.quantize(SCALE) if isinstance(exponent, int) and exponent < -6 else value
    text = format(quantized, "f")
    if "." in text:
        text = text.rstrip("0").rstrip(".")
    return text or "0"


def _is_blank(value: Any) -> bool:
    return value is None or (isinstance(value, str) and not value.strip())


def _text(value: Any) -> str:
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (dict, list)):
        import json

        return json.dumps(value, ensure_ascii=False)
    return str(value)


def to_csv(rows: list[dict[str, Any]], columns: list[DebugColumn]) -> bytes:

    buffer = io.StringIO()
    writer = csv.writer(buffer, lineterminator="\r\n")
    writer.writerow([column.name for column in columns])
    for row in rows:
        writer.writerow([_cell(row.get(column.name)) for column in columns])
    return b"\xef\xbb\xbf" + buffer.getvalue().encode("utf-8")


def to_xlsx(rows: list[dict[str, Any]], columns: list[DebugColumn]) -> bytes:

    import openpyxl
    from openpyxl.cell import WriteOnlyCell

    book = openpyxl.Workbook(write_only=True)
    sheet = book.create_sheet("data")
    sheet.append([column.name for column in columns])
    for row in rows:
        cells = []
        for column in columns:
            cell = WriteOnlyCell(sheet, value=_cell(row.get(column.name)))
            cell.number_format = "@"
            cells.append(cell)
        sheet.append(cells)

    buffer = io.BytesIO()
    book.save(buffer)
    return buffer.getvalue()


def _cell(value: Any) -> str:
    return "" if value is None else _text(value)


__all__ = ["TOP_N", "columns_of", "page", "refine", "stats", "to_csv", "to_xlsx"]
