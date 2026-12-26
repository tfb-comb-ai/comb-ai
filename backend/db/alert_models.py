from __future__ import annotations

from datetime import datetime
from typing import cast

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Table,
    Text,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from db.models import Base

CHANNEL_KINDS = ("feishu", "wecom", "dingtalk", "email")
DELIVERY_STATUSES = ("pending", "ok", "failed")


DELIVERY_EVENTS = (
    "failure",
    "recovery",
    "skipping",
    "stale",
    "heartbeat",
    "heartbeat_ok",
    "delivery_failing",
    "test",
)


def _quoted(values: tuple[str, ...]) -> str:
    return ", ".join(f"'{v}'" for v in values)


class AlertChannel(Base):
    __tablename__ = "alert_channel"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(String(64), nullable=False)

    space_id: Mapped[str | None] = mapped_column(
        ForeignKey("workspace.id", ondelete="CASCADE"), index=True
    )
    kind: Mapped[str] = mapped_column(String(16), nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False)

    config: Mapped[str] = mapped_column(Text, nullable=False)

    hint: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)

    only_platform: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)

    failing_notified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_by: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    updated_by: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    __table_args__ = (
        CheckConstraint(f"kind IN ({_quoted(CHANNEL_KINDS)})", name="ck_alert_channel_kind"),
        Index("ix_alert_channel_tenant", "tenant_id", "space_id"),
    )


class AlertDelivery(Base):
    __tablename__ = "alert_delivery"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(String(64), nullable=False)
    channel_id: Mapped[str] = mapped_column(
        ForeignKey("alert_channel.id", ondelete="CASCADE"), nullable=False, index=True
    )

    schedule_id: Mapped[str | None] = mapped_column(String(36))
    run_id: Mapped[str | None] = mapped_column(String(36))
    event: Mapped[str] = mapped_column(String(24), nullable=False)
    title: Mapped[str] = mapped_column(String(300), nullable=False)

    body: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="pending")
    attempt: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    next_attempt_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    error: Mapped[str | None] = mapped_column(Text)

    attempts: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    __table_args__ = (
        CheckConstraint(
            f"status IN ({_quoted(DELIVERY_STATUSES)})", name="ck_alert_delivery_status"
        ),
        CheckConstraint(f"event IN ({_quoted(DELIVERY_EVENTS)})", name="ck_alert_delivery_event"),
        Index(
            "ix_alert_delivery_pending",
            "next_attempt_at",
            postgresql_where=text("status = 'pending'"),
        ),
        Index("ix_alert_delivery_created", "created_at"),
    )


class ServiceHeartbeat(Base):
    __tablename__ = "service_heartbeat"

    service: Mapped[str] = mapped_column(String(32), primary_key=True)
    host: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    beat_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    alerted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


CHANNELS = cast(Table, AlertChannel.__table__)
DELIVERIES = cast(Table, AlertDelivery.__table__)
HEARTBEATS = cast(Table, ServiceHeartbeat.__table__)
