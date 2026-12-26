import sqlalchemy as sa
from alembic import op

revision = "0205_ai_provider_api_format"
down_revision = "0204_workspace_code"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "ai_provider",
        sa.Column("api_format", sa.String(32), nullable=False, server_default="openai_chat"),
    )


def downgrade() -> None:
    op.drop_column("ai_provider", "api_format")
