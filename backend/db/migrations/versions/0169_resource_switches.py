import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0169_resource_switches"
down_revision = "0168_report_embed_access"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "workspace_resource_policy",
        sa.Column(
            "disabled_actions",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
    )


def downgrade() -> None:
    op.drop_column("workspace_resource_policy", "disabled_actions")
