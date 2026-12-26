from __future__ import annotations

import json
import mmap
import re
import uuid
from collections.abc import Iterator
from dataclasses import dataclass
from decimal import Decimal
from pathlib import Path
from typing import Any

import duckdb
import ijson
import pyarrow.parquet as pq
from jsonpath_ng import parse as parse_jsonpath

from contracts.errors import ErrorCode, InvalidRequestError
from contracts.flow import ShapeEntry
from core.duckdb_sandbox import sandboxed
from modules.flow.frames import BATCH_ROWS, Frame
from modules.flow.shape import describe as describe_shape

SMALL_BYTES = 8 * 1024 * 1024

_UNSET: Any = object()

_SKELETON_TEXT = 4096


def decimal_safe_json(text: str) -> Any:

    return strings(json.loads(text, parse_float=Decimal))


def strings(value: Any) -> Any:

    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, dict):
        return {key: strings(item) for key, item in value.items()}
    if isinstance(value, list):
        return [strings(item) for item in value]
    return value


def at(payload: Any, path: str) -> Any:
    if not path or path == "$":
        return payload
    found = parse_jsonpath(path).find(payload)
    return found[0].value if found else None


def as_rows(value: Any) -> list[dict[str, Any]]:

    if value is None:
        return []
    if isinstance(value, list):
        return [v for v in value if isinstance(v, dict)]
    if isinstance(value, dict):
        for key in _ROW_KEYS:
            inner = value.get(key)
            if isinstance(inner, list):
                return [v for v in inner if isinstance(v, dict)]
        return [value]
    return []


_ROW_KEYS = ("rows", "items", "data", "records")


def embedded(value: Any) -> Any:

    if isinstance(value, str) and value.lstrip()[:1] in ("[", "{"):
        try:
            return decimal_safe_json(value)
        except ValueError:
            return value
    return value


def _preview(raw: bytes) -> str:

    body = raw[1:] if raw[:1] == b'"' else raw
    body = body[:-1] if body.endswith(b'"') else body
    for cut in range(len(body), max(len(body) - 8, -1), -1):
        try:
            text = json.loads(b'"' + body[:cut].rstrip(b"\\") + b'"')
            return str(text)
        except ValueError:
            continue
    return "…"


class _Array(list[Any]):
    total = 0

    def __len__(self) -> int:
        return self.total


_SEGMENT = re.compile(r"\.([^.\[\]'\"*]+)|\['([^'\]]+)'\]")


def _plain_keys(path: str) -> list[str] | None:

    if not path or path == "$":
        return []
    if not path.startswith("$"):
        return None
    keys: list[str] = []
    pos = 1
    while pos < len(path):
        matched = _SEGMENT.match(path, pos)
        if matched is None:
            return None
        key = matched.group(1) or matched.group(2)
        if "." in key:
            return None
        keys.append(key)
        pos = matched.end()
    return keys


def _prefix(keys: list[str], *more: str) -> str:
    return ".".join([*keys, *more])


_SKIP_BUDGET = 4 * 1024 * 1024
_BLANK = b" \t\r\n"
_TOKEN = re.compile(rb'["{}\[\]]')


class _TooBigError(Exception): ...


def _ws(buf: Any, pos: int) -> int:
    size = len(buf)
    while pos < size and buf[pos] in _BLANK:
        pos += 1
    return pos


def _string_end(buf: Any, pos: int, budget: int | None = None) -> int:

    i = pos + 1
    while True:
        j: int = buf.find(b'"', i)
        if j < 0:
            raise ValueError("字符串没有结束")
        if budget is not None and j - pos > budget:
            raise _TooBigError
        k = j - 1
        while buf[k] == 0x5C:
            k -= 1
        if (j - 1 - k) % 2 == 0:
            return j + 1
        i = j + 1


