import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0210_mcp_call_detail"
down_revision = "0209_mcp_call_log"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "mcp_call_detail",
        sa.Column(
            "call_id",
            sa.BigInteger(),
            sa.ForeignKey("mcp_call_log.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column("arguments", JSONB()),
        sa.Column("arguments_truncated", sa.Boolean(), nullable=False, server_default="false"),
        sa.Column("result", JSONB()),
        sa.Column("result_truncated", sa.Boolean(), nullable=False, server_default="false"),
    )
    op.add_column(
        "system_log_retention",
        sa.Column("mcp_log_days", sa.Integer(), nullable=False, server_default="30"),
    )


def downgrade() -> None:
    op.drop_column("system_log_retention", "mcp_log_days")
    op.drop_table("mcp_call_detail")
