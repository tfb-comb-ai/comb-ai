import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0194_sso_pending_claim"
down_revision = "0193_oauth2_login"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "oidc_provider",
        sa.Column("match_linked", sa.Boolean(), nullable=False, server_default=sa.text("false")),
    )
    op.create_table(
        "sso_pending_claim",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False, index=True),
        sa.Column(
            "provider_id",
            sa.String(64),
            sa.ForeignKey("oidc_provider.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("issuer", sa.Text(), nullable=False),
        sa.Column("subject", sa.String(255), nullable=False),
        sa.Column("display_name", sa.String(200), nullable=False, server_default=""),
        sa.Column("email", sa.String(320), nullable=False, server_default=""),
        sa.Column("match_value", sa.String(320), nullable=False, server_default=""),
        sa.Column("reason", sa.String(64), nullable=False),
        sa.Column("message", sa.Text(), nullable=False, server_default=""),
        sa.Column(
            "candidates", postgresql.JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")
        ),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("status", sa.String(16), nullable=False, server_default="pending"),
        sa.Column("resolved_by", sa.String(64)),
        sa.Column("resolved_user_id", sa.String(36)),
        sa.Column("resolved_at", sa.DateTime(timezone=True)),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.UniqueConstraint("provider_id", "subject", name="uq_sso_pending_provider_subject"),
    )


def downgrade() -> None:
    op.drop_table("sso_pending_claim")
    op.drop_column("oidc_provider", "match_linked")
