from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from typing import Any
from uuid import uuid4

from sqlalchemy import delete, func, or_, select
from sqlalchemy.orm import Session

from contracts.connection import WAREHOUSE_KINDS, ConnectionSpec, SchemaRef, TableDetail, TableRef
from contracts.errors import (
    ConflictError,
    ForbiddenError,
    InvalidQueryError,
    NotFoundError,
    RateLimitedError,
    UpstreamError,
)
from contracts.space_connection import (
    ConnectionScope,
    ConnectionTableRef,
    ConnectionTableScope,
    SpaceConnectionSummary,
    WarehouseColumns,
    WarehouseSqlRun,
)
from core.error_text import error_reason
from core.logging import get_logger, request_id_var
from core.settings import get_settings
from db.models import DataConnection
from db.space_connection_models import SpaceConnection, SpaceConnectionGrant
from db.space_models import Space
from modules.data_platform import connection as engine
from modules.data_platform import credentials, repository, warehouse
from modules.flow.variables import VariablePool
from modules.governance import spaces
from modules.governance.audit import record
from modules.governance.authorization import require_controlled_space
from modules.governance.tokens import Principal

logger = get_logger(__name__)


def _require_catalog(
    session: Session,
    principal: Principal,
    space_id: str,
    action: str = "connections.use",
    *,
    write: bool = False,
) -> Space:
    space = spaces.require_space(session, principal, space_id, action, write=write)
    if principal.tenant_id != "default":
        raise ForbiddenError("此租户的连接凭证与执行隔离尚未完成，暂不开放连接引用")
    return space


_NOT_CONFIG = {"direct_query", "code"}


def _fingerprint(spec: ConnectionSpec, *, exclude: set[str] = _NOT_CONFIG) -> str:
    payload = spec.model_dump(exclude=exclude)
    return hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()


def _changed(spec: ConnectionSpec, approved: str) -> bool:

    return approved not in (_fingerprint(spec), _fingerprint(spec, exclude={"direct_query"}))


def _stale(source: DataConnection, row: SpaceConnection, space_id: str | None) -> bool:

    if source.space_id is not None and source.space_id == row.space_id == space_id:
        return False
    return _changed(repository.connection_spec(source), row.config_fingerprint)


def _source(session: Session, connection_id: str, tenant_id: str) -> DataConnection:
    source = session.scalar(
        select(DataConnection).where(
            DataConnection.id == connection_id,
            DataConnection.tenant_id == tenant_id,
        )
    )
    if source is None or not source.enabled:
        raise NotFoundError("连接不存在、已停用或不可访问")
    return source


def _fold(schema: str, table: str) -> tuple[str, str]:
    return schema.casefold(), table.casefold()


