from __future__ import annotations

import hashlib
import re
import time
from collections.abc import Callable, Collection, Mapping
from decimal import Decimal
from typing import Any

from pydantic import TypeAdapter, ValidationError
from sqlalchemy.dialects.oracle.base import OracleDialect
from sqlalchemy.engine import URL, make_url
from sqlalchemy.orm import Session

from contracts.common import Identifier
from contracts.connection import (
    KIND_LABELS,
    OPEN_DIRECT_KINDS,
    WAREHOUSE_KINDS,
    ColumnRef,
    ConnectionSpec,
    kind_labels,
)
from contracts.dataset import ColumnType, DatasetColumn
from contracts.errors import (
    AppError,
    ForbiddenError,
    InvalidQueryError,
    LicenseRequiredError,
)
from contracts.query import Column
from contracts.sql import SqlResult
from core.error_text import error_reason
from core.sql_gate import assert_single_select, parse_single_select, qualify_select
from db.models import DataConnection
from modules.data_platform import connection as engine
from modules.data_platform import credentials, member_sql, repository

DATASOURCE = re.compile(rf"^wh_({'|'.join(sorted(WAREHOUSE_KINDS))})_([a-f0-9]{{16}})$")


DOUBLE_QUOTED_KINDS = frozenset({"postgresql", "oracle", "sqlserver"})


def uses_backticks(kind: str) -> bool:
    return kind not in DOUBLE_QUOTED_KINDS


def double_type(kind: str) -> str:

    return "DOUBLE PRECISION" if kind in DOUBLE_QUOTED_KINDS else "DOUBLE"


def connection_digest(connection_id: str) -> str:
    return hashlib.sha256(connection_id.encode()).hexdigest()[:16]


def datasource_name(connection_id: str, kind: str) -> str:
    return f"wh_{kind}_{connection_digest(connection_id)}"


DirectConfig = Callable[[URL, str, str, str | None], dict[str, Any]]
DirectQueryGate = Callable[[Session], None]

_direct_configs: Mapping[str, DirectConfig] = {}
_direct_query_gate: DirectQueryGate | None = None


def set_direct_query(configs: Mapping[str, DirectConfig], gate: DirectQueryGate | None) -> None:
    global _direct_configs, _direct_query_gate
    _direct_configs, _direct_query_gate = configs, gate


def direct_config(kind: str) -> DirectConfig | None:
    return _direct_configs.get(kind)


def require_direct_kind(kind: str) -> None:

    if kind in OPEN_DIRECT_KINDS or kind in _direct_configs:
        return
    raise LicenseRequiredError(
        f"这个部署不能实时直查 {KIND_LABELS.get(kind, kind)}：需要商业版的数仓直连功能。"
        f"社区版能直查 {kind_labels(OPEN_DIRECT_KINDS)}；"
        "这种库请用抽数（把表的存储方式改成本地物化）",
        params={"feature": "warehouse_direct", "kind": kind},
    )


def require_direct_query(session: Session, kind: str) -> None:

    require_direct_kind(kind)
    if kind not in OPEN_DIRECT_KINDS and _direct_query_gate is not None:
        _direct_query_gate(session)


_CLICKHOUSE_WRAPPER = re.compile(r"^(?:nullable|lowcardinality)\((.*)\)$")


def _unwrap(text: str) -> str:
    while (match := _CLICKHOUSE_WRAPPER.match(text)) is not None:
        text = match.group(1).strip()
    return text


_TYPES: list[tuple[re.Pattern[str], ColumnType]] = [
    (re.compile(r"^(tinyint|smallint|mediumint|int|integer|bigint|largeint|year)\b"), "integer"),
    (re.compile(r"^u?int(8|16|32|64|128|256)$"), "integer"),
    (re.compile(r"^(decimal(v\d+)?|numeric(v\d+)?|number|float|double|real)\b"), "decimal"),
    (re.compile(r"^(float(32|64)|decimal(32|64|128|256))\b"), "decimal"),
    (re.compile(r"^(binary_(float|double|integer)|(small)?money)\b"), "decimal"),
    (re.compile(r"^(boolean|bool)\b"), "boolean"),
    (re.compile(r"^date(v\d+|32)?$"), "date"),
    (re.compile(r"^(timestamp|datetime)(v\d+|64|2|offset|_l?tz)?\b"), "timestamp"),
    (re.compile(r"^smalldatetime\b"), "timestamp"),
    (re.compile(r"^(string|varchar|char|text|fixedstring|uuid|enum(8|16)?)\b"), "string"),
    (re.compile(r"^(n?varchar2?|nchar|(tiny|medium|long)text|uniqueidentifier)\b"), "string"),
]


