import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0221_llm_content_guard"
down_revision = "0220_user_manager"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "system_ai_provider",
        sa.Column(
            "content_guard",
            postgresql.JSONB,
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
    )


def downgrade() -> None:
    op.drop_column("system_ai_provider", "content_guard")
