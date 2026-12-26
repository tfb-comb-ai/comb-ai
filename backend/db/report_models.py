from datetime import datetime
from typing import Any

from sqlalchemy import Boolean, CheckConstraint, DateTime, ForeignKey, Index, String, func, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from db.models import Base


class LibraryEntry(Base):
    __tablename__ = "workspace_file"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    space_id: Mapped[str] = mapped_column(ForeignKey("workspace.id", ondelete="CASCADE"))
    source_file_id: Mapped[str | None] = mapped_column(String(36), index=True)
    parent_id: Mapped[str | None] = mapped_column(ForeignKey("workspace_file.id"))
    name: Mapped[str] = mapped_column(String(200))
    kind: Mapped[str] = mapped_column(String(24))
    revision: Mapped[int] = mapped_column(default=1, server_default="1")
    latest_version: Mapped[int] = mapped_column(default=0, server_default="0")
    published_version: Mapped[int | None]

    code_managed: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )

    environment_id: Mapped[str | None] = mapped_column(String(36), index=True)
    document: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    created_by: Mapped[str] = mapped_column(String(64))
    updated_by: Mapped[str] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    trash_root_id: Mapped[str | None] = mapped_column(String(36))

    __table_args__ = (
        CheckConstraint(
            "kind IN ('folder','graphic','perspective','chart','dashboard','dataapp')",
            name="workspace_file_kind_check",
        ),
        Index("ix_workspace_file_parent", "space_id", "parent_id"),
        Index("ix_workspace_file_deleted", "deleted_at"),
        Index(
            "uq_workspace_file_live_name",
            "space_id",
            text("coalesce(parent_id, '')"),
            "name",
            text("coalesce(environment_id, '')"),
            unique=True,
            postgresql_where=text("deleted_at IS NULL"),
        ),
        Index(
            "ix_workspace_file_model",
            text("(document -> 'binding' -> 'model' ->> 'id')"),
            postgresql_where=text("deleted_at IS NULL"),
        ),
        Index(
            "ix_workspace_file_dashboard_models",
            text("jsonb_path_query_array(document, '$.config.charts.*.binding.model.id')"),
            postgresql_using="gin",
            postgresql_where=text("deleted_at IS NULL AND kind = 'dashboard'"),
        ),
    )


class ReportRevision(Base):
    __tablename__ = "workspace_report_version"
    file_id: Mapped[str] = mapped_column(
        ForeignKey("workspace_file.id", ondelete="CASCADE"), primary_key=True
    )
    version: Mapped[int] = mapped_column(primary_key=True)
    document: Mapped[dict[str, Any]] = mapped_column(JSONB)
    note: Mapped[str] = mapped_column(String(1000))
    actor_id: Mapped[str] = mapped_column(String(64))
    reason: Mapped[str] = mapped_column(String(16))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    __table_args__ = (
        CheckConstraint(
            "reason IN ('save','publish','restore')",
            name="workspace_report_version_reason_check",
        ),
    )


class ReportShareGrant(Base):
    __tablename__ = "workspace_report_share"
    file_id: Mapped[str] = mapped_column(
        ForeignKey("workspace_file.id", ondelete="CASCADE"), primary_key=True
    )
    target_space_id: Mapped[str] = mapped_column(
        ForeignKey("workspace.id", ondelete="CASCADE"), primary_key=True
    )

    recipient_user_id: Mapped[str | None] = mapped_column(String(64))
    allow_copy: Mapped[bool] = mapped_column(default=False)
    created_by: Mapped[str] = mapped_column(String(64))
    __table_args__ = (Index("ix_workspace_report_share_target", "target_space_id"),)
