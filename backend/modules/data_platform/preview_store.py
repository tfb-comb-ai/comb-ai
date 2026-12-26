from __future__ import annotations

import base64
import json
import math
import re
import shutil
import time
from collections.abc import Callable, Mapping
from contextlib import suppress
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path
from typing import Any

import duckdb
import pyarrow as pa
import pyarrow.parquet as pq

from contracts.common import ColumnCondition
from contracts.dataset import DatasetColumn
from contracts.errors import ConflictError
from core.duckdb_filters import condition, literal, quote
from core.duckdb_sandbox import QueryCancelledError, sandboxed
from modules.data_platform.external_sql import (
    DIRECT_ALIAS,
    _check_disk,
    _merge_stream_schema,
    _unique_columns,
)
from modules.data_platform.prep import normalize_sql_columns, result_columns

PREVIEW_TTL_SECONDS = 24 * 60 * 60
PREVIEW_PAGE_ROWS = 200
PREVIEW_BATCH_ROWS = 5000
PREVIEW_INLINE_BYTES = 2 * 1024 * 1024


def _preview_directory(root: Path, job_id: str) -> Path:
    return preview_path(root, job_id).with_suffix("")


def _jsonable_rows(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [
        {
            key: format(value, "f")
            if isinstance(value, Decimal)
            else value.isoformat()
            if hasattr(value, "isoformat")
            else value
            for key, value in row.items()
        }
        for row in rows
    ]


class PreviewWriter:
    def __init__(
        self,
        root: Path,
        job_id: str,
        *,
        on_progress: Callable[[dict[str, Any]], None] | None = None,
        should_stop: Callable[[], bool] | None = None,
    ) -> None:
        self.root, self.job_id = root, job_id
        self.directory = _preview_directory(root, job_id)
        self.on_progress, self.should_stop = on_progress, should_stop
        self.columns: list[DatasetColumn] = []
        self.parts: list[int] = []
        self.rows = 0
        self.first_rows: list[dict[str, Any]] = []
        self.complete = False
        self.stopped = False

        self.capped = False
        self._last_progress: float | None = None
        self._source_names: list[str] | None = None
        self._pending: list[pa.Table] = []
        self._inline_schema: pa.Schema | None = None
        self._inline_bytes = 0

    def append(
        self,
        table: pa.Table,
        *,
        column_labels: Mapping[str, str] | None = None,
        columns: list[DatasetColumn] | None = None,
    ) -> None:
        if self.complete or self.stopped:
            raise ConflictError("预览读取已结束")
        if self.should_stop is not None and self.should_stop():
            raise QueryCancelledError("已取消")
        table, duplicate_labels = _unique_columns(table)
        if self._source_names is None:
            self._source_names = table.column_names
            if columns is not None:
                self.columns = columns
            else:
                with sandboxed(self.root, allowed_paths=[], timezone="UTC") as conn:
                    conn.register("__preview_batch", table)
                    view, labels = normalize_sql_columns(
                        conn,
                        "__preview_batch",
                        column_labels={**duplicate_labels, **(column_labels or {})},
                    )
                    self.columns = result_columns(conn, view, column_labels=labels)
        if table.column_names != self._source_names or len(table.columns) != len(self.columns):
            raise ConflictError("预览读取过程中列结构发生变化，请重新运行")
        table = table.rename_columns([column.column for column in self.columns])
        if (
            not self.parts
            and self.rows + table.num_rows <= PREVIEW_PAGE_ROWS
            and self._inline_bytes + table.nbytes <= PREVIEW_INLINE_BYTES
            and _inline_supported(table)
        ):
            self._inline_schema = _merge_stream_schema(self._inline_schema, table.schema)
            self._inline_bytes += table.nbytes
            self._pending.append(table)
        else:
            start = len(self.parts)
            try:
                for pending in self._pending:
                    self._write_part(pending)
                self._write_part(table)
            except Exception:
                for index in range(start, len(self.parts) + 1):
                    with suppress(OSError):
                        (self.directory / f"part-{index:08d}.parquet").unlink(missing_ok=True)
                del self.parts[start:]
                raise
            self._pending.clear()
        self.rows += table.num_rows
        remaining = PREVIEW_PAGE_ROWS - len(self.first_rows)
        if remaining > 0:
            self.first_rows.extend(table.slice(0, remaining).to_pylist())
        self._publish()

    def _write_part(self, table: pa.Table) -> None:
        self.directory.mkdir(parents=True, exist_ok=True)
        _check_disk(self.directory, DIRECT_ALIAS)
        path = self.directory / f"part-{len(self.parts):08d}.parquet"
        temporary = path.with_suffix(".tmp")
        try:
            pq.write_table(table, temporary, compression="zstd", row_group_size=PREVIEW_BATCH_ROWS)
            temporary.replace(path)
        finally:
            temporary.unlink(missing_ok=True)
        self.parts.append(table.num_rows)

    def result(self) -> dict[str, Any]:
        return {
            "columns": [column.model_dump(mode="json") for column in self.columns],
            "rows": _jsonable_rows(self.first_rows),
            "total_rows": self.rows if self.complete and not self.capped else None,
            "matched_rows": self.rows if self.complete else None,
            "available_rows": self.rows,
            "complete": self.complete,
            "capped": self.capped,
            "has_more": not self.complete and not self.stopped,
            "page": 1,
            "page_size": PREVIEW_PAGE_ROWS,
        }

    def _publish(self) -> None:
        self.directory.mkdir(parents=True, exist_ok=True)
        path = self.directory / "manifest.json"
        temporary = path.with_suffix(".tmp")
        manifest: dict[str, Any] = {
            "parts": self.parts,
            "complete": self.complete,
            "stopped": self.stopped,
            "available_rows": self.rows,
            "inline": not self.parts,
            "capped": self.capped,
        }
        if not self.parts and self._inline_schema is not None:
            manifest["inline_schema"] = base64.b64encode(self._inline_schema.serialize()).decode(
                "ascii"
            )
        temporary.write_text(
            json.dumps(manifest),
            encoding="utf-8",
        )
        temporary.replace(path)
        now = time.monotonic()

        if self.on_progress and (
            self._last_progress is None
            or self.complete
            or self.stopped
            or now - self._last_progress >= 1
        ):
            self.on_progress(self.result())
            self._last_progress = now

    def finish(self, columns: list[DatasetColumn] | None = None) -> dict[str, Any]:
        if columns is not None:
            self.columns = columns
        if self.should_stop is not None and self.should_stop():
            raise QueryCancelledError("已取消")
        self.complete = True
        self._publish()
        return self.result()

    def stop(self) -> dict[str, Any]:
        self.complete, self.stopped = False, True
        self._publish()
        return self.result()


def preview_info(
    root: Path, job_id: str, inline_result: dict[str, Any] | None = None
) -> dict[str, Any]:
    manifest = _preview_directory(root, job_id) / "manifest.json"
    if manifest.is_file():
        if time.time() - manifest.stat().st_mtime > PREVIEW_TTL_SECONDS:
            raise ConflictError("预览已过期，请重新运行预览")
        data = json.loads(manifest.read_text(encoding="utf-8"))
        available = data.get("available_rows", sum(data["parts"]))
        complete = data["complete"]
        if data.get("inline") and inline_result is not None:
            available = min(available, len(inline_result.get("rows", [])))
            complete = complete and bool(inline_result.get("complete", False))
        return {
            **data,
            "complete": complete,
            "available_rows": available,
            "total_rows": available if complete else None,
            "has_more": not complete and not data.get("stopped", False),
        }
    path = preview_path(root, job_id)
    if not path.is_file() or time.time() - path.stat().st_mtime > PREVIEW_TTL_SECONDS:
        raise ConflictError("预览已过期，请重新运行预览")
    with pq.ParquetFile(path) as file:
        total = file.metadata.num_rows
    return {"complete": True, "available_rows": total, "total_rows": total, "has_more": False}


def preview_path(root: Path, job_id: str) -> Path:
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", job_id):
        raise ConflictError("预览任务标识无效")
    return root / "_collection_previews" / f"{job_id}.parquet"


def _inline_supported(table: pa.Table) -> bool:
    for column in table.columns:
        kind = column.type
        if pa.types.is_floating(kind):
            if any(value is not None and not math.isfinite(value) for value in column.to_pylist()):
                return False
        elif not (
            pa.types.is_null(kind)
            or pa.types.is_boolean(kind)
            or pa.types.is_integer(kind)
            or pa.types.is_decimal(kind)
            or pa.types.is_string(kind)
            or pa.types.is_large_string(kind)
            or pa.types.is_date(kind)
            or (pa.types.is_timestamp(kind) and kind.unit in {"s", "ms", "us"})
        ):
            return False
    return True


def _inline_table(info: dict[str, Any], result: dict[str, Any] | None) -> pa.Table:
    if result is None or len(result.get("rows", [])) < info["available_rows"]:
        raise ConflictError("预览首屏缓存不可用，请重新运行预览")
    encoded = info.get("inline_schema")
    schema = (
        pa.ipc.read_schema(pa.BufferReader(base64.b64decode(encoded))) if encoded else pa.schema([])
    )
    rows = result.get("rows", [])[: info["available_rows"]]
    arrays = []
    for field in schema:
        values = []
        for row in rows:
            value = row[field.name]
            if value is not None:
                if pa.types.is_decimal(field.type):
                    value = Decimal(value)
                elif pa.types.is_date(field.type) and isinstance(value, str):
                    value = date.fromisoformat(value)
                elif pa.types.is_timestamp(field.type) and isinstance(value, str):
                    value = datetime.fromisoformat(value)
            values.append(value)
        if pa.types.is_decimal(field.type):
            wide = (
                pa.decimal256(76, field.type.scale)
                if field.type.bit_width == 256
                else pa.decimal128(38, field.type.scale)
            )
            arrays.append(pa.array(values, type=wide).cast(field.type, safe=False))
        else:
            arrays.append(pa.array(values, type=field.type))
    return pa.Table.from_arrays(arrays, schema=schema)


def write_preview(
    root: Path,
    job_id: str,
    conn: duckdb.DuckDBPyConnection,
    view: str,
    *,
    writer: PreviewWriter | None = None,
    columns: list[DatasetColumn] | None = None,
) -> None:
    if writer is not None:
        reader = conn.execute(f"SELECT * FROM {view}").to_arrow_reader(PREVIEW_BATCH_ROWS)
        empty = True
        for batch in reader:
            empty = False
            writer.append(pa.Table.from_batches([batch]), columns=columns)
        if empty:
            writer.append(pa.Table.from_batches([], schema=reader.schema), columns=columns)
        return
    path = preview_path(root, job_id)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".tmp")
    try:
        reader = conn.execute(f"SELECT * FROM {view}").fetch_record_batch(65536)
        with pq.ParquetWriter(temporary, reader.schema) as parquet_writer:
            for batch in reader:
                parquet_writer.write_batch(batch)
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)


