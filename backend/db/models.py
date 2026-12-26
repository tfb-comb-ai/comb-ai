from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Literal

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Identity,
    Index,
    Integer,
    LargeBinary,
    SmallInteger,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, column_property, mapped_column, relationship


class Recyclable:
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class Base(DeclarativeBase):
    pass


def _uuid() -> str:
    return str(uuid.uuid4())


def _now_column() -> Mapped[datetime]:
    return mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class DataConnection(Recyclable, Base):
    __tablename__ = "data_connection"

    tenant_id: Mapped[str] = mapped_column(
        String(64), nullable=False, default="default", server_default="default", index=True
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)

    code: Mapped[str] = mapped_column(
        String(64),
        nullable=False,
        default=lambda ctx: ctx.get_current_parameters()["id"],
        server_default="",
    )
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    kind: Mapped[str] = mapped_column(String(32), nullable=False)
    dsn: Mapped[str] = mapped_column(Text, nullable=False)
    default_schema: Mapped[str] = mapped_column(String(128), nullable=False, default="")

    read_only: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)

    direct_query: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )

    query_timeout: Mapped[int] = mapped_column(
        Integer, nullable=False, default=30, server_default="30"
    )

    ssh: Mapped[dict | None] = mapped_column(JSONB)
    tls: Mapped[dict | None] = mapped_column(JSONB)

    last_checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_check_ok: Mapped[bool | None] = mapped_column(Boolean)
    last_check_error: Mapped[str] = mapped_column(Text, nullable=False, default="")
    created_at: Mapped[datetime] = _now_column()
    updated_at: Mapped[datetime] = _now_column()

    space_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("workspace.id", ondelete="SET NULL", name="fk_data_connection_space")
    )

    __table_args__ = (
        CheckConstraint(
            "kind IN ('postgresql','mysql','oracle','sqlserver','kingbase','tidb','clickhouse',"
            "'doris','starrocks','duckdb','hive','spark','impala')",
            name="ck_data_connection_kind",
        ),
        Index("ix_data_connection_space", "space_id"),
        Index(
            "uq_data_connection_code",
            "tenant_id",
            text("coalesce(space_id, '')"),
            "code",
            unique=True,
        ),
    )


class TableAsset(Recyclable, Base):
    __tablename__ = "table_asset"

    localizations: Mapped[dict] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )

    tenant_id: Mapped[str] = mapped_column(
        String(64), nullable=False, default="default", server_default="default", index=True
    )
    folder_id: Mapped[str | None] = mapped_column(String(64))
    tags: Mapped[list] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    owner_id: Mapped[str | None] = mapped_column(String(64))

    space_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("workspace.id", ondelete="SET NULL")
    )

    origin: Mapped[str] = mapped_column(
        String(16), nullable=False, default="shared", server_default="shared"
    )

    owner_dataset_id: Mapped[str | None] = mapped_column(String(128))

    code_managed: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )

    environment_id: Mapped[str | None] = mapped_column(String(36), index=True)

    uploads_allowed: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    created_by: Mapped[str] = mapped_column(
        String(64), nullable=False, default="system", server_default="system"
    )
    updated_by: Mapped[str] = mapped_column(
        String(64), nullable=False, default="system", server_default="system"
    )
    revision: Mapped[int] = mapped_column(Integer, nullable=False, default=1, server_default="1")

    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")

    knowledge: Mapped[str] = mapped_column(
        Text, nullable=False, default="", server_default=text("''")
    )
    value_labels: Mapped[dict] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    table_name: Mapped[str] = mapped_column(String(128), nullable=False)
    primary_key: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    columns: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    retention: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = _now_column()
    updated_at: Mapped[datetime] = _now_column()


class SyncRun(Base):
    __tablename__ = "sync_run"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    source_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("table_asset.id", ondelete="CASCADE"), nullable=False
    )
    started_at: Mapped[datetime] = _now_column()
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    status: Mapped[str] = mapped_column(String(16), nullable=False)
    rows_fetched: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    rows_written: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    version_id: Mapped[str | None] = mapped_column(String(32))
    error: Mapped[str | None] = mapped_column(Text)

    trigger_type: Mapped[str] = mapped_column(String(16), nullable=False, default="schedule")

    __table_args__ = (
        CheckConstraint(
            "status IN ('running','success','failed','skipped')", name="ck_sync_run_status"
        ),
        CheckConstraint(
            "trigger_type IN ('schedule','manual','resync')", name="ck_sync_run_trigger"
        ),
        Index("ix_sync_run_source_started", "source_id", "started_at"),
    )


class DataVersion(Recyclable, Base):
    __tablename__ = "data_version"

    tenant_id: Mapped[str] = mapped_column(
        String(64), nullable=False, default="default", server_default="default", index=True
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    source_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("table_asset.id", ondelete="CASCADE"), nullable=False
    )
    version_id: Mapped[str] = mapped_column(String(32), nullable=False)
    path: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="building")
    row_counts: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    is_current: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_at: Mapped[datetime] = _now_column()
    expired_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    __table_args__ = (
        UniqueConstraint("source_id", "version_id", name="uq_data_version_source_version"),
        CheckConstraint(
            "status IN ('building','ready','failed','expired')", name="ck_data_version_status"
        ),
        Index(
            "uq_data_version_current",
            "source_id",
            unique=True,
            postgresql_where=text("is_current"),
        ),
        Index("ix_data_version_source_created", "source_id", "created_at"),
    )


class ExportJobRecord(Base):
    __tablename__ = "export_job"

    locale: Mapped[str | None] = mapped_column(String(16))

    headers: Mapped[dict] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)

    kind: Mapped[str] = mapped_column(
        String(32), nullable=False, default="query", server_default="query"
    )

    title: Mapped[str] = mapped_column(String(300), nullable=False, default="", server_default="")

    request: Mapped[dict] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )

    query: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    format: Mapped[str] = mapped_column(String(16), nullable=False)

    content: Mapped[bytes | None] = mapped_column(LargeBinary, nullable=True)
    size_bytes: Mapped[int | None] = mapped_column(BigInteger, nullable=True)

    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    status: Mapped[str] = mapped_column(
        String(16), nullable=False, default="pending", server_default=text("'pending'")
    )

    cancel_requested: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    idempotency_key: Mapped[str | None] = mapped_column(String(200), nullable=True)
    tenant_id: Mapped[str] = mapped_column(
        String(64), nullable=False, default="default", server_default="default", index=True
    )
    actor_type: Mapped[str] = mapped_column(
        String(16), nullable=False, default="user", server_default="user"
    )
    requested_by: Mapped[str | None] = mapped_column(String(200), nullable=True)
    auth_version: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )

    version_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    row_count: Mapped[int | None] = mapped_column(Integer, nullable=True)

    file_name: Mapped[str | None] = mapped_column(String(200), nullable=True)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = _now_column()
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    __table_args__ = (
        Index(
            "uq_export_job_idempotency",
            "tenant_id",
            "actor_type",
            "requested_by",
            "idempotency_key",
            unique=True,
            postgresql_where=text("idempotency_key IS NOT NULL"),
        ),
        Index("ix_export_job_status_created", "status", "created_at"),
        Index(
            "ix_export_job_owner_created", "tenant_id", "actor_type", "requested_by", "created_at"
        ),
    )


class OidcProvider(Base):
    __tablename__ = "oidc_provider"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)

    tenant_id: Mapped[str] = mapped_column(
        String(64), nullable=False, default="default", server_default="default", index=True
    )
    display_name: Mapped[str] = mapped_column(String(120), nullable=False)
    issuer: Mapped[str] = mapped_column(Text, nullable=False)
    client_id: Mapped[str] = mapped_column(Text, nullable=False)
    client_secret_enc: Mapped[str] = mapped_column(Text, nullable=False)
    scopes: Mapped[str] = mapped_column(String(400), nullable=False, default="openid email profile")
    claim_map: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)

    key_map: Mapped[dict] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )

    protocol: Mapped[str] = mapped_column(
        String(16), nullable=False, default="oidc", server_default="oidc"
    )

    endpoints: Mapped[dict] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )

    match: Mapped[dict] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )

    match_linked: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)

    auto_provision: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )

    open_signup: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    created_at: Mapped[datetime] = _now_column()


