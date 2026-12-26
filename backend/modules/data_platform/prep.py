from __future__ import annotations

import re
from collections.abc import Mapping
from typing import Any

import duckdb
import structlog

from contracts.dataset import ColumnType, DatasetColumn
from contracts.errors import AppError, ErrorCode
from contracts.prep_steps import (
    CastColumn,
    CleanColumn,
    CompositeKey,
    ComputedColumn,
    PrepStep,
    RenameColumn,
    SelectColumns,
)
from modules.data_platform.tabular import safe_name

logger = structlog.get_logger(__name__)


class PrepError(AppError):
    code = ErrorCode.INVALID_CONFIG
    http_status = 422


_FORBIDDEN_PATTERNS: tuple[tuple[str, str], ...] = (
    (r"\bselect\b", "子查询"),
    (r"\bfrom\b", "子查询"),
    (r"\battach\b", "不允许的语句"),
    (r"\bcopy\b", "不允许的语句"),
    (r"\binstall\b", "不允许的语句"),
    (r"\bload\b", "不允许的语句"),
    (r"\bread_[a-z_]*\s*\(", "不允许的表函数"),
    (r"\bglob\s*\(", "不允许的表函数"),
    (r"\bparquet_[a-z_]*\s*\(", "不允许的表函数"),
    (r"\bduckdb_[a-z_]*\s*\(", "不允许的表函数"),
    (r";", "不允许的语句分隔符"),
)

_DUCKDB_TO_CONTRACT: dict[str, ColumnType] = {
    "BOOLEAN": "boolean",
    "TINYINT": "integer",
    "SMALLINT": "integer",
    "INTEGER": "integer",
    "BIGINT": "integer",
    "HUGEINT": "integer",
    "DATE": "date",
    "TIMESTAMP": "timestamp",
    "TIMESTAMP WITH TIME ZONE": "timestamp",
}


def apply_steps(
    conn: duckdb.DuckDBPyConnection,
    *,
    source_view: str,
    steps: list[PrepStep],
    prefix: str = "_prep_",
    column_labels: dict[str, str] | None = None,
) -> str:

    view = source_view
    for index, step in enumerate(steps):
        columns = _columns_of(conn, view)
        next_view = f"{prefix}{index}"
        select = _select_for(step, columns, index)
        try:
            conn.execute(f"CREATE TEMP VIEW {next_view} AS SELECT {select} FROM {view}")
        except duckdb.Error as exc:
            logger.warning("prep_step_failed", step=step.kind, index=index + 1, error=str(exc))
            raise PrepError(
                f"第 {index + 1} 步（{step.kind}）执行失败：这一步的定义引擎没接受。"
                "请检查该步骤引用的列与表达式。"
            ) from exc
        view = next_view
        if (
            isinstance(step, RenameColumn)
            and column_labels is not None
            and step.column in column_labels
        ):
            column_labels[step.to] = column_labels.pop(step.column)
        if isinstance(step, SelectColumns) and column_labels is not None:
            for column in set(column_labels) - set(step.columns):
                column_labels.pop(column)
    return view


def normalize_sql_columns(
    conn: duckdb.DuckDBPyConnection, view: str, *, column_labels: Mapping[str, str] | None = None
) -> tuple[str, dict[str, str]]:

    names = _columns_of(conn, view)

    valid = {name for name in names if re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]{0,127}", name)}
    taken = set(valid)
    normalized = [
        name if name in valid else safe_name(name, i, taken) for i, name in enumerate(names)
    ]
    labels = {
        safe: (column_labels or {}).get(raw, raw)
        for safe, raw in zip(normalized, names, strict=True)
        if safe != raw or raw in (column_labels or {})
    }
    if normalized == names:
        return view, labels
    named = f"{view}_named"
    conn.execute(f"CREATE TEMP VIEW {named} ({_quoted(normalized)}) AS SELECT * FROM {view}")
    return named, labels


