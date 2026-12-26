from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0013_workflow_run_queue"
down_revision: str | None = "0012_connections_and_datasets"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:

    op.add_column(
        "workflow_run",
        sa.Column(
            "request",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
        ),
    )
    op.alter_column(
        "workflow_run",
        "status",
        existing_type=sa.VARCHAR(length=16),
        server_default=sa.text("'queued'"),
        existing_nullable=False,
    )
    op.add_column(
        "workflow_node_run",
        sa.Column("seq", sa.Integer(), server_default=sa.text("0"), nullable=False),
    )

    op.drop_constraint("ck_workflow_run_status", "workflow_run", type_="check")
    op.create_check_constraint(
        "ck_workflow_run_status",
        "workflow_run",
        "status IN ('queued','running','success','failed')",
    )
    op.drop_constraint("ck_workflow_node_run_status", "workflow_node_run", type_="check")
    op.create_check_constraint(
        "ck_workflow_node_run_status",
        "workflow_node_run",
        "status IN ('running','success','failed','skipped')",
    )


def downgrade() -> None:

    op.alter_column(
        "workflow_run",
        "status",
        existing_type=sa.VARCHAR(length=16),
        server_default=None,
        existing_nullable=False,
    )
    op.drop_column("workflow_node_run", "seq")
    op.drop_column("workflow_run", "request")