class SsoPendingClaim(Base):
    __tablename__ = "sso_pending_claim"
    __table_args__ = (
        UniqueConstraint("provider_id", "subject", name="uq_sso_pending_provider_subject"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    tenant_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    provider_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("oidc_provider.id", ondelete="CASCADE"), nullable=False
    )
    issuer: Mapped[str] = mapped_column(Text, nullable=False)
    subject: Mapped[str] = mapped_column(String(255), nullable=False)
    display_name: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    email: Mapped[str] = mapped_column(String(320), nullable=False, default="")
    match_value: Mapped[str] = mapped_column(String(320), nullable=False, default="")
    reason: Mapped[str] = mapped_column(String(64), nullable=False)
    message: Mapped[str] = mapped_column(Text, nullable=False, default="")
    candidates: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=1)

    status: Mapped[str] = mapped_column(String(16), nullable=False, default="pending")
    resolved_by: Mapped[str | None] = mapped_column(String(64))
    resolved_user_id: Mapped[str | None] = mapped_column(String(36))
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = _now_column()
    updated_at: Mapped[datetime] = _now_column()


class AppUser(Base):
    __tablename__ = "app_user"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    tenant_id: Mapped[str] = mapped_column(
        String(64), nullable=False, default="default", server_default="default", index=True
    )

    code: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    email: Mapped[str | None] = mapped_column(String(320))
    email_verified: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    display_name: Mapped[str | None] = mapped_column(String(200))
    role: Mapped[str] = mapped_column(String(16), nullable=False, default="viewer")
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    locale: Mapped[str | None] = mapped_column(String(16))

    page_open_mode: Mapped[str] = mapped_column(
        String(16), nullable=False, default="app_tabs", server_default="app_tabs"
    )

    remark: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")

    password_hash: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")

    self_signup: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )

    auth_version: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )
    created_at: Mapped[datetime] = _now_column()
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    source_provider_id: Mapped[str | None] = mapped_column(String(64))

    external_id: Mapped[str | None] = mapped_column(String(128))

    manual_keys: Mapped[dict] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )

    manager_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("app_user.id", ondelete="SET NULL"), index=True
    )
    manager_external_id: Mapped[str | None] = mapped_column(String(128))
    manager_manual: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )

    __table_args__ = (
        CheckConstraint("role IN ('admin','viewer')", name="ck_app_user_role"),
        Index(
            "uq_app_user_external",
            "tenant_id",
            "source_provider_id",
            "external_id",
            unique=True,
            postgresql_where=text("external_id IS NOT NULL"),
        ),
        CheckConstraint(
            "locale IS NULL OR locale IN ('zh-CN','en','ja','ko','fr','de','es','pt-BR')",
            name="ck_app_user_locale",
        ),
        CheckConstraint(
            "page_open_mode IN ('app_tabs','browser_tabs')", name="ck_app_user_page_open_mode"
        ),
        Index("ix_app_user_email", "email"),
        Index(
            "uq_app_user_code",
            "tenant_id",
            "code",
            unique=True,
            postgresql_where=text("code <> ''"),
        ),
    )


class UserIdentity(Base):
    __tablename__ = "user_identity"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    tenant_id: Mapped[str] = mapped_column(
        String(64), nullable=False, default="default", server_default="default", index=True
    )
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("app_user.id", ondelete="CASCADE"), nullable=False, index=True
    )

    provider_id: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    issuer: Mapped[str] = mapped_column(Text, nullable=False)
    subject: Mapped[str] = mapped_column(String(255), nullable=False)
    email: Mapped[str] = mapped_column(String(320), nullable=False, default="", server_default="")
    linked_at: Mapped[datetime] = _now_column()

    keys: Mapped[dict] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )

    __table_args__ = (
        UniqueConstraint("issuer", "subject", name="uq_user_identity_issuer_subject"),
        Index("ix_user_identity_user", "user_id", "provider_id"),
    )


class IdentityKey(Base):
    __tablename__ = "identity_key"

    tenant_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    is_default: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    created_by: Mapped[str] = mapped_column(String(64), nullable=False)
    updated_by: Mapped[str] = mapped_column(String(64), nullable=False)
    created_at: Mapped[datetime] = _now_column()
    updated_at: Mapped[datetime] = _now_column()

    __table_args__ = (
        Index(
            "uq_identity_key_default",
            "tenant_id",
            unique=True,
            postgresql_where=text("is_default"),
        ),
    )


class UserToken(Base):
    __tablename__ = "user_token"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    tenant_id: Mapped[str] = mapped_column(
        String(64), nullable=False, default="default", server_default="default", index=True
    )
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("app_user.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    token_hash: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)

    prefix: Mapped[str] = mapped_column(String(16), nullable=False, default="", server_default="")
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)

    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = _now_column()
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    scopes: Mapped[list[str] | None] = mapped_column(JSONB)


class RevokedRefreshToken(Base):
    __tablename__ = "revoked_refresh_token"

    jti: Mapped[str] = mapped_column(String(64), primary_key=True)
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, index=True
    )


class AuthAttempt(Base):
    __tablename__ = "auth_attempt"
    __table_args__ = (Index("ix_auth_attempt_key_created_at", "key", "created_at"),)

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    key: Mapped[str] = mapped_column(String(320), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), index=True
    )


class ApiClient(Base):
    __tablename__ = "api_client"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    client_id: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    client_secret_hash: Mapped[str] = mapped_column(Text, nullable=False)
    scopes: Mapped[str] = mapped_column(String(400), nullable=False, default="query:read")
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = _now_column()
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class SystemOutboundPolicy(Base):
    __tablename__ = "system_outbound_policy"
    __table_args__ = (CheckConstraint("id = 1", name="ck_system_outbound_policy_singleton"),)

    id: Mapped[int] = mapped_column(SmallInteger, primary_key=True, autoincrement=False, default=1)
    site_rules: Mapped[list[str]] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    ip_rules: Mapped[list[str]] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    updated_by: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    updated_at: Mapped[datetime] = _now_column()


class SystemTimezone(Base):
    __tablename__ = "system_timezone"
    __table_args__ = (CheckConstraint("id = 1", name="ck_system_timezone_singleton"),)

    id: Mapped[int] = mapped_column(SmallInteger, primary_key=True, autoincrement=False, default=1)
    timezone: Mapped[str] = mapped_column(
        String(64), nullable=False, default="Asia/Shanghai", server_default="Asia/Shanghai"
    )
    updated_by: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    updated_at: Mapped[datetime] = _now_column()


class SystemLicense(Base):
    __tablename__ = "system_license"
    __table_args__ = (CheckConstraint("id = 1", name="ck_system_license_singleton"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, default=1)
    license_code: Mapped[str | None] = mapped_column(Text, nullable=True)
    max_seen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    updated_by: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    updated_at: Mapped[datetime] = _now_column()


class SystemBranding(Base):
    __tablename__ = "system_branding"
    __table_args__ = (
        CheckConstraint("id = 1", name="ck_system_branding_singleton"),
        CheckConstraint(
            "logo IN ('comb', 'seal', 'shuzi', 'custom')", name="ck_system_branding_logo"
        ),
        CheckConstraint(
            "logo <> 'custom' OR custom_image IS NOT NULL", name="ck_system_branding_custom_image"
        ),
    )

    id: Mapped[int] = mapped_column(SmallInteger, primary_key=True, autoincrement=False, default=1)
    logo: Mapped[str] = mapped_column(
        String(16), nullable=False, default="comb", server_default="comb"
    )
    custom_image: Mapped[bytes | None] = mapped_column(LargeBinary, nullable=True)
    custom_content_type: Mapped[str | None] = mapped_column(String(32), nullable=True)
    custom_version: Mapped[str | None] = mapped_column(String(16), nullable=True)
    updated_by: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    updated_at: Mapped[datetime] = _now_column()


class AuditLog(Base):
    __tablename__ = "audit_log"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    actor_type: Mapped[str] = mapped_column(String(16), nullable=False)
    actor_id: Mapped[str | None] = mapped_column(String(64))
    action: Mapped[str] = mapped_column(String(64), nullable=False)
    resource: Mapped[str] = mapped_column(String(200), nullable=False)
    detail: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)

    occurred_at: Mapped[datetime] = _now_column()

    __table_args__ = (
        CheckConstraint("actor_type IN ('user','client','system')", name="ck_audit_actor_type"),
        Index("ix_audit_log_at", "occurred_at"),
    )


