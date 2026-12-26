from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0231_oauth_device_code"
down_revision = "0228_connection_kinds"
branch_labels = None
depends_on = None


def upgrade() -> None:
    moment = sa.DateTime(timezone=True)
    op.create_table(
        "oauth_device_code",
        sa.Column("device_hash", sa.String(64), primary_key=True),
        sa.Column("user_code_hash", sa.String(64), nullable=False, unique=True),
        sa.Column(
            "client_id",
            sa.String(2048),
            sa.ForeignKey("oauth_client.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("scopes", postgresql.JSONB(), nullable=False),
        sa.Column("resource", sa.Text(), nullable=False),
        sa.Column("requested_ip", sa.String(64), nullable=False),
        sa.Column("created_at", moment, server_default=sa.func.now(), nullable=False),
        sa.Column("expires_at", moment, nullable=False),
        sa.Column("interval_seconds", sa.Integer(), nullable=False),
        sa.Column("polled_at", moment),
        sa.Column("decided_at", moment),
        sa.Column("user_id", sa.String(36), sa.ForeignKey("app_user.id", ondelete="CASCADE")),
        sa.Column("auth_version", sa.Integer()),
        sa.Column("authorized_ip", sa.String(64)),
        sa.Column("authorized_agent", sa.String(300)),
        sa.Column("used_at", moment),
        sa.Column("grant_id", sa.String(36), sa.ForeignKey("oauth_grant.id", ondelete="SET NULL")),
    )


def downgrade() -> None:
    op.drop_table("oauth_device_code")
