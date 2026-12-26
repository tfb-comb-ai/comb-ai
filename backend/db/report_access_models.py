from __future__ import annotations

from datetime import datetime

from sqlalchemy import Boolean, DateTime, ForeignKey, Index, String, false, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from db.models import Base


class ReportEmbedShare(Base):
    __tablename__ = "report_embed_share"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(String(64), nullable=False)
    space_id: Mapped[str] = mapped_column(ForeignKey("workspace.id", ondelete="CASCADE"))
    file_id: Mapped[str] = mapped_column(ForeignKey("workspace_file.id", ondelete="CASCADE"))
    mode: Mapped[str] = mapped_column(String(16), nullable=False)
    token_hash: Mapped[str | None] = mapped_column(String(64), unique=True)

    link_suffix: Mapped[str] = mapped_column(String(16), nullable=False, default="")
    allowed_origins: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    note: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    created_by: Mapped[str] = mapped_column(String(64), nullable=False)
    created_by_name: Mapped[str] = mapped_column(String(200), nullable=False, default="")

    hide_sharer: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_by: Mapped[str | None] = mapped_column(String(64))

    __table_args__ = (Index("ix_report_embed_share_file", "tenant_id", "file_id"),)


class ReportAccessLog(Base):
    __tablename__ = "report_access_log"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(String(64), nullable=False)
    space_id: Mapped[str] = mapped_column(String(36), nullable=False)
    file_id: Mapped[str] = mapped_column(String(36), nullable=False)
    occurred_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    channel: Mapped[str] = mapped_column(String(16), nullable=False)
    share_id: Mapped[str | None] = mapped_column(String(36))
    share_mode: Mapped[str | None] = mapped_column(String(16))
    actor_id: Mapped[str | None] = mapped_column(String(64))
    actor_name: Mapped[str] = mapped_column(String(200), nullable=False, default="")

    visitor_key: Mapped[str] = mapped_column(String(64), nullable=False)
    parent_origin: Mapped[str] = mapped_column(String(300), nullable=False, default="")
    referrer: Mapped[str] = mapped_column(String(500), nullable=False, default="")
    ip: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    user_agent: Mapped[str] = mapped_column(String(400), nullable=False, default="")

    __table_args__ = (
        Index("ix_report_access_log_file_at", "tenant_id", "file_id", "occurred_at"),
        Index("ix_report_access_log_at", "occurred_at"),
    )