class QueryLog(Base):
    __tablename__ = "query_log"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    request_id: Mapped[str] = mapped_column(String(36), nullable=False)
    actor_type: Mapped[str] = mapped_column(String(16), nullable=False)
    actor_id: Mapped[str | None] = mapped_column(String(64))
    metrics: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    dimensions: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    version_id: Mapped[str | None] = mapped_column(String(64))
    row_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    duration_ms: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    occurred_at: Mapped[datetime] = _now_column()

    tenant_id: Mapped[str | None] = mapped_column(String(64))
    model_id: Mapped[str | None] = mapped_column(String(64))
    instance: Mapped[str | None] = mapped_column(String(200))
    kind: Mapped[str] = mapped_column(
        String(16), nullable=False, default="query", server_default="query"
    )
    status: Mapped[str] = mapped_column(
        String(16), nullable=False, default="ok", server_default="ok"
    )
    error: Mapped[str | None] = mapped_column(String(500))

    channel: Mapped[str | None] = mapped_column(String(16))

    __table_args__ = (
        Index("ix_query_log_at", "occurred_at"),
        Index("ix_query_log_tenant_at", "tenant_id", "occurred_at"),
        Index("ix_query_log_model_at", "model_id", "occurred_at"),
    )


class McpCallLog(Base):
    __tablename__ = "mcp_call_log"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    request_id: Mapped[str] = mapped_column(String(36), nullable=False)
    tenant_id: Mapped[str] = mapped_column(String(64), nullable=False)
    actor_type: Mapped[str] = mapped_column(String(16), nullable=False)
    actor_id: Mapped[str] = mapped_column(String(64), nullable=False)

    via: Mapped[str] = mapped_column(String(16), nullable=False)
    client_id: Mapped[str | None] = mapped_column(String(200))
    tool: Mapped[str] = mapped_column(String(64), nullable=False)
    model_id: Mapped[str | None] = mapped_column(String(64))
    view: Mapped[str | None] = mapped_column(String(128))

    space_id: Mapped[str | None] = mapped_column(String(64))

    status: Mapped[str] = mapped_column(String(16), nullable=False)
    error_code: Mapped[str | None] = mapped_column(String(32))
    error: Mapped[str | None] = mapped_column(String(500))
    rows: Mapped[int | None] = mapped_column(Integer)
    truncated: Mapped[bool | None] = mapped_column(Boolean)
    duration_ms: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    args_summary: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    occurred_at: Mapped[datetime] = _now_column()

    __table_args__ = (
        Index("ix_mcp_call_log_tenant_at", "tenant_id", "occurred_at"),
        Index("ix_mcp_call_log_actor_at", "tenant_id", "actor_id", "occurred_at"),
        Index("ix_mcp_call_log_model_at", "tenant_id", "model_id", "occurred_at"),
    )


class McpCallDetail(Base):
    __tablename__ = "mcp_call_detail"

    call_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("mcp_call_log.id", ondelete="CASCADE"), primary_key=True
    )
    tenant_id: Mapped[str] = mapped_column(String(64), nullable=False)
    arguments: Mapped[dict | list | None] = mapped_column(JSONB)
    arguments_truncated: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    result: Mapped[dict | list | None] = mapped_column(JSONB)
    result_truncated: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)


class SystemAiProvider(Base):
    __tablename__ = "system_ai_provider"
    __table_args__ = (CheckConstraint("id = 1", name="ck_system_ai_provider_singleton"),)

    id: Mapped[int] = mapped_column(SmallInteger, primary_key=True, autoincrement=False, default=1)

    default_model_id: Mapped[int | None] = mapped_column(Integer, nullable=True)

    daily_token_quota: Mapped[int | None] = mapped_column(BigInteger, nullable=True)

    mcp_disabled_tools: Mapped[list[str]] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )

    mcp_people_info: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )

    content_guard: Mapped[dict] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    updated_by: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    updated_at: Mapped[datetime] = _now_column()


class AiProvider(Base):
    __tablename__ = "ai_provider"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String(100), nullable=False, unique=True)
    base_url: Mapped[str] = mapped_column(String(500), nullable=False)
    kind: Mapped[Literal["openai", "newapi"]] = mapped_column(
        String(16), nullable=False, default="openai", server_default="openai"
    )
    api_format: Mapped[Literal["openai_chat", "anthropic"]] = mapped_column(
        String(32), nullable=False, default="openai_chat", server_default="openai_chat"
    )
    preset_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    api_key_enc: Mapped[str] = mapped_column(String(2000), nullable=False, default="")
    enabled: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=text("true")
    )
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    updated_by: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    updated_at: Mapped[datetime] = _now_column()

    models: Mapped[list[AiModel]] = relationship(
        back_populates="provider",
        order_by="(AiModel.sort_order, AiModel.id)",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )


class AiModel(Base):
    __tablename__ = "ai_model"
    __table_args__ = (UniqueConstraint("provider_id", "model", name="uq_ai_model_provider_model"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    provider_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("ai_provider.id", ondelete="CASCADE"), nullable=False
    )

    model: Mapped[str] = mapped_column(String(200), nullable=False)

    label: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    enabled: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=text("true")
    )

    context_window: Mapped[int] = mapped_column(
        Integer, nullable=False, default=128_000, server_default="128000"
    )
    max_output_tokens: Mapped[int] = mapped_column(
        Integer, nullable=False, default=8192, server_default="8192"
    )
    limits_mode: Mapped[Literal["auto", "manual"]] = mapped_column(
        String(16), nullable=False, default="manual", server_default="manual"
    )
    limits_source: Mapped[str] = mapped_column(
        String(200), nullable=False, default="", server_default=""
    )

    temperature: Mapped[float | None] = mapped_column(Float, nullable=True)
    visibility: Mapped[dict] = mapped_column(
        JSONB,
        nullable=False,
        default=lambda: {"roles": [], "user_ids": []},
        server_default=text('\'{"roles": [], "user_ids": []}\'::jsonb'),
    )
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")

    compat: Mapped[dict] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )

    price: Mapped[dict | None] = mapped_column(JSONB, nullable=True)

    thinking: Mapped[dict | None] = mapped_column(JSONB, nullable=True)

    input_modalities: Mapped[list[str]] = mapped_column(
        JSONB, nullable=False, default=lambda: ["text"], server_default=text("'[\"text\"]'::jsonb")
    )
    updated_by: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    updated_at: Mapped[datetime] = _now_column()

    provider: Mapped[AiProvider] = relationship(back_populates="models")


class AiUsageDaily(Base):
    __tablename__ = "ai_usage_daily"

    __table_args__ = (Index("ix_ai_usage_tenant_day", "tenant_id", "day"),)

    tenant_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    actor_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    day: Mapped[date] = mapped_column(Date, primary_key=True)
    model: Mapped[str] = mapped_column(String(200), primary_key=True)
    input_tokens: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    cache_read_tokens: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    cache_write_tokens: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    output_tokens: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    requests: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    estimated_requests: Mapped[int] = mapped_column(Integer, nullable=False, default=0)


class AiTenantPolicy(Base):
    __tablename__ = "ai_tenant_policy"

    tenant_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    enabled: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )

    model_ids: Mapped[list[int]] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    daily_token_quota: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    updated_by: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    updated_at: Mapped[datetime] = _now_column()


class UserProvisionPolicy(Base):
    __tablename__ = "user_provision_policy"

    tenant_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    space_provision: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=text("true")
    )
    updated_by: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    updated_at: Mapped[datetime] = _now_column()


class CubeLog(Base):
    __tablename__ = "cube_log"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    received_at: Mapped[datetime] = _now_column()
    instance: Mapped[str] = mapped_column(String(200), nullable=False)
    level: Mapped[str] = mapped_column(String(8), nullable=False)
    message: Mapped[str] = mapped_column(String(100), nullable=False)
    request_id: Mapped[str | None] = mapped_column(String(64))
    tenant_id: Mapped[str | None] = mapped_column(String(64))
    model_key: Mapped[str | None] = mapped_column(String(64))
    duration_ms: Mapped[int | None] = mapped_column(Integer)
    detail: Mapped[dict] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )

    __table_args__ = (
        Index("ix_cube_log_at", "occurred_at"),
        Index("ix_cube_log_tenant_at", "tenant_id", "occurred_at"),
        Index("ix_cube_log_errors", "occurred_at", postgresql_where=text("level = 'error'")),
    )


class ErrorLog(Base):
    __tablename__ = "error_log"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    source: Mapped[str] = mapped_column(String(32), nullable=False)
    host: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    level: Mapped[str] = mapped_column(String(16), nullable=False)
    event: Mapped[str] = mapped_column(String(200), nullable=False)
    logger: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    message: Mapped[str] = mapped_column(Text, nullable=False, default="")
    request_id: Mapped[str | None] = mapped_column(String(64))
    method: Mapped[str] = mapped_column(String(16), nullable=False, default="")
    path: Mapped[str] = mapped_column(Text, nullable=False, default="")
    traceback: Mapped[str] = mapped_column(Text, nullable=False, default="")
    detail: Mapped[dict] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )

    fingerprint: Mapped[str | None] = mapped_column(String(40))
    count: Mapped[int] = mapped_column(Integer, nullable=False, default=1, server_default="1")
    last_seen_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=text("now()")
    )

    __table_args__ = (
        Index("ix_error_log_at", "occurred_at"),
        Index("ix_error_log_request", "request_id"),
        Index("ix_error_log_last_seen", "last_seen_at"),
        Index("ix_error_log_fingerprint", "fingerprint", "occurred_at"),
    )


