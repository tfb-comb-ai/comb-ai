import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0094_localizations"
down_revision = "0093_credential_identity_final"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("app_user", sa.Column("locale", sa.String(16), nullable=True))
    op.create_check_constraint(
        "ck_app_user_locale", "app_user", "locale IS NULL OR locale IN ('zh-CN','en')"
    )
    op.add_column(
        "table_asset",
        sa.Column(
            "localizations",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
    )


def downgrade() -> None:
    op.drop_column("table_asset", "localizations")
    op.drop_constraint("ck_app_user_locale", "app_user", type_="check")
    op.drop_column("app_user", "locale")
