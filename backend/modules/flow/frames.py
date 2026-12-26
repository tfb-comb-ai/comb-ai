from __future__ import annotations

import json
import shutil
import time
import uuid
from collections.abc import Iterator, Sequence
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path
from typing import Any

import pyarrow as pa
import pyarrow.parquet as pq

from contracts.errors import ErrorCode, InvalidRequestError

SPOOL_DIR = "_flow_spool"

BATCH_ROWS = 50_000


def spool_root(data_root: Path) -> Path:
    return Path(data_root) / SPOOL_DIR


def run_dir(data_root: Path, run_id: str) -> Path:

    safe = "".join(c if c.isalnum() or c in "-_" else "_" for c in run_id) or "adhoc"
    return spool_root(data_root) / safe


@dataclass(frozen=True)
class Frame:
    parts: tuple[Path, ...]
    rows: int
    columns: tuple[str, ...]
    partial: frozenset[str] = frozenset()
    mixed: frozenset[str] = frozenset()
    nested: frozenset[str] = frozenset()

    def source_sql(self) -> str:

        files = ", ".join("'" + str(p).replace("'", "''") + "'" for p in self.parts)
        return f"read_parquet([{files}], union_by_name = true)"

    def iter_batches(self, size: int = BATCH_ROWS) -> Iterator[list[dict[str, Any]]]:

        for part in self.parts:
            for batch in pq.ParquetFile(part).iter_batches(batch_size=size):
                if batch.num_rows:
                    yield batch.to_pylist()

    def head(self, limit: int) -> list[dict[str, Any]]:

        out: list[dict[str, Any]] = []
        for batch in self.iter_batches(size=max(1, min(limit, BATCH_ROWS))):
            out.extend(jsonable_row(row) for row in batch[: limit - len(out)])
            if len(out) >= limit:
                break
        return out

    def materialize(self, *, limit: int, label: str) -> list[dict[str, Any]]:

        if self.rows > limit:
            raise InvalidRequestError(
                f"「{label}」有 {self.rows} 行，超过逐行处理的上限 {limit}，停下了——没有截断。"
                "大数据请接「转换」或「落地」节点：它们直接读磁盘上的列式数据，"
                "不需要把整份拿进内存。",
                code=ErrorCode.INVALID_QUERY,
            )
        rows: list[dict[str, Any]] = []
        for batch in self.iter_batches():
            rows.extend(jsonable_row(row) for row in batch)
        return rows

    def dump(self, data_root: Path) -> dict[str, Any]:

        root = Path(data_root).resolve()
        return {
            "parts": [str(p.resolve().relative_to(root)) for p in self.parts],
            "rows": self.rows,
            "columns": list(self.columns),
            "partial": sorted(self.partial),
            "mixed": sorted(self.mixed),
            "nested": sorted(self.nested),
        }

    @classmethod
    def load(cls, data: dict[str, Any], data_root: Path) -> Frame | None:

        root = Path(data_root).resolve()
        allowed = spool_root(root).resolve()
        parts: list[Path] = []
        for rel in data.get("parts") or []:
            path = (root / str(rel)).resolve()
            if not path.is_relative_to(allowed):
                raise InvalidRequestError(
                    "调试缓存里的数据文件不在临时区内", code=ErrorCode.FORBIDDEN
                )
            if not path.is_file():
                return None
            parts.append(path)
        return cls(
            parts=tuple(parts),
            rows=int(data.get("rows") or 0),
            columns=tuple(data.get("columns") or ()),
            partial=frozenset(data.get("partial") or ()),
            mixed=frozenset(data.get("mixed") or ()),
            nested=frozenset(data.get("nested") or ()),
        )


def concat(frames: Sequence[Frame]) -> Frame:

    frames = [f for f in frames if f.parts]
    if len(frames) == 1:
        return frames[0]
    columns = list(dict.fromkeys(c for f in frames for c in f.columns))
    missing = {c for c in columns for f in frames if f.rows and c not in f.columns}
    parts = tuple(p for f in frames for p in f.parts)
    return Frame(
        parts=parts,
        rows=sum(f.rows for f in frames),
        columns=tuple(columns),
        partial=frozenset(missing).union(*(f.partial for f in frames)),
        mixed=frozenset(_family_conflicts(parts)).union(*(f.mixed for f in frames)),
        nested=frozenset().union(*(f.nested for f in frames)),
    )