class SystemLogRetention(Base):
    __tablename__ = "system_log_retention"
    __table_args__ = (CheckConstraint("id = 1", name="ck_system_log_retention_singleton"),)

    id: Mapped[int] = mapped_column(SmallInteger, primary_key=True, autoincrement=False, default=1)
    query_log_days: Mapped[int] = mapped_column(
        Integer, nullable=False, default=365, server_default="365"
    )

    cube_log_days: Mapped[int] = mapped_column(
        Integer, nullable=False, default=180, server_default="180"
    )

    perf_record_days: Mapped[int] = mapped_column(
        Integer, nullable=False, default=180, server_default="180"
    )

    task_run_days: Mapped[int] = mapped_column(
        Integer, nullable=False, default=180, server_default="180"
    )

    mcp_log_days: Mapped[int] = mapped_column(
        Integer, nullable=False, default=180, server_default="180"
    )
    cleanup_hour: Mapped[int] = mapped_column(
        SmallInteger, nullable=False, default=3, server_default="3"
    )

    personal_table_rows_max: Mapped[int] = mapped_column(
        BigInteger, nullable=False, default=2_000_000, server_default="2000000"
    )
    personal_tables_max: Mapped[int] = mapped_column(
        Integer, nullable=False, default=100, server_default="100"
    )
    last_cleanup_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    updated_by: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    updated_at: Mapped[datetime] = _now_column()


class SystemSessionPolicy(Base):
    __tablename__ = "system_session_policy"
    __table_args__ = (CheckConstraint("id = 1", name="ck_system_session_policy_singleton"),)

    id: Mapped[int] = mapped_column(SmallInteger, primary_key=True, autoincrement=False, default=1)
    session_idle_days: Mapped[int] = mapped_column(
        Integer, nullable=False, default=30, server_default="30"
    )

    session_max_days: Mapped[int | None] = mapped_column(Integer)
    updated_by: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    updated_at: Mapped[datetime] = _now_column()


class SystemSignup(Base):
    __tablename__ = "system_signup"
    __table_args__ = (CheckConstraint("id = 1", name="ck_system_signup_singleton"),)

    id: Mapped[int] = mapped_column(SmallInteger, primary_key=True, autoincrement=False, default=1)
    enabled: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )

    domain_restricted: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    domains: Mapped[list] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )

    turnstile_enabled: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    turnstile_site_key: Mapped[str] = mapped_column(
        String(200), nullable=False, default="", server_default=""
    )

    turnstile_secret_enc: Mapped[str] = mapped_column(
        Text, nullable=False, default="", server_default=""
    )

    legal: Mapped[dict] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )

    legal_reconsent: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )

    llm_daily_tokens: Mapped[int] = mapped_column(
        Integer, nullable=False, default=200_000, server_default="200000"
    )

    llm_total_daily_tokens: Mapped[int] = mapped_column(
        Integer, nullable=False, default=10_000_000, server_default="10000000"
    )
    updated_by: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    updated_at: Mapped[datetime] = _now_column()


class SignupCode(Base):
    __tablename__ = "signup_code"

    email: Mapped[str] = mapped_column(String(320), primary_key=True)
    code_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class LegalConsent(Base):
    __tablename__ = "legal_consent"
    __table_args__ = (Index("ix_legal_consent_user", "user_id", "kind"),)

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("app_user.id", ondelete="CASCADE"), nullable=False
    )
    kind: Mapped[str] = mapped_column(String(16), nullable=False)
    version: Mapped[str] = mapped_column(String(64), nullable=False)
    accepted_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    ip: Mapped[str] = mapped_column(String(64), nullable=False, default="", server_default="")
    user_agent: Mapped[str] = mapped_column(
        String(400), nullable=False, default="", server_default=""
    )


class SystemAnalytics(Base):
    __tablename__ = "system_analytics"
    __table_args__ = (CheckConstraint("id = 1", name="ck_system_analytics_singleton"),)

    id: Mapped[int] = mapped_column(SmallInteger, primary_key=True, autoincrement=False, default=1)
    config: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict, server_default="{}")
    updated_by: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    updated_at: Mapped[datetime] = _now_column()


class SystemSemanticServer(Base):
    __tablename__ = "system_semantic_server"
    __table_args__ = (CheckConstraint("id = 1", name="ck_system_semantic_server_singleton"),)

    id: Mapped[int] = mapped_column(SmallInteger, primary_key=True, autoincrement=False, default=1)
    settings: Mapped[dict] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    revision: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    updated_by: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    updated_at: Mapped[datetime] = _now_column()


class CubeCluster(Base):
    __tablename__ = "cube_cluster"

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    name: Mapped[str] = mapped_column(String(64), nullable=False, default="", server_default="")
    is_default: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )

    target_version: Mapped[str] = mapped_column(String(16), nullable=False)
    revision: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")

    public_api_url: Mapped[str | None] = mapped_column(String(255))

    releases_fetched_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    releases_error: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")
    updated_at: Mapped[datetime] = _now_column()


class CubeRelease(Base):
    __tablename__ = "cube_release"

    version: Mapped[str] = mapped_column(String(16), primary_key=True)
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    notes: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")
    url: Mapped[str] = mapped_column(String(255), nullable=False, default="", server_default="")
    cube_image: Mapped[str | None] = mapped_column(String(255))
    cubestore_image: Mapped[str | None] = mapped_column(String(255))
    fetched_at: Mapped[datetime] = _now_column()

    env_names: Mapped[list | None] = mapped_column(JSONB)
    env_defaults: Mapped[dict] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    params_checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    params_error: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")


class JdbcDriverBootstrap(Base):
    __tablename__ = "jdbc_driver_bootstrap"

    driver: Mapped[str] = mapped_column(String(32), primary_key=True)
    sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    filename: Mapped[str] = mapped_column(String(255), nullable=False)
    processed_at: Mapped[datetime] = _now_column()


class JdbcDriver(Base):
    __tablename__ = "jdbc_driver"
    __table_args__ = (
        CheckConstraint("source IN ('download','upload')", name="ck_jdbc_driver_source"),
        CheckConstraint("status IN ('downloading','ready','failed')", name="ck_jdbc_driver_status"),
        Index("uq_jdbc_driver_active", "driver", unique=True, postgresql_where=text("active")),
        Index(
            "uq_jdbc_driver_downloading",
            "driver",
            unique=True,
            postgresql_where=text("status = 'downloading'"),
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    driver: Mapped[str] = mapped_column(String(32), nullable=False)
    sha256: Mapped[str | None] = mapped_column(String(64), unique=True)
    filename: Mapped[str] = mapped_column(
        String(255), nullable=False, default="", server_default=""
    )
    version: Mapped[str] = mapped_column(String(64), nullable=False, default="", server_default="")
    driver_class: Mapped[str] = mapped_column(
        String(255), nullable=False, default="", server_default=""
    )
    size: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0, server_default="0")
    source: Mapped[str] = mapped_column(String(16), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False)
    error: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")

    content: Mapped[bytes | None] = mapped_column(LargeBinary, nullable=True, deferred=True)
    active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    created_at: Mapped[datetime] = _now_column()
    created_by: Mapped[str] = mapped_column(
        String(255), nullable=False, default="", server_default=""
    )


class CubeJoinToken(Base):
    __tablename__ = "cube_join_token"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    cluster_id: Mapped[str] = mapped_column(
        String(32), ForeignKey("cube_cluster.id", ondelete="CASCADE"), nullable=False
    )
    role: Mapped[str] = mapped_column(String(16), nullable=False)
    token_hash: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)

    prefix: Mapped[str] = mapped_column(String(16), nullable=False, default="", server_default="")
    created_by: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    created_at: Mapped[datetime] = _now_column()
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class CubeNode(Base):
    __tablename__ = "cube_node"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    cluster_id: Mapped[str] = mapped_column(
        String(32), ForeignKey("cube_cluster.id", ondelete="CASCADE"), nullable=False
    )
    role: Mapped[str] = mapped_column(String(16), nullable=False)
    hostname: Mapped[str] = mapped_column(
        String(255), nullable=False, default="", server_default=""
    )
    address: Mapped[str] = mapped_column(String(255), nullable=False, default="", server_default="")

    token_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("cube_join_token.id", ondelete="SET NULL")
    )
    agent_version: Mapped[str] = mapped_column(
        String(64), nullable=False, default="", server_default=""
    )

    deployment_mode: Mapped[str] = mapped_column(
        String(16), nullable=False, default="pipeline", server_default="pipeline"
    )
    last_seen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    cube_js_hash: Mapped[str | None] = mapped_column(String(64))

    jars: Mapped[list[str] | None] = mapped_column(JSONB)
    jars_error: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")
    removed: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    created_at: Mapped[datetime] = _now_column()