_KIND_TYPES: dict[str, dict[str, ColumnType | None]] = {
    "oracle": {"date": "timestamp"},
    "sqlserver": {"bit": "boolean", "timestamp": None, "text": None},
}
_IDENTIFIER: TypeAdapter[str] = TypeAdapter(Identifier)
_ORACLE = OracleDialect()


def column_type(raw: str, kind: str = "") -> ColumnType | None:
    text = _unwrap(raw.strip().lower()).removeprefix("db_type_")
    special = _KIND_TYPES.get(kind, {})
    if (name := re.split(r"\W", text, maxsplit=1)[0]) in special:
        return special[name]
    return next((found for pattern, found in _TYPES if pattern.search(text)), None)


_DECIMAL_SPEC = re.compile(
    r"^(?:decimal(?:v\d+)?|numeric(?:v\d+)?|number)\s*\(\s*(\d+)\s*(?:,\s*(\d+)\s*)?\)"
)

_DEFAULT_DECIMAL = (38, 6)


def _decimal_spec(raw: str) -> tuple[int, int]:
    match = _DECIMAL_SPEC.match(_unwrap(raw.strip().lower()))
    if match is None:
        return _DEFAULT_DECIMAL
    return int(match.group(1)), int(match.group(2) or 0)


def dataset_columns(
    refs: list[ColumnRef], db_kind: str = ""
) -> tuple[list[DatasetColumn], list[str]]:

    columns: list[DatasetColumn] = []
    skipped: list[str] = []
    for ref in refs:
        kind = column_type(ref.type, db_kind)
        try:
            name = _IDENTIFIER.validate_python(ref.name)
        except ValidationError:
            name = None
        if kind is None or name is None:
            skipped.append(ref.name)
            continue
        precision, scale = _decimal_spec(ref.type) if kind == "decimal" else (None, None)
        try:
            column = DatasetColumn(
                column=name,
                type=kind,
                precision=precision,
                scale=scale,
                nullable=True,
                description=ref.comment[:500],
            )
        except ValidationError:
            skipped.append(ref.name)
            continue
        columns.append(column)
    return columns, skipped


_QUOTED_REF = re.compile(r'(\{[A-Za-z_][A-Za-z0-9_]*\})\."((?:[^"]|"")+)"')
_SQL_STRING = re.compile(r"'(?:[^']|'')*'")
_BACKTICK_IDENTIFIER = re.compile(r"`(?:[^`]|``)*`")


def _backtick(match: re.Match[str]) -> str:
    column = match.group(2).replace('""', '"').replace("`", "``")
    return match.group(1) + ".`" + column + "`"


def backtick_refs(sql: str) -> str:
    return _QUOTED_REF.sub(_backtick, sql)


def rewrite_identifiers(node: Any, path: str = "") -> list[str]:

    leftovers: list[str] = []
    if isinstance(node, dict):
        for key, value in node.items():
            if key == "sql" and isinstance(value, str):
                node[key] = backtick_refs(value)

                stripped = _BACKTICK_IDENTIFIER.sub("", _SQL_STRING.sub("", node[key]))
                if '"' in stripped:
                    leftovers.append(path or key)
            else:
                leftovers += rewrite_identifiers(value, f"{path}.{key}" if path else key)
    elif isinstance(node, list):
        for index, item in enumerate(node):
            name = item.get("name") if isinstance(item, dict) else None
            leftovers += rewrite_identifiers(item, f"{path}.{name}" if name else f"{path}[{index}]")
    return leftovers


def _quote(identifier: str, kind: str = "hive") -> str:
    if not uses_backticks(kind):
        return '"' + identifier.replace('"', '""') + '"'
    return "`" + identifier.replace("`", "``") + "`"


def table_sql(columns: list[str], schema: str, table: str, kind: str = "hive") -> str:
    q = lambda name: _quote(name, kind)  # noqa: E731
    if kind == "oracle":
        picked = [f"{q(_oracle_name(c))} AS {q(c)}" for c in columns]
        schema, table = _oracle_name(schema), _oracle_name(table)
    else:
        picked = [q(c) for c in columns]
    source = f"{q(schema)}.{q(table)}" if schema else q(table)
    return f"SELECT {', '.join(picked)} FROM {source}"