@dataclass(frozen=True)
class Scope:
    all_tables: bool
    tables: tuple[ConnectionTableScope, ...] = ()
    excluded: tuple[ConnectionTableRef, ...] = ()
    preview_all: bool = False

    @classmethod
    def of(cls, row: Any) -> Scope:

        return cls(
            all_tables=bool(row.all_tables),
            tables=tuple(ConnectionTableScope.model_validate(t) for t in row.tables or []),
            excluded=tuple(ConnectionTableRef.model_validate(t) for t in row.excluded or []),
            preview_all=bool(row.preview_all),
        )

    def _listed(self, schema: str, table: str) -> ConnectionTableScope | None:
        key = _fold(schema, table)
        return next((t for t in self.tables if _fold(t.schema_name, t.name) == key), None)

    def allows(self, schema: str, table: str) -> bool:
        if self.all_tables:
            return _fold(schema, table) not in {_fold(t.schema_name, t.name) for t in self.excluded}
        return self._listed(schema, table) is not None

    def previewable(self, schema: str, table: str) -> bool:
        if self.all_tables:
            return self.preview_all and self.allows(schema, table)
        listed = self._listed(schema, table)
        return bool(listed and listed.preview)

    @property
    def everything(self) -> bool:

        return self.all_tables and not self.excluded

    def within(self, grant: Scope) -> Scope:

        if self.all_tables and grant.all_tables:
            seen = {_fold(t.schema_name, t.name) for t in self.excluded}
            extra = tuple(t for t in grant.excluded if _fold(t.schema_name, t.name) not in seen)
            return Scope(True, (), self.excluded + extra, self.preview_all and grant.preview_all)
        listed = self.tables if grant.all_tables else grant.tables
        return Scope(
            False,
            tuple(
                t.model_copy(
                    update={
                        "preview": self.previewable(t.schema_name, t.name)
                        and grant.previewable(t.schema_name, t.name)
                    }
                )
                for t in listed
                if self.allows(t.schema_name, t.name) and grant.allows(t.schema_name, t.name)
            ),
        )

    def covers(self, grant: Scope) -> bool:

        if grant.all_tables:
            mine = {_fold(t.schema_name, t.name) for t in self.excluded}
            theirs = {_fold(t.schema_name, t.name) for t in grant.excluded}
            return (
                self.all_tables and mine <= theirs and (self.preview_all or not grant.preview_all)
            )
        return all(
            self.allows(t.schema_name, t.name)
            and (self.previewable(t.schema_name, t.name) or not t.preview)
            for t in grant.tables
        )

    def require(self, tables: set[tuple[str, str]]) -> None:
        outside = sorted(t for t in tables if not self.allows(*t))
        if outside:
            names = "、".join(f"{s}.{t}" if s else t for s, t in outside)
            raise ForbiddenError(f"这些表不在本空间获准的范围内：{names}")


def _scope_of(scope: ConnectionScope, default_schema: str) -> dict[str, object]:

    return {
        "all_tables": bool(scope.all_tables),
        "tables": [
            t.model_copy(update={"schema_name": t.schema_name or default_schema}).model_dump()
            for t in scope.tables
        ],
        "excluded": [
            t.model_copy(update={"schema_name": t.schema_name or default_schema}).model_dump()
            for t in scope.excluded
        ],
        "preview_all": bool(scope.all_tables and scope.preview),
    }


def _summary(
    row: SpaceConnection, source: DataConnection, scope: Scope, space_id: str
) -> SpaceConnectionSummary:
    return SpaceConnectionSummary(
        id=row.id,
        connection_id=row.connection_id,
        name=source.name,
        kind=source.kind,
        source_space_id=row.space_id,
        shared=row.space_id != space_id,
        all_tables=scope.all_tables,
        tables=list(scope.tables),
        excluded=list(scope.excluded),
        preview_all=scope.preview_all,
        direct_query=source.direct_query,
    )


def list_connections(
    session: Session, principal: Principal, space_id: str
) -> list[SpaceConnectionSummary]:
    _require_catalog(session, principal, space_id)
    rows = session.execute(
        select(SpaceConnection, DataConnection, SpaceConnectionGrant)
        .join(
            Space,
            Space.id == SpaceConnection.space_id,
        )
        .join(DataConnection, DataConnection.id == SpaceConnection.connection_id)
        .outerjoin(
            SpaceConnectionGrant,
            (SpaceConnectionGrant.registration_id == SpaceConnection.id)
            & (SpaceConnectionGrant.target_space_id == space_id),
        )
        .where(
            Space.tenant_id == principal.tenant_id,
            DataConnection.tenant_id == principal.tenant_id,
            DataConnection.enabled.is_(True),
            or_(
                SpaceConnection.space_id == space_id,
                SpaceConnectionGrant.target_space_id == space_id,
            ),
        )
        .order_by(DataConnection.name, SpaceConnection.id)
    ).all()
    return [
        _summary(
            row,
            source,
            Scope.of(row) if row.space_id == space_id else Scope.of(row).within(Scope.of(grant)),
            space_id,
        )
        for row, source, grant in rows
    ]