class CubeInstance(Base):
    __tablename__ = "cube_instance"

    id: Mapped[str] = mapped_column(String(96), primary_key=True)
    node_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("cube_node.id", ondelete="CASCADE"), nullable=False, index=True
    )
    service: Mapped[str] = mapped_column(String(32), nullable=False)
    url: Mapped[str] = mapped_column(String(255), nullable=False, default="", server_default="")

    version: Mapped[str | None] = mapped_column(String(16))
    target_version: Mapped[str | None] = mapped_column(String(16))
    ready: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )

    ever_ready: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    drained: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    generation: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    running_generation: Mapped[int | None] = mapped_column(Integer)
    env_hash: Mapped[str] = mapped_column(String(64), nullable=False, default="", server_default="")
    fallback: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )

    error: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    reported_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    jars: Mapped[list[str] | None] = mapped_column(JSONB)


class CubeRollingJob(Base):
    __tablename__ = "cube_rolling_job"
    __table_args__ = (
        Index(
            "uq_cube_rolling_job_running",
            "cluster_id",
            unique=True,
            postgresql_where=text("status = 'running'"),
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    cluster_id: Mapped[str] = mapped_column(
        String(32), ForeignKey("cube_cluster.id", ondelete="CASCADE"), nullable=False
    )
    kind: Mapped[str] = mapped_column(String(16), nullable=False)
    automatic: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    target_version: Mapped[str | None] = mapped_column(String(16))
    instances: Mapped[list] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    position: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    step: Mapped[str] = mapped_column(String(32), nullable=False, default="drain")
    step_started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="running")
    error: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")
    created_by: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    created_at: Mapped[datetime] = _now_column()
    updated_at: Mapped[datetime] = _now_column()

    log: Mapped[list] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )


class CubeSnapshotPublication(Base):
    __tablename__ = "cube_snapshot_publication"

    source_id: Mapped[str] = mapped_column(String(128), primary_key=True)
    version_id: Mapped[str] = mapped_column(String(32), primary_key=True)

    tables: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict, server_default="{}")
    created_at: Mapped[datetime] = _now_column()


class TenantSnapshotReader(Base):
    __tablename__ = "tenant_snapshot_reader"

    tenant_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    role: Mapped[str] = mapped_column(String(63), nullable=False, unique=True)

    data_source: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    password_enc: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = _now_column()


class CubeSnapshotSet(Base):
    __tablename__ = "cube_snapshot_set"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    bindings: Mapped[dict] = mapped_column(JSONB, nullable=False)
    created_at: Mapped[datetime] = _now_column()


class CubeModelArtifact(Base):
    __tablename__ = "cube_model_artifact"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    model_key: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    snapshot_set_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("cube_snapshot_set.id"), index=True
    )
    semantic_revision: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    source_id: Mapped[str] = mapped_column(String(128), nullable=False)
    version_id: Mapped[str] = mapped_column(String(32), nullable=False)
    definition: Mapped[dict] = mapped_column(JSONB, nullable=False)
    model: Mapped[dict] = mapped_column(JSONB, nullable=False)
    created_at: Mapped[datetime] = _now_column()


class SemanticModel(Recyclable, Base):
    __tablename__ = "semantic_model"

    tenant_id: Mapped[str] = mapped_column(
        String(64), nullable=False, default="default", server_default="default", index=True
    )

    id: Mapped[str] = mapped_column(String(128), primary_key=True)

    created_by: Mapped[str | None] = mapped_column(String(64))
    updated_by: Mapped[str | None] = mapped_column(String(64))
    created_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    draft: Mapped[dict] = mapped_column(JSONB, nullable=False)

    draft_folder_id: Mapped[str | None] = column_property(
        draft.column["folder_id"].astext  # type: ignore[attr-defined]
    )
    revision: Mapped[int] = mapped_column(Integer, nullable=False)
    published_revision: Mapped[str | None] = mapped_column(String(64))

    code_managed: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )

    environment_id: Mapped[str | None] = mapped_column(String(36), index=True)
    published_artifact_id: Mapped[str | None] = mapped_column(String(64))
    published_release_id: Mapped[str | None] = mapped_column(
        String(64),
        ForeignKey(
            "semantic_model_release.id",
            name="fk_semantic_model_published_release",
            use_alter=True,
        ),
    )
    published_model_key: Mapped[str | None] = mapped_column(String(64))
    current_snapshot_set_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("cube_snapshot_set.id")
    )
    updated_at: Mapped[datetime] = _now_column()

    space_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("workspace.id", ondelete="SET NULL", name="fk_semantic_model_space")
    )

    __table_args__ = (Index("ix_semantic_model_space", "space_id"),)


class SemanticModelNote(Base):
    __tablename__ = "semantic_model_note"

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_uuid)
    model_id: Mapped[str] = mapped_column(
        String(128), ForeignKey("semantic_model.id", ondelete="CASCADE"), nullable=False, index=True
    )
    author_id: Mapped[str] = mapped_column(String(128), nullable=False)
    author_name: Mapped[str] = mapped_column(String(200), nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False, default="")
    x: Mapped[float] = mapped_column(Float, nullable=False)
    y: Mapped[float] = mapped_column(Float, nullable=False)
    revision: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    updated_at: Mapped[datetime] = _now_column()


class SemanticModelRelease(Base):
    __tablename__ = "semantic_model_release"

    id: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    model_id: Mapped[str] = mapped_column(
        String(128), ForeignKey("semantic_model.id"), primary_key=True
    )
    artifact_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("cube_model_artifact.id"), primary_key=True
    )
    semantic_revision: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    model_key: Mapped[str | None] = mapped_column(String(64), index=True)
    snapshot_set_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("cube_snapshot_set.id"), index=True
    )
    cube_metadata: Mapped[dict] = mapped_column(JSONB, nullable=False)

    timezone: Mapped[str | None] = mapped_column(String(64))
    published_at: Mapped[datetime] = _now_column()


class Metric(Recyclable, Base):
    __tablename__ = "metric"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)

    code: Mapped[str] = mapped_column(String(64), nullable=False)
    tenant_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    model_id: Mapped[str] = mapped_column(String(128), nullable=False, index=True)

    space_id: Mapped[str | None] = mapped_column(
        String(36),
        ForeignKey("workspace.id", ondelete="SET NULL", name="fk_metric_space"),
        index=True,
    )
    member_lineage: Mapped[str] = mapped_column(String(300), nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False)

    name_key: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    alias: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)

    definition: Mapped[str] = mapped_column(Text, nullable=False, default="")
    usage_notes: Mapped[str] = mapped_column(Text, nullable=False, default="")
    unit: Mapped[str] = mapped_column(String(32), nullable=False, default="")
    sensitivity: Mapped[str] = mapped_column(String(16), nullable=False, default="internal")
    domain_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("metric_domain.id", ondelete="SET NULL"), index=True
    )
    tags: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    owner_id: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    tech_owner_id: Mapped[str | None] = mapped_column(String(64))

    additivity: Mapped[str | None] = mapped_column(String(16))

    name_en: Mapped[str] = mapped_column(String(200), nullable=False, default="")

    featured: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)

    compare_type: Mapped[str] = mapped_column(String(16), nullable=False, default="normal")
    base_metric_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("metric.id", ondelete="SET NULL")
    )

    value_type: Mapped[str | None] = mapped_column(String(16))

    code_managed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="draft")
    certified_by: Mapped[str | None] = mapped_column(String(64))
    certified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    certified_fingerprint: Mapped[str | None] = mapped_column(String(64))
    replaced_by: Mapped[str | None] = mapped_column(String(64))

    checked_release_id: Mapped[str | None] = mapped_column(String(64))
    created_by: Mapped[str | None] = mapped_column(String(64))
    created_at: Mapped[datetime] = _now_column()
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )

    __table_args__ = (
        Index("ix_metric_updated_at", "updated_at"),
        UniqueConstraint("tenant_id", "model_id", "member_lineage", name="uq_metric_member"),
        Index(
            "uq_metric_standard_name",
            "tenant_id",
            text("coalesce(space_id, '')"),
            "name_key",
            unique=True,
            postgresql_where=text("status IN ('certified', 'review')"),
        ),
        CheckConstraint(
            "status IN ('draft','certified','review','deprecated')", name="ck_metric_status"
        ),
        CheckConstraint(
            "additivity IS NULL OR additivity IN ('additive','semi','non')",
            name="ck_metric_additivity",
        ),
        CheckConstraint(
            "NOT featured OR status IN ('certified', 'review')", name="ck_metric_featured"
        ),
        CheckConstraint("compare_type IN ('normal', 'yoy', 'mom')", name="ck_metric_compare_type"),
        CheckConstraint(
            "value_type IS NULL OR value_type IN ('number', 'percent')", name="ck_metric_value_type"
        ),
        Index("ix_metric_featured", "tenant_id", postgresql_where=text("featured")),
        Index(
            "uq_metric_code",
            "tenant_id",
            text("coalesce(space_id, '')"),
            "code",
            unique=True,
            postgresql_where=text("deleted_at IS NULL"),
        ),
    )


