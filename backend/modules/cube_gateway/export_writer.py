from __future__ import annotations

import csv
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pyarrow as pa
import pyarrow.parquet as pq

from contracts.errors import InvalidQueryError
from contracts.query import ExportFormat, QueryResult
from modules.cube_gateway.export import EXPORT_ROW_CAP


def write_pages(
    pages: Iterator[QueryResult],
    *,
    export_root: Path,
    job_id: str,
    fmt: ExportFormat,
    scales: dict[str, int] | None = None,
    headers: dict[str, str] | None = None,
) -> tuple[str, int]:
    if not job_id.replace("_", "").isalnum():
        raise InvalidQueryError("导出任务标识不合法")
    export_root.mkdir(parents=True, exist_ok=True)
    filename = f"{job_id}.{fmt}"
    target = export_root / filename
    staging = export_root / f".{filename}.partial"
    row_count = 0
    writer: Any = None
    stream: Any = None
    schema: Any = None
    identity: tuple[str, str | None] | None = None
    columns = None
    try:
        for page in pages:
            current = (page.version, page.semantic_revision)
            if identity is not None and identity != current:
                raise InvalidQueryError("导出期间数据或语义版本发生变化")
            identity = current
            if columns is not None and columns != page.columns:
                raise InvalidQueryError("导出期间结果结构发生变化")
            columns = page.columns
            if writer is None:
                if fmt == "csv":
                    stream = staging.open("w", encoding="utf-8-sig", newline="")
                    writer = csv.writer(stream)
                    writer.writerow(
                        [(headers or {}).get(column.name, column.name) for column in page.columns]
                    )
                else:
                    types = {
                        "string": pa.string(),
                        "integer": pa.int64(),
                        "boolean": pa.bool_(),
                        "date": pa.date32(),
                        "timestamp": pa.timestamp("us"),
                        "float": pa.float64(),
                    }
                    schema = pa.schema(
                        [
                            pa.field(
                                column.name,
                                pa.decimal128(38, (scales or {}).get(column.name, 6))
                                if column.type == "decimal"
                                else types.get(column.type, pa.string()),
                            )
                            for column in page.columns
                        ]
                    )
                    writer = pq.ParquetWriter(staging, schema, compression="zstd")
            row_count += len(page.rows)
            if row_count > EXPORT_ROW_CAP:
                raise InvalidQueryError("导出超过资源上限，请缩小查询范围")
            if fmt == "csv":
                writer.writerows(page.rows)
            elif page.rows:
                arrays = [
                    pa.array([row[index] for row in page.rows], type=field.type)
                    for index, field in enumerate(schema)
                ]
                writer.write_table(pa.Table.from_arrays(arrays, schema=schema))
        if writer is None:
            raise InvalidQueryError("查询引擎未返回导出结果结构")
        if fmt == "parquet":
            writer.close()
            writer = None
        if stream is not None:
            stream.close()
            stream = None
        staging.replace(target)
    except BaseException:
        if fmt == "parquet" and writer is not None:
            writer.close()
        if stream is not None:
            stream.close()
        staging.unlink(missing_ok=True)
        raise
    return filename, row_count
