from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0009_flow_debug_cache"
down_revision: str | None = "0008_workflow"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:

    op.create_table(
        "flow_debug_cache",
        sa.Column("workflow_id", sa.String(length=64), nullable=False),
        sa.Column("actor_id", sa.String(length=64), nullable=False),
        sa.Column("node_label", sa.String(length=200), nullable=False),
        sa.Column("value", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("rows", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("row_count", sa.Integer(), nullable=False),
        sa.Column("oversized", sa.Boolean(), nullable=False),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("workflow_id", "actor_id", "node_label"),
    )
    op.create_index(
        "ix_flow_debug_cache_workflow",
        "flow_debug_cache",
        ["workflow_id", "actor_id"],
        unique=False,
    )


def downgrade() -> None:

    op.drop_index("ix_flow_debug_cache_workflow", table_name="flow_debug_cache")
    op.drop_table("flow_debug_cache")