class MetricDomain(Base):
    __tablename__ = "metric_domain"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    tenant_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    parent_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("metric_domain.id", ondelete="CASCADE")
    )
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    position: Mapped[int] = mapped_column(Integer, nullable=False, default=0)

    space_id: Mapped[str | None] = mapped_column(
        String(36),
        ForeignKey("workspace.id", ondelete="CASCADE", name="fk_metric_domain_space"),
        index=True,
    )


class MetricCertifier(Base):
    __tablename__ = "metric_certifier"

    domain_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("metric_domain.id", ondelete="CASCADE"), primary_key=True
    )
    user_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)


class MetricRevision(Base):
    __tablename__ = "metric_revision"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    tenant_id: Mapped[str | None] = mapped_column(String(64), index=True)
    metric_id: Mapped[str] = mapped_column(String(64), nullable=False)

    action: Mapped[str] = mapped_column(String(16), nullable=False)
    actor_id: Mapped[str] = mapped_column(String(64), nullable=False)

    snapshot: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)

    reason: Mapped[str] = mapped_column(Text, nullable=False, default="")
    occurred_at: Mapped[datetime] = _now_column()

    __table_args__ = (
        CheckConstraint(
            "action IN ('create','update','delete','status','featured')",
            name="ck_metric_rev_action",
        ),
        Index("ix_metric_revision_metric_at", "metric_id", "occurred_at"),
    )


class Workflow(Recyclable, Base):
    __tablename__ = "workflow"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)

    tenant_id: Mapped[str] = mapped_column(
        String(64), nullable=False, default="default", server_default="default"
    )
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)

    schedule: Mapped[str | None] = mapped_column(String(120))

    error_handlers: Mapped[list[dict]] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )

    space_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("workspace.id", ondelete="SET NULL")
    )
    folder_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("workspace_file.id", name="fk_workflow_folder")
    )

    published_version: Mapped[int | None] = mapped_column(Integer)

    lane: Mapped[str] = mapped_column(String(64), nullable=False, default="", server_default="")

    timeout_seconds: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default=text("0")
    )

    code_managed: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )

    environment_id: Mapped[str | None] = mapped_column(String(36), index=True)

    created_at: Mapped[datetime] = _now_column()
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )

    __table_args__ = (
        Index("ix_workflow_enabled_schedule", "enabled", "schedule"),
        Index("ix_workflow_updated_at", "updated_at"),
        Index("ix_workflow_tenant", "tenant_id"),
        Index("ix_workflow_space_folder", "space_id", "folder_id"),
        CheckConstraint(
            "folder_id IS NULL OR space_id IS NOT NULL", name="ck_workflow_folder_space"
        ),
    )


class WorkflowVersion(Base):
    __tablename__ = "workflow_version"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    workflow_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("workflow.id", ondelete="CASCADE"), nullable=False
    )

    version: Mapped[int] = mapped_column(Integer, nullable=False)

    graph: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)

    note: Mapped[str] = mapped_column(Text, nullable=False, default="")
    actor_id: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    created_at: Mapped[datetime] = _now_column()

    __table_args__ = (
        UniqueConstraint("workflow_id", "version", name="uq_workflow_version"),
        Index("ix_workflow_version_wf", "workflow_id", "version"),
    )


class WorkflowRun(Base):
    __tablename__ = "workflow_run"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    workflow_id: Mapped[str] = mapped_column(String(64), nullable=False)

    version: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    trigger_type: Mapped[str] = mapped_column(String(16), nullable=False, default="manual")
    status: Mapped[str] = mapped_column(
        String(16), nullable=False, default="queued", server_default=text("'queued'")
    )

    tenant_id: Mapped[str] = mapped_column(
        String(64), nullable=False, default="default", server_default="default"
    )
    actor_type: Mapped[str] = mapped_column(
        String(16), nullable=False, default="user", server_default="user"
    )
    actor_id: Mapped[str] = mapped_column(String(64), nullable=False, default="")

    request_ip: Mapped[str | None] = mapped_column(String(45))

    request_user_agent: Mapped[str | None] = mapped_column(String(512))

    actor_role: Mapped[str] = mapped_column(
        String(16), nullable=False, default="", server_default=""
    )

    request: Mapped[dict] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )

    inputs: Mapped[dict] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    started_at: Mapped[datetime] = _now_column()
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    rows_written: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    version_id: Mapped[str | None] = mapped_column(String(32))
    error: Mapped[str | None] = mapped_column(Text)

    until_node: Mapped[str | None] = mapped_column(String(64))

    lane: Mapped[str] = mapped_column(String(64), nullable=False, default="", server_default="")

    cancel_requested: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )

    worker_id: Mapped[str | None] = mapped_column(String(64))
    claimed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    heartbeat_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    deadline_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    next_check_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    checkpoint: Mapped[dict | None] = mapped_column(JSON)

    __table_args__ = (
        CheckConstraint(
            "status IN ('queued','running','waiting','success','failed','cancelled')",
            name="ck_workflow_run_status",
        ),
        CheckConstraint(
            "trigger_type IN ('manual','schedule','api')", name="ck_workflow_run_trigger"
        ),
        Index("ix_workflow_run_wf_started", "workflow_id", "started_at"),
        Index("ix_workflow_run_claim", "status", "lane", "started_at"),
    )


class WorkflowNodeRun(Base):
    __tablename__ = "workflow_node_run"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    run_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("workflow_run.id", ondelete="CASCADE"), nullable=False
    )
    node_id: Mapped[str] = mapped_column(String(64), nullable=False)
    label: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    kind: Mapped[str] = mapped_column(String(32), nullable=False, default="")
    status: Mapped[str] = mapped_column(String(16), nullable=False)
    row_count: Mapped[int | None] = mapped_column(Integer)
    duration_ms: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    note: Mapped[str] = mapped_column(Text, nullable=False, default="")
    error: Mapped[str | None] = mapped_column(Text)

    sample: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)

    seq: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default=text("0"))
    occurred_at: Mapped[datetime] = _now_column()

    __table_args__ = (
        CheckConstraint(
            "status IN ('running','waiting','success','failed','skipped','cancelled')",
            name="ck_workflow_node_run_status",
        ),
        Index("ix_workflow_node_run_run", "run_id"),
        Index("ix_workflow_node_run_node", "node_id", "occurred_at"),
    )


class LandingJob(Base):
    __tablename__ = "landing_job"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    dataset_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)

    source: Mapped[str] = mapped_column(String(16), nullable=False, default="push")
    status: Mapped[str] = mapped_column(
        String(16), nullable=False, default="queued", server_default=text("'queued'")
    )

    mode: Mapped[str] = mapped_column(String(16), nullable=False, default="full")

    request: Mapped[dict[str, object]] = mapped_column(JSONB, nullable=False, default=dict)

    file: Mapped[bytes | None] = mapped_column(LargeBinary, nullable=True)
    file_name: Mapped[str] = mapped_column(String(255), nullable=False, default="")
    actor_id: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    created_at: Mapped[datetime] = _now_column()
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    version_id: Mapped[str | None] = mapped_column(String(32), nullable=True)
    rows_written: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)

    __table_args__ = (
        CheckConstraint(
            "status IN ('queued','running','success','failed','skipped','cancelled')",
            name="ck_landing_job_status",
        ),
        Index(
            "ix_landing_job_active_actor",
            "actor_id",
            postgresql_where=text("status IN ('queued', 'running')"),
        ),
    )


