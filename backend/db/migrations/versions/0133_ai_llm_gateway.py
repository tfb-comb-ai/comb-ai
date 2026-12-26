from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0133_ai_llm_gateway"
down_revision: str | None = "0132_environment_approval"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "system_ai_provider",
        sa.Column("context_window", sa.Integer(), nullable=False, server_default="128000"),
    )
    op.add_column("system_ai_provider", sa.Column("daily_token_quota", sa.BigInteger()))
    op.create_table(
        "ai_usage_daily",
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column("actor_id", sa.String(64), nullable=False),
        sa.Column("day", sa.Date(), nullable=False),
        sa.Column("model", sa.String(200), nullable=False),
        sa.Column("input_tokens", sa.BigInteger(), nullable=False, server_default="0"),
        sa.Column("cache_read_tokens", sa.BigInteger(), nullable=False, server_default="0"),
        sa.Column("cache_write_tokens", sa.BigInteger(), nullable=False, server_default="0"),
        sa.Column("output_tokens", sa.BigInteger(), nullable=False, server_default="0"),
        sa.Column("requests", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("estimated_requests", sa.Integer(), nullable=False, server_default="0"),
        sa.PrimaryKeyConstraint("tenant_id", "actor_id", "day", "model"),
    )


def downgrade() -> None:
    op.drop_table("ai_usage_daily")
    op.drop_column("system_ai_provider", "daily_token_quota")
    op.drop_column("system_ai_provider", "context_window")