def _family(kind: pa.DataType) -> str | None:

    if pa.types.is_null(kind):
        return None
    if pa.types.is_integer(kind) or pa.types.is_floating(kind) or pa.types.is_decimal(kind):
        return "number"
    if pa.types.is_string(kind) or pa.types.is_large_string(kind):
        return "string"
    if pa.types.is_boolean(kind):
        return "boolean"
    if pa.types.is_temporal(kind):
        return "temporal"
    return str(kind)


def _family_conflicts(parts: Sequence[Path]) -> set[str]:
    seen: dict[str, str] = {}
    bad: set[str] = set()
    for part in parts:
        for item in pq.read_schema(part):
            family = _family(item.type)
            if family is None:
                continue
            if seen.setdefault(item.name, family) != family:
                bad.add(item.name)
    return bad


class FrameWriter:
    def __init__(self, directory: Path, *, source: str, min_free_mb: int = 0) -> None:

        self.directory = Path(directory).resolve()
        self.source = source
        self.min_free_mb = min_free_mb
        self._parts: list[Path] = []
        self._writer: pq.ParquetWriter | None = None
        self._schema: pa.Schema | None = None
        self._rows = 0
        self._present: dict[str, int] = {}
        self._mixed: set[str] = set()
        self._nested: set[str] = set()
        self._json = False

        self._tag = uuid.uuid4().hex[:8]
        self.directory.mkdir(parents=True, exist_ok=True)

    def add_rows(self, rows: list[dict[str, Any]]) -> None:
        if not rows:
            return
        self._json = True
        for row in rows:
            for key in row:
                self._present[key] = self._present.get(key, 0) + 1
        table, nested, mixed = rows_to_table(rows)
        self._nested |= nested
        self._mixed |= mixed
        self._write(table)

    def add_table(self, table: pa.Table | pa.RecordBatch) -> None:
        if isinstance(table, pa.RecordBatch):
            table = pa.Table.from_batches([table])
        if self._schema is None and self._writer is None:
            self._schema = table.schema
        self._write(table)

    def _write(self, table: pa.Table) -> None:
        if table.num_rows == 0 and self._writer is not None:
            return
        self._check_disk()
        if self._writer is None or not table.schema.equals(self._writer.schema):
            self._close()
            path = self.directory / f"part-{self._tag}-{len(self._parts):05d}.parquet"
            self._writer = pq.ParquetWriter(path, table.schema, compression="zstd")
            self._parts.append(path)
        self._writer.write_table(table)
        self._rows += table.num_rows

    def _check_disk(self) -> None:
        if self.min_free_mb <= 0:
            return
        free = shutil.disk_usage(self.directory).free // (1024 * 1024)
        if free < self.min_free_mb:
            raise InvalidRequestError(
                f"「{self.source}」写临时数据时磁盘只剩 {free}MB（下限 {self.min_free_mb}MB），"
                "停下了——没有写半截的数据。清理磁盘或调大数据盘后重跑。",
                code=ErrorCode.UPSTREAM_ERROR,
            )

    def _close(self) -> None:
        if self._writer is not None:
            self._writer.close()
            self._writer = None

    def finish(self) -> Frame | None:

        self._close()
        if not self._parts:
            if self._schema is None:
                return None

            path = self.directory / f"part-{self._tag}-00000.parquet"
            pq.write_table(self._schema.empty_table(), path, compression="zstd")
            self._parts.append(path)
        columns: list[str] = []
        for part in self._parts:
            columns.extend(n for n in pq.read_schema(part).names if n not in columns)
        partial = (
            {c for c in columns if self._present.get(c, 0) < self._rows} if self._json else set()
        )
        return Frame(
            parts=tuple(self._parts),
            rows=self._rows,
            columns=tuple(columns),
            partial=frozenset(partial),
            mixed=frozenset(self._mixed | _family_conflicts(self._parts)),
            nested=frozenset(self._nested),
        )


def rows_to_table(rows: list[dict[str, Any]]) -> tuple[pa.Table, set[str], set[str]]:

    nested = {k for row in rows for k, v in row.items() if isinstance(v, (list, dict))}
    if nested:
        rows = [
            {
                k: json.dumps(v, ensure_ascii=False, default=str) if k in nested else v
                for k, v in row.items()
            }
            for row in rows
        ]
    try:
        return pa.Table.from_pylist(rows), nested, set()
    except (pa.ArrowInvalid, pa.ArrowTypeError, OverflowError):
        pass
    mixed = set(_unfittable_columns(rows))
    rows = [{k: _as_text(v) if k in mixed else v for k, v in row.items()} for row in rows]
    return pa.Table.from_pylist(rows), nested, mixed