class FlowCredential(Base):
    __tablename__ = "flow_credential"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    tenant_id: Mapped[str] = mapped_column(
        String(64), nullable=False, default="default", server_default="default"
    )
    code: Mapped[str] = mapped_column(String(64), nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")

    kind: Mapped[str] = mapped_column(String(32), nullable=False, default="token")
    secret_enc: Mapped[str] = mapped_column(Text, nullable=False)

    allowed_hosts: Mapped[list[str]] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    actor_id: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    updated_at: Mapped[datetime] = _now_column()

    space_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("workspace.id", ondelete="SET NULL", name="fk_flow_credential_space")
    )

    __table_args__ = (
        Index("ix_flow_credential_space", "space_id"),
        Index(
            "uq_flow_credential_code",
            "tenant_id",
            "code",
            text("coalesce(space_id, '')"),
            unique=True,
        ),
    )


class CredentialGrant(Base):
    __tablename__ = "credential_grant"

    credential_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("flow_credential.id", ondelete="CASCADE"), primary_key=True
    )
    space_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("workspace.id", ondelete="CASCADE"), primary_key=True
    )
    tenant_id: Mapped[str] = mapped_column(
        String(64), nullable=False, default="default", server_default="default"
    )

    actor_id: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    reason: Mapped[str] = mapped_column(Text, nullable=False, default="")
    created_at: Mapped[datetime] = _now_column()

    __table_args__ = (Index("ix_credential_grant_space", "space_id"),)


class CredentialVersion(Base):
    __tablename__ = "credential_version"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    tenant_id: Mapped[str] = mapped_column(
        String(64), nullable=False, default="default", server_default="default"
    )
    credential_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("flow_credential.id", ondelete="CASCADE"), nullable=False
    )
    version: Mapped[int] = mapped_column(Integer, nullable=False)

    secret_enc: Mapped[str | None] = mapped_column(Text)

    fingerprint: Mapped[str] = mapped_column(String(32), nullable=False)
    actor_id: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    reason: Mapped[str] = mapped_column(Text, nullable=False, default="")
    created_at: Mapped[datetime] = _now_column()

    superseded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    __table_args__ = (
        UniqueConstraint("credential_id", "version", name="uq_credential_version"),
        Index("ix_credential_version_cred_at", "credential_id", "created_at"),
    )


class WorkflowLandBinding(Base):
    __tablename__ = "workflow_land_binding"
    tenant_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    workflow_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("workflow.id", ondelete="CASCADE"), primary_key=True
    )
    node_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    dataset_id: Mapped[str] = mapped_column(String(64), nullable=False)
    asset_created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at: Mapped[datetime] = _now_column()


class FlowDebugCache(Base):
    __tablename__ = "flow_debug_cache"

    workflow_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    actor_id: Mapped[str] = mapped_column(String(64), primary_key=True)

    node_label: Mapped[str] = mapped_column(String(200), primary_key=True)

    label: Mapped[str] = mapped_column(String(200), nullable=False, default="", server_default="")
    value: Mapped[dict | None] = mapped_column(JSONB)

    value_is_rows: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )

    rows: Mapped[list | None] = mapped_column(JSON)
    row_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)

    oversized: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)

    shape: Mapped[list | None] = mapped_column(JSON)

    frame: Mapped[dict | None] = mapped_column(JSON)
    updated_at: Mapped[datetime] = _now_column()

    __table_args__ = (Index("ix_flow_debug_cache_workflow", "workflow_id", "actor_id"),)


class SqlQueryHistory(Base):
    __tablename__ = "sql_query_history"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    actor_type: Mapped[str] = mapped_column(String(16), nullable=False)
    actor_id: Mapped[str] = mapped_column(String(64), nullable=False)
    sql: Mapped[str] = mapped_column(Text, nullable=False)

    version_spec: Mapped[str | None] = mapped_column(String(64))

    source_kind: Mapped[str | None] = mapped_column(String(16))
    connection_id: Mapped[str | None] = mapped_column(String(64))
    status: Mapped[str] = mapped_column(String(16), nullable=False)
    row_count: Mapped[int | None] = mapped_column(Integer)
    duration_ms: Mapped[int | None] = mapped_column(Integer)
    error: Mapped[str | None] = mapped_column(Text)
    executed_at: Mapped[datetime] = _now_column()

    __table_args__ = (
        CheckConstraint("status IN ('success','failed')", name="ck_sql_history_status"),
        CheckConstraint(
            "source_kind IS NULL OR source_kind IN ('platform','connection')",
            name="ck_sql_history_source_kind",
        ),
        Index("ix_sql_history_actor_at", "actor_id", "executed_at"),
    )


class CapabilityProvider(Recyclable, Base):
    __tablename__ = "capability_provider"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    kind: Mapped[str] = mapped_column(String(16), nullable=False)
    label: Mapped[str] = mapped_column(String(100), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")
    icon: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")
    enabled: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=text("true")
    )

    source: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)

    credentials: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")
    latest_version: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )
    timeout_seconds: Mapped[float] = mapped_column(
        Float, nullable=False, default=60, server_default="60"
    )
    memory_mb: Mapped[int] = mapped_column(
        Integer, nullable=False, default=512, server_default="512"
    )
    updated_at: Mapped[datetime] = _now_column()
    updated_by: Mapped[str] = mapped_column(
        String(64), nullable=False, default="", server_default=""
    )


class CapabilityVersionRow(Base):
    __tablename__ = "capability_version"

    provider_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("capability_provider.id", ondelete="CASCADE"), primary_key=True
    )
    version: Mapped[int] = mapped_column(Integer, primary_key=True)
    tools: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    note: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")
    created_at: Mapped[datetime] = _now_column()
    created_by: Mapped[str] = mapped_column(
        String(64), nullable=False, default="", server_default=""
    )


class DatasetCollection(Recyclable, Base):
    __tablename__ = "dataset_collection"

    id: Mapped[str] = mapped_column(String(128), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(
        String(64), nullable=False, default="default", server_default="default", index=True
    )
    space_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("workspace.id", ondelete="SET NULL")
    )
    draft: Mapped[dict] = mapped_column(JSONB, nullable=False)
    draft_revision: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )

    published_revision: Mapped[int | None] = mapped_column(Integer)

    code_managed: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )

    environment_id: Mapped[str | None] = mapped_column(String(36), index=True)
    published_draft: Mapped[dict | None] = mapped_column(JSONB)
    created_by: Mapped[str] = mapped_column(
        String(64), nullable=False, default="system", server_default="system"
    )
    updated_by: Mapped[str] = mapped_column(
        String(64), nullable=False, default="system", server_default="system"
    )
    created_at: Mapped[datetime] = _now_column()
    updated_at: Mapped[datetime] = _now_column()


class CollectionUpload(Base):
    __tablename__ = "collection_upload"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    tenant_id: Mapped[str] = mapped_column(
        String(64), nullable=False, default="default", server_default="default", index=True
    )
    space_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("workspace.id", ondelete="SET NULL")
    )
    file: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    file_name: Mapped[str] = mapped_column(String(255), nullable=False, default="")
    created_by: Mapped[str] = mapped_column(
        String(64), nullable=False, default="system", server_default="system"
    )
    created_at: Mapped[datetime] = _now_column()


class CollectionJob(Base):
    __tablename__ = "collection_job"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    tenant_id: Mapped[str] = mapped_column(
        String(64), nullable=False, default="default", server_default="default", index=True
    )
    collection_id: Mapped[str] = mapped_column(String(128), nullable=False, index=True)

    kind: Mapped[str] = mapped_column(String(16), nullable=False)

    table_id: Mapped[str] = mapped_column(String(128), nullable=False, default="")
    definition: Mapped[dict | None] = mapped_column(JSONB)
    definition_revision: Mapped[int | None] = mapped_column(Integer)

    deployment_id: Mapped[str | None] = mapped_column(String(36), index=True)

    change_id: Mapped[str | None] = mapped_column(String(36), index=True)
    input_versions: Mapped[dict | None] = mapped_column(JSONB)
    status: Mapped[str] = mapped_column(
        String(16), nullable=False, default="queued", server_default=text("'queued'")
    )

    result: Mapped[dict[str, object] | None] = mapped_column(JSONB, nullable=True)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    actor_id: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    created_at: Mapped[datetime] = _now_column()
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    snapshot_id: Mapped[str | None] = mapped_column(String(36))

    requested_tables: Mapped[list | None] = mapped_column(JSONB)

    trigger: Mapped[str | None] = mapped_column("trigger_type", String(16))

    retry_of: Mapped[str | None] = mapped_column(String(36))

    progress: Mapped[dict | None] = mapped_column(JSONB)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    heartbeat_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    cancel_requested: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )

    follow: Mapped[dict | None] = mapped_column(JSONB)

    task_run_id: Mapped[str | None] = mapped_column(String(36))

    __table_args__ = (
        CheckConstraint(
            "status IN ('queued','running','success','failed','cancelled')",
            name="ck_collection_job_status",
        ),
        CheckConstraint(
            "kind IN ('preview','publish','materialize','refresh')", name="ck_collection_job_kind"
        ),
        Index(
            "ix_collection_job_following",
            "collection_id",
            postgresql_where=text("status = 'running' AND follow IS NOT NULL"),
        ),
        Index(
            "ix_collection_job_task_run",
            "task_run_id",
            postgresql_where=text("task_run_id IS NOT NULL"),
        ),
        Index(
            "ix_collection_job_active_actor",
            "actor_id",
            postgresql_where=text("status IN ('queued', 'running')"),
        ),
    )


