import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0142_ai_tenant_policy"
down_revision = "0141_ai_provider_presets"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "ai_tenant_policy",
        sa.Column("tenant_id", sa.String(64), primary_key=True),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("model_ids", JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("daily_token_quota", sa.BigInteger(), nullable=True),
        sa.Column("updated_by", sa.String(64), nullable=False, server_default=""),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    )
    op.create_index("ix_ai_usage_tenant_day", "ai_usage_daily", ["tenant_id", "day"])


def downgrade() -> None:
    op.drop_index("ix_ai_usage_tenant_day", table_name="ai_usage_daily")
    op.drop_table("ai_tenant_policy")
