import sqlalchemy as sa
from alembic import op

revision = "0052_user_accounts"
down_revision = "0051_collection_upload"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "app_user",
        sa.Column("tenant_id", sa.String(64), nullable=False, server_default="default"),
    )
    op.create_index("ix_app_user_tenant_id", "app_user", ["tenant_id"])
    for column in (
        sa.Column("code", sa.String(64), nullable=False, server_default=""),
        sa.Column("remark", sa.Text, nullable=False, server_default=""),
        sa.Column("password_hash", sa.Text, nullable=False, server_default=""),
        sa.Column("access_token_hash", sa.String(64), nullable=False, server_default=""),
        sa.Column("access_token_created_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("auth_version", sa.Integer, nullable=False, server_default="1"),
    ):
        op.add_column("app_user", column)

    op.execute(
        """
        UPDATE app_user
           SET code = regexp_replace(lower(split_part(email, '@', 1)), '[^a-z0-9._-]', '_', 'g')
         WHERE email IS NOT NULL AND email <> ''
        """
    )

    op.execute("UPDATE app_user SET code = '' WHERE code !~ '^[a-z0-9]'")

    op.execute("UPDATE app_user SET code = 'u' || left(id, 8) WHERE code = ''")

    op.execute(
        """
        UPDATE app_user AS u
           SET code = u.code || '-' || ranked.seq
          FROM (
                SELECT id,
                       row_number() OVER (
                           PARTITION BY tenant_id, code ORDER BY created_at, id
                       ) AS seq
                  FROM app_user
               ) AS ranked
         WHERE ranked.id = u.id AND ranked.seq > 1
        """
    )

    op.create_index(
        "uq_app_user_code",
        "app_user",
        ["tenant_id", "code"],
        unique=True,
        postgresql_where=sa.text("code <> ''"),
    )
    op.create_index(
        "uq_app_user_access_token",
        "app_user",
        ["access_token_hash"],
        unique=True,
        postgresql_where=sa.text("access_token_hash <> ''"),
    )


def downgrade() -> None:
    op.drop_index("uq_app_user_access_token", table_name="app_user")
    op.drop_index("uq_app_user_code", table_name="app_user")
    for name in (
        "auth_version",
        "access_token_created_at",
        "access_token_hash",
        "password_hash",
        "remark",
        "code",
    ):
        op.drop_column("app_user", name)
    op.drop_index("ix_app_user_tenant_id", table_name="app_user")
    op.drop_column("app_user", "tenant_id")