def _as_text(value: Any) -> Any:
    if value is None or isinstance(value, str):
        return value
    if isinstance(value, bool):
        return "true" if value else "false"
    return str(value)


def jsonable_row(row: dict[str, Any]) -> dict[str, Any]:

    return {key: _jsonable(value) for key, value in row.items()}


def _jsonable(value: Any) -> Any:
    if value is None or isinstance(value, (str, bool, int, float)):
        return value
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if isinstance(value, (bytes, bytearray)):
        return value.decode("utf-8", "replace")
    if isinstance(value, dict):
        return {str(k): _jsonable(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_jsonable(v) for v in value]

    return str(value)


def arrow_table(rows: list[dict[str, Any]], *, source: str) -> tuple[pa.Table, list[str]]:

    try:
        return pa.Table.from_pylist(rows), []
    except pa.ArrowInvalid:
        pass

    culprits = _unfittable_columns(rows)
    if not culprits:  # pragma: no cover
        raise InvalidRequestError(f"「{source}」的数据装不进内存表", code=ErrorCode.INVALID_CONFIG)

    nested = [name for name in culprits if _has_container(rows, name)]
    scalar_only = [name for name in culprits if name not in nested]
    if scalar_only:
        raise mixed_error(source, {n: kinds_of(rows, n) for n in scalar_only})

    flattened = [
        {
            key: json.dumps(value, ensure_ascii=False, default=str) if key in nested else value
            for key, value in row.items()
        }
        for row in rows
        if isinstance(row, dict)
    ]
    return pa.Table.from_pylist(flattened), nested


def mixed_error(source: str, columns: dict[str, list[str]]) -> InvalidRequestError:
    detail = "；".join(
        f"「{n}」（{'、'.join(kinds)}）" if kinds else f"「{n}」" for n, kinds in columns.items()
    )
    return InvalidRequestError(
        f"「{source}」有列在不同的行里类型不一致：{detail}。"
        "同一列必须是同一种类型，先在上游统一——这里不替你转，"
        "把数字悄悄变成文本会让后面的大小比较全部失真。",
        code=ErrorCode.INVALID_CONFIG,
    )


def _unfittable_columns(rows: list[dict[str, Any]]) -> list[str]:

    names = sorted({k for r in rows if isinstance(r, dict) for k in r})
    bad: list[str] = []
    for name in names:
        column = [{name: r.get(name)} for r in rows if isinstance(r, dict)]
        try:
            pa.Table.from_pylist(column)
        except (pa.ArrowInvalid, pa.ArrowTypeError, OverflowError):
            bad.append(name)
    return bad


def _has_container(rows: list[dict[str, Any]], name: str) -> bool:

    return any(isinstance(r.get(name), (list, dict)) for r in rows if isinstance(r, dict))


_VALUE_KINDS: dict[type, str] = {
    list: "列表",
    dict: "对象",
    str: "文本",
    bool: "布尔",
    int: "整数",
    float: "小数",
}


def kinds_of(rows: list[dict[str, Any]], name: str) -> list[str]:

    seen = {
        _VALUE_KINDS.get(type(r[name]), type(r[name]).__name__)
        for r in rows
        if isinstance(r, dict) and r.get(name) is not None
    }
    return sorted(seen)


def purge(data_root: Path, *, keep: set[str], min_age_seconds: float = 600) -> int:

    root = spool_root(data_root)
    if not root.is_dir():
        return 0
    removed = 0
    now = time.time()
    for child in root.iterdir():
        if child.name in keep or not child.is_dir():
            continue
        if now - child.stat().st_mtime < min_age_seconds:
            continue
        shutil.rmtree(child, ignore_errors=True)
        removed += 1
    return removed


__all__ = [
    "BATCH_ROWS",
    "Frame",
    "FrameWriter",
    "SPOOL_DIR",
    "arrow_table",
    "concat",
    "jsonable_row",
    "mixed_error",
    "purge",
    "rows_to_table",
    "run_dir",
    "spool_root",
]
