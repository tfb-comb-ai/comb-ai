from __future__ import annotations

from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text

from shuzi_assistant.config import get_settings
from shuzi_assistant.search_index import ensure_search_indexes, trgm_schema
from shuzi_assistant.secrets import Cipher, mask_url

HERE = Path(__file__).resolve().parent


def upgrade_database(url: str) -> bool:

    config = Config(str(HERE.parent / "alembic.ini"))
    config.set_main_option("script_location", str(HERE / "migrations"))
    config.attributes["url"] = url
    command.upgrade(config, "head")

    engine = create_engine(url)
    try:
        with engine.begin() as conn:
            return ensure_search_indexes(conn)
    finally:
        engine.dispose()


def read_target(bootstrap_url: str, secret_key: str) -> str | None:

    engine = create_engine(bootstrap_url)
    try:
        with engine.connect() as conn:
            if not conn.execute(
                text("select to_regclass('assistant.connection') is not null")
            ).scalar():
                return None
            token = conn.execute(
                text("select target_url_enc from assistant.connection where id = 1")
            ).scalar()
    finally:
        engine.dispose()
    return Cipher(secret_key).decrypt(token) if token else None


def upgrade_all(bootstrap_url: str, secret_key: str) -> list[str]:

    upgrade_database(bootstrap_url)
    target = read_target(bootstrap_url, secret_key)
    if target is None:
        return [bootstrap_url]
    upgrade_database(target)
    return [bootstrap_url, target]


def _indexed(url: str) -> bool:
    engine = create_engine(url)
    try:
        with engine.connect() as conn:
            return trgm_schema(conn) is not None
    finally:
        engine.dispose()


def main() -> None:
    settings = get_settings()
    for url in upgrade_all(settings.database_url, settings.secret_key):
        print(f"✅ 助手库已迁移到最新：{mask_url(url)}")
        if not _indexed(url):
            print(
                "  ⚠️ pg_trgm 用不了，会话搜索不走索引（功能不受影响）。要加速：给助手账号这个库的"
                " CREATE 权限（下次启动自己装 pg_trgm），或管理员 CREATE EXTENSION pg_trgm 并给它"
                "扩展所在 schema 的 USAGE；下次启动自动建索引"
            )


if __name__ == "__main__":
    main()
