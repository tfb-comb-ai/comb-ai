import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0209_mcp_call_log"
down_revision = "0208_table_last_used"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "mcp_call_log",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column("request_id", sa.String(36), nullable=False),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column("actor_type", sa.String(16), nullable=False),
        sa.Column("actor_id", sa.String(64), nullable=False),
        sa.Column("via", sa.String(16), nullable=False),
        sa.Column("client_id", sa.String(200)),
        sa.Column("tool", sa.String(64), nullable=False),
        sa.Column("model_id", sa.String(64)),
        sa.Column("view", sa.String(128)),
        sa.Column("space_id", sa.String(64)),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("error_code", sa.String(32)),
        sa.Column("error", sa.String(500)),
        sa.Column("rows", sa.Integer()),
        sa.Column("truncated", sa.Boolean()),
        sa.Column("duration_ms", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("args_summary", JSONB(), nullable=False, server_default="{}"),
        sa.Column(
            "occurred_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
    )
    op.create_index("ix_mcp_call_log_tenant_at", "mcp_call_log", ["tenant_id", "occurred_at"])
    op.create_index(
        "ix_mcp_call_log_actor_at", "mcp_call_log", ["tenant_id", "actor_id", "occurred_at"]
    )
    op.create_index(
        "ix_mcp_call_log_model_at", "mcp_call_log", ["tenant_id", "model_id", "occurred_at"]
    )


def downgrade() -> None:
    op.drop_table("mcp_call_log")