def register(
    session: Session,
    principal: Principal,
    space_id: str,
    connection_id: str,
    scope: ConnectionScope,
) -> SpaceConnectionSummary:
    _require_catalog(session, principal, space_id, "connections.share", write=True)
    source = _source(session, connection_id, principal.tenant_id)

    if not principal.is_admin and source.space_id != space_id:
        raise ForbiddenError("连接批准由平台管理员执行；使用权不包含登记任意连接")
    from modules.governance.authorization import require_resource

    require_resource(session, principal, "connection", connection_id, "share")
    spec = repository.connection_spec(source)
    stored = _scope_of(scope, spec.default_schema)
    row = session.scalar(
        select(SpaceConnection)
        .where(
            SpaceConnection.space_id == space_id,
            SpaceConnection.connection_id == connection_id,
        )
        .with_for_update()
    )
    if row is None:
        row = SpaceConnection(id=str(uuid4()), space_id=space_id, connection_id=connection_id)
        session.add(row)
    for key, value in stored.items():
        setattr(row, key, value)
    row.config_fingerprint = _fingerprint(spec)

    session.execute(
        delete(SpaceConnectionGrant).where(SpaceConnectionGrant.registration_id == row.id)
    )
    record(
        session,
        actor=principal,
        action="space.connection.register",
        resource=row.id,
        detail={"space_id": space_id, "connection_id": connection_id},
    )
    session.flush()
    return _summary(row, source, Scope.of(row), space_id)


def ensure_registered(session: Session, principal: Principal, connection_id: str) -> bool:

    source = _source(session, connection_id, principal.tenant_id)
    if source.space_id is None or not source.direct_query:
        return False
    try:
        _require_catalog(session, principal, source.space_id, write=True)
    except (ForbiddenError, NotFoundError, ConflictError):
        return False
    exists = session.scalar(
        select(SpaceConnection.id).where(
            SpaceConnection.space_id == source.space_id,
            SpaceConnection.connection_id == connection_id,
        )
    )
    if exists is not None:
        return False
    spec = repository.connection_spec(source)
    row = SpaceConnection(id=str(uuid4()), space_id=source.space_id, connection_id=connection_id)
    for key, value in _scope_of(ConnectionScope(all_tables=True), spec.default_schema).items():
        setattr(row, key, value)
    row.config_fingerprint = _fingerprint(spec)
    session.add(row)
    record(
        session,
        actor=principal,
        action="space.connection.register",
        resource=row.id,
        detail={"space_id": source.space_id, "connection_id": connection_id, "auto": True},
    )
    session.flush()
    return True


def _registration(
    session: Session,
    principal: Principal,
    space_id: str,
    registration_id: str,
    *,
    manage: bool = False,
) -> tuple[SpaceConnection, Scope]:
    _require_catalog(
        session,
        principal,
        space_id,
        "connections.share" if manage else "connections.use",
        write=manage,
    )
    query = (
        select(SpaceConnection)
        .join(Space, Space.id == SpaceConnection.space_id)
        .where(
            SpaceConnection.id == registration_id,
            Space.tenant_id == principal.tenant_id,
        )
    )
    if manage:
        query = query.with_for_update(of=SpaceConnection)
    row = session.scalar(query)
    if row is None:
        raise NotFoundError("连接引用不存在或不可访问")
    source = _source(session, row.connection_id, principal.tenant_id)
    if source.space_id == space_id:
        from modules.governance.authorization import require_resource

        require_resource(session, principal, "connection", source.id, "share" if manage else "use")
    if row.space_id == space_id:
        return row, Scope.of(row)
    if manage:
        raise ForbiddenError("接收空间不能转授权来源连接")
    grant = session.get(SpaceConnectionGrant, (registration_id, space_id))
    if grant is None:
        raise NotFoundError("连接引用不存在或不可访问")
    return row, Scope.of(row).within(Scope.of(grant))


def revoke(
    session: Session,
    principal: Principal,
    space_id: str,
    registration_id: str,
    target_space_id: str | None = None,
) -> None:
    row, _ = _registration(session, principal, space_id, registration_id, manage=True)
    if target_space_id is None:
        session.delete(row)
    else:
        session.execute(
            delete(SpaceConnectionGrant).where(
                SpaceConnectionGrant.registration_id == registration_id,
                SpaceConnectionGrant.target_space_id == target_space_id,
            )
        )
    record(
        session,
        actor=principal,
        action="space.connection.revoke",
        resource=registration_id,
        detail={"space_id": space_id, "target_space_id": target_space_id},
    )