MAX_PAGE_SIZE = 1000


def read_page(
    root: Path,
    job_id: str,
    *,
    page: int = 1,
    page_size: int = 200,
    sort: str = "",
    descending: bool = False,
    filters: list[ColumnCondition] | None = None,
    info: dict[str, Any] | None = None,
    inline_result: dict[str, Any] | None = None,
) -> tuple[list[dict[str, Any]], int, int]:

    if page < 1 or not 1 <= page_size <= MAX_PAGE_SIZE:
        raise ConflictError("分页参数无效")
    info = preview_info(root, job_id, inline_result) if info is None else info
    paths, sizes = _preview_files(root, job_id, info)
    if sort or filters:
        if not info["complete"]:
            raise ConflictError("预览还不是完整结果，完成后才能排序或筛选")
        return _query_page(
            root,
            paths,
            page=page,
            page_size=page_size,
            sort=sort,
            descending=descending,
            filters=filters or [],
            table=_inline_table(info, inline_result) if info.get("inline") else None,
        )
    total = info["available_rows"]
    skip = (page - 1) * page_size
    if skip >= total and page > 1 and info["has_more"]:
        raise ConflictError("这一页尚未读到，请稍后重试")
    if info.get("inline"):
        inline = _inline_table(info, inline_result)
        return inline.slice(min(skip, total), page_size).to_pylist(), total, total
    rows: list[dict[str, Any]] = []
    for path, part_size in zip(paths, sizes, strict=True):
        if skip >= part_size:
            skip -= part_size
            continue
        with pq.ParquetFile(path) as file:
            for group in range(file.num_row_groups):
                size = file.metadata.row_group(group).num_rows
                if skip >= size:
                    skip -= size
                    continue
                part = file.read_row_group(group).slice(skip, page_size - len(rows))
                rows.extend(part.to_pylist())
                skip = 0
                if len(rows) == page_size:
                    return rows, total, total
    return rows, total, total


