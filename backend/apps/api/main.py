from __future__ import annotations

import contextlib
import hashlib
import hmac
import importlib
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from starlette.middleware.sessions import SessionMiddleware
from starlette.routing import NoMatchFound

from apps.api.errors import register_error_handlers
from apps.api.middleware import CubeBoundLimit, RequestContextMiddleware
from apps.api.routers import (
    access_groups,
    admin,
    ai,
    ai_clients,
    alert_channels,
    analytics,
    auth,
    capabilities,
    code,
    codes,
    connections,
    credentials,
    cube,
    cube_admin,
    data_scope,
    dataset_collections,
    datasets,
    demo,
    doubao,
    drivers,
    error_logs,
    flows,
    inbox,
    ingest,
    jobs,
    license,
    llm_gateway,
    log_retention,
    mcp,
    metrics,
    oauth,
    outbound_policy,
    platform,
    portal,
    query,
    recycle,
    report_access,
    report_library,
    row_policies,
    schema,
    semantic_models,
    semantic_server,
    session_policy,
    space_connections,
    spaces,
    sql,
    system_branding,
    system_logs,
    system_timezone,
    system_version,
    table_rows,
    tasks,
    uploads,
    users,
    variables,
)
from core.logging import configure_logging, get_logger
from core.settings import get_settings
from modules.data_platform import connection
from modules.governance import error_log

API_PREFIX = "/api/v1"

logger = get_logger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    settings = get_settings()
    configure_logging(settings.log_level, log_file=settings.log_file)
    error_log.install("api", settings.database_url)
    logger.info(
        "api_starting",
        data_root=str(settings.data_root),
        dev_skip_auth=settings.dev_skip_auth,
    )
    if settings.dev_skip_auth:
        logger.warning("dev_skip_auth_enabled", detail="鉴权已关闭，仅限本地开发")
    connection.init_oracle_client(settings.oracle_client_dir)
    from apps.api.alert_watch import AlertWatch
    from apps.api.loop_watch import LoopWatch

    watch = AlertWatch(settings)
    watch.start()

    warm_routes(app)
    loop_watch = LoopWatch()
    loop_watch.start()
    try:
        yield
    finally:
        loop_watch.stop()
        watch.stop()

        from modules.cube_gateway import mcp_log

        mcp_log.WRITER.flush()
    logger.info("api_stopped")


def warm_routes(app: FastAPI) -> None:

    with contextlib.suppress(NoMatchFound):
        app.url_path_for("__warm_routes__")


def session_cookie_key(signing_key: str) -> str:

    return hmac.new(signing_key.encode(), b"shuzi-session-cookie", hashlib.sha256).hexdigest()


def create_app() -> FastAPI:
    settings = get_settings()

    app = FastAPI(
        title="梳子",
        version="0.1.0",
        description=(
            "梳子的后端接口。所有消费方——内部前端与外部系统——"
            "都通过同一套 QueryAPI 取数，不允许绕过它直连存储。"
        ),
        lifespan=lifespan,
        docs_url="/api/docs" if settings.dev_endpoints else None,
        openapi_url="/api/openapi.json" if settings.dev_endpoints else None,
    )

    app.add_middleware(CubeBoundLimit)
    app.add_middleware(RequestContextMiddleware)

    app.add_middleware(
        SessionMiddleware,
        secret_key=session_cookie_key(settings.signing_keys[0]),
        max_age=30 * 60,
        https_only=settings.console_base_url.startswith("https://"),
    )
    if settings.dev_endpoints:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=["http://localhost:5173"],
            allow_credentials=True,
            allow_methods=["*"],
            allow_headers=["*"],
            expose_headers=["X-Request-Id"],
        )

    register_error_handlers(app)

    from apps.api.routers import assets, authorization, downloads

    for router in (
        spaces.router,
        codes.router,
        code.router,
        authorization.router,
        row_policies.router,
        access_groups.router,
        data_scope.router,
        report_library.router,
        report_access.router,
        portal.router,
        inbox.router,
        tasks.router,
        tasks.overview,
        alert_channels.router,
        alert_channels.system_router,
        recycle.router,
        space_connections.router,
        variables.router,
        assets.router,
        query.router,
        cube.router,
        metrics.router,
        mcp.router,
        ai_clients.router,
        oauth.router,
        doubao.router,
        schema.router,
        semantic_models.router,
        sql.router,
        table_rows.router,
        ingest.router,
        flows.router,
        jobs.router,
        downloads.router,
        capabilities.router,
        credentials.router,
        connections.router,
        datasets.router,
        dataset_collections.router,
        admin.router,
        outbound_policy.router,
        log_retention.router,
        log_retention.quota_router,
        session_policy.router,
        session_policy.signup_router,
        analytics.router,
        error_logs.router,
        error_logs.client_router,
        system_logs.router,
        cube_admin.router,
        semantic_server.router,
        drivers.router,
        demo.router,
        ai.router,
        llm_gateway.router,
        system_timezone.router,
        system_version.router,
        system_branding.router,
        license.router,
        platform.router,
        uploads.router,
        users.router,
        auth.router,
    ):
        app.include_router(router, prefix=API_PREFIX)

    app.include_router(oauth.well_known)

    from apps.api import health as monitor_health

    app.include_router(monitor_health.router, prefix=API_PREFIX)

    @app.get("/health", tags=["ops"], summary="进程存活")
    def health() -> dict[str, str]:
        return {"status": "ok"}

    @app.get("/ready", tags=["ops"], summary="依赖就绪")
    def ready() -> dict[str, object]:
        """PostgreSQL 可连 + 数据目录可读（11 文档 §15）。"""
        from db.session import get_engine

        checks: dict[str, object] = {}
        try:
            with get_engine().connect() as conn:
                conn.execute(text("SELECT 1"))
            checks["database"] = "ok"
        except Exception as exc:
            checks["database"] = f"error: {exc}"

        data_root = get_settings().data_root
        checks["data_root"] = "ok" if data_root.is_dir() else f"missing: {data_root}"
        checks["status"] = "ok" if all(v == "ok" for v in checks.values()) else "degraded"
        return checks

    register = getattr(importlib.import_module("ee"), "register", None)
    if register is not None:
        register(app)

    return app


app = create_app()
