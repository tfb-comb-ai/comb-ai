from __future__ import annotations

import os
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url

ROOT = Path(__file__).resolve().parents[1]
_SKIP_REASON: str | None = None


def _source_url() -> str | None:
    if os.environ.get("ASSISTANT_DATABASE_URL"):
        return os.environ["ASSISTANT_DATABASE_URL"]
    env = ROOT.parent / "backend" / ".env"
    if env.is_file():
        from dotenv import dotenv_values

        return dotenv_values(env).get("DATABASE_URL")
    return None


def _prepare_database() -> str | None:
    global _SKIP_REASON
    raw = _source_url()
    if not raw:
        _SKIP_REASON = "没有可用的数据库地址（ASSISTANT_DATABASE_URL 或 backend/.env）"
        return None
    url = make_url(raw)
    name = url.database or "postgres"
    test_name = name if name.endswith("_assistant_test") else f"{name}_assistant_test"
    admin = create_engine(url.set(database="postgres"), isolation_level="AUTOCOMMIT")
    try:
        with admin.connect() as conn:
            exists = conn.execute(
                text("SELECT 1 FROM pg_database WHERE datname = :n"), {"n": test_name}
            ).scalar()
            if not exists:
                conn.execute(text(f'CREATE DATABASE "{test_name}"'))
    except Exception as exc:
        _SKIP_REASON = f"连不上测试数据库：{exc}"
        return None
    finally:
        admin.dispose()
    test_url = url.set(database=test_name).render_as_string(hide_password=False)
    os.environ["ASSISTANT_DATABASE_URL"] = test_url
    from shuzi_assistant.config import get_settings

    get_settings.cache_clear()
    command.upgrade(Config(str(ROOT / "alembic.ini")), "head")
    return test_url


TEST_URL = _prepare_database()
if TEST_URL is None:
    print(f"⚠️  助手服务的集成用例将跳过：{_SKIP_REASON}")


def pytest_collection_modifyitems(config, items):
    if TEST_URL is not None:
        return
    skip = pytest.mark.skip(reason=_SKIP_REASON or "没有测试数据库")
    for item in items:
        if "integration" in item.keywords:
            item.add_marker(skip)


@pytest.fixture
def clean_database():

    assert TEST_URL is not None
    engine = create_engine(TEST_URL)
    with engine.begin() as conn:
        conn.execute(
            text(
                "TRUNCATE assistant.session, assistant.prompt_layer, assistant.config_audit, "
                "assistant.skill, assistant.capability, assistant.setting, "
                "assistant.admin_access_log, assistant.model_setting, assistant.connection, "
                "assistant.eval_case, assistant.eval_run, assistant.share, assistant.memory, "
                "assistant.memory_notice, assistant.page_component, assistant.page_template CASCADE"
            )
        )
    engine.dispose()
    return TEST_URL


@pytest.fixture
async def db(clean_database):
    from shuzi_assistant.db import Database

    database = Database(clean_database)
    yield database
    await database.dispose()


@pytest.fixture(autouse=True)
def _no_leftover_error_logs():

    from shuzi_assistant import error_log

    with error_log._queue.mutex:
        error_log._queue.queue.clear()
    yield


_ADMIN_ROUTES = {
    "test_admin_memories",
    "test_admin_review",
    "test_attachments_chat",
    "test_chat_options",
    "test_eval_cases",
    "test_eval_runs",
    "test_feedback",
    "test_files",
    "test_memories_api",
    "test_tenant_isolation",
    "test_tool_errors",
}


@pytest.fixture(autouse=True)
def _assistant_admin_licensed(request, monkeypatch):

    try:
        from shuzi_assistant.ee import license
    except ImportError:
        if request.path.stem not in _ADMIN_ROUTES:
            return

        from shuzi_assistant import app as app_module
        from shuzi_assistant.routes import admin

        real = app_module._register_ee

        def register(app):
            real(app)
            app.include_router(admin.router)

        monkeypatch.setattr(app_module, "_register_ee", register)
        return

    async def _yes(_http, _principal, _feature):
        return True

    monkeypatch.setattr(license, "entitled", _yes)