def _oracle_name(name: str) -> str:

    return str(_ORACLE.denormalize_name(name)) if name else name


_ROLLUP_CASTABLE = frozenset({"sum", "avg", "min", "max", "number"})

_ROLLUP_TYPE_DEPENDENT = frozenset({"min", "max"})

_PLAIN_COLUMN = re.compile(
    r"^\s*(?:\{([A-Za-z_][A-Za-z0-9_]*)\}\.)?"
    r'(?:"((?:[^"]|"")+)"|`((?:[^`]|``)+)`|([A-Za-z_][A-Za-z0-9_]*))\s*$'
)


def _plain_column(sql: str, cube_name: str | None) -> tuple[str, bool] | None:

    match = _PLAIN_COLUMN.match(sql)
    if match is None:
        return None
    prefix, quoted, backticked, bare = match.groups()
    if prefix is not None and prefix not in {"CUBE", cube_name}:
        return None
    if quoted is not None:
        return quoted.replace('""', '"'), True
    if backticked is not None:
        return backticked.replace("``", "`"), False
    assert bare is not None
    return bare, False


def double_rollup_measures(
    cube: dict[str, Any], double_type: str, numeric_columns: Collection[str]
) -> list[str]:

    names = {
        member.split(".")[-1]
        for rollup in cube.get("pre_aggregations", [])
        for member in rollup.get("measures") or []
        if isinstance(member, str)
    }
    folded = {column.casefold() for column in numeric_columns}
    unknown: list[str] = []
    for measure in cube.get("measures", []):
        sql = measure.get("sql")
        kind = measure.get("type")
        if (
            measure.get("name") not in names
            or kind not in _ROLLUP_CASTABLE
            or not isinstance(sql, str)
        ):
            continue
        if kind in _ROLLUP_TYPE_DEPENDENT:
            ref = _plain_column(sql, cube.get("name"))
            if ref is None:
                unknown.append(measure["name"])
                continue
            column, case_sensitive = ref
            if column not in numeric_columns:
                if column.casefold() not in folded:
                    continue
                if case_sensitive:
                    unknown.append(measure["name"])
                    continue
        measure["sql"] = f"CAST(({sql}) AS {double_type})"
    return unknown


def promote_integer(sql: str, zero: str = "DECIMAL(1, 0)") -> str:

    return f"({sql}) + CAST(0 AS {zero})"


def promote_integer_measures(cube: dict[str, Any], columns: Mapping[str, str]) -> None:

    for measure in cube.get("measures", []):
        sql, kind = measure.get("sql"), measure.get("type")
        if kind not in ("sum", "avg") or not isinstance(sql, str):
            continue
        ref = _plain_column(sql, cube.get("name"))
        column = columns.get(ref[0]) if ref else None
        if column == "decimal":
            continue

        exact = column == "integer" and kind == "sum"
        measure["sql"] = promote_integer(sql, "BIGINT" if exact else "DECIMAL(1, 0)")


_NUMBER = re.compile(r"\s*[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d{1,9})?\s*", re.ASCII)


def _policy_column_type(
    cube: Mapping[str, Any], columns: Collection[Mapping[str, Any]], dimension: str
) -> str | None:

    member: Mapping[str, Any] = next(
        (d for d in cube.get("dimensions") or [] if d.get("name") == dimension), {}
    )
    ref = _plain_column(str(member.get("sql") or ""), cube.get("name"))
    types = {str(c.get("column")).casefold(): c.get("type") for c in columns}
    kind = types.get(ref[0].casefold()) if ref else None
    return "number" if kind != "integer" and member.get("type") == "number" else kind


def policy_dimension_undecidable(
    cube: Mapping[str, Any], columns: Collection[Mapping[str, Any]], dimension: str
) -> bool:

    return (
        str(cube.get("data_source") or "").startswith("wh_mysql_")
        and _policy_column_type(cube, columns, dimension) is None
    )


