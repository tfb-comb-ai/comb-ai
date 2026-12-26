from __future__ import annotations

from typing import Any, Literal

from sqlalchemy.orm import Session

from contracts.dataset import DatasetColumn, DatasetSpec
from contracts.dataset_collection import (
    DatasetCollectionDraft,
    DatasetTableEntry,
    SqlInput,
    SqlSource,
    TableAssetSource,
)
from core.duckdb_sandbox import sandboxed
from core.settings import get_settings
from core.sql_gate import assert_single_select
from db.models import TableAsset
from modules.codebase.codecs import Issue, Resource
from modules.codebase.codecs import sql_issues as codec_sql_issues
from modules.data_platform import repository
from modules.data_platform.mapping import duckdb_type
from modules.data_platform.materialize import internal_asset_id
from modules.data_platform.prep import normalize_sql_columns, result_columns
from modules.data_platform.preparation_sql import register_legacy_alias

Columns = list[tuple[str, str]]
Problem = tuple[str, str, Literal["error", "warning"]]

_CACHE: dict[str, tuple[list[Problem], Columns | None]] = {}


def _typed(columns: list[DatasetColumn]) -> Columns:
    out = []
    for column in columns:
        if column.type == "decimal" and (column.precision is None or column.scale is None):
            out.append((column.column, "DECIMAL(38,10)"))
        else:
            out.append((column.column, duckdb_type(column)))
    return out


def _quote(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def _run(
    sql: str, inputs: dict[str, tuple[Columns, bool]], table: DatasetTableEntry
) -> tuple[list[Problem], Columns | None]:

    try:
        assert_single_select(sql)
        with sandboxed(get_settings().data_root, memory_limit="256MB") as conn:
            for alias, (columns, legacy) in inputs.items():
                body = ", ".join(f"{_quote(n)} {t}" for n, t in columns) or "__empty INTEGER"
                conn.execute(f"CREATE TABLE {_quote(alias)} ({body})")
                if legacy:
                    register_legacy_alias(conn, alias, f"main.{_quote(alias)}")
            conn.execute(f"CREATE TEMP VIEW __shuzi_dry AS {sql}")
            view, _labels = normalize_sql_columns(conn, "__shuzi_dry")
            output = result_columns(conn, view)
    except Exception as error:  # noqa: BLE001
        message = (getattr(error, "message", None) or str(error)).strip()
        return [("sql", f"SQL 干跑失败：{message.splitlines()[0][:400]}", "error")], None
    names = {c.column for c in output}
    problems: list[Problem] = []
    missing = [g for g in table.grain if g not in names]
    if missing:
        problems.append(
            ("yaml", f"结果唯一键（grain）的列不在 SQL 结果里：{'、'.join(missing)}", "error")
        )

    extra = [c.column for c in table.columns if c.column not in names]
    if extra:
        problems.append(("yaml", f"声明的列不在 SQL 结果里：{'、'.join(extra)}", "warning"))
    return problems, _typed(output)


def sql_issues(session: Session, decoded: list[tuple[Resource, Any]]) -> list[Issue]:

    specs: dict[str, DatasetSpec] = {
        r.code: d for r, d in decoded if r.kind == "table" and isinstance(d, DatasetSpec)
    }
    datasets = [
        (r, d) for r, d in decoded if r.kind == "dataset" and isinstance(d, DatasetCollectionDraft)
    ]
    internal = {
        internal_asset_id(r.code, t.id): (r.code, t.id) for r, d in datasets for t in d.tables
    }
    known: dict[tuple[str, str], Columns] = {}

    def asset(asset_id: str) -> tuple[Columns, bool] | None:
        if asset_id in specs:
            return _typed(specs[asset_id].columns), True
        if asset_id in internal:
            columns = known.get(internal[asset_id])
            return (columns, False) if columns is not None else None
        record = session.get(TableAsset, asset_id)
        if record is None:
            return None
        return _typed(repository.dataset_spec(record).columns), True

    for r, d in datasets:
        for t in d.tables:
            if isinstance(t.source, TableAssetSource):
                found = asset(t.source.table_asset_id)
                if found is not None:
                    known[(r.code, t.id)] = found[0]
            elif not isinstance(t.source, SqlSource) and t.columns:
                known[(r.code, t.id)] = _typed(t.columns)

    def bind(dataset: str, item: SqlInput) -> tuple[Columns, bool] | None:
        if item.table_id:
            columns = known.get((dataset, item.table_id))
            return (columns, False) if columns is not None else None
        return asset(item.table_asset_id)

    issues: list[Issue] = []
    pending = [
        (r, t)
        for r, d in datasets
        for t in d.tables
        if isinstance(t.source, SqlSource)
        and t.source.query_context is None
        and not t.source.externals
        and not codec_sql_issues("", t.source.sql)
    ]

    progressed = True
    while pending and progressed:
        progressed = False
        for resource, table in list(pending):
            source = table.source
            assert isinstance(source, SqlSource)
            bound = {item.alias: bind(resource.code, item) for item in source.inputs}
            inputs = {alias: value for alias, value in bound.items() if value is not None}
            if len(inputs) < len(bound):
                continue
            pending.remove((resource, table))
            progressed = True
            key = repr((source.sql, sorted(inputs.items()), table.grain, table.columns))
            if key not in _CACHE:
                if len(_CACHE) > 2000:
                    _CACHE.clear()
                _CACHE[key] = _run(source.sql, inputs, table)
            problems, output = _CACHE[key]
            for suffix, message, severity in problems:
                issues.append(Issue(resource.file(f"{table.id}.{suffix}"), message, severity))
            if output is not None:
                known[(resource.code, table.id)] = output
    return issues
