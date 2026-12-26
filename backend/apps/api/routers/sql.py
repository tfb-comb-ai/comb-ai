from __future__ import annotations

import time
import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, Query
from sqlalchemy import desc, select
from sqlalchemy.orm import Session

from apps.api.deps import PrincipalDep, SessionDep
from contracts.errors import AppError, InvalidRequestError
from contracts.sql import (
    MAX_ROW_LIMIT,
    ExternalSource,
    SqlCount,
    SqlHistoryEntry,
    SqlRequest,
    SqlResult,
    SqlSchema,
    SqlValidation,
)
from core.settings import get_settings
from core.sql_gate import count_select, qualify_select
from db.models import SqlQueryHistory
from modules.data_platform import repository
from modules.governance.authorization import can_query_raw, has_resource, require_resource
from modules.governance.execution import bind_credential_use
from modules.governance.spaces import reachable_ids
from modules.governance.tokens import Principal
from modules.sql_console import external
from modules.sql_console.service import SqlConsoleService
from modules.sql_console.visibility import require_console_access, visible_datasets

router = APIRouter(prefix="/sql", tags=["sql"])


def _console(
    session: SessionDep, principal: Principal, version_spec: str | None
) -> SqlConsoleService:

    from modules.data_catalog.schema import ConfigLogicalSchema
    from modules.data_platform import repository

    require_console_access(can_query_raw(session, principal))
    bind_credential_use(session, principal)
    settings = get_settings()

    reachable = reachable_ids(session, principal)
    shared = [
        d
        for d in repository.list_datasets(session)
        if (not d.space_id or d.space_id in reachable)
        and has_resource(session, principal, "table", d.id, "use")
    ]
    datasets = visible_datasets(
        session,
        schema=ConfigLogicalSchema(shared),
        data_root=settings.data_root,
        allowed=can_query_raw(session, principal),
        version_spec=version_spec,
    )
    return SqlConsoleService(settings.data_root, datasets)


@router.get("/schema", response_model=SqlSchema, summary="列出可以 SELECT 的表与字段")
def describe(
    session: SessionDep,
    principal: PrincipalDep,
    version: str | None = Query(default=None),
) -> SqlSchema:
    """给编辑器做自动补全，也给左侧字段树。"""
    return _console(session, principal, version).describe()


@router.get("/tables/{table}/sample", response_model=SqlResult, summary="预览可见表的前三行")
def sample_table(
    table: str,
    session: SessionDep,
    principal: PrincipalDep,
    version: str | None = Query(default=None),
    database: str | None = Query(default=None, description="平台来源下的库（只有 main）"),
) -> SqlResult:
    return _console(session, principal, version).sample(table, database)


@router.post("/validate", response_model=SqlValidation, summary="只校验不执行")
def validate(payload: SqlRequest, session: SessionDep, principal: PrincipalDep) -> SqlValidation:
    """编辑器实时校验用。走 PREPARE，解析和绑定都做，但不跑查询。

    声明了外部表的话**要真的去取一次**：不取回来 DuckDB 就不知道有这张表，
    校验必然报"表不存在"，那种假错比不校验更烦人。
    """
    console = _console(session, principal, payload.version)
    for source in payload.sources:
        require_resource(session, principal, "connection", source.connection_id, "use")
    externals = external.resolve(session, payload.sources, data_root=get_settings().data_root)
    return console.validate(payload, externals)


def _connection_sql(session: SessionDep, payload: SqlRequest) -> tuple[str, str]:

    assert payload.connection_id is not None
    kind = repository.get_connection(session, payload.connection_id).kind
    if not payload.schema_name:
        return kind, payload.sql
    return kind, qualify_select(payload.sql, kind, payload.schema_name)