def stored_files(
    root: Path, job_id: str, inline_result: dict[str, Any] | None, destination: Path
) -> list[Path]:

    info = preview_info(root, job_id, inline_result)
    if not info["complete"]:
        raise ConflictError("预览没有跑完")
    if not info.get("inline"):
        return _preview_files(root, job_id, info)[0]
    if info.get("inline_schema"):
        table = _inline_table(info, inline_result)
    else:
        from modules.data_platform.mapping import arrow_type

        columns = [
            DatasetColumn.model_validate(c) for c in (inline_result or {}).get("columns", [])
        ]
        table = pa.schema([pa.field(c.column, arrow_type(c)) for c in columns]).empty_table()
    destination.parent.mkdir(parents=True, exist_ok=True)
    pq.write_table(table, destination)
    return [destination]


def _preview_files(root: Path, job_id: str, info: dict[str, Any]) -> tuple[list[Path], list[int]]:
    if info.get("inline"):
        return [], []
    if "parts" not in info:
        return [preview_path(root, job_id)], [info["available_rows"]]
    return (
        [
            _preview_directory(root, job_id) / f"part-{index:08d}.parquet"
            for index in range(len(info["parts"]))
        ],
        info["parts"],
    )


def _parquet_source(paths: list[Path]) -> str:
    files = ", ".join(literal(str(path)) for path in paths)
    return f"read_parquet([{files}], union_by_name=true)"


