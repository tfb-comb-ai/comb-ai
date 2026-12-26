import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0168_report_embed_access"
down_revision = "0167_dataset_schedule"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "report_embed_share",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column(
            "space_id",
            sa.String(36),
            sa.ForeignKey("workspace.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "file_id",
            sa.String(36),
            sa.ForeignKey("workspace_file.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("mode", sa.String(16), nullable=False),
        sa.Column("token_hash", sa.String(64), unique=True),
        sa.Column("link_suffix", sa.String(16), nullable=False, server_default=""),
        sa.Column("allowed_origins", postgresql.JSONB(), nullable=False, server_default="[]"),
        sa.Column("note", sa.String(200), nullable=False, server_default=""),
        sa.Column("created_by", sa.String(64), nullable=False),
        sa.Column("created_by_name", sa.String(200), nullable=False, server_default=""),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column("expires_at", sa.DateTime(timezone=True)),
        sa.Column("revoked_at", sa.DateTime(timezone=True)),
        sa.Column("revoked_by", sa.String(64)),
    )
    op.create_index("ix_report_embed_share_file", "report_embed_share", ["tenant_id", "file_id"])
    op.create_table(
        "report_access_log",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column("space_id", sa.String(36), nullable=False),
        sa.Column("file_id", sa.String(36), nullable=False),
        sa.Column(
            "occurred_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column("channel", sa.String(16), nullable=False),
        sa.Column("share_id", sa.String(36)),
        sa.Column("share_mode", sa.String(16)),
        sa.Column("actor_id", sa.String(64)),
        sa.Column("actor_name", sa.String(200), nullable=False, server_default=""),
        sa.Column("visitor_key", sa.String(64), nullable=False),
        sa.Column("parent_origin", sa.String(300), nullable=False, server_default=""),
        sa.Column("referrer", sa.String(500), nullable=False, server_default=""),
        sa.Column("ip", sa.String(64), nullable=False, server_default=""),
        sa.Column("user_agent", sa.String(400), nullable=False, server_default=""),
    )
    op.create_index(
        "ix_report_access_log_file_at", "report_access_log", ["tenant_id", "file_id", "occurred_at"]
    )
    op.create_index("ix_report_access_log_at", "report_access_log", ["occurred_at"])


def downgrade() -> None:
    op.drop_index("ix_report_access_log_at", table_name="report_access_log")
    op.drop_index("ix_report_access_log_file_at", table_name="report_access_log")
    op.drop_table("report_access_log")
    op.drop_index("ix_report_embed_share_file", table_name="report_embed_share")
    op.drop_table("report_embed_share")
