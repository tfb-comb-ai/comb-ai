from __future__ import annotations

import csv
import io
import re
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from typing import Any

from contracts.dataset import ColumnType, DatasetColumn
from contracts.errors import ErrorCode, InvalidRequestError
from modules.data_platform.mapping import FALSE_WORDS, TRUE_WORDS

MAX_ROWS = 200_000
MAX_COLUMNS = 512

_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_TIMESTAMP = re.compile(r"^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?")
_INTEGER = re.compile(r"^-?\d{1,18}$")

_LEADING_ZERO = re.compile(r"^0\d+")
_DECIMAL = re.compile(r"^-?\d+\.\d+$")


_TRUE_FALSE = TRUE_WORDS | FALSE_WORDS


@dataclass
class Sheet:
    name: str
    columns: list[DatasetColumn]
    rows: list[dict[str, Any]] = field(default_factory=list)


def parse(raw: bytes, filename: str, *, encoding: str = "utf-8") -> list[Sheet]:

    suffix = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    if suffix in ("xlsx", "xlsm"):
        return _parse_xlsx(raw)
    if suffix in ("csv", "txt"):
        return [_parse_csv(raw, encoding=encoding)]
    if suffix == "parquet":
        return [_parse_parquet(raw)]
    if suffix == "xls":
        raise InvalidRequestError(
            "不支持 .xls（Excel 97-2003 的老格式）。用 Excel 另存为 .xlsx 再传。",
            code=ErrorCode.INVALID_REQUEST,
        )
    raise InvalidRequestError(
        f"不认识的文件类型 .{suffix}。支持 .xlsx、.csv 和 .parquet。",
        code=ErrorCode.INVALID_REQUEST,
    )


def _parse_xlsx(raw: bytes) -> list[Sheet]:
    import openpyxl

    try:
        book = openpyxl.load_workbook(io.BytesIO(raw), read_only=True, data_only=True)
    except Exception as exc:  # noqa: BLE001
        raise InvalidRequestError(
            f"这个 xlsx 打不开：{str(exc).splitlines()[0][:160]}", code=ErrorCode.INVALID_REQUEST
        ) from exc

    sheets: list[Sheet] = []
    try:
        for worksheet in book.worksheets:
            rows = worksheet.iter_rows(values_only=True)
            header = _clean_header(next(rows, None), worksheet.title)
            if header is None:
                continue
            records = _records(header, rows, worksheet.title)
            sheets.append(Sheet(name=worksheet.title, columns=infer(header, records), rows=records))
    finally:
        book.close()

    if not sheets:
        raise InvalidRequestError(
            "这个文件里没有任何有内容的工作表", code=ErrorCode.INVALID_REQUEST
        )
    return sheets


def _parse_csv(raw: bytes, *, encoding: str) -> Sheet:

    text = raw.decode(encoding, "replace").lstrip("﻿")
    reader = csv.reader(io.StringIO(text))
    header = _clean_header(next(reader, None), "CSV")
    if header is None:
        raise InvalidRequestError(
            "这个 CSV 是空的，或者首行没有列名", code=ErrorCode.INVALID_REQUEST
        )
    records = _records(header, reader, "CSV")
    return Sheet(name="CSV", columns=infer(header, records), rows=records)


def _parse_parquet(raw: bytes) -> Sheet:

    import pyarrow.parquet as pq

    try:
        rows = pq.ParquetFile(io.BytesIO(raw)).metadata.num_rows
    except Exception as exc:  # noqa: BLE001
        raise InvalidRequestError(
            f"这个 Parquet 打不开：{str(exc).splitlines()[0][:160]}",
            code=ErrorCode.INVALID_REQUEST,
        ) from exc
    if rows > MAX_ROWS:
        raise InvalidRequestError(
            f"Parquet 超过 {MAX_ROWS} 行，请拆分后上传", code=ErrorCode.INVALID_REQUEST
        )
    try:
        table = pq.read_table(io.BytesIO(raw))
    except Exception as exc:  # noqa: BLE001
        raise InvalidRequestError(
            f"这个 Parquet 打不开：{str(exc).splitlines()[0][:160]}",
            code=ErrorCode.INVALID_REQUEST,
        ) from exc
    header = _clean_header(table.column_names, "Parquet")
    if header is None or table.num_columns == 0:
        raise InvalidRequestError("这个 Parquet 没有列", code=ErrorCode.INVALID_REQUEST)

    def text(value: Any) -> str:
        if value is None:
            return ""
        if isinstance(value, (date, datetime)):
            return value.isoformat()
        return str(value)

    columns = [table.column(i).to_pylist() for i in range(table.num_columns)]
    records = [
        {name: text(values[row]) for name, values in zip(header, columns, strict=True)}
        for row in range(table.num_rows)
    ]
    _check_size(records, "Parquet")
    return Sheet(name="Parquet", columns=infer(header, records), rows=records)


