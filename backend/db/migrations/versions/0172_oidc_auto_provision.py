import sqlalchemy as sa
from alembic import op

revision = "0172_oidc_auto_provision"
down_revision = "0171_error_log"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "oidc_provider",
        sa.Column("auto_provision", sa.Boolean(), nullable=False, server_default=sa.false()),
    )


def downgrade() -> None:
    op.drop_column("oidc_provider", "auto_provision")
