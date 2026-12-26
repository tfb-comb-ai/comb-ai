from fastapi import APIRouter, Query
from fastapi.responses import JSONResponse

from apps.api.deps import PrincipalDep, TenantSessionDep
from contracts.connection import SchemaRef, TableDetail, TableRef
from contracts.space_connection import (
    ConnectionScope,
    ConnectionTableScope,
    SpaceConnectionSummary,
    WarehouseColumns,
    WarehouseSql,
    WarehouseSqlRun,
)
from modules.governance import space_connections as service

router = APIRouter(prefix="/spaces/{space_id}/connections", tags=["space-connections"])


@router.get("", response_model=list[SpaceConnectionSummary])
def list_connections(
    space_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> list[SpaceConnectionSummary]:
    return service.list_connections(session, principal, space_id)


@router.put("/{connection_id}/registration", response_model=SpaceConnectionSummary)
def register(
    space_id: str,
    connection_id: str,
    body: ConnectionScope,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> SpaceConnectionSummary:
    return service.register(session, principal, space_id, connection_id, body)


@router.delete("/{registration_id}/registration", status_code=204)
def remove(
    space_id: str, registration_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> None:
    service.revoke(session, principal, space_id, registration_id)


@router.put("/{registration_id}/grants/{target_space_id}")
def grant(space_id: str, registration_id: str, target_space_id: str) -> JSONResponse:
    """空间之间独立：连接不再共享给别的空间，要用就在那个空间里新建连接。
    已经共享出去的照旧能用、能撤（下面的 DELETE），只是不能再新开、也不能改范围。"""
    return JSONResponse(
        {
            "error": {
                "code": "INVALID_REQUEST",
                "message": "连接不再共享给别的空间：请在要用它的空间里新建连接",
            }
        },
        status_code=410,
    )


@router.delete("/{registration_id}/grants/{target_space_id}", status_code=204)
def revoke(
    space_id: str,
    registration_id: str,
    target_space_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> None:
    service.revoke(session, principal, space_id, registration_id, target_space_id)


@router.get("/{registration_id}/tables", response_model=list[ConnectionTableScope])
def tables(
    space_id: str, registration_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> list[ConnectionTableScope]:
    return service.tables(session, principal, space_id, registration_id)


@router.get("/{registration_id}/tables/{table}/preview", response_model=TableDetail)
def preview(
    space_id: str,
    registration_id: str,
    table: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    schema: str = Query(default="", max_length=128),
) -> TableDetail:
    return service.preview(session, principal, space_id, registration_id, table, schema)


@router.get("/{registration_id}/tables/{table}/columns", response_model=WarehouseColumns)
def table_columns(
    space_id: str,
    registration_id: str,
    table: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    schema: str = Query(default=""),
) -> WarehouseColumns:
    """直连建模用的列清单（数仓直连 spec §4.4）；只给本空间获准的表，不返回数据行。"""
    return service.columns(session, principal, space_id, registration_id, table, schema)


@router.post("/{registration_id}/sql-run", response_model=WarehouseSqlRun)
def sql_run(
    space_id: str,
    registration_id: str,
    body: WarehouseSql,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> WarehouseSqlRun:
    """语义层 SQL 工作台的「运行」：结果列 + 前若干行（有权限看原始数据时）。"""
    return service.sql_run(session, principal, space_id, registration_id, body.sql, body.limit)


@router.get("/{registration_id}/catalog/schemas", response_model=list[SchemaRef])
def catalog_schemas(
    space_id: str, registration_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> list[SchemaRef]:
    """语义层 SQL 工作台的表树：本空间范围里的库（路径和形状同 /connections/{id}/schemas）。"""
    return service.catalog_schemas(session, principal, space_id, registration_id)


@router.get("/{registration_id}/catalog/tables", response_model=list[TableRef])
def catalog_tables(
    space_id: str,
    registration_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    schema: str = Query(default="", max_length=128),
) -> list[TableRef]:
    return service.catalog_tables(session, principal, space_id, registration_id, schema)


@router.get("/{registration_id}/catalog/tables/{table}", response_model=TableDetail)
def catalog_table(
    space_id: str,
    registration_id: str,
    table: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    schema: str = Query(default="", max_length=128),
    sample: bool = Query(default=True),
) -> TableDetail:
    return service.catalog_table(
        session, principal, space_id, registration_id, table, schema, sample
    )
