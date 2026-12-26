from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

MIN_SIGNING_KEY_BYTES = 32

PLACEHOLDER_PREFIX = "CHANGE_ME"
_OLD_PLACEHOLDERS = {"dev-only-change-me"}
_KEY_HINT = (
    "生成：openssl rand -hex 32"
    '（或 python -c "import secrets; print(secrets.token_hex(32))"），填进 backend/.env'
)


def _env_file() -> str | None:

    return None if os.environ.get("SHUZI_TEST_MODE") else ".env"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=_env_file(), env_file_encoding="utf-8", extra="ignore"
    )

    database_url: str = Field(
        default="postgresql+psycopg://shuzi:shuzi@localhost:55432/shuzi",
        alias="DATABASE_URL",
    )

    data_root: Path = Field(default=Path("./data"), alias="DATA_ROOT")

    export_root: Path = Field(default=Path("./exports"), alias="EXPORT_ROOT")

    export_ttl_hours: int = Field(default=720, ge=1, le=720, alias="EXPORT_TTL_HOURS")

    credential_keep_versions: int = Field(default=5, ge=1, le=100, alias="CREDENTIAL_KEEP_VERSIONS")

    orphan_asset_purge_max: int | None = Field(
        default=None, ge=1, le=100000, alias="ORPHAN_ASSET_PURGE_MAX"
    )
    credential_keep_days: int = Field(default=180, ge=1, le=3650, alias="CREDENTIAL_KEEP_DAYS")

    console_base_url: str = Field(default="", alias="CONSOLE_BASE_URL")

    doubao_app_id: str = Field(default="", max_length=64, alias="DOUBAO_APP_ID")

    doubao_app_callback_ips: str = Field(default="", alias="DOUBAO_APP_CALLBACK_IPS")

    alert_watch_seconds: int = Field(default=30, ge=0, le=3600, alias="ALERT_WATCH_SECONDS")

    pg_port_queries_per_minute: int = Field(
        default=600, ge=1, le=1_000_000, alias="PG_PORT_QUERIES_PER_MINUTE"
    )

    smtp_host: str = Field(default="", alias="SMTP_HOST")
    smtp_port: int = Field(default=587, ge=1, le=65535, alias="SMTP_PORT")
    smtp_user: str = Field(default="", alias="SMTP_USER")

    smtp_password: str = Field(default="", alias="SMTP_PASSWORD")
    smtp_from: str = Field(default="", alias="SMTP_FROM")

    smtp_security: str = Field(default="starttls", alias="SMTP_SECURITY")

    plugin_root: Path = Field(default=Path("./plugins"), alias="PLUGIN_ROOT")

    code_store_root: Path = Field(default=Path("./code"), alias="CODE_STORE_ROOT")

    code_store_url: str = Field(default="", alias="CODE_STORE_URL")

    code_encryption_keys: str = Field(default="", alias="CODE_ENCRYPTION_KEYS")

    code_kms_key_id: str = Field(default="", alias="CODE_KMS_KEY_ID")
    code_kms_region: str = Field(default="", alias="CODE_KMS_REGION")
    code_kms_endpoint: str = Field(default="", alias="CODE_KMS_ENDPOINT")

    plugin_python: str = Field(default="", alias="PLUGIN_PYTHON")

    assistant_url: str = Field(default="", alias="ASSISTANT_URL")
    cube_url: str = Field(default="http://127.0.0.1:4000", alias="CUBE_URL")

    cube_urls_raw: str = Field(default="", alias="CUBE_URLS")
    cube_api_secret: str = Field(default="", alias="CUBEJS_API_SECRET", repr=False)
    cube_snapshot_database_url: str = Field(
        default="", alias="CUBE_SNAPSHOT_DATABASE_URL", repr=False
    )
    cube_snapshot_reader: str = Field(default="cube_reader", alias="CUBE_SNAPSHOT_READER")

    cubestore_url: str = Field(default="", alias="CUBESTORE_URL")
    cube_timeout_seconds: float = Field(default=60, ge=1, le=600, alias="CUBE_TIMEOUT_SECONDS")

    cube_node_db_url: str = Field(default="", alias="CUBE_NODE_DB_URL", repr=False)
    public_api_url: str = Field(default="", alias="SHUZI_PUBLIC_API_URL")

    cube_sql_public_endpoint: str = Field(
        default="", alias="CUBE_SQL_PUBLIC_ENDPOINT", pattern=r"^([A-Za-z0-9.-]+:[0-9]{1,5})?$"
    )

    cube_agent_secret: str = Field(default="", alias="CUBE_AGENT_SECRET", repr=False)

    cube_image_mirror: str = Field(default="", alias="CUBE_IMAGE_MIRROR")

    cube_agent_image: str = Field(default="", alias="CUBE_AGENT_IMAGE")

    revision: str = Field(default="", alias="SHUZI_REVISION")
    release_version: str = Field(default="", alias="SHUZI_VERSION")
    built_at: str = Field(default="", alias="SHUZI_BUILT_AT")

    oracle_client_dir: str = Field(default="", alias="SHUZI_ORACLE_CLIENT_DIR")

    jwt_signing_keys: str = Field(default="", alias="JWT_SIGNING_KEYS")
    jwt_access_ttl_seconds: int = Field(default=3600, alias="JWT_ACCESS_TTL_SECONDS")

    jwt_refresh_ttl_seconds: int = Field(default=2_592_000, alias="JWT_REFRESH_TTL_SECONDS")
    secret_encryption_key: str = Field(default="", alias="SECRET_ENCRYPTION_KEY")

    assistant_secret_key: str = Field(default="", alias="ASSISTANT_SECRET_KEY")

    log_level: str = Field(default="INFO", alias="LOG_LEVEL")

    log_file: str = Field(default="", alias="LOG_FILE")

    log_root: str = Field(default="", alias="LOG_ROOT")
    dev_skip_auth: bool = Field(default=False, alias="DEV_SKIP_AUTH")

    dev_endpoints: bool = Field(default=False, alias="DEV_ENDPOINTS")

    demo_mode: bool = Field(default=False, alias="DEMO_MODE")
    demo_allow_with_auth: bool = Field(default=False, alias="DEMO_ALLOW_WITH_AUTH")

    demo_credentials_file: Path = Field(
        default=Path("~/.local/state/shuzi-demo/credentials.json"), alias="DEMO_CREDENTIALS_FILE"
    )

    flow_node_max_rows: int = Field(
        default=1_000_000, ge=1_000, le=50_000_000, alias="FLOW_NODE_MAX_ROWS"
    )

    flow_spool_min_free_mb: int = Field(
        default=1024, ge=0, le=1_048_576, alias="FLOW_SPOOL_MIN_FREE_MB"
    )

    flow_response_max_bytes: int = Field(
        default=64 * 1024 * 1024,
        ge=1024 * 1024,
        le=4 * 1024 * 1024 * 1024,
        alias="FLOW_RESPONSE_MAX_BYTES",
    )

    collection_build_timeout_seconds: int = Field(
        default=7200, ge=1, le=604_800, alias="COLLECTION_BUILD_TIMEOUT_SECONDS"
    )

    collection_follow_timeout_seconds: int = Field(
        default=7200, ge=1, le=604_800, alias="COLLECTION_FOLLOW_TIMEOUT_SECONDS"
    )

    collection_preview_timeout_seconds: int = Field(
        default=600, ge=1, le=604_800, alias="COLLECTION_PREVIEW_TIMEOUT_SECONDS"
    )

    collection_preview_max_rows: int = Field(
        default=5_000, ge=0, le=100_000_000, alias="COLLECTION_PREVIEW_MAX_ROWS"
    )
    collection_preview_workers: int = Field(
        default=2, ge=2, le=32, alias="COLLECTION_PREVIEW_WORKERS"
    )

    collection_spill_min_free_mb: int = Field(
        default=1024, ge=0, le=1_048_576, alias="COLLECTION_SPILL_MIN_FREE_MB"
    )

    collection_build_workers: int = Field(default=2, ge=1, le=32, alias="COLLECTION_BUILD_WORKERS")

    max_concurrent_runs: int = Field(default=4, ge=1, le=32, alias="MAX_CONCURRENT_RUNS")

    tenant_max_builds: int = Field(default=0, ge=0, le=32, alias="TENANT_MAX_BUILDS")
    tenant_max_runs: int = Field(default=0, ge=0, le=32, alias="TENANT_MAX_RUNS")

    @property
    def cube_urls(self) -> list[str]:
        listed = [u.strip().rstrip("/") for u in self.cube_urls_raw.split(",") if u.strip()]
        return listed or [self.cube_url.rstrip("/")]

    @field_validator("jwt_signing_keys")
    @classmethod
    def _strong_keys(cls, v: str) -> str:

        keys = [k.strip() for k in v.split(",") if k.strip()]
        if not keys:
            raise ValueError(f"JWT_SIGNING_KEYS 未设置。{_KEY_HINT}")
        if any(k.startswith(PLACEHOLDER_PREFIX) or k in _OLD_PLACEHOLDERS for k in keys):
            raise ValueError(f"JWT_SIGNING_KEYS 仍是示例占位值，必须替换。{_KEY_HINT}")
        if any(len(k.encode()) < MIN_SIGNING_KEY_BYTES for k in keys):
            raise ValueError(f"JWT 签名密钥至少需要 {MIN_SIGNING_KEY_BYTES} 字节。{_KEY_HINT}")
        return v

    @model_validator(mode="after")
    def _check_demo_mode(self) -> Settings:
        if self.demo_mode and not self.dev_skip_auth and not self.demo_allow_with_auth:
            raise ValueError(
                "DEMO_MODE=true 会往库里写假数据，只允许在开发免登录（DEV_SKIP_AUTH=true）"
                "下开启；有登录的环境（预发布 / 演示站）要同时设 DEMO_ALLOW_WITH_AUTH=true "
                "确认，生产环境不要开"
            )
        return self

    @property
    def signing_keys(self) -> list[str]:

        return [k.strip() for k in self.jwt_signing_keys.split(",") if k.strip()]


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
