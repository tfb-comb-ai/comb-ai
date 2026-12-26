import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0190_task_upstream_trigger"
down_revision = "0189_role_redraw"
branch_labels = None
depends_on = None

OLD_KINDS = "kind IN ('dataset', 'check', 'models', 'environment')"
NEW_KINDS = "kind IN ('dataset', 'check', 'models', 'environment', 'workflow')"


def upgrade() -> None:
    op.add_column(
        "task_schedule",
        sa.Column("trigger_mode", sa.String(16), nullable=False, server_default="cron"),
    )
    op.add_column(
        "task_schedule",
        sa.Column("min_interval_seconds", sa.Integer(), nullable=False, server_default="600"),
    )
    op.add_column("task_schedule", sa.Column("upstream_seen", postgresql.JSONB()))
    op.add_column("task_schedule", sa.Column("upstream_fired_at", sa.DateTime(timezone=True)))
    op.create_check_constraint(
        "ck_task_schedule_trigger_mode", "task_schedule", "trigger_mode IN ('cron', 'upstream')"
    )
    op.drop_constraint("ck_task_run_node_kind", "task_run_node", type_="check")
    op.create_check_constraint("ck_task_run_node_kind", "task_run_node", NEW_KINDS)


def downgrade() -> None:
    import logging

    log = logging.getLogger("alembic.runtime.migration")
    bind = op.get_bind()
    for row in bind.execute(
        sa.text("SELECT id, kind, target_id FROM task_schedule WHERE trigger_mode = 'upstream'")
    ):
        log.info(
            "0190 降级：上游触发的计划 %s（%s %s）改成停用的每小时一次",
            row.id,
            row.kind,
            row.target_id,
        )
    op.execute(
        "UPDATE task_schedule SET cron = '0 * * * *', enabled = false "
        "WHERE trigger_mode = 'upstream'"
    )
    op.execute("UPDATE task_run_node SET kind = 'check' WHERE kind = 'workflow'")
    op.drop_constraint("ck_task_run_node_kind", "task_run_node", type_="check")
    op.create_check_constraint("ck_task_run_node_kind", "task_run_node", OLD_KINDS)
    op.drop_constraint("ck_task_schedule_trigger_mode", "task_schedule", type_="check")
    op.drop_column("task_schedule", "upstream_fired_at")
    op.drop_column("task_schedule", "upstream_seen")
    op.drop_column("task_schedule", "min_interval_seconds")
    op.drop_column("task_schedule", "trigger_mode")