def result_columns(
    conn: duckdb.DuckDBPyConnection, view: str, *, column_labels: Mapping[str, str] | None = None
) -> list[DatasetColumn]:

    rows = conn.execute(f"DESCRIBE {view}").fetchall()
    result: list[DatasetColumn] = []
    for name, type_name, *_ in rows:
        upper = str(type_name).upper()
        decimal = re.fullmatch(r"DECIMAL\((\d+),\s*(\d+)\)", upper)
        if decimal:
            result.append(
                DatasetColumn(
                    column=name,
                    label=(column_labels or {}).get(name, ""),
                    type="decimal",
                    precision=int(decimal.group(1)),
                    scale=int(decimal.group(2)),
                )
            )
        else:
            result.append(
                DatasetColumn(
                    column=name,
                    label=(column_labels or {}).get(name, ""),
                    type=_DUCKDB_TO_CONTRACT.get(upper, "string"),
                )
            )
    return result


def _columns_of(conn: duckdb.DuckDBPyConnection, view: str) -> list[str]:
    return [row[0] for row in conn.execute(f"DESCRIBE {view}").fetchall()]


def _require(column: str, columns: list[str], index: int, kind: str) -> None:
    if column not in columns:
        raise PrepError(f"第 {index + 1} 步（{kind}）引用了不存在的列: {column}")


def _quoted(columns: list[str]) -> str:
    return ", ".join(f'"{c}"' for c in columns)


def _check_expression(expression: str, index: int) -> None:
    lowered = expression.lower()
    for pattern, label in _FORBIDDEN_PATTERNS:
        if re.search(pattern, lowered):
            raise PrepError(f"第 {index + 1} 步的表达式含{label}，不允许: {expression}")


def _cast_sql(type_name: ColumnType, precision: int | None, scale: int | None) -> str:
    if type_name == "decimal":
        return f"DECIMAL({precision},{scale})"
    return {
        "string": "VARCHAR",
        "integer": "BIGINT",
        "boolean": "BOOLEAN",
        "date": "DATE",
        "timestamp": "TIMESTAMP",
    }[type_name]


def _select_for(step: PrepStep, columns: list[str], index: int) -> str:
    if isinstance(step, SelectColumns):
        for column in step.columns:
            _require(column, columns, index, step.kind)
        return _quoted(step.columns)

    if isinstance(step, RenameColumn):
        _require(step.column, columns, index, step.kind)
        if step.to in columns and step.to != step.column:
            raise PrepError(f"第 {index + 1} 步要改成的列名已存在: {step.to}")
        return ", ".join(f'"{c}" AS "{step.to}"' if c == step.column else f'"{c}"' for c in columns)

    if isinstance(step, CastColumn):
        _require(step.column, columns, index, step.kind)
        target = _cast_sql(step.type, step.precision, step.scale)
        return ", ".join(
            f'TRY_CAST("{c}" AS {target}) AS "{c}"' if c == step.column else f'"{c}"'
            for c in columns
        )

    if isinstance(step, CleanColumn):
        _require(step.column, columns, index, step.kind)
        return ", ".join(
            f'{_clean_expr(step)} AS "{c}"' if c == step.column else f'"{c}"' for c in columns
        )

    if isinstance(step, ComputedColumn):
        if step.column in columns:
            raise PrepError(f"第 {index + 1} 步的计算列名已存在: {step.column}")
        _check_expression(step.expression, index)
        target = _cast_sql(step.type, step.precision, step.scale)
        return f'{_quoted(columns)}, TRY_CAST({step.expression} AS {target}) AS "{step.column}"'

    if isinstance(step, CompositeKey):
        for field in step.fields:
            _require(field, columns, index, step.kind)
        if step.column in columns:
            raise PrepError(f"第 {index + 1} 步的组合键列名已存在: {step.column}")

        encoded = _escape(step.null_encoding)
        parts = ", ".join(f"coalesce(CAST(\"{f}\" AS VARCHAR), '{encoded}')" for f in step.fields)
        separator = _escape(step.separator)
        return f"{_quoted(columns)}, concat_ws('{separator}', {parts}) AS \"{step.column}\""

    raise PrepError(f"第 {index + 1} 步是未知类型: {step}")  # pragma: no cover


def _clean_expr(step: CleanColumn) -> str:
    expression = f'"{step.column}"'
    if step.trim:
        expression = f"trim({expression})"
    for old, new in step.replacements:
        expression = f"replace({expression}, '{_escape(old)}', '{_escape(new)}')"
    if step.empty_to_null:
        expression = f"nullif({expression}, '')"
    return expression


def _escape(value: str) -> str:
    return value.replace("'", "''")


__all__: list[Any] = ["PrepError", "apply_steps", "normalize_sql_columns", "result_columns"]
