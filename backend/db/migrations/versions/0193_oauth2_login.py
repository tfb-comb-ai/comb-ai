import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0193_oauth2_login"
down_revision = "0192_mcp_oauth"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "oidc_provider",
        sa.Column("protocol", sa.String(16), nullable=False, server_default="oidc"),
    )
    for name in ("endpoints", "match"):
        op.add_column(
            "oidc_provider",
            sa.Column(
                name, postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")
            ),
        )


def downgrade() -> None:
    op.execute("DELETE FROM oidc_provider WHERE protocol <> 'oidc'")
    for name in ("match", "endpoints", "protocol"):
        op.drop_column("oidc_provider", name)
