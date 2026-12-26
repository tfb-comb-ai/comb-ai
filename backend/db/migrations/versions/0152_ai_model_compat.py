import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0152_ai_model_compat"
down_revision = "0151_import_seed_per_import"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "ai_model",
        sa.Column("compat", JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
    )


def downgrade() -> None:
    op.drop_column("ai_model", "compat")
