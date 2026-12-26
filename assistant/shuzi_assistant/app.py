from __future__ import annotations

import asyncio
import importlib
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager

from fastapi import FastAPI, Response
from fastapi.responses import JSONResponse
from pydantic_ai.models import Model

from shuzi_assistant import error_log, eval_runner
from shuzi_assistant.agent import make_model, make_summarizer
from shuzi_assistant.auth import Principal
from shuzi_assistant.compaction import Summarizer
from shuzi_assistant.config import Settings, get_settings
from shuzi_assistant.connection import retry_until_ready, settle
from shuzi_assistant.db import Database
from shuzi_assistant.deck_tools import deck_runner_of
from shuzi_assistant.errors import register_error_handlers
from shuzi_assistant.exec_slots import ExecSlots
from shuzi_assistant.logs import configure as configure_logging
from shuzi_assistant.maintenance import Maintenance, MaintenanceGate
from shuzi_assistant.office_craft import CraftExecutor
from shuzi_assistant.office_presence import Hub, PgBus
from shuzi_assistant.page_status import StatusBoard
from shuzi_assistant.platform import PlatformClient
from shuzi_assistant.retention import run_forever
from shuzi_assistant.routes import artifacts, attachments, chat, database, options, sessions, shares
from shuzi_assistant.routes import components as component_routes
from shuzi_assistant.routes import config as config_routes
from shuzi_assistant.routes import deck_previews as deck_preview_routes
from shuzi_assistant.routes import error_logs as error_log_routes
from shuzi_assistant.routes import file_events as file_event_routes
from shuzi_assistant.routes import files as file_routes
from shuzi_assistant.routes import memories as memory_routes
from shuzi_assistant.routes import my_artifacts as my_artifact_routes
from shuzi_assistant.routes import office_ai as office_ai_routes
from shuzi_assistant.routes import office_mcp as office_mcp_routes
from shuzi_assistant.routes import page_library as page_library_routes
from shuzi_assistant.routes import skills as skill_routes
from shuzi_assistant.secrets import Cipher
from shuzi_assistant.streams import ActiveStreams


def _register_ee(app: FastAPI) -> None:

    try:
        module = importlib.import_module("shuzi_assistant.ee")
    except ModuleNotFoundError as exc:
        if exc.name not in ("shuzi_assistant.ee",):
            raise
        return
    register = getattr(module, "register", None)
    if callable(register):
        register(app)


def create_app(
    *,
    platform: PlatformClient | None = None,
    db: Database | None = None,
    model_factory: Callable[[Principal, str | None], Model] | None = None,
    summarizer: Callable[[Principal, str | None], Summarizer] | None = None,
    settings: Settings | None = None,
) -> FastAPI:

    config = settings or get_settings()
    owned_platform = platform is None

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:

        configure_logging(config.log_level, config.log_file)

        retry = (
            asyncio.create_task(
                retry_until_ready(app.state.db, app.state.cipher, config.pointer_retry_seconds)
            )
            if await settle(app.state.db, app.state.cipher)
            else None
        )
        if not app.state.db.error:
            await eval_runner.fail_interrupted(app.state.db)
        sweeper = (
            asyncio.create_task(run_forever(app.state.db, config.retention_interval_seconds))
            if config.retention_interval_seconds > 0
            else None
        )

        drainer = asyncio.create_task(error_log.drain(app.state.db))

        hub = app.state.office_hub
        bus = PgBus(app.state.db, hub.receive, hub.reconnected)
        await hub.start(bus)
        bus.start()
        deck_runner_of(app.state).refresh()
        yield
        await deck_runner_of(app.state).aclose()
        await hub.aclose()
        await bus.aclose()

        for task in list(app.state.eval_tasks):
            task.cancel()
        await asyncio.gather(*app.state.eval_tasks, return_exceptions=True)

        await app.state.streams.aclose()
        for task in (sweeper, retry, drainer):
            if task is not None:
                task.cancel()
        if owned_platform:
            await app.state.platform.aclose()
        await app.state.db.dispose()

    app = FastAPI(title="梳子 AI 助手服务", lifespan=lifespan)
    app.state.settings = config
    app.state.platform = platform or PlatformClient(config.platform_url)
    app.state.db = db or Database(config.database_url)
    app.state.cipher = Cipher(config.secret_key)
    app.state.office_hub = Hub(app.state.db)

    app.state.exec_slots = ExecSlots(config.craft_exec_concurrency)
    app.state.craft_executor = CraftExecutor(config, app.state.exec_slots.edit())
    app.state.page_status = StatusBoard()

    def default_factory(p: Principal, model_id: str | None = None) -> Model:
        return make_model(config.platform_url, p, model_id, secret_key=config.secret_key)

    app.state.model_factory = model_factory or default_factory
    app.state.summarizer = summarizer or make_summarizer(app.state.model_factory)
    app.state.eval_lock = asyncio.Lock()
    app.state.eval_tasks = set()
    app.state.maintenance = Maintenance()
    app.state.streams = ActiveStreams(app.state.maintenance)
    app.add_middleware(MaintenanceGate, state=app.state.maintenance)
    register_error_handlers(app)
    app.include_router(chat.router)
    app.include_router(options.router)
    app.include_router(sessions.router)
    app.include_router(shares.router)
    app.include_router(artifacts.router)
    app.include_router(my_artifact_routes.router)
    app.include_router(attachments.router)
    app.include_router(file_routes.router)
    app.include_router(deck_preview_routes.router)
    app.include_router(file_event_routes.router)
    app.include_router(office_ai_routes.router)
    app.include_router(office_mcp_routes.router)
    app.include_router(office_mcp_routes.alias)
    app.include_router(config_routes.router)
    app.include_router(skill_routes.router)
    app.include_router(memory_routes.router)
    app.include_router(component_routes.router)
    app.include_router(page_library_routes.router)

    app.include_router(database.router)

    app.include_router(error_log_routes.router)
    _register_ee(app)

    @app.get("/healthz")
    def healthz() -> Response:
        if app.state.db.error:
            return JSONResponse({"ok": False, "database": "unreachable"}, status_code=503)
        return JSONResponse({"ok": True})

    return app
