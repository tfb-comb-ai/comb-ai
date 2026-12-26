import sqlalchemy as sa
from alembic import op

revision = "0238_oidc_open_signup"
down_revision = "0237_legal_consent"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "oidc_provider",
        sa.Column("open_signup", sa.Boolean(), nullable=False, server_default=sa.false()),
    )


def downgrade() -> None:
    op.drop_column("oidc_provider", "open_signup")