def _skip(buf: Any, pos: int, budget: int) -> int:

    first = buf[pos]
    if first == 0x22:
        return _string_end(buf, pos, budget)
    if first in b"{[":
        depth = 0
        i = pos
        while True:
            matched = _TOKEN.search(buf, i)
            if matched is None:
                raise ValueError("容器没有结束")
            j = matched.start()
            if j - pos > budget:
                raise _TooBigError
            char = buf[j]
            if char == 0x22:
                i = _string_end(buf, j, budget - (j - pos))
                continue
            depth += 1 if char in b"{[" else -1
            i = j + 1
            if depth == 0:
                return i
    i = pos
    size = len(buf)
    while i < size and buf[i] not in b",}] \t\r\n":
        i += 1
    return i


def _tail_end(buf: Any, depth: int) -> int:

    i = len(buf) - 1
    while i >= 0 and buf[i] in _BLANK:
        i -= 1
    for _ in range(depth):
        if i < 0 or buf[i] != 0x7D:
            return -1
        i -= 1
        while i >= 0 and buf[i] in _BLANK:
            i -= 1
    return i


@dataclass
class _Bulk:
    keys: list[str]
    kind: str
    start: int
    end: int
    head: bytes
    tail: bytes

    sample: bytes


def _find_bulk(buf: Any) -> _Bulk | None:
    pos = _ws(buf, 0)
    keys: list[str] = []
    while pos < len(buf):
        first = buf[pos]
        if first in (0x5B, 0x22):
            end = _tail_end(buf, len(keys))
            if end < 0 or buf[end] != first + (2 if first == 0x5B else 0):
                return None
            if first == 0x5B:
                inner = _ws(buf, pos + 1)
                sample = b""
                if inner < end:
                    try:
                        sample = bytes(buf[inner : _skip(buf, inner, _SKIP_BUDGET)])
                    except _TooBigError:
                        return None
            else:
                sample = bytes(buf[pos : min(end + 1, pos + _SKELETON_TEXT)])
            return _Bulk(
                keys,
                "array" if first == 0x5B else "string",
                pos,
                end,
                bytes(buf[:pos]),
                bytes(buf[end + 1 :]),
                sample,
            )
        if first != 0x7B:
            return None
        i = _ws(buf, pos + 1)
        found: tuple[str, int] | None = None
        while i < len(buf) and buf[i] != 0x7D:
            if buf[i] != 0x22:
                return None
            key_end = _string_end(buf, i)
            key = json.loads(bytes(buf[i:key_end]))
            i = _ws(buf, key_end)
            if buf[i] != 0x3A:
                return None
            i = _ws(buf, i + 1)
            try:
                i = _ws(buf, _skip(buf, i, _SKIP_BUDGET))
            except _TooBigError:
                found = (key, i)
                break
            if i < len(buf) and buf[i] == 0x2C:
                i = _ws(buf, i + 1)
        if found is None:
            return None
        keys.append(found[0])
        pos = found[1]
    return None


EMPTY: Any = object()


