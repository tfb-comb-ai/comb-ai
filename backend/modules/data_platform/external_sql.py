from __future__ import annotations

import math
import shutil
import time
from collections.abc import Callable, Iterator, Mapping
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import pyarrow as pa
import pyarrow.parquet as pq
from sqlalchemy.orm import Session

from contracts.connection import ConnectionSpec
from contracts.errors import ErrorCode, InvalidRequestError
from contracts.sql import ExternalSource
from core.duckdb_sandbox import QueryCancelledError
from core.settings import get_settings
from modules.data_platform import connection as db_engine
from modules.data_platform import credentials as credential_store
from modules.data_platform import repository


@dataclass
class ExternalTable:
    alias: str
    connection_id: str
    table: pa.Table | None
    rows: int

    paths: list[Path] = field(default_factory=list)
    column_labels: dict[str, str] = field(default_factory=dict)


def _unique_columns(table: pa.Table) -> tuple[pa.Table, dict[str, str]]:

    reserved = {name.casefold() for name in table.column_names}
    seen: set[str] = set()
    names: list[str] = []
    labels: dict[str, str] = {}
    for raw in table.column_names:
        name, n = raw, 0
        if name.casefold() in seen:
            while name.casefold() in reserved:
                n += 1
                name = f"{raw}_{n}"
            labels[name] = raw
            reserved.add(name.casefold())
        seen.add(name.casefold())
        names.append(name)
    return (table.rename_columns(names), labels) if labels else (table, {})


def _merge_stream_schema(previous: pa.Schema | None, current: pa.Schema) -> pa.Schema:

    if previous is None:
        return current
    if previous.names != current.names:
        raise InvalidRequestError("外部查询读取过程中列结构发生变化", code=ErrorCode.INVALID_QUERY)
    try:
        merged = pa.unify_schemas([previous, current], promote_options="permissive")
    except (pa.ArrowInvalid, pa.ArrowTypeError) as exc:
        raise InvalidRequestError(
            "外部查询读取过程中列类型无法合并", code=ErrorCode.INVALID_QUERY
        ) from exc
    for earlier, later, result_field in zip(previous, current, merged, strict=True):
        if (pa.types.is_decimal(earlier.type) or pa.types.is_decimal(later.type)) and (
            not pa.types.is_decimal(result_field.type) or result_field.type.precision > 38
        ):
            raise InvalidRequestError(
                f"列「{result_field.name}」的 DECIMAL 类型无法安全合并，不会退回浮点。",
                code=ErrorCode.INVALID_QUERY,
            )
    return merged


def _prepare(
    session: Session, sources: list[ExternalSource]
) -> list[tuple[ExternalSource, ConnectionSpec, str]]:

    aliases = [item.alias for item in sources]
    if len(set(aliases)) != len(aliases):
        raise InvalidRequestError("外部表的别名不能重复", code=ErrorCode.INVALID_REQUEST)

    specs = []
    for item in sources:
        record = repository.get_connection(session, item.connection_id)
        authorize = session.info.get("authorize_connection_use")
        if callable(authorize):
            authorize(session, record)
        specs.append(repository.connection_spec(record))

    secrets_of = [
        credential_store.resolve(
            session, credential_store.referenced(spec.model_dump_json()), space_id=spec.space_id
        )
        for spec in specs
    ]

    prepared: list[tuple[ExternalSource, ConnectionSpec, str]] = []
    for item, spec, secrets in zip(sources, specs, secrets_of, strict=True):
        if not spec.enabled:
            raise InvalidRequestError(f"数据源「{spec.name}」已停用", code=ErrorCode.INVALID_CONFIG)

        spec = db_engine.resolve_secrets(spec, _renderer(secrets))
        prepared.append((item, spec, _render(spec.dsn, secrets)))
    return prepared