def _preview_condition(item: ColumnCondition) -> str:

    sql = condition(item, "预览筛选")
    return f"({quote(item.column)} IS NULL OR {sql})" if item.operator == "not_in" else sql


def _query_page(
    root: Path,
    paths: list[Path],
    *,
    page: int,
    page_size: int,
    sort: str,
    descending: bool,
    filters: list[ColumnCondition],
    table: pa.Table | None = None,
) -> tuple[list[dict[str, Any]], int, int]:
    columns: set[str] = set(table.column_names) if table is not None else set()
    total = table.num_rows if table is not None else 0
    for path in paths:
        with pq.ParquetFile(path) as file:
            columns.update(file.schema_arrow.names)
            total += file.metadata.num_rows

    for name in [sort] if sort else []:
        if name not in columns:
            raise ConflictError(f"结果里没有这一列，排不了序: {name}")
    for item in filters:
        if item.column not in columns:
            raise ConflictError(f"结果里没有这一列，筛不了: {item.column}")

    where = " AND ".join(_preview_condition(item) for item in filters)
    clause = f" WHERE {where}" if where else ""
    order = f" ORDER BY {quote(sort)} {'DESC' if descending else 'ASC'}" if sort else ""
    source = "__preview_inline" if table is not None else _parquet_source(paths)

    with sandboxed(root, allowed_paths=paths) as conn:
        if table is not None:
            conn.register(source, table)

        matched = total
        if where:
            counted = conn.execute(f"SELECT count(*) FROM {source}{clause}").fetchone()
            matched = int(counted[0]) if counted else 0
        window = f" LIMIT {page_size} OFFSET {(page - 1) * page_size}"
        cursor = conn.execute(f"SELECT * FROM {source}{clause}{order}{window}")
        names = [c[0] for c in cursor.description or []]
        rows = [dict(zip(names, row, strict=True)) for row in cursor.fetchall()]
    return rows, matched, total