class Fetched:
    def __init__(self, path: Path, size: int, *, max_bytes: int) -> None:
        self.path = path
        self.size = size
        self.max_bytes = max_bytes
        self._payload: Any = _UNSET
        self._skeleton: Any = _UNSET
        self._bulk: Any = _UNSET

        self._bulk_rows: int | None = None

    @classmethod
    def of(cls, payload: Any, path: Path) -> Fetched:

        text = json.dumps(payload, ensure_ascii=False, default=str)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
        return cls(path, len(text.encode()), max_bytes=max(len(text.encode()), 1) * 4)

    @property
    def small(self) -> bool:
        return self.size <= SMALL_BYTES

    def payload(self) -> Any:

        if self._payload is _UNSET:
            if self.size > self.max_bytes:
                raise InvalidRequestError(
                    f"响应有 {self.size // (1024 * 1024)}MB，超过整份解析的上限 "
                    f"{self.max_bytes // (1024 * 1024)}MB，停下了。把「数据行位置」写成只按键走的"
                    "路径（如 `$.data`，不带下标），它就会按行流式处理。",
                    code=ErrorCode.UPSTREAM_ERROR,
                )
            try:
                self._payload = decimal_safe_json(self.path.read_text(encoding="utf-8"))
            except ValueError as exc:
                raise InvalidRequestError(
                    "上游返回的不是 JSON", code=ErrorCode.UPSTREAM_ERROR
                ) from exc
        return self._payload

    def skeleton(self) -> Any:

        if self._skeleton is _UNSET:
            if self.small:
                self._skeleton = self.payload()
            else:
                bulk = self._layout()
                self._skeleton = (
                    self._bulk_skeleton(bulk) if bulk is not None else self._build_skeleton()
                )
        return self._skeleton

    def _layout(self) -> _Bulk | None:

        if self._bulk is _UNSET:
            try:
                with (
                    open(self.path, "rb") as source,
                    mmap.mmap(source.fileno(), 0, access=mmap.ACCESS_READ) as view,
                ):
                    self._bulk = _find_bulk(view)
            except (ValueError, IndexError, OSError):
                self._bulk = None
        bulk: _Bulk | None = self._bulk
        return bulk

    def _bulk_skeleton(self, bulk: _Bulk) -> Any:

        if bulk.kind == "array":
            placeholder = b"[" + bulk.sample + b"]"
        else:
            placeholder = json.dumps(_preview(bulk.sample)).encode()
        try:
            root = decimal_safe_json((bulk.head + placeholder + bulk.tail).decode("utf-8"))
        except ValueError:
            return self._build_skeleton()
        if bulk.kind == "array":
            parent: Any = None
            node = root
            for key in bulk.keys:
                parent, node = node, node[key]
            array = _Array(node)
            array.total = self._bulk_rows if self._bulk_rows is not None else len(node)
            if parent is None:
                return array
            parent[bulk.keys[-1]] = array
        return root

    def frame(self, items_path: str, directory: Path, *, data_root: Path) -> Any:

        keys = None if self.small else _plain_keys(items_path)
        bulk = self._layout() if keys is not None else None
        if keys is None or bulk is None:
            return None
        if bulk.kind == "string":
            if keys != bulk.keys:
                return None
            inner = self._decode(bulk)
            if inner is None:
                return None
            nested = Fetched(inner, inner.stat().st_size, max_bytes=self.max_bytes)
            try:
                return nested.frame("$", directory, data_root=data_root)
            finally:
                nested.discard()
        if keys != bulk.keys:
            if keys != bulk.keys[:-1] or bulk.keys[-1] not in _ROW_KEYS:
                return None
            parent = self.skeleton()
            for key in keys:
                parent = parent.get(key) if isinstance(parent, dict) else None
            chosen = next(
                (
                    k
                    for k in _ROW_KEYS
                    if isinstance(parent, dict) and isinstance(parent.get(k), list)
                ),
                None,
            )
            if chosen != bulk.keys[-1]:
                return None
        return self._duck(bulk, directory, data_root)

    def _decode(self, bulk: _Bulk) -> Path | None:

        with (
            open(self.path, "rb") as source,
            mmap.mmap(source.fileno(), 0, access=mmap.ACCESS_READ) as view,
        ):
            try:
                text = json.loads(view[bulk.start : bulk.end + 1])
            except ValueError:
                return None
        if not isinstance(text, str) or text.lstrip()[:1] not in ("[", "{"):
            return None
        inner = self.path.with_name(self.path.stem + ".inner.json")
        with open(inner, "w", encoding="utf-8") as out:
            step = 1 << 20
            for start in range(0, len(text), step):
                out.write(text[start : start + step])
        return inner

    def _duck(self, bulk: _Bulk, directory: Path, data_root: Path) -> Any:
        directory.mkdir(parents=True, exist_ok=True)
        output = (directory / f"part-{uuid.uuid4().hex[:8]}-00000.parquet").resolve()
        source = self.path.resolve()
        self._blank(bulk)
        literal = str(source).replace("'", "''")
        target = str(output).replace("'", "''")

        reader = f"read_json('{literal}', format='array', maximum_object_size={64 * 1024 * 1024})"
        try:
            with sandboxed(
                data_root, allowed_paths=[source, output], memory_limit="1GB", threads=4
            ) as connection:
                copied = connection.execute(
                    f"COPY (SELECT * FROM {reader}) TO '{target}' "
                    "(FORMAT PARQUET, COMPRESSION ZSTD)"
                ).fetchone()
                rows = int(copied[0]) if copied else 0
                if rows == 0:
                    output.unlink(missing_ok=True)
                    return EMPTY
                described = connection.execute(
                    f"DESCRIBE SELECT * FROM read_parquet('{target}')"
                ).fetchall()
                if [(r[0], r[1]) for r in described] == [("json", "JSON")]:
                    raise duckdb.Error("数组元素不全是对象")
                mixed, nested = self._settle_json_columns(
                    connection, target, [r[0] for r in described if r[1] == "JSON"]
                )
                partial = self._partial(connection, reader, output, rows)
        except duckdb.Error:
            self._restore(bulk)
            output.unlink(missing_ok=True)
            return None
        self._bulk_rows = rows
        self._skeleton = _UNSET
        return Frame(
            parts=(output,),
            rows=rows,
            columns=tuple(pq.read_schema(output).names),
            partial=frozenset(partial),
            mixed=frozenset(mixed),
            nested=frozenset(nested),
        )

    def _settle_json_columns(
        self, connection: Any, target: str, columns: list[str]
    ) -> tuple[set[str], set[str]]:

        mixed: set[str] = set()
        nested: set[str] = set()
        for name in columns:
            quoted = '"' + name.replace('"', '""') + '"'
            has_container = connection.execute(
                f"SELECT bool_or(json_type({quoted}) IN ('OBJECT', 'ARRAY')) "
                f"FROM read_parquet('{target}')"
            ).fetchone()[0]
            (nested if has_container else mixed).add(name)
        if mixed:
            select = ", ".join(
                f'"{n}"->>\'$\' AS "{n}"' if n in mixed else f'"{n}"'
                for n in (
                    r[0]
                    for r in connection.execute(
                        f"DESCRIBE SELECT * FROM read_parquet('{target}')"
                    ).fetchall()
                )
            )
            staged = target[: -len(".parquet")] + "-fixed.parquet"
            connection.execute(
                f"COPY (SELECT {select} FROM read_parquet('{target}')) TO '{staged}' "
                "(FORMAT PARQUET, COMPRESSION ZSTD)"
            )
            Path(staged).replace(target)
        return mixed, nested

    def _partial(self, connection: Any, reader: str, output: Path, rows: int) -> set[str]:

        meta = pq.ParquetFile(output).metadata
        names = meta.schema.names
        with_nulls = set()
        for group in range(meta.num_row_groups):
            for index in range(meta.num_columns):
                stats = meta.row_group(group).column(index).statistics
                if stats is None or not stats.has_null_count or stats.null_count:
                    with_nulls.add(meta.row_group(group).column(index).path_in_schema.split(".")[0])
        with_nulls &= set(names)
        if not with_nulls:
            return set()
        counts = dict(
            connection.execute(
                "SELECT k, count(*) FROM (SELECT unnest(json_keys(j)) AS k FROM "
                + reader.replace(
                    "format='array'", "format='array', records=false, columns={j: 'JSON'}"
                )
                + ") GROUP BY k"
            ).fetchall()
        )
        return {name for name in with_nulls if counts.get(name, 0) < rows}

    def _blank(self, bulk: _Bulk) -> None:

        with open(self.path, "r+b") as target:
            target.seek(0)
            target.write(b" " * bulk.start)
            target.seek(bulk.end + 1)
            target.write(b" " * len(bulk.tail))

    def _restore(self, bulk: _Bulk) -> None:

        with open(self.path, "r+b") as target:
            target.seek(0)
            target.write(bulk.head)
            target.seek(bulk.end + 1)
            target.write(bulk.tail)

    def at(self, path: str) -> Any:

        return at(self.payload() if self.small else self.skeleton(), path)

    def shape(self) -> list[ShapeEntry]:
        return describe_shape(self.skeleton())

    def rows(self, items_path: str) -> Iterator[list[dict[str, Any]]]:

        keys = None if self.small else _plain_keys(items_path)
        if keys is None:
            found = as_rows(embedded(at(self.payload(), items_path)))
            for start in range(0, len(found), BATCH_ROWS):
                yield found[start : start + BATCH_ROWS]
            return
        node = self.skeleton()
        for key in keys:
            node = node.get(key) if isinstance(node, dict) else None
        if isinstance(node, list):
            yield from self._counted(keys, self._items(_prefix(keys, "item")))
        elif isinstance(node, dict):
            inner = next((k for k in _ROW_KEYS if isinstance(node.get(k), list)), None)
            if inner:
                yield from self._counted([*keys, inner], self._items(_prefix(keys, inner, "item")))
            else:
                yield from self._items(_prefix(keys))
        elif isinstance(node, str):
            yield from self._embedded_rows(_prefix(keys))

    def _counted(
        self, keys: list[str], batches: Iterator[list[dict[str, Any]]]
    ) -> Iterator[list[dict[str, Any]]]:

        count = 0
        for batch in batches:
            count += len(batch)
            yield batch
        bulk = self._bulk if self._bulk is not _UNSET else None
        if bulk is not None and bulk.keys == keys:
            self._bulk_rows = count
            self._skeleton = _UNSET

    def discard(self) -> None:
        self.path.unlink(missing_ok=True)

    def _items(self, prefix: str) -> Iterator[list[dict[str, Any]]]:
        batch: list[dict[str, Any]] = []
        with open(self.path, "rb") as source:
            try:
                for item in ijson.items(source, prefix):
                    if isinstance(item, dict):
                        batch.append(strings(item))
                        if len(batch) >= BATCH_ROWS:
                            yield batch
                            batch = []
            except ijson.JSONError as exc:
                raise InvalidRequestError(
                    f"上游返回的 JSON 不完整或有误：{str(exc)[:120]}", code=ErrorCode.UPSTREAM_ERROR
                ) from exc
        if batch:
            yield batch

    def _embedded_rows(self, prefix: str) -> Iterator[list[dict[str, Any]]]:

        with open(self.path, "rb") as source:
            text = next(iter(ijson.items(source, prefix)), None)
        if not isinstance(text, str) or text.lstrip()[:1] not in ("[", "{"):
            return
        inner = self.path.with_name(self.path.stem + ".inner.json")
        with open(inner, "w", encoding="utf-8") as out:
            step = 1 << 20
            for start in range(0, len(text), step):
                out.write(text[start : start + step])
        del text
        nested = Fetched(inner, inner.stat().st_size, max_bytes=self.max_bytes)
        try:
            yield from nested.rows("$")
        finally:
            nested.discard()

    def _build_skeleton(self) -> Any:

        root: Any = None
        stack: list[Any] = []
        pending: list[str] = []
        skip = 0

        def attach(value: Any) -> bool:

            nonlocal root
            if not stack:
                root = value
                return True
            parent = stack[-1]
            if isinstance(parent, _Array):
                parent.total += 1
                if parent.total > 1:
                    return False
                list.append(parent, value)
                return True
            parent[pending.pop()] = value
            return True

        with open(self.path, "rb") as source:
            try:
                for _, event, value in ijson.parse(source):
                    if skip:
                        if event in ("start_map", "start_array"):
                            skip += 1
                        elif event in ("end_map", "end_array"):
                            skip -= 1
                        continue
                    if event == "map_key":
                        pending.append(value)
                    elif event in ("start_map", "start_array"):
                        container: Any = {} if event == "start_map" else _Array()
                        if attach(container):
                            stack.append(container)
                        else:
                            skip = 1
                    elif event in ("end_map", "end_array"):
                        stack.pop()
                    elif isinstance(value, str) and len(value) > _SKELETON_TEXT:
                        attach(value[:_SKELETON_TEXT])
                    else:
                        attach(str(value) if isinstance(value, Decimal) else value)
            except ijson.JSONError as exc:
                raise InvalidRequestError(
                    "上游返回的不是 JSON", code=ErrorCode.UPSTREAM_ERROR
                ) from exc
        return root


__all__ = ["SMALL_BYTES", "Fetched", "as_rows", "at", "decimal_safe_json", "embedded", "strings"]