def comparable_values(
    cube: Mapping[str, Any], columns: list[Mapping[str, Any]], dimension: str, values: list[str]
) -> list[str]:

    if not str(cube.get("data_source") or "").startswith("wh_mysql_"):
        return values
    kind = _policy_column_type(cube, columns, dimension)
    if kind in ("string", "date", "timestamp"):
        return values
    kept = []
    for value in values:
        if not _NUMBER.fullmatch(value):
            continue
        number = Decimal(value.strip())
        if kind == "integer":
            if number.adjusted() < 19 and number == int(number) and -(2**63) <= number < 2**63:
                kept.append(str(int(number)))
        elif (
            -307 <= number.adjusted() < 15
            and len("".join(map(str, number.as_tuple().digits)).rstrip("0")) <= 15
        ):
            kept.append(value)
    return kept


LIVE_PREFIX = "warehouse/"
LIVE_VERSION = "live"


def live_snapshot(connection_id: str) -> dict[str, str]:
    return {"dataset_id": LIVE_PREFIX + connection_id, "version": LIVE_VERSION}


def is_live(entry: Any) -> bool:
    return isinstance(entry, Mapping) and str(entry.get("dataset_id", "")).startswith(LIVE_PREFIX)


def live_connection_id(entry: Any) -> str | None:

    return str(entry["dataset_id"])[len(LIVE_PREFIX) :] if is_live(entry) else None


def data_snapshots(snapshots: Mapping[str, Any]) -> list[tuple[str, str]]:

    return [(e["dataset_id"], e["version"]) for e in snapshots.values() if not is_live(e)]


def resolve_connection(session: Session, record: DataConnection) -> tuple[ConnectionSpec, str]:

    spec = repository.connection_spec(record)
    names = credentials.referenced(spec.model_dump_json())
    secrets = credentials.resolve(session, names, space_id=spec.space_id)
    if names != set(secrets):
        raise ForbiddenError("直连连接引用的凭证不可用")

    def render(text: str) -> str:
        return credentials.render_secrets(text, secrets)

    return engine.resolve_secrets(spec, render), render(spec.dsn)


def _direct(session: Session, connection_id: str) -> DataConnection:
    record = session.get(DataConnection, connection_id)
    if (
        record is None
        or not record.enabled
        or not record.direct_query
        or record.kind not in WAREHOUSE_KINDS
    ):
        raise ForbiddenError("连接不存在、已停用或没有打开语义模型直连")
    require_direct_kind(record.kind)
    return record


def _ready_readonly(session: Session, record: DataConnection) -> tuple[ConnectionSpec, str]:
    spec, dsn = resolve_connection(session, record)
    return spec.model_copy(
        update={"read_only": True, "query_timeout": min(spec.query_timeout, 30)}
    ), dsn


def ready_readonly(session: Session, connection_id: str) -> tuple[ConnectionSpec, str]:

    return _ready_readonly(session, _direct(session, connection_id))


def table_columns(
    session: Session, connection_id: str, schema: str, table: str
) -> tuple[list[DatasetColumn], list[str]]:

    record = _direct(session, connection_id)
    ready, dsn = _ready_readonly(session, record)

    detail = engine.describe(ready, dsn, table=table, schema=schema, sample=False)
    return dataset_columns(detail.columns, record.kind)


SQL_ALIAS = "shuzi_sql"


_MYSQL_TYPES = {
    0: "decimal",
    246: "decimal",
    4: "float",
    5: "double",
    1: "tinyint",
    2: "smallint",
    3: "int",
    8: "bigint",
    9: "int",
    10: "date",
    14: "date",
    7: "timestamp",
    12: "datetime",
    13: "year",
    15: "varchar",
    253: "varchar",
    254: "char",
}


def clean_sql(sql: str, kind: str) -> str:

    text = sql.strip().rstrip(";").rstrip()
    if "{" in text or "}" in text:
        raise InvalidQueryError(
            "SQL 里不能有花括号：模型交给查询引擎时花括号是模板语法，会被改写。请换一种写法"
        )
    try:
        assert_single_select(text, kind)
    except AppError as exc:
        raise InvalidQueryError(exc.message) from None

    found = member_sql.problems({"cubes": [{"sql": text}]}, kind) if "\\" in text else []
    if found:
        raise InvalidQueryError(member_sql.message(found))
    return text