def resolve(
    session: Session,
    sources: list[ExternalSource],
    *,
    data_root: Path,
    spill_dir: Path | None = None,
    should_stop: Callable[[], bool] | None = None,
    deadline: float | None = None,
    first_batch_rows: int | None = None,
    batch_rows: int = db_engine.STREAM_BATCH_ROWS,
    on_batch: Callable[[ExternalSource, pa.Table, dict[str, str]], None] | None = None,
    stream_only: bool = False,
    wide: Mapping[str, int | str] | None = None,
    schema_only: bool = False,
) -> list[ExternalTable]:

    if stream_only and on_batch is None:
        raise InvalidRequestError("流式结果必须有消费回调", code=ErrorCode.INVALID_REQUEST)
    if not sources:
        return []
    resolved: list[ExternalTable] = []
    for item, configured, dsn in _prepare(session, sources):
        if _past(deadline):
            raise _timed_out(item.alias, configured.name)
        spec = _within(configured, deadline)
        if spill_dir is None and not stream_only:
            with _named_timeout(item.alias, spec.name, deadline):
                table = db_engine.read_arrow(
                    spec, dsn, item.sql, max_rows=item.max_rows, data_root=data_root, wide=wide
                )
            table, labels = _unique_columns(table)
            if on_batch is not None:
                on_batch(item, table, labels)
            resolved.append(
                ExternalTable(
                    item.alias, item.connection_id, table, table.num_rows, column_labels=labels
                )
            )
            continue
        if spill_dir is not None and not stream_only:
            spill_dir.mkdir(parents=True, exist_ok=True)
        writer: pq.ParquetWriter | None = None
        parts: list[Path] = []
        rows = 0
        column_labels: dict[str, str] = {}
        schema: pa.Schema | None = None

        def consume(
            batch: pa.Table,
            alias: str = item.alias,
            source: str = spec.name,
            parts: list[Path] = parts,
            column_labels: dict[str, str] = column_labels,
            item: ExternalSource = item,
        ) -> None:
            nonlocal writer, rows, schema
            batch, labels = _unique_columns(batch)
            column_labels.update(labels)
            if should_stop is not None and should_stop():
                raise QueryCancelledError("已取消")

            if _past(deadline):
                raise _timed_out(alias, source)
            if stream_only:
                schema = _merge_stream_schema(schema, batch.schema)
                rows += batch.num_rows
                assert on_batch is not None
                on_batch(item, batch, dict(column_labels))
                return
            if batch.num_rows == 0 and writer is not None:
                return
            assert spill_dir is not None
            _check_disk(spill_dir, alias)

            if writer is None or not batch.schema.equals(writer.schema):
                if writer is not None:
                    writer.close()
                part = spill_dir / f"{alias}-{len(parts):05d}.parquet"
                writer = pq.ParquetWriter(part, batch.schema, compression="zstd")
                parts.append(part)
            writer.write_table(batch)
            rows += batch.num_rows
            if on_batch is not None:
                on_batch(item, batch, dict(column_labels))

        try:
            with _named_timeout(item.alias, spec.name, deadline):
                db_engine.for_each_batch(
                    spec,
                    dsn,
                    item.sql,
                    consume=consume,
                    data_root=data_root,
                    batch_rows=batch_rows,
                    first_batch_rows=first_batch_rows,
                    deadline=deadline,
                    should_stop=should_stop,
                    wide=wide,
                    schema_only=schema_only,
                )
        except db_engine.FetchLimitReachedError:
            pass
        finally:
            if writer is not None:
                writer.close()

        table = pa.Table.from_batches([], schema=schema or pa.schema([])) if stream_only else None
        resolved.append(
            ExternalTable(item.alias, item.connection_id, table, rows, parts, column_labels)
        )
    return resolved


def _within(spec: ConnectionSpec, deadline: float | None) -> ConnectionSpec:

    if deadline is None or spec.kind == "sqlserver":
        return spec
    left = math.ceil(deadline - time.monotonic())
    return spec.model_copy(update={"query_timeout": max(1, min(spec.query_timeout, left))})


def _past(deadline: float | None) -> bool:
    return deadline is not None and time.monotonic() >= deadline


DIRECT_ALIAS = "__shuzi_direct"


def _what(alias: str) -> str:

    return "这段 SQL" if alias == DIRECT_ALIAS else f"外部表「{alias}」"


def _timed_out(alias: str, source: str) -> InvalidRequestError:
    return InvalidRequestError(
        f"{_what(alias)}（数据源「{source}」）取数超时：这次执行的时限用完了，已中断。"
        "用 WHERE 缩小取数范围后重试。",
        code=ErrorCode.UPSTREAM_ERROR,
    )


@contextmanager
def _named_timeout(alias: str, source: str, deadline: float | None) -> Iterator[None]:

    try:
        yield
    except InvalidRequestError as exc:
        if exc.code == ErrorCode.UPSTREAM_ERROR and _past(deadline):
            raise _timed_out(alias, source) from exc
        raise


def _check_disk(directory: Path, alias: str) -> None:

    floor = get_settings().collection_spill_min_free_mb
    if floor <= 0:
        return
    free = shutil.disk_usage(directory).free // (1024 * 1024)
    if free < floor:
        raise InvalidRequestError(
            f"{_what(alias)}取数落盘时磁盘只剩 {free}MB（下限 {floor}MB），停下了。"
            "缩小取数范围（WHERE 圈定），或清理磁盘、调大数据盘后重试。",
            code=ErrorCode.UPSTREAM_ERROR,
        )


def column_values(session: Session, connection_id: str, sql: str, *, limit: int) -> list[Any]:

    from sqlalchemy.engine import make_url

    from core.error_text import error_reason

    [(_item, spec, dsn)] = _prepare(
        session, [ExternalSource(alias=DIRECT_ALIAS, connection_id=connection_id, sql=sql)]
    )
    spec = spec.model_copy(update={"read_only": True, "query_timeout": min(spec.query_timeout, 30)})
    host = make_url(dsn).host or ""
    with db_engine.connected(spec, dsn, data_root=get_settings().data_root) as bound:
        raw = bound.raw_connection()
        try:
            cursor = raw.cursor()

            cursor.execute(sql)
            return [row[0] for row in cursor.fetchmany(limit)]
        except Exception as exc:  # noqa: BLE001
            reason = error_reason(exc)
            raise InvalidRequestError(
                f"在数据源上取这一列的值失败：{reason.replace(host, '…') if host else reason}",
                code=ErrorCode.UPSTREAM_ERROR,
            ) from None
        finally:
            raw.close()


def _renderer(secrets: dict[str, str]) -> Callable[[str], str]:

    return lambda text: _render(text, secrets)


def _render(dsn: str, secrets: dict[str, str]) -> str:

    return credential_store.render_secrets(dsn, secrets)


__all__ = ["ExternalTable", "column_values", "resolve"]