@router.post("/count", response_model=SqlCount, summary="整条查询的总行数")
def count(payload: SqlRequest, session: SessionDep, principal: PrincipalDep) -> SqlCount:
    """结果按行数上限截断时，前端在后台另外要一次总数；不记查询历史。

    参考 Hue：它从引擎执行信息里读（Impala profile、Hive MR 作业计数器），但 Hive on Tez、
    Spark、Doris 都读不到，Hue 自己也不显示。所以平台在本地 DuckDB 里数，数仓补跑一次 COUNT。
    """
    console = _console(session, principal, payload.version)
    for connection_id in {s.connection_id for s in payload.sources} | (
        {payload.connection_id} if payload.connection_id else set()
    ):
        require_resource(session, principal, "connection", connection_id, "use")
    if payload.connection_id:
        if payload.sources or payload.version:
            raise InvalidRequestError("单个数据库查询不能同时指定跨源表或平台版本")
        kind, sql = _connection_sql(session, payload)
        [counted] = external.resolve(
            session,
            [
                ExternalSource(
                    alias="__sql_count__",
                    connection_id=payload.connection_id,
                    sql=count_select(sql, kind),
                    max_rows=1,
                )
            ],
            data_root=get_settings().data_root,
        )
        value = counted.table.column(0)[0].as_py() if counted.table is not None else 0
        return SqlCount(total=int(value or 0))
    externals = external.resolve(session, payload.sources, data_root=get_settings().data_root)
    return SqlCount(total=console.count(payload, externals))


@router.post("", response_model=SqlResult, summary="执行 SQL")
def execute(payload: SqlRequest, session: SessionDep, principal: PrincipalDep) -> SqlResult:
    """执行一条 SELECT。

    成功失败都记进 `sql_query_history`——用户回头翻历史时，"我上次是不是写错了"
    和"我上次查到了什么"同样重要，只记成功的等于把一半线索丢了。
    """
    return run_statement(session, principal, payload)


def run_statement(
    session: Session,
    principal: Principal,
    payload: SqlRequest,
    *,
    timeout_seconds: float | None = None,
) -> SqlResult:

    deadline = None if timeout_seconds is None else time.monotonic() + timeout_seconds
    console = _console(session, principal, payload.version)
    for connection_id in {s.connection_id for s in payload.sources} | (
        {payload.connection_id} if payload.connection_id else set()
    ):
        require_resource(session, principal, "connection", connection_id, "use")
    entry = SqlQueryHistory(
        id=str(uuid.uuid4()),
        actor_type=principal.actor_type,
        actor_id=principal.actor_id,
        sql=payload.sql,
        version_spec=payload.version,
        source_kind="connection" if payload.connection_id else "platform",
        connection_id=payload.connection_id,
        executed_at=datetime.now(timezone.utc),
    )
    try:
        if payload.connection_id:
            if payload.sources or payload.version:
                raise InvalidRequestError("单个数据库查询不能同时指定跨源表或平台版本")
            _, sql = _connection_sql(session, payload)

            external_table = external.resolve(
                session,
                [
                    ExternalSource(
                        alias="__sql_source__",
                        connection_id=payload.connection_id,
                        sql=sql,
                        max_rows=MAX_ROW_LIMIT + 1,
                    )
                ],
                data_root=get_settings().data_root,
                deadline=deadline,
            )
            result = console.execute(
                SqlRequest(sql='SELECT * FROM "__sql_source__"', limit=payload.limit),
                external_table,
            )
        else:
            externals = external.resolve(
                session,
                payload.sources,
                data_root=get_settings().data_root,
                deadline=deadline,
            )
            result = console.execute(payload, externals)
    except AppError as exc:
        entry.status = "failed"
        entry.error = exc.message
        session.add(entry)
        session.commit()
        raise

    entry.status = "success"
    entry.row_count = result.row_count
    entry.duration_ms = result.duration_ms
    session.add(entry)
    session.commit()
    return result


@router.get("/history", response_model=list[SqlHistoryEntry], summary="我的执行历史")
def history(
    session: SessionDep,
    principal: PrincipalDep,
    limit: int = Query(default=50, ge=1, le=200),
) -> list[SqlHistoryEntry]:
    """只返回**当前用户自己**的历史。

    别人写过什么 SQL 不该在这里泄露——那既是隐私，也可能暴露他们能看到
    而你看不到的表名。
    """
    require_console_access(can_query_raw(session, principal))
    records = session.execute(
        select(SqlQueryHistory)
        .where(SqlQueryHistory.actor_id == principal.actor_id)
        .order_by(desc(SqlQueryHistory.executed_at))
        .limit(limit)
    ).scalars()
    return [
        SqlHistoryEntry(
            id=r.id,
            sql=r.sql,
            version_spec=r.version_spec,
            source_kind=r.source_kind,
            connection_id=r.connection_id,
            status=r.status,
            row_count=r.row_count,
            duration_ms=r.duration_ms,
            error=r.error,
            executed_at=r.executed_at,
        )
        for r in records
    ]
