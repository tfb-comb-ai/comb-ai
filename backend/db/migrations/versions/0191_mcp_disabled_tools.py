import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0191_mcp_disabled_tools"
down_revision = "0190_task_upstream_trigger"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "system_ai_provider",
        sa.Column(
            "mcp_disabled_tools",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
    )


def downgrade() -> None:
    op.drop_column("system_ai_provider", "mcp_disabled_tools")
