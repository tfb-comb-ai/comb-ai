import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0161_perf_monitoring"
down_revision = "0160_perf_analysis"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "system_perf_monitoring",
        sa.Column("id", sa.SmallInteger(), primary_key=True, autoincrement=False),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("updated_by", sa.String(64), nullable=False, server_default=""),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint("id = 1", name="ck_system_perf_monitoring_singleton"),
    )
    op.create_table(
        "perf_watch",
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column(
            "space_id",
            sa.String(36),
            sa.ForeignKey("workspace.id", ondelete="CASCADE", name="fk_perf_watch_space"),
            nullable=False,
        ),
        sa.Column("model_id", sa.String(128), nullable=False),
        sa.Column("enabled_by", sa.String(64), nullable=False),
        sa.Column(
            "enabled_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("tenant_id", "space_id", "model_id", name="pk_perf_watch"),
    )
    op.create_table(
        "perf_record",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column("tenant_id", sa.String(64), nullable=False, server_default="default"),
        sa.Column(
            "occurred_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column("request_id", sa.String(36), nullable=False),
        sa.Column(
            "space_id",
            sa.String(36),
            sa.ForeignKey("workspace.id", ondelete="CASCADE", name="fk_perf_record_space"),
            nullable=False,
        ),
        sa.Column("model_id", sa.String(128), nullable=False),
        sa.Column("source", sa.String(16), nullable=False),
        sa.Column("report_id", sa.String(64), nullable=True),
        sa.Column("tile_id", sa.String(64), nullable=True),
        sa.Column("actor_id", sa.String(64), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("row_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("total_ms", sa.Integer(), nullable=False),
        sa.Column("stages", JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("cube", JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("request", JSONB(), nullable=False),
    )
    op.create_index(
        "ix_perf_record_space_at", "perf_record", ["tenant_id", "space_id", "occurred_at"]
    )
    op.create_index("ix_perf_record_model_at", "perf_record", ["model_id", "occurred_at"])
    op.create_index("ix_perf_record_request_id", "perf_record", ["request_id"])
    op.create_index("ix_perf_record_at", "perf_record", ["occurred_at"])
    op.add_column(
        "system_log_retention",
        sa.Column("perf_record_days", sa.Integer(), nullable=False, server_default="7"),
    )


def downgrade() -> None:
    op.drop_column("system_log_retention", "perf_record_days")
    op.drop_index("ix_perf_record_at", table_name="perf_record")
    op.drop_index("ix_perf_record_request_id", table_name="perf_record")
    op.drop_index("ix_perf_record_model_at", table_name="perf_record")
    op.drop_index("ix_perf_record_space_at", table_name="perf_record")
    op.drop_table("perf_record")
    op.drop_table("perf_watch")
    op.drop_table("system_perf_monitoring")
