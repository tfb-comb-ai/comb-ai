import sqlalchemy as sa
from alembic import op

revision = "0141_ai_provider_presets"
down_revision = "0140_ai_model_discovery"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("ai_provider", sa.Column("preset_id", sa.String(64), nullable=True))


def downgrade() -> None:
    op.drop_column("ai_provider", "preset_id")
