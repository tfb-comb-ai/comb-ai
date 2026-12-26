from __future__ import annotations

from datetime import datetime

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    SmallInteger,
    String,
    Text,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from db.models import Base

CLIENT_ID_MAX = 2048


def _now() -> Mapped[datetime]:
    return mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class SystemMcpOAuth(Base):
    __tablename__ = "system_mcp_oauth"
    __table_args__ = (CheckConstraint("id = 1", name="ck_system_mcp_oauth_singleton"),)

    id: Mapped[int] = mapped_column(SmallInteger, primary_key=True, autoincrement=False, default=1)
    enabled: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    default_login_provider: Mapped[str | None] = mapped_column(String(64))
    updated_by: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    updated_at: Mapped[datetime] = _now()


class OAuthClient(Base):
    __tablename__ = "oauth_client"
    __table_args__ = (
        CheckConstraint("source IN ('dcr', 'cimd')", name="ck_oauth_client_source"),
        CheckConstraint(
            "auth_method IN ('none', 'client_secret_basic', 'client_secret_post')",
            name="ck_oauth_client_auth_method",
        ),
    )

    id: Mapped[str] = mapped_column(String(CLIENT_ID_MAX), primary_key=True)
    source: Mapped[str] = mapped_column(String(8), nullable=False)
    client_name: Mapped[str] = mapped_column(String(200), nullable=False)
    client_uri: Mapped[str | None] = mapped_column(Text)
    redirect_uris: Mapped[list[str]] = mapped_column(JSONB, nullable=False)
    auth_method: Mapped[str] = mapped_column(String(32), nullable=False, default="none")
    secret_hash: Mapped[str | None] = mapped_column(String(64))
    trusted: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )

    blocked: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )

    meta: Mapped[dict] = mapped_column(
        "metadata", JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )

    max_scopes: Mapped[list[str] | None] = mapped_column(JSONB)
    created_ip: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    created_at: Mapped[datetime] = _now()
    fetched_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class OAuthTenantPolicy(Base):
    __tablename__ = "oauth_tenant_policy"

    tenant_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    member_consent: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=text("true")
    )
    member_scopes: Mapped[list[str] | None] = mapped_column(JSONB)
    trusted_hosts: Mapped[list[str]] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    updated_by: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    updated_at: Mapped[datetime] = _now()


class OAuthRequest(Base):
    __tablename__ = "oauth_request"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    client_id: Mapped[str] = mapped_column(
        String(CLIENT_ID_MAX), ForeignKey("oauth_client.id", ondelete="CASCADE"), nullable=False
    )
    redirect_uri: Mapped[str] = mapped_column(Text, nullable=False)
    scopes: Mapped[list[str]] = mapped_column(JSONB, nullable=False)
    resource: Mapped[str] = mapped_column(Text, nullable=False)
    state: Mapped[str | None] = mapped_column(Text)
    code_challenge: Mapped[str] = mapped_column(String(128), nullable=False)

    error: Mapped[str | None] = mapped_column(String(64))
    error_description: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = _now()
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class OAuthGrant(Base):
    __tablename__ = "oauth_grant"
    __table_args__ = (Index("ix_oauth_grant_user_client", "user_id", "client_id"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(String(64), nullable=False)
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("app_user.id", ondelete="CASCADE"), nullable=False
    )
    client_id: Mapped[str] = mapped_column(
        String(CLIENT_ID_MAX),
        ForeignKey("oauth_client.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    scopes: Mapped[list[str]] = mapped_column(JSONB, nullable=False)
    resource: Mapped[str] = mapped_column(Text, nullable=False)

    auth_version: Mapped[int] = mapped_column(Integer, nullable=False)
    created_at: Mapped[datetime] = _now()
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    revoked_reason: Mapped[str | None] = mapped_column(String(32))

    authorized_ip: Mapped[str | None] = mapped_column(String(64))
    authorized_agent: Mapped[str | None] = mapped_column(String(300))

    external_subject: Mapped[str | None] = mapped_column(String(128), index=True)


class OAuthCode(Base):
    __tablename__ = "oauth_code"

    code_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    client_id: Mapped[str] = mapped_column(
        String(CLIENT_ID_MAX), ForeignKey("oauth_client.id", ondelete="CASCADE"), nullable=False
    )
    tenant_id: Mapped[str] = mapped_column(String(64), nullable=False)
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("app_user.id", ondelete="CASCADE"), nullable=False
    )
    redirect_uri: Mapped[str] = mapped_column(Text, nullable=False)
    scopes: Mapped[list[str]] = mapped_column(JSONB, nullable=False)
    resource: Mapped[str] = mapped_column(Text, nullable=False)
    code_challenge: Mapped[str] = mapped_column(String(128), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    grant_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("oauth_grant.id", ondelete="SET NULL")
    )

    authorized_ip: Mapped[str | None] = mapped_column(String(64))
    authorized_agent: Mapped[str | None] = mapped_column(String(300))


class OAuthDeviceCode(Base):
    __tablename__ = "oauth_device_code"

    device_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_code_hash: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    client_id: Mapped[str] = mapped_column(
        String(CLIENT_ID_MAX), ForeignKey("oauth_client.id", ondelete="CASCADE"), nullable=False
    )

    scopes: Mapped[list[str]] = mapped_column(JSONB, nullable=False)
    resource: Mapped[str] = mapped_column(Text, nullable=False)

    requested_ip: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    created_at: Mapped[datetime] = _now()
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    interval_seconds: Mapped[int] = mapped_column(Integer, nullable=False)
    polled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    user_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("app_user.id", ondelete="CASCADE")
    )

    auth_version: Mapped[int | None] = mapped_column(Integer)
    authorized_ip: Mapped[str | None] = mapped_column(String(64))
    authorized_agent: Mapped[str | None] = mapped_column(String(300))
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    grant_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("oauth_grant.id", ondelete="SET NULL")
    )


class OAuthRefreshToken(Base):
    __tablename__ = "oauth_refresh_token"

    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    grant_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("oauth_grant.id", ondelete="CASCADE"), nullable=False, index=True
    )
    created_at: Mapped[datetime] = _now()
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class OAuthConsent(Base):
    __tablename__ = "oauth_consent"

    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("app_user.id", ondelete="CASCADE"), primary_key=True
    )
    client_id: Mapped[str] = mapped_column(
        String(CLIENT_ID_MAX),
        ForeignKey("oauth_client.id", ondelete="CASCADE"),
        primary_key=True,
    )
    tenant_id: Mapped[str] = mapped_column(String(64), nullable=False)
    scopes: Mapped[list[str]] = mapped_column(JSONB, nullable=False)

    declined: Mapped[list[str]] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    created_at: Mapped[datetime] = _now()
    updated_at: Mapped[datetime] = _now()


class DoubaoResult(Base):
    __tablename__ = "doubao_result"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(String(64), nullable=False)
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("app_user.id", ondelete="CASCADE"), nullable=False, index=True
    )

    request: Mapped[dict] = mapped_column(JSONB, nullable=False)

    created_at: Mapped[datetime] = _now()