def distinct_values(
    root: Path,
    job_id: str,
    *,
    column: str,
    search: str = "",
    limit: int = 200,
    inline_result: dict[str, Any] | None = None,
) -> tuple[list[str], int]:

    info = preview_info(root, job_id, inline_result)
    if not info["complete"]:
        raise ConflictError("预览还不是完整结果，完成后才能读取全部列值")
    paths, _ = _preview_files(root, job_id, info)
    table = _inline_table(info, inline_result) if info.get("inline") else None
    if table is not None:
        names = table.column_names
    else:
        with pq.ParquetFile(paths[0]) as file:
            names = file.schema_arrow.names
    if column not in names:
        raise ConflictError(f"结果里没有这一列: {column}")
    return _distinct(root, paths, table, column=column, search=search, limit=limit)


def _distinct(
    root: Path,
    paths: list[Path],
    table: pa.Table | None,
    *,
    column: str,
    search: str,
    limit: int,
) -> tuple[list[str], int]:
    col = quote(column)
    source = "__preview_inline" if table is not None else _parquet_source(paths)
    where = f" WHERE CAST({col} AS VARCHAR) ILIKE {literal('%' + search + '%')}" if search else ""
    with sandboxed(root, allowed_paths=paths) as conn:
        if table is not None:
            conn.register(source, table)
        counted = conn.execute(f"SELECT count(DISTINCT {col}) FROM {source}{where}").fetchone()
        kinds = int(counted[0]) if counted else 0
        rows = conn.execute(
            f"SELECT DISTINCT CAST({col} AS VARCHAR) AS v FROM {source}{where} "
            f"ORDER BY v LIMIT {int(limit)}"
        ).fetchall()
    return [row[0] for row in rows if row[0] is not None], kinds


def stored_columns(root: Path, paths: list[Path]) -> list[DatasetColumn]:

    with sandboxed(root, allowed_paths=paths) as conn:
        conn.execute(f"CREATE TEMP VIEW __stored AS SELECT * FROM {_parquet_source(paths)}")
        return result_columns(conn, "__stored")


def read_stored_page(
    root: Path,
    paths: list[Path],
    *,
    page: int = 1,
    page_size: int = 200,
    sort: str = "",
    descending: bool = False,
    filters: list[ColumnCondition] | None = None,
) -> tuple[list[dict[str, Any]], int, int]:

    if page < 1 or not 1 <= page_size <= MAX_PAGE_SIZE:
        raise ConflictError("分页参数无效")
    return _query_page(
        root,
        paths,
        page=page,
        page_size=page_size,
        sort=sort,
        descending=descending,
        filters=filters or [],
    )


def stored_distinct_values(
    root: Path, paths: list[Path], *, column: str, search: str = "", limit: int = 200
) -> tuple[list[str], int]:

    with pq.ParquetFile(paths[0]) as file:
        names = file.schema_arrow.names
    if column not in names:
        raise ConflictError(f"结果里没有这一列: {column}")
    return _distinct(root, paths, None, column=column, search=search, limit=limit)


def purge_previews(
    root: Path,
    *,
    active_spill_jobs: set[str] | None = None,
    spill_before: float | None = None,
) -> None:
    cutoff = time.time() - PREVIEW_TTL_SECONDS
    for path in (root / "_collection_previews").glob("*"):
        if path.is_file() and path.stat().st_mtime < cutoff:
            path.unlink(missing_ok=True)
        elif path.is_dir():
            marker = path / "manifest.json"
            modified = marker.stat().st_mtime if marker.is_file() else path.stat().st_mtime
            if modified < cutoff:
                shutil.rmtree(path)
    if active_spill_jobs is not None:
        scan_started = time.time() if spill_before is None else spill_before
        for path in (root / "_collection_preview_spill").glob("*"):
            if (
                path.is_dir()
                and path.stat().st_mtime < scan_started
                and path.name.rsplit("-", 1)[0] not in active_spill_jobs
            ):
                shutil.rmtree(path)
