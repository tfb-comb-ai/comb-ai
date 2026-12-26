from __future__ import annotations

from datetime import datetime
from typing import cast

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Table,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from db.models import Base

SCHEDULE_KINDS = ("dataset", "environment")
RUN_STATUSES = ("queued", "running", "succeeded", "failed", "skipped", "missed", "cancelled")
RUN_TRIGGERS = ("schedule", "manual", "upstream", "retry", "catchup")
NODE_STATUSES = ("pending", "waiting", "running", "succeeded", "failed", "blocked", "skipped")


NODE_KINDS = ("dataset", "check", "models", "environment", "workflow")

TRIGGER_MODES = ("cron", "upstream")
ACTIVE_RUN = ("queued", "running")


def _quoted(values: tuple[str, ...]) -> str:
    return ", ".join(f"'{v}'" for v in values)


class TaskSchedule(Base):
    __tablename__ = "task_schedule"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(String(64), nullable=False)

    space_id: Mapped[str | None] = mapped_column(
        ForeignKey("workspace.id", ondelete="CASCADE"), index=True
    )
    kind: Mapped[str] = mapped_column(String(16), nullable=False)

    target_id: Mapped[str] = mapped_column(String(128), nullable=False)

    tables: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    cron: Mapped[str] = mapped_column(String(100), nullable=False)

    timezone: Mapped[str] = mapped_column(String(64), nullable=False, default="Asia/Shanghai")
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)

    trigger_mode: Mapped[str] = mapped_column(
        String(16), nullable=False, default="cron", server_default=text("'cron'")
    )

    min_interval_seconds: Mapped[int] = mapped_column(
        Integer, nullable=False, default=600, server_default=text("600")
    )

    upstream_seen: Mapped[dict | None] = mapped_column(JSONB)

    upstream_fired_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    next_fire_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    retry_max: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    retry_interval_seconds: Mapped[int] = mapped_column(Integer, nullable=False, default=300)
    timeout_seconds: Mapped[int] = mapped_column(Integer, nullable=False, default=21600)

    with_upstream: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    after: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)

    channel_ids: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    stale_after_hours: Mapped[int | None] = mapped_column(Integer)

    consecutive_skips: Mapped[int] = mapped_column(Integer, nullable=False, default=0)

    alert_state: Mapped[str] = mapped_column(
        String(16), nullable=False, default="ok", server_default=text("'ok'")
    )
    alert_sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    owner: Mapped[dict | None] = mapped_column(JSONB)
    created_by: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    updated_by: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    __table_args__ = (
        CheckConstraint(f"kind IN ({_quoted(SCHEDULE_KINDS)})", name="ck_task_schedule_kind"),
        CheckConstraint(
            f"trigger_mode IN ({_quoted(TRIGGER_MODES)})", name="ck_task_schedule_trigger_mode"
        ),
        UniqueConstraint("kind", "target_id", name="uq_task_schedule_target"),
        Index("ix_task_schedule_due", "next_fire_at", postgresql_where=text("enabled")),
    )


class TaskRun(Base):
    __tablename__ = "task_run"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(String(64), nullable=False)
    space_id: Mapped[str | None] = mapped_column(String(36))

    schedule_id: Mapped[str | None] = mapped_column(
        ForeignKey("task_schedule.id", ondelete="SET NULL"), index=True
    )
    kind: Mapped[str] = mapped_column(String(16), nullable=False)
    target_id: Mapped[str] = mapped_column(String(128), nullable=False)
    scheduled_for: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    trigger: Mapped[str] = mapped_column("trigger_type", String(16), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="queued")

    reason: Mapped[str | None] = mapped_column(Text)
    plan: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)

    retry_max: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    retry_interval_seconds: Mapped[int] = mapped_column(Integer, nullable=False, default=300)
    timeout_seconds: Mapped[int] = mapped_column(Integer, nullable=False, default=21600)

    actor_id: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    retry_of: Mapped[str | None] = mapped_column(String(36))
    cancel_requested: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )

    waiting: Mapped[str | None] = mapped_column(Text)

    alert_checked: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    __table_args__ = (
        CheckConstraint(f"status IN ({_quoted(RUN_STATUSES)})", name="ck_task_run_status"),
        CheckConstraint(f"trigger_type IN ({_quoted(RUN_TRIGGERS)})", name="ck_task_run_trigger"),
        Index(
            "uq_task_run_schedule_slot",
            "schedule_id",
            "scheduled_for",
            unique=True,
            postgresql_where=text("scheduled_for IS NOT NULL"),
        ),
        Index("ix_task_run_space_created", "tenant_id", "space_id", "created_at"),
        Index("ix_task_run_target", "kind", "target_id"),
        Index(
            "ix_task_run_active", "status", postgresql_where=text("status IN ('queued', 'running')")
        ),
        Index("ix_task_run_created", "created_at"),
        Index(
            "ix_task_run_alert_pending",
            "created_at",
            postgresql_where=text("NOT alert_checked AND status NOT IN ('queued', 'running')"),
        ),
    )


class TaskRunNode(Base):
    __tablename__ = "task_run_node"

    run_id: Mapped[str] = mapped_column(
        ForeignKey("task_run.id", ondelete="CASCADE"), primary_key=True
    )
    key: Mapped[str] = mapped_column(String(200), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(String(64), nullable=False)
    position: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    kind: Mapped[str] = mapped_column(String(16), nullable=False)
    target_id: Mapped[str | None] = mapped_column(String(128))
    after: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="pending")
    attempt: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    job_id: Mapped[str | None] = mapped_column(String(36), index=True)

    next_attempt_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    error: Mapped[str | None] = mapped_column(Text)

    detail: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)

    __table_args__ = (
        CheckConstraint(f"status IN ({_quoted(NODE_STATUSES)})", name="ck_task_run_node_status"),
        CheckConstraint(f"kind IN ({_quoted(NODE_KINDS)})", name="ck_task_run_node_kind"),
    )


class TaskRunEvent(Base):
    __tablename__ = "task_run_event"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    run_id: Mapped[str] = mapped_column(
        ForeignKey("task_run.id", ondelete="CASCADE"), nullable=False, index=True
    )
    tenant_id: Mapped[str] = mapped_column(String(64), nullable=False)
    node_key: Mapped[str | None] = mapped_column(String(200))
    level: Mapped[str] = mapped_column(String(8), nullable=False, default="info")
    message: Mapped[str] = mapped_column(Text, nullable=False)
    detail: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    __table_args__ = (
        CheckConstraint("level IN ('info', 'warning', 'error')", name="ck_task_run_event_level"),
    )


SCHEDULES = cast(Table, TaskSchedule.__table__)
RUNS = cast(Table, TaskRun.__table__)
NODES = cast(Table, TaskRunNode.__table__)
EVENTS = cast(Table, TaskRunEvent.__table__)
