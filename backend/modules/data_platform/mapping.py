from __future__ import annotations

from datetime import date, datetime, timezone
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any

import pyarrow as pa
import pyarrow.parquet as pq

from contracts.dataset import ColumnType, DatasetColumn
from contracts.errors import ErrorCode, InvalidRequestError


def arrow_type(mapping: DatasetColumn) -> pa.DataType:

    if mapping.type == "decimal":
        assert mapping.precision is not None and mapping.scale is not None
        return pa.decimal128(mapping.precision, mapping.scale)
    return {
        "string": pa.string(),
        "integer": pa.int64(),
        "boolean": pa.bool_(),
        "date": pa.date32(),
        "timestamp": pa.timestamp("us", tz="UTC"),
    }[mapping.type]


def duckdb_type(mapping: DatasetColumn) -> str:

    if mapping.type == "decimal":
        assert mapping.precision is not None and mapping.scale is not None
        return f"DECIMAL({mapping.precision},{mapping.scale})"
    return {
        "string": "VARCHAR",
        "integer": "BIGINT",
        "boolean": "BOOLEAN",
        "date": "DATE",
        "timestamp": "TIMESTAMPTZ",
    }[mapping.type]


def declare_nullability(path: Path, columns: list[DatasetColumn]) -> None:

    source = pq.ParquetFile(path)
    declared = {c.column: c.nullable for c in columns}
    schema = pa.schema(
        [f.with_nullable(declared.get(f.name, f.nullable)) for f in source.schema_arrow]
    )
    if all(a.nullable == b.nullable for a, b in zip(schema, source.schema_arrow, strict=True)):
        return
    required = [f.name for f in schema if not f.nullable]
    staged = path.with_name(path.name + ".tmp")
    try:
        with pq.ParquetWriter(staged, schema, compression="zstd") as writer:
            for index in range(source.num_row_groups):
                group = source.read_row_group(index)

                empty = next((n for n in required if group.column(n).null_count), None)
                if empty is not None:
                    raise InvalidRequestError(
                        f"列 {empty} 声明为非空，但合并后的数据里有空值（多半是更早的版本留下的）。"
                        "请全量重新落地这张表，或先把这列改成可空。"
                    )
                writer.write_table(group.cast(schema))
    except BaseException:
        staged.unlink(missing_ok=True)
        raise
    staged.replace(path)


def logical_type_name(mapping: DatasetColumn) -> str:

    if mapping.type == "decimal":
        return f"decimal({mapping.precision},{mapping.scale})"
    return mapping.type


class RowMapper:
    def __init__(self, columns: list[DatasetColumn]) -> None:
        self.columns = columns

    def extract(self, record: dict[str, Any]) -> dict[str, Any]:
        row: dict[str, Any] = {}
        for column in self.columns:
            raw = record.get(column.column)
            if raw is None and not column.nullable:
                raise InvalidRequestError(
                    f"列 {column.column} 不允许为空，但这一行里没有它。"
                    f"检查上游列名是否对得上——对不上就在「字段命名」节点里改。",
                    code=ErrorCode.INVALID_CONFIG,
                )
            row[column.column] = _coerce(raw, column)
        return row

    def arrow_schema(self) -> pa.Schema:
        return pa.schema(
            [pa.field(c.column, arrow_type(c), nullable=c.nullable) for c in self.columns]
        )

    def to_arrow(self, records: list[dict[str, Any]]) -> pa.Table:

        rows = [self.extract(record) for record in records]
        columns = {c.column: [row[c.column] for row in rows] for c in self.columns}
        try:
            return pa.Table.from_pydict(columns, schema=self.arrow_schema())
        except (pa.ArrowException, OverflowError) as exc:
            raise InvalidRequestError(f"数据不符合目标类型或精度: {exc}") from exc


def _coerce(value: Any, mapping: DatasetColumn) -> Any:

    if value is None:
        return None

    target: ColumnType = mapping.type
    try:
        if target == "decimal":
            return _to_decimal(value)
        if target == "integer":
            integer = int(value)
            if not isinstance(value, str) and value != integer:
                raise ValueError("整数列不能截断小数")
            return integer
        if target == "boolean":
            return _to_bool(value)
        if target == "string":
            return value if isinstance(value, str) else str(value)
        if target == "date":
            return _to_date(value)
        if target == "timestamp":
            return _to_timestamp(value)
    except (ValueError, TypeError, InvalidOperation, OverflowError) as exc:
        raise InvalidRequestError(
            f"列 {mapping.column} 的值 {value!r} 无法转换为 {target}: {exc}",
            code=ErrorCode.INVALID_CONFIG,
        ) from exc
    raise AssertionError(f"未处理的列类型: {target}")


def _to_decimal(value: Any) -> Decimal:

    if isinstance(value, Decimal):
        return value
    if isinstance(value, float):
        return Decimal(repr(value))
    return Decimal(str(value).strip())


TRUE_WORDS = frozenset({"true", "1", "yes", "y", "t", "是", "真"})
FALSE_WORDS = frozenset({"false", "0", "no", "n", "f", "否", "假"})


def _to_bool(value: Any) -> bool:
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return bool(value)
    text = str(value).strip().lower()
    if text in TRUE_WORDS:
        return True
    if text in FALSE_WORDS:
        return False
    raise ValueError(f"无法识别的布尔值: {value!r}")


def _to_date(value: Any) -> date:
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    return date.fromisoformat(str(value).strip()[:10])


def _to_timestamp(value: Any) -> datetime:

    if isinstance(value, datetime):
        moment = value
    else:
        text = str(value).strip().replace("Z", "+00:00")
        moment = datetime.fromisoformat(text)
    if moment.tzinfo is None:
        return moment.replace(tzinfo=timezone.utc)
    return moment.astimezone(timezone.utc)