def tables(
    session: Session, principal: Principal, space_id: str, registration_id: str
) -> list[ConnectionTableScope]:
    row, scope = _registration(session, principal, space_id, registration_id)
    source = _source(session, row.connection_id, principal.tenant_id)
    if _stale(source, row, space_id):
        raise ConflictError("连接配置已改变，请管理员重新批准使用范围")

    return list(scope.tables)


def _require_preview_spaces(session: Session, space_ids: set[str | None]) -> None:

    for sid in space_ids:
        if sid:
            require_controlled_space(session, sid)


def preview(
    session: Session,
    principal: Principal,
    space_id: str,
    registration_id: str,
    table: str,
    schema: str,
) -> TableDetail:
    row, scope = _registration(session, principal, space_id, registration_id)
    if not scope.previewable(schema, table):
        raise ForbiddenError("没有该库表的数据预览权限")
    source = _source(session, row.connection_id, principal.tenant_id)
    execution_spaces = {space_id, row.space_id, source.space_id}
    _require_preview_spaces(session, execution_spaces)
    spec = repository.connection_spec(source)
    from modules.governance.execution import bind_credential_use

    bind_credential_use(session, principal, approved_reference=source.space_id != space_id)
    if _stale(source, row, space_id):
        raise ConflictError("连接配置已改变，请管理员重新批准使用范围")

    if not session.scalar(
        select(
            func.pg_try_advisory_xact_lock(func.hashtextextended("space-preview:" + space_id, 0))
        )
    ):
        raise RateLimitedError("当前空间已有预览正在执行，请稍后重试")
    try:
        names = credentials.referenced(spec.model_dump_json())
        secrets = credentials.resolve(session, names, space_id=spec.space_id)
        if names != set(secrets):
            raise ValueError("credential unavailable")
        pool = VariablePool(secrets)
        ready = engine.resolve_secrets(spec, pool.render).model_copy(
            update={"read_only": True, "query_timeout": min(spec.query_timeout, 30)},
        )
        result = engine.describe(
            ready, ready.dsn, table=table, schema=schema, data_root=get_settings().data_root
        )
    except ForbiddenError:
        raise ForbiddenError("该连接的凭证使用授权已撤销或未获授权") from None
    except Exception as exc:
        raise _upstream("连接预览", exc, connection=source.id, schema=schema, table=table) from None

    session.expire_all()
    _require_preview_spaces(session, execution_spaces)
    _row, again = _registration(session, principal, space_id, registration_id)
    if _stale(source, row, space_id):
        raise ConflictError("连接配置已改变，请管理员重新批准使用范围")
    if not again.previewable(schema, table):
        raise ForbiddenError("该表的预览权限已撤销")
    credentials.authorize(session, names, spec.space_id)
    return _mask_sample_error(result)


def require_tables(
    session: Session,
    principal: Principal,
    space_id: str,
    registration_id: str,
    tables: set[tuple[str, str]],
) -> DataConnection:

    source, scope = _direct_use(session, principal, space_id, registration_id)
    scope.require(tables)
    return source


def _direct_use(
    session: Session, principal: Principal, space_id: str, registration_id: str
) -> tuple[DataConnection, Scope]:

    row, scope = _registration(session, principal, space_id, registration_id)
    source = _source(session, row.connection_id, principal.tenant_id)
    if _stale(source, row, space_id):
        raise ConflictError("连接配置已改变，请管理员重新批准使用范围")
    if not source.direct_query or source.kind not in WAREHOUSE_KINDS:
        raise ForbiddenError("这个连接没有打开语义模型直连")
    warehouse.require_direct_kind(source.kind)
    return source, scope


def require_preview(
    session: Session,
    principal: Principal,
    space_id: str,
    registration_id: str,
    schema: str,
    table: str,
) -> DataConnection:

    source, scope = _direct_use(session, principal, space_id, registration_id)
    if not scope.previewable(schema or default_schema(source), table):
        raise ForbiddenError("没有该库表的数据预览权限")
    return source