__all__ = [
    "ExportJobRecord",
    "CapabilityProvider",
    "CapabilityVersionRow",
    "ApiClient",
    "AppUser",
    "AuditLog",
    "JdbcDriverBootstrap",
    "Base",
    "DataConnection",
    "TableAsset",
    "DataVersion",
    "OidcProvider",
    "Metric",
    "MetricRevision",
    "QueryLog",
    "FlowCredential",
    "FlowDebugCache",
    "Workflow",
    "WorkflowNodeRun",
    "WorkflowRun",
    "WorkflowVersion",
    "SqlQueryHistory",
    "SystemOutboundPolicy",
    "SyncRun",
    "CollectionUpload",
    "CollectionJob",
]


class CollectionRevision(Base):
    __tablename__ = "collection_revision"
    collection_id: Mapped[str] = mapped_column(String(128), primary_key=True)
    revision: Mapped[int] = mapped_column(Integer, primary_key=True)
    tenant_id: Mapped[str] = mapped_column(String(64), nullable=False, default="default")
    definition: Mapped[dict] = mapped_column(JSONB, nullable=False)
    created_at: Mapped[datetime] = _now_column()


class CollectionOutput(Base):
    __tablename__ = "collection_output"
    job_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    collection_id: Mapped[str] = mapped_column(String(128), nullable=False, index=True)
    revision: Mapped[int] = mapped_column(Integer, nullable=False)
    table_id: Mapped[str] = mapped_column(String(128), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(String(64), nullable=False, default="default")
    asset_id: Mapped[str] = mapped_column(String(64), nullable=False)
    version_id: Mapped[str] = mapped_column(String(32), nullable=False)
    definition: Mapped[dict] = mapped_column(JSONB, nullable=False)
    inputs: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    created_at: Mapped[datetime] = _now_column()


class CollectionSnapshot(Base):
    __tablename__ = "collection_snapshot"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    tenant_id: Mapped[str] = mapped_column(
        String(64), nullable=False, default="default", server_default="default"
    )
    collection_id: Mapped[str] = mapped_column(String(128), nullable=False)
    number: Mapped[int] = mapped_column(Integer, nullable=False)
    definition_revision: Mapped[int] = mapped_column(Integer, nullable=False)

    trigger: Mapped[str] = mapped_column("trigger_type", String(16), nullable=False)
    status: Mapped[str] = mapped_column(
        String(16), nullable=False, default="building", server_default="building"
    )
    tables: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict, server_default="{}")
    failed_tables: Mapped[dict] = mapped_column(
        JSONB, nullable=False, default=dict, server_default="{}"
    )
    retry_of: Mapped[str | None] = mapped_column(String(36))
    job_id: Mapped[str | None] = mapped_column(String(36))
    created_by: Mapped[str] = mapped_column(
        String(64), nullable=False, default="system", server_default="system"
    )
    created_at: Mapped[datetime] = _now_column()
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    __table_args__ = (
        CheckConstraint(
            "trigger_type IN ('publish','manual','schedule','change')",
            name="ck_collection_snapshot_trigger",
        ),
        CheckConstraint(
            "status IN ('building','staged','preview','ready','failed','cancelled')",
            name="ck_collection_snapshot_status",
        ),
        UniqueConstraint("collection_id", "number", name="uq_collection_snapshot_number"),
        Index("ix_collection_snapshot_collection", "collection_id", "status"),
    )


class CollectionReference(Base):
    __tablename__ = "collection_reference"
    collection_id: Mapped[str] = mapped_column(String(128), primary_key=True)
    revision: Mapped[int] = mapped_column(Integer, primary_key=True)
    owner_id: Mapped[str] = mapped_column(String(128), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(String(64), nullable=False, default="default")


class PerfAnalysisJob(Base):
    __tablename__ = "perf_analysis_job"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    tenant_id: Mapped[str] = mapped_column(
        String(64), nullable=False, default="default", server_default="default"
    )
    actor_id: Mapped[str] = mapped_column(String(64), nullable=False)

    request_hash: Mapped[str] = mapped_column(String(64), nullable=False)

    request: Mapped[dict] = mapped_column(JSONB, nullable=False)
    space_id: Mapped[str] = mapped_column(String(36), nullable=False)
    model_id: Mapped[str] = mapped_column(String(128), nullable=False)
    sql: Mapped[str] = mapped_column(Text, nullable=False)
    params: Mapped[list] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )

    stages: Mapped[list | dict] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    status: Mapped[str] = mapped_column(
        String(16), nullable=False, default="queued", server_default=text("'queued'")
    )

    result: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = _now_column()
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=text("now() + interval '1 hour'"),
    )

    __table_args__ = (
        CheckConstraint(
            "status IN ('queued','running','done','failed')", name="ck_perf_analysis_job_status"
        ),
        Index("ix_perf_analysis_job_status_created", "status", "created_at"),
        Index("ix_perf_analysis_job_actor_status", "actor_id", "status"),
        Index("ix_perf_analysis_job_expires", "expires_at"),
    )


class SystemPerfMonitoring(Base):
    __tablename__ = "system_perf_monitoring"
    __table_args__ = (CheckConstraint("id = 1", name="ck_system_perf_monitoring_singleton"),)

    id: Mapped[int] = mapped_column(SmallInteger, primary_key=True, autoincrement=False, default=1)
    enabled: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    updated_by: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    updated_at: Mapped[datetime] = _now_column()


class PerfWatch(Base):
    __tablename__ = "perf_watch"

    tenant_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    space_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("workspace.id", ondelete="CASCADE", name="fk_perf_watch_space"),
        primary_key=True,
    )
    model_id: Mapped[str] = mapped_column(String(128), primary_key=True)
    enabled_by: Mapped[str] = mapped_column(String(64), nullable=False)
    enabled_at: Mapped[datetime] = _now_column()
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class PerfRecord(Base):
    __tablename__ = "perf_record"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    tenant_id: Mapped[str] = mapped_column(
        String(64), nullable=False, default="default", server_default="default"
    )
    occurred_at: Mapped[datetime] = _now_column()
    request_id: Mapped[str] = mapped_column(String(36), nullable=False)

    space_id: Mapped[str] = mapped_column(String(36), nullable=False)
    model_id: Mapped[str] = mapped_column(String(128), nullable=False)

    source: Mapped[str] = mapped_column(String(16), nullable=False, default="api")

    report_id: Mapped[str | None] = mapped_column(String(128))
    tile_id: Mapped[str | None] = mapped_column(String(128))
    actor_id: Mapped[str] = mapped_column(String(64), nullable=False)

    status: Mapped[str] = mapped_column(String(16), nullable=False)
    row_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")

    total_ms: Mapped[int] = mapped_column(Integer, nullable=False)

    stages: Mapped[dict] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    cube: Mapped[dict] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    request: Mapped[dict] = mapped_column(JSONB, nullable=False)

    __table_args__ = (
        Index("ix_perf_record_space_at", "tenant_id", "space_id", "occurred_at"),
        Index("ix_perf_record_model_at", "model_id", "occurred_at"),
        Index("ix_perf_record_request_id", "request_id"),
        Index("ix_perf_record_at", "occurred_at"),
    )


from db import (  # noqa: E402, F401
    alert_models,
    asset_models,
    code_models,
    notices,
    oauth_models,
    portal_models,
    recycle_models,
    report_access_models,
    report_models,
    row_policy_models,
    space_connection_models,
    space_models,
    task_models,
    tenancy,
    version_references,
)
