import sqlalchemy as sa
from alembic import op

revision = "0236_signup_turnstile"
down_revision = "0235_open_signup"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "system_signup",
        sa.Column("turnstile_enabled", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.add_column(
        "system_signup",
        sa.Column("turnstile_site_key", sa.String(200), nullable=False, server_default=""),
    )
    op.add_column(
        "system_signup",
        sa.Column("turnstile_secret_enc", sa.Text(), nullable=False, server_default=""),
    )


def downgrade() -> None:
    op.drop_column("system_signup", "turnstile_secret_enc")
    op.drop_column("system_signup", "turnstile_site_key")
    op.drop_column("system_signup", "turnstile_enabled")
