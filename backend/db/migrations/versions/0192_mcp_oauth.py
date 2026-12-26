import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0192_mcp_oauth"
down_revision = "0191_mcp_disabled_tools"
branch_labels = None
depends_on = None

CLIENT = sa.String(2048)


def _now() -> sa.Column:
    return sa.Column(
        "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
    )


def upgrade() -> None:
    op.create_table(
        "system_mcp_oauth",
        sa.Column("id", sa.SmallInteger(), primary_key=True, autoincrement=False),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("default_login_provider", sa.String(64)),
        sa.Column("updated_by", sa.String(64), nullable=False, server_default=""),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint("id = 1", name="ck_system_mcp_oauth_singleton"),
    )
    op.create_table(
        "oauth_client",
        sa.Column("id", CLIENT, primary_key=True),
        sa.Column("source", sa.String(8), nullable=False),
        sa.Column("client_name", sa.String(200), nullable=False),
        sa.Column("client_uri", sa.Text()),
        sa.Column("redirect_uris", postgresql.JSONB(), nullable=False),
        sa.Column("auth_method", sa.String(32), nullable=False),
        sa.Column("secret_hash", sa.String(64)),
        sa.Column("trusted", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("blocked", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column(
            "metadata", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")
        ),
        sa.Column("created_ip", sa.String(64), nullable=False, server_default=""),
        _now(),
        sa.Column("fetched_until", sa.DateTime(timezone=True)),
        sa.Column("last_used_at", sa.DateTime(timezone=True)),
        sa.CheckConstraint("source IN ('dcr', 'cimd')", name="ck_oauth_client_source"),
        sa.CheckConstraint(
            "auth_method IN ('none', 'client_secret_basic', 'client_secret_post')",
            name="ck_oauth_client_auth_method",
        ),
    )
    op.create_table(
        "oauth_request",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column(
            "client_id",
            CLIENT,
            sa.ForeignKey("oauth_client.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("redirect_uri", sa.Text(), nullable=False),
        sa.Column("scopes", postgresql.JSONB(), nullable=False),
        sa.Column("resource", sa.Text(), nullable=False),
        sa.Column("state", sa.Text()),
        sa.Column("code_challenge", sa.String(128), nullable=False),
        sa.Column("error", sa.String(64)),
        sa.Column("error_description", sa.Text()),
        _now(),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("used_at", sa.DateTime(timezone=True)),
    )
    op.create_table(
        "oauth_grant",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column(
            "user_id",
            sa.String(36),
            sa.ForeignKey("app_user.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "client_id",
            CLIENT,
            sa.ForeignKey("oauth_client.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("scopes", postgresql.JSONB(), nullable=False),
        sa.Column("resource", sa.Text(), nullable=False),
        sa.Column("auth_version", sa.Integer(), nullable=False),
        _now(),
        sa.Column("last_used_at", sa.DateTime(timezone=True)),
        sa.Column("revoked_at", sa.DateTime(timezone=True)),
        sa.Column("revoked_reason", sa.String(32)),
    )
    op.create_index("ix_oauth_grant_user_client", "oauth_grant", ["user_id", "client_id"])
    op.create_index("ix_oauth_grant_client_id", "oauth_grant", ["client_id"])
    op.create_table(
        "oauth_code",
        sa.Column("code_hash", sa.String(64), primary_key=True),
        sa.Column(
            "client_id",
            CLIENT,
            sa.ForeignKey("oauth_client.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column(
            "user_id",
            sa.String(36),
            sa.ForeignKey("app_user.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("redirect_uri", sa.Text(), nullable=False),
        sa.Column("scopes", postgresql.JSONB(), nullable=False),
        sa.Column("resource", sa.Text(), nullable=False),
        sa.Column("code_challenge", sa.String(128), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("used_at", sa.DateTime(timezone=True)),
        sa.Column("grant_id", sa.String(36), sa.ForeignKey("oauth_grant.id", ondelete="SET NULL")),
    )
    op.create_table(
        "oauth_refresh_token",
        sa.Column("token_hash", sa.String(64), primary_key=True),
        sa.Column(
            "grant_id",
            sa.String(36),
            sa.ForeignKey("oauth_grant.id", ondelete="CASCADE"),
            nullable=False,
        ),
        _now(),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("used_at", sa.DateTime(timezone=True)),
    )
    op.create_index("ix_oauth_refresh_token_grant_id", "oauth_refresh_token", ["grant_id"])
    op.create_table(
        "oauth_consent",
        sa.Column(
            "user_id",
            sa.String(36),
            sa.ForeignKey("app_user.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "client_id",
            CLIENT,
            sa.ForeignKey("oauth_client.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column("scopes", postgresql.JSONB(), nullable=False),
        _now(),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    )


def downgrade() -> None:
    for table in (
        "oauth_consent",
        "oauth_refresh_token",
        "oauth_code",
        "oauth_grant",
        "oauth_request",
        "oauth_client",
        "system_mcp_oauth",
    ):
        op.drop_table(table)
