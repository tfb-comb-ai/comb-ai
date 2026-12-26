import sqlalchemy as sa
from alembic import op

revision = "0239_signup_llm_quota"
down_revision = "0238_oidc_open_signup"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "system_signup",
        sa.Column("llm_daily_tokens", sa.Integer(), nullable=False, server_default="200000"),
    )


def downgrade() -> None:
    op.drop_column("system_signup", "llm_daily_tokens")