def _clean_header(values: Any, sheet: str) -> list[str] | None:

    if values is None:
        return None
    names: list[str] = []
    seen: dict[str, int] = {}
    for index, value in enumerate(values):
        name = str(value).strip() if value is not None else ""
        if not name:
            name = f"列{index + 1}"

        if name in seen:
            seen[name] += 1
            name = f"{name}_{seen[name]}"
        else:
            seen[name] = 0
        names.append(name)
    if not any(names):
        return None
    if len(names) > MAX_COLUMNS:
        raise InvalidRequestError(
            f"「{sheet}」有 {len(names)} 列，超过上限 {MAX_COLUMNS}", code=ErrorCode.INVALID_REQUEST
        )
    return names


def _pad(values: Any, width: int) -> list[Any]:

    row = list(values)
    return row[:width] + [None] * max(0, width - len(row))


def _records(header: list[str], rows: Iterable[Sequence[Any]], sheet: str) -> list[dict[str, Any]]:

    records: list[dict[str, Any]] = []
    for values in rows:
        if not any(v is not None and str(v).strip() for v in values):
            continue
        records.append(dict(zip(header, _pad(values, len(header)), strict=True)))
        _check_size(records, sheet)
    return records


def _check_size(records: list[dict[str, Any]], sheet: str) -> None:
    if len(records) > MAX_ROWS:
        raise InvalidRequestError(
            f"「{sheet}」超过单次上传上限 {MAX_ROWS} 行。"
            f"这么大的量走工作流更合适——它能分页取、能断点重跑。",
            code=ErrorCode.INVALID_REQUEST,
        )


_IDENTIFIER = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")


def safe_name(header: str, index: int, taken: set[str]) -> str:

    base = header.strip()
    if not _IDENTIFIER.match(base):
        cleaned = re.sub(r"[^A-Za-z0-9_]", "_", base).strip("_")
        base = cleaned if _IDENTIFIER.match(cleaned) else f"col_{index + 1}"
    base = base[:128]
    name, n = base, 1
    folded = {value.casefold() for value in taken}
    while name.casefold() in folded:
        n += 1
        suffix = f"_{n}"
        name = f"{base[: 128 - len(suffix)]}{suffix}"
    taken.add(name)
    return name


def infer(header: list[str], records: list[dict[str, Any]]) -> list[DatasetColumn]:

    taken: set[str] = set()
    return [
        DatasetColumn(
            column=safe_name(name, index, taken),
            label=name,
            **type_of([row.get(name) for row in records]),
        )
        for index, name in enumerate(header)
    ]


def type_of(values: list[Any]) -> dict[str, Any]:

    kinds: set[ColumnType] = set()
    for value in values:
        if value is None or (isinstance(value, str) and not value.strip()):
            continue
        kinds.add(_one(value))
        if "string" in kinds:
            break
    if not kinds or "string" in kinds:
        return {"type": "string"}
    if kinds == {"boolean"}:
        return {"type": "boolean"}
    if kinds == {"date"}:
        return {"type": "date"}
    if kinds <= {"date", "timestamp"}:
        return {"type": "timestamp"}
    if kinds == {"integer"}:
        return {"type": "integer"}
    if kinds <= {"integer", "decimal"}:
        return {"type": "decimal", "precision": 38, "scale": 6}
    return {"type": "string"}


def _one(value: Any) -> ColumnType:
    if isinstance(value, bool):
        return "boolean"
    if isinstance(value, int):
        return "integer"
    if isinstance(value, Decimal):
        return "decimal"
    if isinstance(value, float):
        return "integer" if value.is_integer() else "decimal"
    if isinstance(value, datetime):
        return "timestamp"
    if isinstance(value, date):
        return "date"

    text = str(value).strip()
    if text.lower() in _TRUE_FALSE:
        return "boolean"
    if _LEADING_ZERO.match(text):
        return "string"
    if _INTEGER.match(text):
        return "integer"
    if _DECIMAL.match(text):
        try:
            Decimal(text)
        except InvalidOperation:
            return "string"
        return "decimal"
    if _TIMESTAMP.match(text):
        return "timestamp"
    if _DATE.match(text):
        return "date"
    return "string"
