from __future__ import annotations

from datetime import date, datetime
from functools import lru_cache
from zoneinfo import ZoneInfo

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="ASSISTANT_", env_file=".env", extra="ignore")

    platform_url: str = "http://127.0.0.1:8000"

    database_url: str = "postgresql+psycopg://shuzi:shuzi@127.0.0.1:5432/shuzi"

    secret_key: str = ""

    migrate_wait_seconds: float = 10.0

    pointer_retry_seconds: float = 5.0

    file_events_max_seconds: float = 300.0

    console_base_url: str = ""

    mcp_allowed_origins: str = ""

    tool_result_limit: int = 30_000

    query_result_limit: int = 12_000

    query_replay_hours: int = 24

    query_replay_limit: int = 4_000

    compact_threshold: float = 0.8
    keep_recent: int = 6
    summary_limit: int = 6000

    max_tool_rounds: int = 40

    page_status_wait: float = 20.0

    attachment_session_bytes: int = 200 * 1024 * 1024

    office_owner_bytes: int = 500 * 1024 * 1024

    retention_interval_seconds: int = 3600

    timezone: str = "Asia/Shanghai"

    fixed_today: date | None = None

    log_level: str = "INFO"
    log_file: str = ""

    craft_exec_socket: str = ""
    craft_exec_cli_dir: str = ""
    craft_exec_timeout_seconds: float = 60.0
    craft_exec_memory_mb: int = 2048
    craft_exec_concurrency: int = 2

    deck_node: str = ""
    deck_builder_dir: str = ""

    deck_model_images: int = 4

    def today(self) -> date:

        return self.fixed_today or datetime.now(ZoneInfo(self.timezone)).date()


@lru_cache
def get_settings() -> Settings:
    return Settings()
