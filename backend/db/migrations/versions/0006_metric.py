from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0006_metric"
down_revision: str | None = "0005_sql_query_history"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:

    op.create_table(
        "metric",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("alias", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("formula", sa.Text(), nullable=False),
        sa.Column("dataset_id", sa.String(length=64), nullable=False),
        sa.Column("unit", sa.String(length=32), nullable=False),
        sa.Column("domain", sa.String(length=64), nullable=False),
        sa.Column("owner", sa.String(length=64), nullable=False),
        sa.Column("sensitivity", sa.String(length=16), nullable=False),
        sa.Column("default_dimensions", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("display_scale", sa.Integer(), nullable=True),
        sa.Column("value_type", sa.String(length=16), nullable=False),
        sa.Column("value_scale", sa.Integer(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "value_type IN ('decimal','integer','float')", name="ck_metric_value_type"
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_metric_updated_at", "metric", ["updated_at"], unique=False)
    op.create_table(
        "metric_revision",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("metric_id", sa.String(length=64), nullable=False),
        sa.Column("action", sa.String(length=16), nullable=False),
        sa.Column("actor_id", sa.String(length=64), nullable=False),
        sa.Column("snapshot", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column(
            "occurred_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("action IN ('create','update','delete')", name="ck_metric_rev_action"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_metric_revision_metric_at",
        "metric_revision",
        ["metric_id", "occurred_at"],
        unique=False,
    )


def downgrade() -> None:

    op.drop_index("ix_metric_revision_metric_at", table_name="metric_revision")
    op.drop_table("metric_revision")
    op.drop_index("ix_metric_updated_at", table_name="metric")
    op.drop_table("metric")
