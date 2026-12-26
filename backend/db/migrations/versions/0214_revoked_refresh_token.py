import sqlalchemy as sa
from alembic import op

revision = "0214_revoked_refresh_token"
down_revision = "0213_data_access_override"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "revoked_refresh_token",
        sa.Column("jti", sa.String(64), primary_key=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_revoked_refresh_token_expires_at", "revoked_refresh_token", ["expires_at"])


def downgrade() -> None:
    op.drop_table("revoked_refresh_token")
