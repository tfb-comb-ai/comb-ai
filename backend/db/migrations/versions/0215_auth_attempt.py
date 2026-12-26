import sqlalchemy as sa
from alembic import op

revision = "0215_auth_attempt"
down_revision = "0214_revoked_refresh_token"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "auth_attempt",
        sa.Column("id", sa.BigInteger, sa.Identity(), primary_key=True),
        sa.Column("key", sa.String(320), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
    )
    op.create_index("ix_auth_attempt_key_created_at", "auth_attempt", ["key", "created_at"])
    op.create_index("ix_auth_attempt_created_at", "auth_attempt", ["created_at"])


def downgrade() -> None:
    op.drop_table("auth_attempt")
