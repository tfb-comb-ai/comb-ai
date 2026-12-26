import sqlalchemy as sa
from alembic import op

revision = "0055_user_identities_and_tokens"
down_revision = "0054_oidc_provider_tenant"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "user_identity",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False, server_default="default"),
        sa.Column(
            "user_id",
            sa.String(36),
            sa.ForeignKey("app_user.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("provider_id", sa.String(64), nullable=False, server_default=""),
        sa.Column("issuer", sa.Text, nullable=False),
        sa.Column("subject", sa.String(255), nullable=False),
        sa.Column("email", sa.String(320), nullable=False, server_default=""),
        sa.Column(
            "linked_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.UniqueConstraint("issuer", "subject", name="uq_user_identity_issuer_subject"),
    )
    op.create_index("ix_user_identity_tenant_id", "user_identity", ["tenant_id"])
    op.create_index("ix_user_identity_user_id", "user_identity", ["user_id"])
    op.create_index("ix_user_identity_user", "user_identity", ["user_id", "provider_id"])

    op.create_table(
        "user_token",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False, server_default="default"),
        sa.Column(
            "user_id",
            sa.String(36),
            sa.ForeignKey("app_user.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("name", sa.String(100), nullable=False),
        sa.Column("token_hash", sa.String(64), nullable=False, unique=True),
        sa.Column("prefix", sa.String(16), nullable=False, server_default=""),
        sa.Column("enabled", sa.Boolean, nullable=False, server_default=sa.text("true")),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column("last_used_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_user_token_tenant_id", "user_token", ["tenant_id"])
    op.create_index("ix_user_token_user_id", "user_token", ["user_id"])

    op.execute(
        """
        INSERT INTO user_identity (id, tenant_id, user_id, provider_id, issuer, subject, email)
        SELECT gen_random_uuid()::text, tenant_id, id, '', issuer, subject, COALESCE(email, '')
          FROM app_user
         WHERE issuer <> '' AND subject NOT LIKE 'pending:%'
        """
    )

    op.execute(
        """
        INSERT INTO user_token (id, tenant_id, user_id, name, token_hash, created_at)
        SELECT gen_random_uuid()::text, tenant_id, id, '升级前的个人访问令牌',
               access_token_hash, COALESCE(access_token_created_at, now())
          FROM app_user
         WHERE access_token_hash <> ''
        """
    )

    op.drop_constraint("uq_app_user_issuer_subject", "app_user", type_="unique")
    op.drop_index("uq_app_user_access_token", table_name="app_user")
    for name in ("issuer", "subject", "access_token_hash", "access_token_created_at"):
        op.drop_column("app_user", name)


def downgrade() -> None:
    op.add_column("app_user", sa.Column("issuer", sa.Text, nullable=False, server_default=""))
    op.add_column(
        "app_user", sa.Column("subject", sa.String(255), nullable=False, server_default="")
    )
    op.add_column(
        "app_user", sa.Column("access_token_hash", sa.String(64), nullable=False, server_default="")
    )
    op.add_column(
        "app_user", sa.Column("access_token_created_at", sa.DateTime(timezone=True), nullable=True)
    )

    op.execute(
        """
        UPDATE app_user AS u
           SET issuer = i.issuer, subject = i.subject
          FROM (
                SELECT DISTINCT ON (user_id) user_id, issuer, subject
                  FROM user_identity ORDER BY user_id, linked_at
               ) AS i
         WHERE i.user_id = u.id
        """
    )
    op.execute(
        """
        UPDATE app_user AS u
           SET access_token_hash = t.token_hash, access_token_created_at = t.created_at
          FROM (
                SELECT DISTINCT ON (user_id) user_id, token_hash, created_at
                  FROM user_token ORDER BY user_id, created_at
               ) AS t
         WHERE t.user_id = u.id
        """
    )
    op.create_unique_constraint("uq_app_user_issuer_subject", "app_user", ["issuer", "subject"])
    op.create_index(
        "uq_app_user_access_token",
        "app_user",
        ["access_token_hash"],
        unique=True,
        postgresql_where=sa.text("access_token_hash <> ''"),
    )
    op.drop_table("user_token")
    op.drop_table("user_identity")
