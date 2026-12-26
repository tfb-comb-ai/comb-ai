import sqlalchemy as sa
from alembic import op

revision = "0200_mcp_people_info"
down_revision = "0199_embed_hide_sharer"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "system_ai_provider",
        sa.Column(
            "mcp_people_info",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
    )


def downgrade() -> None:
    op.drop_column("system_ai_provider", "mcp_people_info")
