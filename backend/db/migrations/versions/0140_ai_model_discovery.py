import sqlalchemy as sa
from alembic import op

revision = "0140_ai_model_discovery"
down_revision = "0139_tenant_snapshot_reader"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "ai_provider", sa.Column("kind", sa.String(16), nullable=False, server_default="openai")
    )
    op.add_column(
        "ai_model", sa.Column("limits_mode", sa.String(16), nullable=False, server_default="manual")
    )
    op.add_column(
        "ai_model", sa.Column("limits_source", sa.String(200), nullable=False, server_default="")
    )


def downgrade() -> None:
    op.drop_column("ai_model", "limits_source")
    op.drop_column("ai_model", "limits_mode")
    op.drop_column("ai_provider", "kind")
