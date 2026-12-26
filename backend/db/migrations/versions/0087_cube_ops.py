from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0087_cube_ops"
down_revision: str | None = "0086_dashboard_kind"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("query_log", sa.Column("tenant_id", sa.String(64), nullable=True))
    op.add_column("query_log", sa.Column("model_id", sa.String(64), nullable=True))
    op.add_column("query_log", sa.Column("instance", sa.String(200), nullable=True))
    op.add_column(
        "query_log", sa.Column("kind", sa.String(16), nullable=False, server_default="query")
    )
    op.add_column(
        "query_log", sa.Column("status", sa.String(16), nullable=False, server_default="ok")
    )
    op.add_column("query_log", sa.Column("error", sa.String(500), nullable=True))
    op.create_index("ix_query_log_tenant_at", "query_log", ["tenant_id", "occurred_at"])

    op.create_table(
        "cube_log",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column(
            "received_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column("instance", sa.String(200), nullable=False),
        sa.Column("level", sa.String(8), nullable=False),
        sa.Column("message", sa.String(100), nullable=False),
        sa.Column("request_id", sa.String(64), nullable=True),
        sa.Column("tenant_id", sa.String(64), nullable=True),
        sa.Column("model_key", sa.String(64), nullable=True),
        sa.Column("duration_ms", sa.Integer(), nullable=True),
        sa.Column(
            "detail",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
        ),
    )
    op.create_index("ix_cube_log_at", "cube_log", ["occurred_at"])
    op.create_index("ix_cube_log_tenant_at", "cube_log", ["tenant_id", "occurred_at"])

    op.create_table(
        "system_log_retention",
        sa.Column("id", sa.SmallInteger(), primary_key=True, autoincrement=False),
        sa.Column("query_log_days", sa.Integer(), nullable=False, server_default="365"),
        sa.Column("cube_log_days", sa.Integer(), nullable=False, server_default="7"),
        sa.Column("cleanup_hour", sa.SmallInteger(), nullable=False, server_default="3"),
        sa.Column("last_cleanup_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("updated_by", sa.String(64), nullable=False),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint("id = 1", name="ck_system_log_retention_singleton"),
    )


def downgrade() -> None:
    op.drop_table("system_log_retention")
    op.drop_index("ix_cube_log_tenant_at", table_name="cube_log")
    op.drop_index("ix_cube_log_at", table_name="cube_log")
    op.drop_table("cube_log")
    op.drop_index("ix_query_log_tenant_at", table_name="query_log")
    for column in ("error", "status", "kind", "instance", "model_id", "tenant_id"):
        op.drop_column("query_log", column)
