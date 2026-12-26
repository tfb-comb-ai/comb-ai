import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0154_ai_model_thinking"
down_revision = "0153_ai_model_price"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("ai_model", sa.Column("thinking", JSONB(), nullable=True))


def downgrade() -> None:
    op.drop_column("ai_model", "thinking")
