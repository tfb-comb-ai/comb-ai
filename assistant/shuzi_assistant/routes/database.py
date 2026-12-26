from __future__ import annotations

from fastapi import APIRouter, Depends, Request

from shuzi_assistant import db_migrate
from shuzi_assistant.auth import Principal, require_platform_admin
from shuzi_assistant.contracts import (
    DatabaseMigrateOut,
    DatabaseMigrateRequest,
    DatabaseResetRequest,
    DatabaseStatus,
    DatabaseTable,
    DatabaseTestOut,
    DatabaseTestRequest,
)
from shuzi_assistant.secrets import mask_url

router = APIRouter(prefix="/api/v1/assistant/admin/database", tags=["assistant-admin"])


def _tables(rows: list[tuple[str, int]]) -> list[DatabaseTable]:
    return [DatabaseTable(name=name, rows=count) for name, count in rows]


@router.get("", response_model=DatabaseStatus)
async def database_status(
    request: Request, admin: Principal = Depends(require_platform_admin)
) -> DatabaseStatus:
    state = request.app.state
    found = await db_migrate.read_status(request.app)
    pointer = found.pointer
    external = state.db.kind == "external"
    return DatabaseStatus(
        kind="external" if external else "system",
        label=pointer.target_label if external and pointer else mask_url(state.db.bootstrap_url),
        schema_version=found.schema_version,
        tables=_tables(found.tables),
        migrated_at=pointer.migrated_at if pointer else None,
        last_error=pointer.last_error if pointer else None,
        secret_key_configured=bool(state.settings.secret_key),
        migrating=bool(state.maintenance.active or (pointer and pointer.state == "migrating")),
    )


@router.post("/test", response_model=DatabaseTestOut)
async def test_target(
    body: DatabaseTestRequest,
    request: Request,
    admin: Principal = Depends(require_platform_admin),
) -> DatabaseTestOut:
    url = db_migrate.normalize_url(body.url)
    await request.app.state.platform.check_db_host(admin.token, url.host or "", url.port or 5432)
    info = await db_migrate.inspect_target(url)
    return DatabaseTestOut(
        ok=info.ok,
        server_version=info.server_version,
        schema_state=info.schema_state,
        tables=_tables(info.tables),
        message=info.message,
    )


def _migrated(result: db_migrate.MigrationResult) -> DatabaseMigrateOut:
    return DatabaseMigrateOut(
        kind=result.kind,
        label=result.label,
        tables=_tables(result.tables),
        migrated_at=result.migrated_at,
    )


@router.post("/migrate", response_model=DatabaseMigrateOut)
async def migrate(
    body: DatabaseMigrateRequest,
    request: Request,
    admin: Principal = Depends(require_platform_admin),
) -> DatabaseMigrateOut:
    return _migrated(await db_migrate.run_migration(request.app, admin, body.url, body.overwrite))


@router.post("/reset", response_model=DatabaseMigrateOut)
async def reset(
    body: DatabaseResetRequest,
    request: Request,
    admin: Principal = Depends(require_platform_admin),
) -> DatabaseMigrateOut:
    return _migrated(await db_migrate.run_migration(request.app, admin, None, body.overwrite))
