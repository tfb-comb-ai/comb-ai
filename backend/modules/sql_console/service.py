from __future__ import annotations

import time
from dataclasses import dataclass
from decimal import Decimal
from pathlib import Path
from typing import Any

import duckdb

from contracts.errors import ErrorCode, InvalidRequestError
from contracts.query import Column
from contracts.schema import DatasetSchema
from contracts.sql import (
    SqlColumn,
    SqlDataset,
    SqlRequest,
    SqlResult,
    SqlSchema,
    SqlValidation,
)
from contracts.version import VersionRef
from core.sql_gate import assert_single_select
from modules.data_platform.preparation_sql import register_legacy_alias
from modules.sql_console.external import ExternalTable
from modules.sql_console.sandbox import QueryTimeoutError, interrupt_after, sandboxed

DEFAULT_TIMEOUT_SECONDS = 30.0


def _quote(identifier: str) -> str:
    return '"' + identifier.replace('"', '""') + '"'


def _key(table: str) -> str:

    return table.casefold()


MAIN = "main"


@dataclass(frozen=True)
class VisibleDataset:
    schema: DatasetSchema
    version: VersionRef
    parquet: Path


class SqlConsoleService:
    def __init__(self, data_root: Path, datasets: list[VisibleDataset]) -> None:
        self.data_root = Path(data_root)
        self.datasets = datasets

    def describe(self) -> SqlSchema:
        conflicts = self._conflicts()
        return SqlSchema(
            datasets=[
                SqlDataset(
                    name=item.schema.table,
                    label=item.schema.name if item.schema.name != item.schema.table else "",
                    source_id=item.version.source_id,
                    database=MAIN,
                    conflict_with=conflicts.get(_key(item.schema.table), []),
                    columns=[
                        SqlColumn(
                            name=c.name, label=c.label, description=c.description, type=c.type
                        )
                        for c in item.schema.columns
                    ],
                )
                for item in self.datasets
            ]
        )

    def sample(self, table: str, database: str | None = None) -> SqlResult:

        found = (database is None or database == MAIN) and any(
            item.schema.table == table for item in self.datasets
        )
        if not found:
            raise InvalidRequestError("数据表不存在或不可查看")
        return self.execute(SqlRequest(sql=f"SELECT * FROM {_quote(table)}", limit=3))

    def validate(
        self, request: SqlRequest, externals: list[ExternalTable] | None = None
    ) -> SqlValidation:

        try:
            assert_single_select(request.sql)
        except InvalidRequestError as exc:
            return SqlValidation(ok=False, error=exc.message)

        with sandboxed(
            self.data_root, allowed_paths=[d.parquet for d in self.datasets]
        ) as connection:
            self._register_views(connection)
            self._register_externals(connection, externals or [])
            try:
                connection.execute(f"PREPARE _check AS {request.sql}")
                connection.execute("DEALLOCATE _check")
            except Exception as exc:
                return SqlValidation(ok=False, error=str(exc).splitlines()[0])
        return SqlValidation(ok=True)

    def execute(
        self, request: SqlRequest, externals: list[ExternalTable] | None = None
    ) -> SqlResult:
        assert_single_select(request.sql)

        started = time.perf_counter()
        with sandboxed(
            self.data_root, allowed_paths=[d.parquet for d in self.datasets]
        ) as connection:
            self._register_views(connection)
            self._register_externals(connection, externals or [])

            wrapped = f"SELECT * FROM ({request.sql}) AS _q LIMIT {request.limit + 1}"
            try:
                with interrupt_after(connection, DEFAULT_TIMEOUT_SECONDS):
                    cursor = connection.execute(wrapped)
                    description = cursor.description or []
                    rows = cursor.fetchall()
            except QueryTimeoutError as exc:
                raise InvalidRequestError(str(exc), code=ErrorCode.INVALID_QUERY) from exc
            except duckdb.Error as exc:
                raise InvalidRequestError(
                    str(exc).splitlines()[0], code=ErrorCode.INVALID_QUERY
                ) from exc

        truncated = len(rows) > request.limit
        if truncated:
            rows = rows[: request.limit]

        return SqlResult(
            columns=[
                Column(name=str(d[0]), type=_duck_type_name(d[1]), label=str(d[0]))
                for d in description
            ],
            rows=[[_encode(value) for value in row] for row in rows],
            row_count=len(rows),
            truncated=truncated,
            duration_ms=int((time.perf_counter() - started) * 1000),
            versions={item.schema.table: item.version.version_id for item in self.datasets},
            live_sources={item.alias: item.rows for item in (externals or [])},
        )

    def count(self, request: SqlRequest, externals: list[ExternalTable] | None = None) -> int:

        assert_single_select(request.sql)
        with sandboxed(
            self.data_root, allowed_paths=[d.parquet for d in self.datasets]
        ) as connection:
            self._register_views(connection)
            self._register_externals(connection, externals or [])
            try:
                with interrupt_after(connection, DEFAULT_TIMEOUT_SECONDS):
                    row = connection.execute(
                        f"SELECT count(*) FROM ({request.sql}) AS _q"
                    ).fetchone()
            except QueryTimeoutError as exc:
                raise InvalidRequestError(str(exc), code=ErrorCode.INVALID_QUERY) from exc
            except duckdb.Error as exc:
                raise InvalidRequestError(
                    str(exc).splitlines()[0], code=ErrorCode.INVALID_QUERY
                ) from exc
        return int(row[0]) if row else 0

    def _register_externals(
        self, connection: duckdb.DuckDBPyConnection, externals: list[ExternalTable]
    ) -> None:

        for item in externals:
            connection.register(item.alias, item.table)

    def _conflicts(self) -> dict[str, list[str]]:

        groups: dict[str, list[str]] = {}
        for item in self.datasets:
            label = item.schema.name or item.schema.source_id
            groups.setdefault(_key(item.schema.table), []).append(label)
        return {key: names for key, names in groups.items() if len(names) > 1}

    def _register_views(self, connection: duckdb.DuckDBPyConnection) -> None:

        conflicts = self._conflicts()
        for item in self.datasets:
            if not item.parquet.is_file():
                continue
            path = str(item.parquet).replace("'", "''")
            body = f"SELECT * FROM read_parquet('{path}')"
            names = conflicts.get(_key(item.schema.table))
            if names:
                message = (
                    f"表 {item.schema.table} 对应多个数据集（{'、'.join(names)}），"
                    "无法确定查哪一个，请先让管理员给它们改名"
                ).replace("'", "''")
                body += f" WHERE (SELECT error('{message}')) IS NULL"
            connection.execute(f"CREATE OR REPLACE VIEW {_quote(item.schema.table)} AS {body}")

            target = f"{MAIN}.{_quote(item.schema.table)}"
            register_legacy_alias(connection, item.schema.table, target)


def _duck_type_name(duck_type: Any) -> str:

    name = str(duck_type).lower()
    if "decimal" in name or "numeric" in name:
        return "decimal"
    if any(k in name for k in ("int", "long", "short")):
        return "integer"
    if any(k in name for k in ("double", "float", "real")):
        return "float"
    if "timestamp" in name or "datetime" in name:
        return "timestamp"
    if "date" in name:
        return "date"
    if "bool" in name:
        return "boolean"
    return "string"


def _encode(value: Any) -> Any:

    if isinstance(value, Decimal):
        return str(value)
    return value


__all__ = ["SqlConsoleService", "VisibleDataset"]