def default_schema(source: DataConnection) -> str:
    return repository.connection_spec(source).default_schema


def _sql_tables(source: DataConnection, sql: str) -> set[tuple[str, str]]:
    return warehouse.sql_tables(sql, source.kind, repository.connection_spec(source).default_schema)


def _require_sql(scope: Scope, source: DataConnection, sql: str) -> None:

    if scope.everything:
        return
    try:
        tables = _sql_tables(source, sql)
    except InvalidQueryError as exc:
        raise ForbiddenError(
            f"本空间这条连接排除了部分表，要核对 SQL 读的表，但{exc.message}"
        ) from None
    scope.require(tables)


def require_sql(
    session: Session, principal: Principal, space_id: str, registration_id: str, sql: str
) -> DataConnection:

    source, scope = _direct_use(session, principal, space_id, registration_id)
    _require_sql(scope, source, sql)
    return source


def columns(
    session: Session,
    principal: Principal,
    space_id: str,
    registration_id: str,
    table: str,
    schema: str,
) -> WarehouseColumns:
    source = require_tables(session, principal, space_id, registration_id, {(schema, table)})
    from modules.governance.execution import bind_credential_use

    bind_credential_use(session, principal, approved_reference=source.space_id != space_id)
    try:
        found, skipped = warehouse.table_columns(session, source.id, schema, table)
    except ForbiddenError:
        raise ForbiddenError("该连接已停用、没有打开直连，或凭证的使用授权已撤销") from None
    except Exception as exc:
        raise _upstream(
            "读取数仓表结构", exc, connection=source.id, schema=schema, table=table
        ) from None
    return WarehouseColumns(columns=found, skipped=skipped)


def sql_run(
    session: Session,
    principal: Principal,
    space_id: str,
    registration_id: str,
    sql: str,
    limit: int,
) -> WarehouseSqlRun:

    source, scope = _direct_use(session, principal, space_id, registration_id)
    _require_sql(scope, source, sql)
    hidden = ""
    try:
        tables = _sql_tables(source, sql)
    except InvalidQueryError:
        hidden = "认不出这段 SQL 读了哪些表，没法确认能不能看原始数据：只显示列"
    else:
        if not all(scope.previewable(*t) for t in tables):
            hidden = "本空间没有预览这些表原始数据的权限：只显示列"
    from modules.governance.execution import bind_credential_use

    bind_credential_use(session, principal, approved_reference=source.space_id != space_id)
    try:
        found, skipped, result = warehouse.sql_run(
            session, source.id, sql, limit=0 if hidden else limit
        )
    except InvalidQueryError:
        raise
    except ForbiddenError:
        raise ForbiddenError("该连接已停用、没有打开直连，或凭证的使用授权已撤销") from None
    except Exception as exc:
        raise _upstream("在数仓上运行 SQL ", exc, connection=source.id) from None
    return WarehouseSqlRun(
        columns=found, skipped=skipped, result=None if hidden else result, hidden=hidden
    )


def _catalog(
    session: Session, principal: Principal, space_id: str, registration_id: str
) -> tuple[DataConnection, Scope, ConnectionSpec, str]:
    source, scope = _direct_use(session, principal, space_id, registration_id)
    from modules.governance.execution import bind_credential_use

    bind_credential_use(session, principal, approved_reference=source.space_id != space_id)
    try:
        ready, dsn = warehouse.ready_readonly(session, source.id)
    except ForbiddenError:
        raise ForbiddenError("该连接已停用、没有打开直连，或凭证的使用授权已撤销") from None
    return source, scope, ready, dsn


def _upstream(what: str, exc: Exception, **where: str) -> UpstreamError:

    logger.warning(
        "space_connection_upstream_failed",
        what=what,
        error_type=type(exc).__name__,
        error=error_reason(exc, limit=500),
        **where,
    )
    return UpstreamError(f"{what}失败，请联系连接维护者并提供请求编号")


