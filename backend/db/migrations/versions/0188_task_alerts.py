import json
from collections.abc import Callable
from typing import Any

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0188_task_alerts"
down_revision = "0187_task_schedule"
branch_labels = None
depends_on = None

OLD_BUILDER = [
    "reports.view", "reports.use", "reports.create", "reports.edit", "reports.delete",
    "reports.publish", "reports.share", "reports.copy", "reports.export", "reports.manage",
    "folders.view", "folders.create", "folders.edit", "folders.delete", "folders.manage",
    "models.view", "models.use", "models.preview", "models.create", "models.edit",
    "models.delete", "models.publish", "models.copy", "models.export", "models.manage",
    "datasets.view", "datasets.use", "datasets.preview", "datasets.create", "datasets.edit",
    "datasets.delete", "datasets.run", "datasets.publish", "datasets.schedule",
    "datasets.export", "datasets.manage",
    "tables.view", "tables.use", "tables.preview", "tables.create", "tables.edit",
    "tables.delete", "tables.export", "tables.manage",
    "connections.view", "connections.use", "code.edit", "rowpolicy.manage", "rowpolicy.bind",
    "portal.edit",
]  # fmt: skip
NEW = "alerts.edit"

_SAME_SET = "actions @> CAST(:base AS jsonb) AND CAST(:base AS jsonb) @> actions"


def update(execute: Callable[..., Any], *, forward: bool = True) -> None:

    if forward:
        stmt = sa.text(
            "UPDATE workspace_role SET actions = actions || CAST(:new AS jsonb), "
            "revision = revision + 1 "
            f"WHERE system IN ('data_analyst', 'data_engineer') AND {_SAME_SET}"
        ).bindparams(base=json.dumps(OLD_BUILDER, ensure_ascii=False), new=json.dumps([NEW]))
    else:
        stmt = sa.text(
            "UPDATE workspace_role SET actions = actions - :new, revision = revision + 1 "
            f"WHERE system IN ('data_analyst', 'data_engineer') AND {_SAME_SET}"
        ).bindparams(base=json.dumps([*OLD_BUILDER, NEW], ensure_ascii=False), new=NEW)
    execute(stmt)


def upgrade() -> None:
    op.create_table(
        "alert_channel",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column("space_id", sa.String(36), sa.ForeignKey("workspace.id", ondelete="CASCADE")),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("config", sa.Text(), nullable=False),
        sa.Column("hint", postgresql.JSONB(), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False),
        sa.Column("only_platform", sa.Boolean(), nullable=False),
        sa.Column("failing_notified_at", sa.DateTime(timezone=True)),
        sa.Column("created_by", sa.String(64), nullable=False),
        sa.Column("updated_by", sa.String(64), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint(
            "kind IN ('feishu', 'wecom', 'dingtalk', 'email')", name="ck_alert_channel_kind"
        ),
    )
    op.create_index("ix_alert_channel_space_id", "alert_channel", ["space_id"])
    op.create_index("ix_alert_channel_tenant", "alert_channel", ["tenant_id", "space_id"])
    op.create_table(
        "alert_delivery",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column(
            "channel_id",
            sa.String(36),
            sa.ForeignKey("alert_channel.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("schedule_id", sa.String(36)),
        sa.Column("run_id", sa.String(36)),
        sa.Column("event", sa.String(24), nullable=False),
        sa.Column("title", sa.String(300), nullable=False),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("attempt", sa.Integer(), nullable=False),
        sa.Column("next_attempt_at", sa.DateTime(timezone=True)),
        sa.Column("error", sa.Text()),
        sa.Column("attempts", postgresql.JSONB(), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column("sent_at", sa.DateTime(timezone=True)),
        sa.CheckConstraint(
            "status IN ('pending', 'ok', 'failed')", name="ck_alert_delivery_status"
        ),
        sa.CheckConstraint(
            "event IN ('failure', 'recovery', 'skipping', 'stale', 'heartbeat', 'heartbeat_ok', "
            "'delivery_failing', 'test')",
            name="ck_alert_delivery_event",
        ),
    )
    op.create_index("ix_alert_delivery_channel_id", "alert_delivery", ["channel_id"])
    op.create_index(
        "ix_alert_delivery_pending",
        "alert_delivery",
        ["next_attempt_at"],
        postgresql_where=sa.text("status = 'pending'"),
    )
    op.create_index("ix_alert_delivery_created", "alert_delivery", ["created_at"])
    op.create_table(
        "service_heartbeat",
        sa.Column("service", sa.String(32), primary_key=True),
        sa.Column("host", sa.String(200), nullable=False),
        sa.Column("beat_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("alerted_at", sa.DateTime(timezone=True)),
    )
    op.add_column(
        "task_schedule",
        sa.Column("alert_state", sa.String(16), server_default=sa.text("'ok'"), nullable=False),
    )
    op.add_column("task_schedule", sa.Column("alert_sent_at", sa.DateTime(timezone=True)))

    op.add_column(
        "task_run",
        sa.Column("alert_checked", sa.Boolean(), server_default=sa.true(), nullable=False),
    )
    op.alter_column("task_run", "alert_checked", server_default=sa.false())

    op.execute("UPDATE task_run SET alert_checked = false WHERE status IN ('queued', 'running')")
    op.create_index(
        "ix_task_run_alert_pending",
        "task_run",
        ["created_at"],
        postgresql_where=sa.text("NOT alert_checked AND status NOT IN ('queued', 'running')"),
    )
    update(op.execute)


def downgrade() -> None:
    update(op.execute, forward=False)
    op.drop_index("ix_task_run_alert_pending", table_name="task_run")
    op.drop_column("task_run", "alert_checked")
    op.drop_column("task_schedule", "alert_sent_at")
    op.drop_column("task_schedule", "alert_state")
    op.drop_table("service_heartbeat")
    op.drop_table("alert_delivery")
    op.drop_table("alert_channel")
