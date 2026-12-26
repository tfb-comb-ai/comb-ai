import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0237_legal_consent"
down_revision = "0236_signup_turnstile"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "system_signup",
        sa.Column("legal", JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
    )
    op.add_column(
        "system_signup",
        sa.Column("legal_reconsent", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.create_table(
        "legal_consent",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column(
            "user_id",
            sa.String(36),
            sa.ForeignKey("app_user.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("version", sa.String(64), nullable=False),
        sa.Column(
            "accepted_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column("ip", sa.String(64), nullable=False, server_default=""),
        sa.Column("user_agent", sa.String(400), nullable=False, server_default=""),
    )
    op.create_index("ix_legal_consent_user", "legal_consent", ["user_id", "kind"])


def downgrade() -> None:
    op.drop_index("ix_legal_consent_user", table_name="legal_consent")
    op.drop_table("legal_consent")
    op.drop_column("system_signup", "legal_reconsent")
    op.drop_column("system_signup", "legal")