def _mask_sample_error(detail: TableDetail) -> TableDetail:

    if not detail.sample_error:
        return detail
    rid = request_id_var.get()
    hint = (
        f"样例读取失败，可联系连接维护者查看日志（请求编号：{rid}）"
        if rid
        else "样例读取失败，可联系连接维护者查看日志"
    )
    return detail.model_copy(update={"sample_error": hint})


def catalog_schemas(
    session: Session, principal: Principal, space_id: str, registration_id: str
) -> list[SchemaRef]:

    _source_row, scope, ready, dsn = _catalog(session, principal, space_id, registration_id)
    try:
        found = engine.list_schemas(ready, dsn, data_root=get_settings().data_root)
    except Exception as exc:
        raise _upstream("读取数仓的库列表", exc, registration=registration_id) from None
    if scope.all_tables:
        return found
    listed = {t.schema_name.casefold() for t in scope.tables}
    return [s for s in found if s.name.casefold() in listed]


def catalog_tables(
    session: Session, principal: Principal, space_id: str, registration_id: str, schema: str
) -> list[TableRef]:

    _source_row, scope, ready, dsn = _catalog(session, principal, space_id, registration_id)
    name = schema or ready.default_schema
    try:
        found = engine.list_tables(ready, dsn, schema=schema, data_root=get_settings().data_root)
    except Exception as exc:
        raise _upstream(
            "读取数仓的表列表", exc, registration=registration_id, schema=name
        ) from None
    return [t for t in found if scope.allows(name, t.name)]


def catalog_table(
    session: Session,
    principal: Principal,
    space_id: str,
    registration_id: str,
    table: str,
    schema: str,
    sample: bool,
) -> TableDetail:

    source, scope, ready, dsn = _catalog(session, principal, space_id, registration_id)
    name = schema or ready.default_schema
    scope.require({(name, table)})
    sample = sample and scope.previewable(name, table)
    try:
        return _mask_sample_error(
            engine.describe(
                ready,
                dsn,
                table=table,
                schema=schema,
                data_root=get_settings().data_root,
                sample=sample,
            )
        )
    except Exception as exc:
        raise _upstream(
            "读取数仓表结构", exc, registration=registration_id, schema=schema, table=table
        ) from None


def require_live_grant(
    session: Session,
    *,
    tenant_id: str,
    space_id: str | None,
    registration_id: str,
    tables: set[tuple[str, str]],
    sqls: tuple[str, ...] = (),
) -> None:

    row = session.get(SpaceConnection, registration_id)
    if row is None or not space_id:
        raise ForbiddenError("直连授权已撤销")
    if row.space_id == space_id:
        scope = Scope.of(row)
    else:
        received = session.get(SpaceConnectionGrant, (registration_id, space_id))
        if received is None:
            raise ForbiddenError("直连授权已撤销")
        scope = Scope.of(row).within(Scope.of(received))
    source = session.get(DataConnection, row.connection_id)
    if (
        source is None
        or source.tenant_id != tenant_id
        or not source.enabled
        or not source.direct_query
    ):
        raise ForbiddenError("直连连接已停用或已关掉直连")

    warehouse.require_direct_kind(source.kind)
    if _stale(source, row, space_id):
        raise ForbiddenError("连接配置已改变，等待管理员重新批准")
    if not all(scope.allows(*t) for t in tables):
        raise ForbiddenError("直连表已移出获准范围")
    for sql in sqls:
        try:
            _require_sql(scope, source, sql)
        except ForbiddenError:
            raise ForbiddenError("直连 SQL 读的表已移出获准范围") from None


def visible(session: Session, space_id: str) -> dict[str, str]:

    own = select(SpaceConnection.id, SpaceConnection.connection_id).where(
        SpaceConnection.space_id == space_id
    )
    granted = (
        select(SpaceConnection.id, SpaceConnection.connection_id)
        .join(SpaceConnectionGrant, SpaceConnectionGrant.registration_id == SpaceConnection.id)
        .where(SpaceConnectionGrant.target_space_id == space_id)
    )
    return {rid: cid for rid, cid in session.execute(own.union(granted)).all()}