def sql_tables(sql: str, kind: str, default_schema: str) -> set[tuple[str, str]]:

    from sqlglot import exp
    from sqlglot.optimizer.scope import traverse_scope

    try:
        tree = parse_single_select(qualify_select(sql, kind, default_schema), kind)
        scopes = traverse_scope(tree)
    except AppError as exc:
        raise InvalidQueryError(exc.message) from None
    except Exception:  # noqa: BLE001
        raise InvalidQueryError("认不出这段 SQL 读了哪些表") from None
    found: set[tuple[str, str]] = set()
    for scope in scopes:
        for _, target in scope.selected_sources.values():
            if not isinstance(target, exp.Table):
                continue
            if not target.parts or not all(isinstance(p, exp.Identifier) for p in target.parts):
                raise InvalidQueryError("认不出这段 SQL 读了哪些表")
            names = [part.name for part in target.parts]
            found.add((names[-2] if len(names) > 1 else default_schema, names[-1]))
    return found


_PG_TYPES = {
    16: "boolean",
    20: "bigint",
    21: "smallint",
    23: "integer",
    700: "real",
    701: "double",
    1700: "numeric",
    25: "text",
    1042: "char",
    1043: "varchar",
    2950: "uuid",
    1082: "date",
    1114: "timestamp",
    1184: "timestamp",
}


def result_columns(description: Any, kind: str = "") -> tuple[list[DatasetColumn], list[str]]:

    numeric_codes = _PG_TYPES if kind == "postgresql" else _MYSQL_TYPES
    if kind == "mysql":
        numeric_codes = {**numeric_codes, 252: "text"}
    refs = []
    for item in description or []:
        code = item[1]
        raw = (
            numeric_codes.get(code, "")
            if isinstance(code, int)
            else str(getattr(code, "name", code) or "")
        )
        refs.append(ColumnRef(name=str(item[0]).removeprefix(SQL_ALIAS + "."), type=raw))
    return dataset_columns(refs, kind)


def limited_sql(text: str, kind: str, rows: int) -> str:

    source = f"FROM (\n{text}\n) {SQL_ALIAS}"
    if kind == "sqlserver":
        return f"SELECT TOP {rows} * {source}"
    if kind == "oracle":
        return f"SELECT * {source} WHERE ROWNUM <= {rows}"
    return f"SELECT * {source} LIMIT {rows}"


def _described(cursor: Any, text: str, kind: str) -> Any:

    if kind != "sqlserver":
        return cursor.description
    cursor.fetchall()
    cursor.execute(
        "SELECT name, system_type_name FROM sys.dm_exec_describe_first_result_set(%s, NULL, 0)"
        " WHERE is_hidden = 0 ORDER BY column_ordinal",
        (text,),
    )
    return cursor.fetchall()


def sql_run(
    session: Session, connection_id: str, sql: str, *, limit: int
) -> tuple[list[DatasetColumn], list[str], SqlResult]:

    record = _direct(session, connection_id)
    text = clean_sql(sql, record.kind)
    ready, dsn = _ready_readonly(session, record)
    host = make_url(dsn).host or ""
    started = time.monotonic()
    with engine.connected(ready, dsn) as bound:
        raw = bound.raw_connection()
        try:
            cursor = raw.cursor()
            try:
                limited = limited_sql(text, record.kind, limit + 1 if limit else 0)
                cursor.execute(limited)
                fetched = list(cursor.fetchall()) if limit else []
                description = _described(cursor, limited, record.kind)
            except Exception as exc:  # noqa: BLE001
                reason = error_reason(exc)
                raise InvalidQueryError(
                    f"SQL 在数仓上执行失败：{reason.replace(host, '…') if host else reason}"
                ) from None
        finally:
            raw.close()
    columns, skipped = result_columns(description, record.kind)
    kinds = {c.column: c.type for c in columns}
    names = [str(item[0]).removeprefix(SQL_ALIAS + ".") for item in description or []]
    result = SqlResult(
        columns=[Column(name=name, type=kinds.get(name, "string")) for name in names],
        rows=[engine.jsonable_row(row) for row in fetched[:limit]],
        row_count=min(len(fetched), limit),
        truncated=len(fetched) > limit,
        duration_ms=int((time.monotonic() - started) * 1000),
        versions={},
    )
    return columns, skipped, result


def sql_columns(
    session: Session, connection_id: str, sql: str
) -> tuple[list[DatasetColumn], list[str]]:

    columns, skipped, _ = sql_run(session, connection_id, sql, limit=0)
    return columns, skipped
