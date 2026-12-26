from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision: str = "0024_flow_job_control"
down_revision: str | None = "0023_cube_snapshot"
branch_labels: str | None = None
depends_on: str | None = None


def upgrade() -> None:
    op.add_column(
        "workflow",
        sa.Column("lane", sa.String(64), nullable=False, server_default=""),
    )
    op.add_column(
        "workflow",
        sa.Column("timeout_seconds", sa.Integer(), nullable=False, server_default=sa.text("0")),
    )

    op.add_column(
        "workflow_run",
        sa.Column("lane", sa.String(64), nullable=False, server_default=""),
    )
    op.add_column(
        "workflow_run",
        sa.Column(
            "cancel_requested", sa.Boolean(), nullable=False, server_default=sa.text("false")
        ),
    )
    op.add_column("workflow_run", sa.Column("worker_id", sa.String(64)))
    op.add_column("workflow_run", sa.Column("claimed_at", sa.DateTime(timezone=True)))
    op.add_column("workflow_run", sa.Column("heartbeat_at", sa.DateTime(timezone=True)))
    op.add_column("workflow_run", sa.Column("deadline_at", sa.DateTime(timezone=True)))

    op.execute("UPDATE workflow_run SET lane = workflow_id WHERE lane = ''")

    op.create_index("ix_workflow_run_claim", "workflow_run", ["status", "lane", "started_at"])

    op.drop_constraint("ck_workflow_run_status", "workflow_run", type_="check")
    op.create_check_constraint(
        "ck_workflow_run_status",
        "workflow_run",
        "status IN ('queued','running','success','failed','cancelled')",
    )

    op.drop_constraint("ck_workflow_node_run_status", "workflow_node_run", type_="check")
    op.create_check_constraint(
        "ck_workflow_node_run_status",
        "workflow_node_run",
        "status IN ('running','success','failed','skipped','cancelled')",
    )

    op.execute(
        """
        UPDATE workflow_run
           SET status = 'failed',
               finished_at = now(),
               error = '执行进程重启了，这次执行没有结果（迁移 0023 收尾）'
         WHERE status IN ('queued', 'running')
        """
    )


def downgrade() -> None:
    op.drop_constraint("ck_workflow_node_run_status", "workflow_node_run", type_="check")
    op.create_check_constraint(
        "ck_workflow_node_run_status",
        "workflow_node_run",
        "status IN ('running','success','failed','skipped')",
    )
    op.drop_constraint("ck_workflow_run_status", "workflow_run", type_="check")
    op.create_check_constraint(
        "ck_workflow_run_status",
        "workflow_run",
        "status IN ('queued','running','success','failed')",
    )
    op.drop_index("ix_workflow_run_claim", table_name="workflow_run")
    for column in (
        "deadline_at",
        "heartbeat_at",
        "claimed_at",
        "worker_id",
        "cancel_requested",
        "lane",
    ):
        op.drop_column("workflow_run", column)
    op.drop_column("workflow", "timeout_seconds")
    op.drop_column("workflow", "lane")
